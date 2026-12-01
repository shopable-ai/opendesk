package automation

import (
	"context"
	"fmt"
	"runtime"
	"slices"
	"strconv"
	"sync/atomic"

	"opendesk/pkg/customui"
	"opendesk/pkg/customui/toolbar"

	"github.com/dop251/goja"
)

// A Script App can reopen its main toolbar with the same logical window ID.
// Keep replacement targets distinct across those native window lifetimes too.
var floatingReplacementTargetSequence atomic.Uint64

func (f *floatingWindow) replaceButtons(call goja.FunctionCall) goja.Value {
	const operation = "FloatingWindow.replaceButtons"
	fail := func(code, message string) {
		panic(customUIJSError(f.ui.runtime, &customui.Error{Code: code, Operation: operation, WindowID: f.windowID, Capability: "button", Message: message}))
	}
	if runtime.GOOS != "darwin" {
		fail("NOT_SUPPORTED", "button replacement requires macOS")
	}
	if f.replacingButtons {
		fail(customui.CodeBusy, "toolbar button replacement is already in progress")
	}
	window := f.window
	if window == nil || f.closed {
		fail(customui.CodeInvalidState, "button replacement requires a live toolbar after the first show()")
	}
	for _, item := range f.items {
		if item.button == nil && item.typeName != toolbar.ItemSeparator {
			fail(customui.CodeInvalidState, "button replacement requires a toolbar containing only buttons and separators")
		}
	}
	// Reading declaration properties can execute JS accessors. Reserve the
	// operation before reading input so a nested replacement cannot dispatch.
	f.replacingButtons = true
	started := false
	defer func() {
		if !started {
			f.replacingButtons = false
		}
	}()
	array, ok := call.Argument(0).(*goja.Object)
	if !ok || array.ClassName() != "Array" {
		fail(customui.CodeInvalidSpec, "buttons must be an array")
	}
	length := array.Get("length").ToInteger()
	if length < 1 || length > int64(f.maxItems()) {
		fail(customui.CodeInvalidSpec, fmt.Sprintf("toolbar requires between 1 and %d items", f.maxItems()))
	}
	items := make([]floatingToolbarItem, 0, length)
	maxButtons := f.maxButtons()
	ids := make([]string, 0, min(int(length), maxButtons))
	totalImageBytes := 0
	for i := 0; i < int(length); i++ {
		entry, ok := array.Get(strconv.Itoa(i)).(*goja.Object)
		if !ok || entry.ClassName() != "Object" {
			fail(customui.CodeInvalidSpec, "each toolbar item must be a button or separator declaration")
		}
		var id string
		for {
			id = "replacement-" + strconv.FormatUint(floatingReplacementTargetSequence.Add(1), 10)
			if f.item(id) == nil {
				break
			}
		}
		fields := entry.Keys()
		if slices.Contains(fields, "separator") {
			if len(entry.GetOwnPropertyNames()) != 1 || len(entry.Symbols()) != 0 || entry.Get("separator") != f.ui.runtime.ToValue(true) {
				fail(customui.CodeInvalidSpec, "separator accepts only the field separator: true")
			}
			items = append(items, floatingToolbarItem{typeName: toolbar.ItemSeparator, id: id})
			continue
		}
		if len(ids) >= maxButtons {
			fail(customui.CodeInvalidSpec, fmt.Sprintf("toolbar supports at most %d buttons", maxButtons))
		}
		for _, field := range fields {
			if field != "label" && field != "icon" && field != "callback" {
				fail(customui.CodeInvalidSpec, "button accepts only label, icon, and callback fields")
			}
		}
		labelValue := entry.Get("label")
		label, ok := labelValue.(goja.String)
		if !ok {
			fail(customui.CodeInvalidSpec, "button label must be a string")
		}
		button, err := f.decodeFloatingButton(id, label.String(), entry.Get("icon"), operation, totalImageBytes)
		if err != nil {
			panic(customUIJSError(f.ui.runtime, err))
		}
		totalImageBytes += customIconBytes(button.spec)
		if callback := entry.Get("callback"); callback != nil && !goja.IsUndefined(callback) && !goja.IsNull(callback) {
			button.callback, ok = goja.AssertFunction(callback)
			if !ok {
				fail(customui.CodeInvalidSpec, "button callback must be a function")
			}
		}
		button.setRevision(f.nextRevision())
		items = append(items, floatingToolbarItem{typeName: toolbar.ItemButton, id: id, button: &button})
		ids = append(ids, id)
	}
	if err := f.validateStructure(items, operation); err != nil {
		panic(customUIJSError(f.ui.runtime, err))
	}
	spec := f.toolbarSpecForItems(items)
	if _, err := toolbar.Plan(spec); err != nil {
		fail(customui.CodeInvalidSpec, err.Error())
	}
	if f.ui.closing.Load() {
		fail(customui.CodeCanceled, "custom UI runtime is closing")
	}
	started = true
	return f.ui.startAsyncFinally(operation, func(ctx context.Context) (any, error) {
		_, err := window.ReplaceToolbarButtons(ctx, spec)
		return ids, customUIOperationError(err, operation, f.windowID)
	}, nil, func(err error) {
		f.replacingButtons = false
		if err != nil || f.closed {
			return
		}
		for _, item := range f.items {
			if item.button != nil {
				item.button.callback = nil
				item.button.inFlight = false
			}
		}
		f.items = items
	})
}
