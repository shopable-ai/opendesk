package macosbundle

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Exercise the real signing traversal with command mocks; never access keys
// or sign/launch a real product during this internal contract test.
func TestPromptHelperSigningIsInsideOut(t *testing.T) {
	app := filepath.Join(t.TempDir(), "OpenDesk.app")
	owner := filepath.Join(app, "Contents", "MacOS", "opendesk")
	helper := PromptShortcutsLinkedExecutablePath(owner)
	for _, path := range []string{owner, helper} {
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0700); err != nil {
			t.Fatal(err)
		}
	}
	policy, err := filepath.Abs(filepath.Join("..", "..", "scripts", "macos_signing.sh"))
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("/bin/bash", "--noprofile", "--norc", "-c", `
set -euo pipefail
source "$POLICY"
MACOS_SIGNING_MODE=development
CODESIGN_IDENTITY=0123456789ABCDEF0123456789ABCDEF01234567
file() { printf 'Mach-O 64-bit executable\n'; }
macos_signing_sign_one() { printf 'SIGN|%s|%s\n' "$1" "$2"; }
codesign() { printf 'VERIFY'; printf '|%s' "$@"; printf '\n'; }
macos_signing_sign_app "$APP" com.opendesk.cli
`)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "POLICY=" + policy, "APP=" + app}
	output, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("signing policy: %v\n%s", err, output)
	}
	text := string(output)
	bundle := filepath.Dir(filepath.Dir(filepath.Dir(helper)))
	want := []string{
		"SIGN|" + helper + "|" + PromptShortcutsLinkedBundleID,
		"SIGN|" + bundle + "|" + PromptShortcutsLinkedBundleID,
		"SIGN|" + app + "|com.opendesk.cli",
	}
	var signs []string
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "SIGN|") {
			signs = append(signs, line)
		}
	}
	if strings.Join(signs, "\n") != strings.Join(want, "\n") {
		t.Fatalf("signing order or identity changed:\n%s", text)
	}
	for _, path := range []string{helper, bundle} {
		if !strings.Contains(text, "VERIFY|--verify|--strict|"+path+"\n") ||
			!strings.Contains(text, `identifier "`+PromptShortcutsLinkedBundleID+`" and certificate leaf = H"0123456789ABCDEF0123456789ABCDEF01234567"|`+path+"\n") {
			t.Fatalf("nested code missing strict/pinned verification for %q:\n%s", path, text)
		}
	}
	if !strings.Contains(text, "VERIFY|--verify|--deep|--strict|"+app+"\n") {
		t.Fatalf("outer deep strict verification missing:\n%s", text)
	}
}
