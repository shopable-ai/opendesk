package customui

import (
	"context"
	"runtime"

	"opendesk/pkg/customui/toolbar"
)

type toolbarButtonReplacementDriver interface {
	ReplaceToolbarButtons(context.Context, toolbar.ToolbarSpec, []Control) (WindowState, error)
}

// ReplaceToolbarButtons commits a complete declaration of buttons and
// separators on an existing native toolbar. The driver capability is optional.
func (w *Window) ReplaceToolbarButtons(ctx context.Context, declaration toolbar.ToolbarSpec) (WindowState, error) {
	const operation = "replaceToolbarButtons"
	if err := w.operation.lock(ctx, operation, w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	driver, ok := w.driver.(toolbarButtonReplacementDriver)
	if runtime.GOOS != "darwin" || !ok {
		return WindowState{}, &Error{Code: "NOT_SUPPORTED", Operation: operation, WindowID: w.ID(), Capability: "button", Message: "native toolbar button replacement is unavailable"}
	}
	if err := w.requireOpen(operation); err != nil {
		return WindowState{}, err
	}
	previous := w.spec.Toolbar
	if previous == nil || !toolbarSupportsButtonReplacement(previous.Items) {
		return WindowState{}, &Error{Code: CodeInvalidState, Operation: operation, WindowID: w.ID(), Message: "toolbar must contain only buttons and separators"}
	}
	if declaration.SchemaVersion != toolbar.SchemaVersion || declaration.Revision <= previous.Revision ||
		declaration.Orientation != previous.Orientation || declaration.TooltipPosition != previous.TooltipPosition ||
		declaration.MaxWidth != previous.MaxWidth || declaration.MaxRows != previous.MaxRows ||
		!toolbarSupportsButtonReplacement(declaration.Items) {
		return WindowState{}, &Error{Code: CodeInvalidSpec, Operation: operation, WindowID: w.ID(), Message: "replacement must contain only buttons and separators with the existing toolbar policy"}
	}
	previousIDs := make(map[string]struct{}, len(previous.Items))
	for _, item := range previous.Items {
		previousIDs[item.ID] = struct{}{}
	}
	for _, item := range declaration.Items {
		if _, exists := previousIDs[item.ID]; exists {
			return WindowState{}, &Error{Code: CodeDuplicateID, Operation: operation, WindowID: w.ID(), TargetID: item.ID, Message: "replacement item IDs must be fresh"}
		}
	}
	candidate := w.spec
	candidate.Toolbar = &declaration
	normalized, err := normalizeToolbarWindow(candidate)
	if err != nil {
		return WindowState{}, withUIErrorContext(err, operation, w.ID(), "")
	}
	state, err := driver.ReplaceToolbarButtons(ctx, *normalized.Toolbar, normalized.Controls)
	if err != nil {
		return WindowState{}, wrapDriver(operation, w.ID(), err)
	}
	w.mu.Lock()
	w.spec.Toolbar = normalized.Toolbar
	w.spec.Controls = normalized.Controls
	w.mu.Unlock()
	w.setState(state)
	return w.cachedState(), nil
}

func toolbarSupportsButtonReplacement(items []toolbar.ToolbarItemSpec) bool {
	for _, item := range items {
		if !item.IsButton() && item.Type != toolbar.ItemSeparator {
			return false
		}
	}
	return true
}
