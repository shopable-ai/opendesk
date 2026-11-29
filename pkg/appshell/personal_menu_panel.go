package appshell

// PersonalMenuPanel is the internal native panel for the bundled macOS menu.
// Buttons are in keyboard order. The first is the default and the last closes.
type PersonalMenuPanel struct {
	Title   string   `json:"title"`
	Body    string   `json:"body"`
	Buttons []string `json:"buttons"`
}

// PersonalMenuEditor is the AppKit presentation of a draft. Only Go validates
// and persists the layout; AppKit owns the unsaved interaction state.
type PersonalMenuEditor struct {
	HasUnavailablePreferences bool                     `json:"hasUnavailablePreferences"`
	Labels                    map[string]string        `json:"labels"`
	Status                    string                   `json:"status"`
	Groups                    []ProductMenuLayoutGroup `json:"groups"`
	Defaults                  []ProductMenuLayoutGroup `json:"defaults"`
	CanSave                   bool                     `json:"canSave"`
	Repair                    bool                     `json:"repair"`
	Finder                    bool                     `json:"finder"`
	Editor                    bool                     `json:"editor"`
}

type PersonalMenuEditorEvent struct {
	Action string   `json:"action"`
	Hidden []string `json:"hidden"`
	Order  []string `json:"order"`
}

type PersonalMenuEditorResult struct {
	Message string `json:"message"`
	Success bool   `json:"success"`
	Saved   bool   `json:"saved"`
}
