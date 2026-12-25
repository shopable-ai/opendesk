package automation

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"opendesk/pkg/customui"

	"github.com/dop251/goja"
)

const trustedWindowAcknowledgmentTimeout = 1500 * time.Millisecond

type customUITrustedDeclaration struct {
	Kind           string                  `json:"kind,omitempty"`
	ID             string                  `json:"id"`
	Title          string                  `json:"title,omitempty"`
	Theme          string                  `json:"theme,omitempty"`
	Chrome         string                  `json:"chrome,omitempty"`
	Draggable      bool                    `json:"draggable,omitempty"`
	ResizableWidth bool                    `json:"resizableWidth,omitempty"`
	CornerRadius   json.RawMessage         `json:"cornerRadius,omitempty"`
	Position       *customUIWindowPosition `json:"position"`
	Content        customui.TrustedFile    `json:"content"`
}

// Check policy on the Goja owner. Only attach the grant after the worker
// verifies the exact HTML snapshot against this digest.
func (u *CustomUIRuntime) allowTrustedChrome(spec customui.WindowSpec, digest string) bool {
	return spec.AppOwned && (spec.Kind == "" || spec.Kind == "normal") && (spec.Chrome == "" || spec.Chrome == "system") &&
		u.appShell != nil && u.appShell.shell.Manifest().AllowsWindowChrome(spec.ID, digest)
}

func (u *CustomUIRuntime) jsCreateTrustedWindow(call goja.FunctionCall) goja.Value {
	var declaration customUITrustedDeclaration
	fail := func(err error) {
		panic(customUIJSError(u.runtime, customUIOperationError(err, "createTrustedWindow", declaration.ID)))
	}
	if err := exportCustomUIValue(call.Argument(0), &declaration); err != nil {
		fail(&customui.Error{Code: customui.CodeInvalidSpec, Message: "invalid trusted window declaration", Cause: err})
	}
	chrome := strings.TrimSpace(declaration.Chrome)
	if declaration.Draggable && chrome != "none" {
		fail(&customui.Error{Code: customui.CodeInvalidSpec, Message: "initial draggable requires chrome none on trusted windows"})
	}
	spec, err := (customUIWindowDeclaration{
		ID: declaration.ID, Kind: declaration.Kind, Title: declaration.Title, Position: declaration.Position,
		Chrome: chrome, Draggable: declaration.Draggable, Theme: declaration.Theme,
	}).windowSpec()
	if err != nil {
		fail(err)
	}
	spec = u.appWindowSpec(spec)
	allowChrome := u.allowTrustedChrome(spec, declaration.Content.SHA256)
	spec.ResizableWidth = declaration.ResizableWidth
	if len(declaration.CornerRadius) != 0 {
		var radius *float64
		if err := json.Unmarshal(declaration.CornerRadius, &radius); err != nil || radius == nil {
			fail(&customui.Error{Code: customui.CodeInvalidSpec, Message: "cornerRadius must be a number"})
		}
		spec.CornerRadius = *radius
	}
	return u.startAsync("createTrustedWindow", func(ctx context.Context) (any, error) {
		caps := u.driver.Capabilities(ctx)
		// The Windows process driver negotiates this capability on demand.
		if caps.Platform != "windows" && (caps.Platform != "darwin" || !caps.Window["trustedWindow"]) {
			return nil, &customui.Error{Code: customui.CodeUnsupportedCapability, Capability: "trustedWindow", Message: "trusted windows require a compatible macOS or Windows native host"}
		}
		content, err := customui.LoadTrustedContent(declaration.Content, u.baseDir)
		if err != nil {
			return nil, err
		}
		spec.Content = customui.ContentSpec{}
		spec.Trusted = content
		spec.AllowChromeChange = allowChrome && caps.Platform == "windows"
		return u.session.Create(ctx, spec)
	}, func(value any) goja.Value {
		window := value.(*customui.Window)
		if u.appShell != nil && window.ID() == u.appShell.shell.Manifest().Window.MainID {
			u.appShell.mainWindowReady()
		}
		object := u.jsWindowObject(window)
		object["controls"] = func() any { return []customui.Control{} }
		object["show"] = func(call goja.FunctionCall) goja.Value {
			var options struct {
				Focus bool `json:"focus"`
			}
			if value := call.Argument(0); !goja.IsUndefined(value) {
				if err := exportCustomUIValue(value, &options); err != nil {
					panic(customUIJSError(u.runtime, &customui.Error{Code: customui.CodeInvalidSpec, Operation: "show", WindowID: window.ID(), Message: "invalid trusted window show options", Cause: err}))
				}
			}
			return u.startWindowShow(window, options.Focus)
		}
		object["getState"] = func(goja.FunctionCall) goja.Value {
			return u.startAcknowledged("getState", trustedWindowAcknowledgmentTimeout, func(ctx context.Context) (any, error) {
				return window.State(ctx)
			}, nil)
		}
		object["postMessage"] = func(call goja.FunctionCall) goja.Value {
			value, err := u.trustedJSONValue(call.Argument(0), 0, new(int))
			var data []byte
			if err == nil {
				data, err = json.Marshal(value)
			}
			if err == nil {
				err = customui.ValidateTrustedJSON(data)
			}
			if err != nil {
				panic(customUIJSError(u.runtime, &customui.Error{Code: customui.CodeInvalidSpec, Operation: "postMessage", Message: "message must be bounded JSON", Cause: err}))
			}
			return u.startAcknowledged("postMessage", trustedWindowAcknowledgmentTimeout, func(ctx context.Context) (any, error) {
				return nil, customUIOperationError(window.PostMessage(ctx, data), "postMessage", window.ID())
			}, func(any) goja.Value { return goja.Undefined() })
		}
		return u.runtime.ToValue(object)
	})
}

// Inspect before Export: cycles, functions, undefined and non-JSON objects must
// fail rather than being silently coerced or recursively exported by Goja.
func (u *CustomUIRuntime) trustedJSONValue(value goja.Value, depth int, nodes *int) (any, error) {
	*nodes++
	if depth > 32 || *nodes > 4096 || value == nil || goja.IsUndefined(value) {
		return nil, fmt.Errorf("message exceeds JSON limits")
	}
	if goja.IsNull(value) {
		return nil, nil
	}
	if object, ok := value.(*goja.Object); ok {
		switch object.ClassName() {
		case "Array":
			length := object.Get("length").ToInteger()
			if length > 4096 {
				return nil, fmt.Errorf("array exceeds JSON limits")
			}
			result := make([]any, int(length))
			for i := range result {
				v, err := u.trustedJSONValue(object.Get(fmt.Sprint(i)), depth+1, nodes)
				if err != nil {
					return nil, err
				}
				result[i] = v
			}
			return result, nil
		case "Object":
			prototype := u.runtime.Get("Object").ToObject(u.runtime).Get("prototype")
			if object.Prototype() != prototype {
				return nil, fmt.Errorf("plain JSON object required")
			}
			result := map[string]any{}
			for _, key := range object.Keys() {
				v, err := u.trustedJSONValue(object.Get(key), depth+1, nodes)
				if err != nil {
					return nil, err
				}
				result[key] = v
			}
			return result, nil
		default:
			return nil, fmt.Errorf("JSON object required")
		}
	}
	switch result := value.Export().(type) {
	case string, bool, int64, int32, int, float64:
		return result, nil
	default:
		return nil, fmt.Errorf("JSON primitive required")
	}
}
