//go:build windows

package appshell

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/lxn/win"
)

func TestWindowsTrayActivationDoesNotWaitOnItsOwnMessageLoop(t *testing.T) {
	// The tray callback is synchronous. Nothing can receive a command until
	// dispatch has returned to the Win32 message loop.
	host := &windowsNativeHost{hwnd: 1, command: make(chan windowsHostCommand)}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	called := false
	host.handler = func(id, source string) {
		called = true
		if err := host.Activate(ctx); err != nil {
			t.Fatalf("activation inside tray dispatch: %v", err)
		}
	}
	host.dispatch(ActionOpen, "tray-menu")
	if !called {
		t.Fatal("tray did not dispatch")
	}
	host.closed = true
	if !errors.Is(host.Activate(ctx), ErrTornDown) {
		t.Fatal("closed host accepted activation")
	}
}

func TestWindowsTrayEventCodeSupportsVersion4Packing(t *testing.T) {
	packed := uintptr(appShellIconID)<<16 | uintptr(win.NIN_SELECT)
	if got := windowsTrayEventCode(packed); got != win.NIN_SELECT {
		t.Fatalf("event code=%#x want %#x", got, win.NIN_SELECT)
	}
	if got := windowsTrayEventCode(uintptr(win.WM_RBUTTONUP)); got != win.WM_RBUTTONUP {
		t.Fatalf("legacy event code=%#x want %#x", got, win.WM_RBUTTONUP)
	}
}

func TestWindowsLeftClickUsesTrayMenu(t *testing.T) {
	for _, event := range []uint32{win.WM_LBUTTONUP, win.NIN_SELECT, win.WM_RBUTTONUP, win.WM_CONTEXTMENU} {
		if !windowsTrayEventOpensMenu(event) {
			t.Fatalf("event=%#x should open the tray menu", event)
		}
	}
	if windowsTrayEventOpensMenu(win.NIN_KEYSELECT) {
		t.Fatal("keyboard selection should retain primary activation")
	}
}

func TestWindowsNativeHostMapsReusablePrimaryActionToItemIdentity(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	manifest.Tray.MenuMode = "custom"
	manifest.Tray.PrimaryAction = "choose.language"
	manifest.Window.CloseBehavior = "quit"
	manifest.Tray.Menu = []MenuItem{{ID: "languages", Label: "Languages", Children: []MenuItem{
		{ID: "choose-en", Label: "English", Action: "choose.language"},
	}}}
	if err := manifest.Validate(); err != nil {
		t.Fatal(err)
	}
	hostValue, err := newPlatformNativeHost(&Package{Manifest: manifest}, nil)
	if err != nil {
		t.Fatal(err)
	}
	host := hostValue.(*windowsNativeHost)
	if host.primaryItemID != "choose-en" {
		t.Fatalf("primary item id=%q", host.primaryItemID)
	}
	state, ok := host.menuState["choose-en"]
	if !ok || state.Enabled == nil || !*state.Enabled || state.Visible == nil || !*state.Visible {
		t.Fatalf("unexpected menu state: %+v", state)
	}
}
