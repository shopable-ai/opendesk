// Package macosbundle describes OpenDesk's signed macOS bundle layout.
package macosbundle

import "path/filepath"

// LinkedAppExecutable is outside Contents/MacOS so LaunchServices does not
// register a linked App Mode process as the main OpenDesk application.
const LinkedAppExecutable = "opendesk-linked-app"

// Prompt Shortcuts alone has a managed Dock identity. These describe the
// product-owned helper, not a separately installed Finder application.
const (
	PromptShortcutsPackageID        = "com.opendesk.prompt-shortcuts.dev"
	PromptShortcutsLinkedBundleID   = "com.opendesk.prompt-shortcuts.linked"
	PromptShortcutsLinkedAppName    = "提示词快捷栏.app"
	PromptShortcutsLinkedExecutable = "opendesk-prompt-shortcuts"
)

// PromptShortcutsLinkedExecutablePath returns the fixed helper path beside
// the product owner's Contents/MacOS/opendesk executable.
func PromptShortcutsLinkedExecutablePath(owner string) string {
	return filepath.Join(filepath.Dir(filepath.Dir(owner)), "Helpers", PromptShortcutsLinkedAppName,
		"Contents", "MacOS", PromptShortcutsLinkedExecutable)
}

// IsPromptShortcutsLinkedExecutable checks the exact nested bundle layout.
// It is a layout check only; callers must also verify the managed release,
// product owner and signing identity before enabling native capabilities.
func IsPromptShortcutsLinkedExecutable(executable string) bool {
	if !filepath.IsAbs(executable) || filepath.Clean(executable) != executable {
		return false
	}
	macos := filepath.Dir(executable)
	innerContents := filepath.Dir(macos)
	app := filepath.Dir(innerContents)
	helpers := filepath.Dir(app)
	contents := filepath.Dir(helpers)
	return filepath.Base(executable) == PromptShortcutsLinkedExecutable &&
		filepath.Base(macos) == "MacOS" && filepath.Base(innerContents) == "Contents" &&
		filepath.Base(app) == PromptShortcutsLinkedAppName && filepath.Base(helpers) == "Helpers" &&
		filepath.Base(contents) == "Contents" && filepath.Ext(filepath.Dir(contents)) == ".app"
}

// MainExecutableForLinkedApp returns the owner path for bundle resource
// discovery. It does not change the identity of the running helper.
func MainExecutableForLinkedApp(executable string) string {
	if IsPromptShortcutsLinkedExecutable(executable) {
		contents := filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(executable)))))
		return filepath.Join(contents, "MacOS", "opendesk")
	}
	helpers := filepath.Dir(executable)
	contents := filepath.Dir(helpers)
	if filepath.Base(executable) != LinkedAppExecutable || filepath.Base(helpers) != "Helpers" ||
		filepath.Base(contents) != "Contents" || filepath.Ext(filepath.Dir(contents)) != ".app" {
		return executable
	}
	return filepath.Join(contents, "MacOS", "opendesk")
}
