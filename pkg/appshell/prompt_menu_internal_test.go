package appshell

import (
	"context"
	"testing"
)

// Pure Shell seams: these tests never create AppKit objects or touch a desktop.
type promptMenuTestNative struct {
	fakeReopenNative
	menu         bool
	actionsReady bool
}

func (h *promptMenuTestNative) promptMenuEnabled() bool          { return h.menu }
func (h *promptMenuTestNative) promptMenuGeneration() uint64     { return 17 }
func (h *promptMenuTestNative) setPromptActionsReady(ready bool) { h.actionsReady = ready }

func TestLinkedPromptMenuReleaseGate(t *testing.T) {
	for _, tc := range []struct {
		id, minimum string
		want        bool
	}{
		{"com.opendesk.prompt-shortcuts.dev", "2.22.0", false},
		{"com.opendesk.prompt-shortcuts.dev", "2.23.0-rc.1", false},
		{"com.opendesk.prompt-shortcuts.dev", "2.23.0", true},
		{"com.opendesk.prompt-shortcuts.dev", "2.24.0", true},
		{"com.example.other", "2.23.0", false},
		{"com.opendesk.prompt-shortcuts.dev", "", false},
	} {
		m := Manifest{ID: tc.id, Runtime: RuntimeCompatibilityManifest{MinVersion: tc.minimum}}
		if got := linkedPromptMenuEnabled(m); got != tc.want {
			t.Errorf("%s %s: got %t", tc.id, tc.minimum, got)
		}
	}
}

func TestManagedPromptMenuReadinessActionsAndGuard(t *testing.T) {
	ctx := context.Background()
	native := &promptMenuTestNative{menu: true}
	shell := noTrayShell(t, native)
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer func() { shell.CancelAsync(); shell.Wait() }()
	var events []ActionEvent
	if err := shell.BindActionSink(func(e ActionEvent) error { events = append(events, e); return nil }); err != nil {
		t.Fatal(err)
	}
	// Native readiness alone must not enable commands or an unguarded OS quit.
	native.ready = true
	native.handler(ActionPromptShortcutsShow, "tray-menu")
	native.handler(ActionQuit, "os-quit")
	if len(events) != 0 || shell.State() != StateRunning {
		t.Fatal("loading bypassed JS readiness")
	}
	shell.SetUserQuitGuard(true)
	if !native.actionsReady {
		t.Fatal("guard registration did not enable native readiness")
	}
	native.ready = false
	native.handler(ActionPromptShortcutsShow, "tray-menu")
	if len(events) != 0 {
		t.Fatal("JS readiness bypassed native loop readiness")
	}
	native.ready = true
	native.handler(ActionPromptShortcutsShow, "finder-reopen")
	native.handler("arbitrary.action", "tray-menu")
	if len(events) != 0 {
		t.Fatal("untrusted action/source admitted")
	}
	for _, id := range []string{ActionPromptShortcutsShow, ActionPromptShortcutsAuto, ActionQuit} {
		native.handler(id, "tray-menu")
	}
	if len(events) != 3 {
		t.Fatalf("events=%+v", events)
	}
	for i, id := range []string{ActionPromptShortcutsShow, ActionPromptShortcutsAuto, ActionUserQuitRequested} {
		if events[i].ID != id || events[i].NativeGeneration != 17 {
			t.Fatalf("event %d=%+v", i, events[i])
		}
	}
	if native.activate != 0 || shell.State() != StateRunning {
		t.Fatal("business menu activated native app or quit without guard")
	}
	shell.SetUserQuitGuard(false)
	native.handler(ActionPromptShortcutsShow, "tray-menu")
	if native.actionsReady || len(events) != 3 {
		t.Fatal("guard removal left menu actions active")
	}
	shell.SetUserQuitGuard(true)
	if err := shell.RequestQuit(); err != nil {
		t.Fatal(err)
	}
	native.handler(ActionPromptShortcutsShow, "tray-menu")
	if len(events) != 3 {
		t.Fatal("late command admitted after quitting")
	}
}

func TestDockOnlyHostDoesNotAdoptManagedMenu(t *testing.T) {
	native := &promptMenuTestNative{menu: false}
	shell := noTrayShell(t, native)
	ctx := context.Background()
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer func() { shell.CancelAsync(); shell.Wait() }()
	var events []ActionEvent
	_ = shell.BindActionSink(func(e ActionEvent) error { events = append(events, e); return nil })
	shell.SetUserQuitGuard(true)
	native.ready = true
	native.handler(ActionPromptShortcutsShow, "tray-menu")
	native.handler(ActionOpen, "dock-reopen")
	if len(events) != 1 || events[0].ID != ActionOpen || events[0].Source != "dock-reopen" {
		t.Fatalf("events=%+v", events)
	}
}
