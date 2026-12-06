//go:build timereview_fixture

package session

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestFixtureStoreRestartAndProfileBoundary(t *testing.T) {
	h := setup(t, nil)
	store, err := NewFixtureStore(h.dir)
	check(t, err)
	open := func() *Manager {
		m, err := Open(context.Background(), Options{StateDir: h.dir, Store: store, OpenURL: func(_ context.Context, page string) error { h.opened <- page; return nil }, OnSession: func(c *Credential) error { h.sessions <- c; return nil }})
		check(t, err)
		t.Cleanup(func() { check(t, m.Close()) })
		check(t, m.Start())
		return m
	}
	m := open()
	h.login(t, callback(t, receive(t, h.opened)), "fixture-A")
	key := m.key
	check(t, m.Close())
	receive(t, h.sessions)
	files, err := os.ReadDir(filepath.Join(h.dir, "session", "fixture-credentials"))
	check(t, err)
	if len(files) != 1 {
		t.Fatal("unexpected credential count")
	}
	store, err = NewFixtureStore(h.dir)
	check(t, err)
	m = open()
	if receive(t, h.sessions).Account != 42 || h.hits.Load() != 1 {
		t.Fatal("fixture restart did not restore offline")
	}
	empty(t, h.opened)
	check(t, m.Action("logout"))
	receive(t, h.sessions)
	if _, err = store.Load(key); !errors.Is(err, ErrNotFound) {
		t.Fatal("fixture logout left credential")
	}
	check(t, m.Close())
	for _, key := range []string{".", "..", "../login", "/tmp/login"} {
		if store.Save(key, []byte("fixture")) == nil {
			t.Fatal("invalid fixture key accepted")
		}
	}
	for _, base := range []string{"https://example.invalid", ""} {
		if base == "" {
			check(t, os.Remove(filepath.Join(h.dir, "profile.json")))
		} else {
			h.configure(t, base)
		}
		if _, err = Open(context.Background(), Options{StateDir: h.dir, Store: store}); err == nil {
			t.Fatal("fixture allowed external endpoints")
		}
	}
	other := t.TempDir()
	h.dir = other
	h.configure(t, h.backend.URL)
	if _, err = Open(context.Background(), Options{StateDir: other, Store: store}); err == nil {
		t.Fatal("fixture allowed another profile")
	}
}
