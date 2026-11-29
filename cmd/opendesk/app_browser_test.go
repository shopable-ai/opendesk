//go:build darwin || linux

package main

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"opendesk/internal/browserbridge"
	"opendesk/pkg/appshell"
)

func TestBrowserStatusOffersAndRevokesSavedOfflineGrant(t *testing.T) {
	home, err := os.MkdirTemp("/tmp", "od-offline-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(home) })
	home, err = filepath.EvalSymlinks(home)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = browserbridge.Setup("abcdefghijklmnopabcdefghijklmnop", "chrome", "", binary); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(home, "saved.js")
	if err = os.WriteFile(file, []byte("return 1"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = browserbridge.ProjectAdd(file, "controller", "async-main", "https://offline.example.test"); err != nil {
		t.Fatal(err)
	}
	controller := appBrowserStatus{dialogs: &sync.Mutex{}}
	ctx := context.Background()
	view := controller.handle(ctx, appshell.BrowserStatusEvent{Kind: "refresh"})
	if view.State != "inactive" || len(view.Connections) != 0 || view.OfflineLegacy == nil || len(view.OfflineLegacy.Projects) != 1 {
		t.Fatalf("saved grant should appear without implying a live connection: %+v", view)
	}
	reviewed := view.OfflineLegacy.Projects[0]
	view = controller.handle(ctx, appshell.BrowserStatusEvent{Kind: "add", ConnectionID: view.OfflineLegacy.ID,
		Approved: true, BindingID: reviewed.BindingID})
	if view.Feedback != "" || view.ActionCode != "" || view.OfflineLegacy == nil || len(view.OfflineLegacy.Projects) != 1 {
		t.Fatalf("retired add event changed the saved grant: %+v", view)
	}
	view = controller.handle(ctx, appshell.BrowserStatusEvent{Kind: "revoke", ConnectionID: view.OfflineLegacy.ID,
		Approved: true, BindingID: reviewed.BindingID})
	if view.State != "inactive" || view.OfflineLegacy != nil || view.Feedback != "revoke" || view.ActionCode != "" {
		t.Fatalf("offline revoke did not remove the reviewed grant: %+v", view)
	}
}

func TestProductStartupPreservesExistingExecutableAndCredentials(t *testing.T) {
	home, err := os.MkdirTemp("/tmp", "od-app-browser-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(home) })
	t.Setenv("HOME", home)
	executable := filepath.Join(home, "trusted-installed-opendesk")
	if err = os.WriteFile(executable, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err = browserbridge.Setup("abcdefghijklmnopabcdefghijklmnop", "chrome", "", executable); err != nil {
		t.Fatal(err)
	}
	before, err := browserbridge.Load()
	if err != nil {
		t.Fatal(err)
	}
	prepareAppBrowser(context.Background())
	after, err := browserbridge.Load()
	if err != nil {
		t.Fatal(err)
	}
	if after != before {
		t.Fatal("ordinary startup rebound trusted installation to test executable")
	}
}
