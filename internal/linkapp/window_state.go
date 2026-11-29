package linkapp

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"opendesk/internal/processlock"
)

// WindowRestoreEntries selects only installed releases whose main window was
// opened successfully. Installing or replacing a release cannot opt it in.
func (s *Store) WindowRestoreEntries(ctx context.Context) ([]Entry, error) {
	var restore []Entry
	err := s.withEntries(ctx, func(entries []Entry) error {
		for _, entry := range entries {
			if s.windowOpen(entry.Current.Key) {
				restore = append(restore, entry)
			}
		}
		return nil
	})
	return restore, err
}

func (s *Store) windowOpen(key string) bool {
	info, err := os.Lstat(filepath.Join(s.root, "window-open-"+key))
	return err == nil && info.Mode().IsRegular() && info.Size() == 0
}

type WindowSession struct {
	store *Store
	entry Entry
	lease *processlock.Lease
	path  string
}

// BeginWindowSession validates the app path against this store and prevents a
// restore from running another copy of an already live linked app. Explicit
// launches still follow that app's own singleInstance policy.
func (s *Store) BeginWindowSession(ctx context.Context, appID, packageRoot string, restore bool) (*WindowSession, error) {
	var session *WindowSession
	err := s.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, appID)
		if i < 0 || s.releasePath(entries[i].Current) != packageRoot {
			return ErrChanged
		}
		entry := entries[i]
		if restore && !s.windowOpen(entry.Current.Key) {
			return nil
		}
		prefix := "window-run-" + entry.Current.Key + "-"
		files, err := os.ReadDir(s.root)
		if err != nil {
			return err
		}
		for _, file := range files {
			if !strings.HasPrefix(file.Name(), prefix) || !file.Type().IsRegular() {
				continue
			}
			path := filepath.Join(s.root, file.Name())
			lease, acquired, err := processlock.TryAcquire(path)
			if err != nil {
				return err
			}
			if acquired {
				_ = lease.Close()
				_ = os.Remove(path) // A previous process exited before removing its marker.
			} else if restore {
				return nil
			}
		}
		file, err := os.CreateTemp(s.root, prefix)
		if err != nil {
			return err
		}
		path := file.Name()
		_ = file.Close()
		lease, acquired, err := processlock.TryAcquire(path)
		if err != nil || !acquired {
			_ = os.Remove(path)
			return errors.Join(err, errors.New("could not register linked app window session"))
		}
		session = &WindowSession{store: s, entry: entry, lease: lease, path: path}
		return nil
	})
	return session, err
}

func (w *WindowSession) SetOpen(ctx context.Context, open bool) error {
	return w.store.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, w.entry.ID)
		if i < 0 || entries[i].Current != w.entry.Current {
			return nil
		}
		key := w.entry.Current.Key
		if w.store.windowOpen(key) == open {
			return nil
		}
		name := "window-open-" + key
		if open {
			return w.store.replaceStoreFile(name, ".window-open-", nil)
		}
		err := os.Remove(filepath.Join(w.store.root, name))
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	})
}

func (w *WindowSession) Close(ctx context.Context) {
	defer w.lease.Close()
	_ = w.store.withEntries(ctx, func([]Entry) error {
		_ = w.lease.Close()
		return os.Remove(w.path)
	})
}
