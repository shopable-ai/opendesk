// Package macosbundle describes OpenDesk's signed macOS bundle layout.
package macosbundle

import "path/filepath"

// LinkedAppExecutable is outside Contents/MacOS so LaunchServices does not
// register a linked App Mode process as the main OpenDesk application.
const LinkedAppExecutable = "opendesk-linked-app"

// MainExecutableForLinkedApp returns the owner path for bundle resource
// discovery. It does not change the identity of the running helper.
func MainExecutableForLinkedApp(executable string) string {
	helpers := filepath.Dir(executable)
	contents := filepath.Dir(helpers)
	if filepath.Base(executable) != LinkedAppExecutable || filepath.Base(helpers) != "Helpers" ||
		filepath.Base(contents) != "Contents" || filepath.Ext(filepath.Dir(contents)) != ".app" {
		return executable
	}
	return filepath.Join(contents, "MacOS", "opendesk")
}
