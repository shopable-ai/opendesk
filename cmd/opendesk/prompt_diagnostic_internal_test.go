package main

import (
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"opendesk/internal/macosbundle"
)

func TestLinkedPromptDiagnosticIsExactAndOptIn(t *testing.T) {
	const key = "OPENDESK_UI_DEBUG_MANAGED_SHOW_GATE"
	gate := filepath.Join(t.TempDir(), "show")
	for _, tc := range []struct{ id, value string }{
		{macosbundle.PromptShortcutsPackageID, ""},
		{macosbundle.PromptShortcutsPackageID, "relative/show"},
		{"com.example.other", gate},
	} {
		if got := linkedPromptShowDiagnostic(tc.id, tc.value); got != "" {
			t.Fatalf("unexpected diagnostic inheritance: %q", got)
		}
	}
	want := ""
	if runtime.GOOS == "darwin" {
		want = key + "=" + gate
	}
	if got := linkedPromptShowDiagnostic(macosbundle.PromptShortcutsPackageID, gate); got != want {
		t.Fatalf("got %q want %q", got, want)
	}
	t.Setenv(key, gate)
	t.Setenv("OPENDESK_UNRELATED_DIAGNOSTIC", "must-not-inherit")
	cmd := linkedAppCommand("/synthetic/helper", "/synthetic/app")
	for _, pair := range cmd.Env {
		if strings.HasPrefix(strings.ToUpper(pair), "OPENDESK_") {
			t.Fatalf("generic launcher leaked environment: %q", pair)
		}
	}
}
