package macosbundle

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestLinkedAppOwnerMapping(t *testing.T) {
	owner := filepath.Join(t.TempDir(), "OpenDesk.app", "Contents", "MacOS", "opendesk")
	prompt := PromptShortcutsLinkedExecutablePath(owner)
	generic := filepath.Join(filepath.Dir(filepath.Dir(owner)), "Helpers", LinkedAppExecutable)
	for _, executable := range []string{prompt, generic} {
		if got := MainExecutableForLinkedApp(executable); got != owner {
			t.Errorf("owner of %q = %q, want %q", executable, got, owner)
		}
	}
	if !IsPromptShortcutsLinkedExecutable(prompt) || IsPromptShortcutsLinkedExecutable(generic) {
		t.Fatal("only the nested Prompt Shortcuts helper should opt in")
	}
	for _, executable := range []string{
		owner,
		strings.Replace(prompt, "提示词快捷栏.app", "Other.app", 1),
		strings.Replace(prompt, "/Helpers/", "/Resources/", 1),
		strings.Replace(prompt, "/OpenDesk.app/", "/OpenDesk/", 1),
		strings.Replace(prompt, "/Contents/MacOS/opendesk-prompt-shortcuts", "/MacOS/opendesk-prompt-shortcuts", 1),
		prompt + ".other",
		strings.TrimPrefix(prompt, string(filepath.Separator)),
		filepath.Dir(prompt) + "/../MacOS/" + PromptShortcutsLinkedExecutable,
	} {
		if IsPromptShortcutsLinkedExecutable(executable) {
			t.Errorf("accepted noncanonical or unrelated helper %q", executable)
		}
		if got := MainExecutableForLinkedApp(executable); got != executable {
			t.Errorf("rewrote unrelated executable %q to %q", executable, got)
		}
	}
}
