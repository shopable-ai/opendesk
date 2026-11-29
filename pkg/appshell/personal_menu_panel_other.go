//go:build !darwin || !cgo

package appshell

// ShowPersonalMenuPanel is only available in the AppKit host.
func ShowPersonalMenuPanel(_ PersonalMenuPanel, done func(int)) {
	if done != nil {
		done(-1)
	}
}

func ShowPersonalMenuEditor(_ PersonalMenuEditor, _ func(PersonalMenuEditorEvent) PersonalMenuEditorResult, close func()) {
	close()
}

func FocusPersonalMenuEditor() {}
