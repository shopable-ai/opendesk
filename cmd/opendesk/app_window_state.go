package main

import (
	"context"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"opendesk/internal/linkapp"
	"opendesk/pkg/appshell"
	"opendesk/pkg/customui"
)

const (
	flowRunnerToolbarID    = "flowRunnerToolbar"
	linkedWindowRootEnv    = "OPENDESK_LINKED_WINDOW_STATE_ROOT"
	linkedWindowRestoreEnv = "OPENDESK_LINKED_WINDOW_RESTORE"
	linkedOwnerPipeEnv     = "OPENDESK_LINKED_OWNER_PIPE"
)

func watchLinkedAppOwner(ctx context.Context, id string) (context.Context, func()) {
	owned := os.Getenv(linkedOwnerPipeEnv) == "1"
	_ = os.Unsetenv(linkedOwnerPipeEnv)
	if !owned || !productOwnsLinkedAppLifetime(id) {
		return ctx, func() {}
	}
	ownerContext, cancel := context.WithCancel(ctx)
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		cancel()
	}()
	return ownerContext, func() {
		_ = os.Stdin.Close()
		cancel()
	}
}

type productWindowState struct {
	path  string
	open  bool
	saved bool
	mu    sync.Mutex
}

func loadFlowRunnerToolbarState(root string) *productWindowState {
	state := loadProductWindowState(root, "flow-runner-toolbar", true)
	if state.saved {
		return state
	}
	// An old manager-only session should reopen on the toolbar. Save the
	// toolbar's next observed visibility under its own key so later hides win.
	legacyToolbar := loadProductWindowState(root, "flow-runner", true)
	legacyManager := loadProductWindowState(root, "flow-manager", false)
	state.open = legacyToolbar.open || legacyManager.open
	return state
}

func loadProductWindowState(root, name string, defaultOpen bool) *productWindowState {
	path := filepath.Join(root, "window-"+name)
	state := &productWindowState{path: path, open: defaultOpen}
	if info, err := os.Lstat(path); err == nil && info.Mode().IsRegular() && info.Size() == 1 {
		if data, err := os.ReadFile(path); err == nil && (string(data) == "0" || string(data) == "1") {
			state.open = string(data) == "1"
			state.saved = true
		}
	}
	return state
}

func (s *productWindowState) watch(ctx context.Context, session *customui.Session, id string, hideOnClose bool, onHidden func()) {
	session.WatchWindowVisibility(id, hideOnClose, func(open bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if ctx.Err() != nil {
			return
		}
		changed := s.open != open
		if changed || !s.saved {
			err := s.save(open)
			s.saved = err == nil
			if err != nil {
				log.Printf("[WINDOW_STATE] Could not save %s: %v", id, err)
			}
		}
		s.open = open
		if changed && !open && onHidden != nil {
			onHidden()
		}
	})
}

func (s *productWindowState) save(open bool) error {
	file, err := os.CreateTemp(filepath.Dir(s.path), ".window-state-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	value := "0"
	if open {
		value = "1"
	}
	_, err = file.WriteString(value)
	if err := errors.Join(err, file.Sync(), file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), s.path)
}

func linkedWindowSession(ctx context.Context, app *appshell.Package) (*linkapp.WindowSession, bool, error) {
	root := os.Getenv(linkedWindowRootEnv)
	restore := os.Getenv(linkedWindowRestoreEnv) == "1"
	// This host-to-host metadata is consumed before resolving the script environment.
	_ = os.Unsetenv(linkedWindowRootEnv)
	_ = os.Unsetenv(linkedWindowRestoreEnv)
	if root == "" {
		return nil, false, nil
	}
	if !filepath.IsAbs(root) || !appshell.IsThirdPartyPackageID(app.Manifest.ID) {
		return nil, restore, errors.New("invalid linked app window state owner")
	}
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		return nil, restore, err
	}
	store, err := linkapp.Open(ctx, root, nil)
	if err != nil {
		return nil, restore, err
	}
	state, err := store.BeginWindowSession(ctx, app.Manifest.ID, app.Root, restore)
	return state, restore && state == nil, err
}

func watchLinkedAppWindow(ctx context.Context, session *customui.Session, id string, state *linkapp.WindowSession) {
	session.WatchWindowVisibility(id, false, func(open bool) {
		if ctx.Err() != nil {
			return
		}
		saveCtx, cancel := context.WithTimeout(ctx, time.Second)
		defer cancel()
		if err := state.SetOpen(saveCtx, open); err != nil && ctx.Err() == nil {
			log.Printf("[LINK_APPS] Could not save window state: %v", err)
		}
	})
}
