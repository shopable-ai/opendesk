package main

import (
	"context"
	"errors"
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
	flowRunnerToolbarID = "flowRunnerToolbar"
	linkedWindowRootEnv = "OPENDESK_LINKED_WINDOW_STATE_ROOT"
	linkedWindowRestoreEnv = "OPENDESK_LINKED_WINDOW_RESTORE"
)

type productWindowState struct {
	path        string
	defaultOpen bool
	open        bool
	mu          sync.Mutex
}

func loadProductWindowState(root, name string, defaultOpen bool) *productWindowState {
	path := filepath.Join(root, "window-"+name)
	info, err := os.Lstat(path)
	marked := err == nil && info.Mode().IsRegular() && info.Size() == 0
	return &productWindowState{path: path, defaultOpen: defaultOpen, open: defaultOpen != marked}
}

func (s *productWindowState) watch(ctx context.Context, session *customui.Session, id string, hideOnClose bool, onHidden func()) {
	session.WatchWindowVisibility(id, hideOnClose, func(open bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if ctx.Err() != nil {
			return
		}
		if err := s.save(open); err != nil {
			log.Printf("[WINDOW_STATE] Could not save %s: %v", id, err)
		}
		changed := s.open != open
		s.open = open
		if changed && !open && onHidden != nil {
			onHidden()
		}
	})
}

func (s *productWindowState) save(open bool) error {
	if open == s.defaultOpen {
		err := os.Remove(s.path)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	file, err := os.OpenFile(s.path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return file.Close()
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
