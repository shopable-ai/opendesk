package session

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestFailedBrowserCanRetryAndExpiredTransactionIsReplaced(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	m.opt.OpenURL = func(context.Context, string) error { return errors.New("sensitive URL") }
	check(t, m.Start())
	err := m.Action("login")
	if err == nil || strings.Contains(err.Error(), "sensitive") || m.Status().Pending || m.Status().MessageKey != "login.openFailed" {
		t.Fatal("launch failure was not recoverable or redacted")
	}
	m.opt.OpenURL = func(_ context.Context, page string) error { h.opened <- page; return nil }
	check(t, m.Action("login"))
	cb := callback(t, receive(t, h.opened))
	disk, err := readState(m.path)
	check(t, err)
	disk.Pending.Created = time.Now().Add(-11 * time.Minute)
	check(t, m.Close())
	b, err := json.Marshal(disk)
	check(t, err)
	check(t, os.WriteFile(m.path, b, 0600))
	m = h.manager(t)
	check(t, m.Start())
	next := callback(t, receive(t, h.opened))
	if next.Query().Get("state") == cb.Query().Get("state") {
		t.Fatal("expired transaction reused")
	}
	bad := *next
	bad.RawQuery = cb.RawQuery
	if doCode(t, withToken(&bad, "fixture-A"), "") != 401 || h.hits.Load() != 0 {
		t.Fatal("expired callback reached authentication service")
	}
}

func TestLogoutClearsPendingLoginAcrossRestart(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	old := callback(t, receive(t, h.opened))
	check(t, m.Action("logout"))
	disk, err := readState(m.path)
	check(t, err)
	if disk.Pending != nil {
		t.Fatal("logout left the pending transaction on disk")
	}
	check(t, m.Close())

	m = h.manager(t)
	check(t, m.Start())
	empty(t, h.opened)
	check(t, m.Action("login"))
	explicit := callback(t, receive(t, h.opened))
	old.Host = explicit.Host
	if doCode(t, withToken(old, "fixture-A"), "") != http.StatusUnauthorized || h.hits.Load() != 0 {
		t.Fatal("old callback reached the authentication service")
	}
	if doCode(t, withToken(explicit, "fixture-unknown"), "") != http.StatusInternalServerError || h.hits.Load() != 1 {
		t.Fatal("explicit callback did not reach the authentication service")
	}
	check(t, m.Close())

	m = h.manager(t)
	check(t, m.Start())
	if s := m.Status(); s.Authenticated || s.Restoring || s.Pending {
		t.Fatalf("failed explicit login cleared logout intent: %+v", s)
	}
	empty(t, h.opened)
	empty(t, h.sessions)
}

func TestExplicitLoginCancelsBackgroundRestore(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	h.login(t, callback(t, receive(t, h.opened)), "fixture-A")
	check(t, m.Close())
	receive(t, h.sessions)
	h.store.locked.Store(true)
	m = h.manager(t)
	check(t, m.Start())
	if !m.Status().Restoring {
		t.Fatal("missing pending recovery")
	}
	check(t, m.Action("login"))
	cb := callback(t, receive(t, h.opened))
	h.store.locked.Store(false)
	if m.Status().Restoring || !m.Status().Pending {
		t.Fatal("manual login did not take ownership")
	}
	c := h.login(t, cb, "fixture-B")
	if c.Account != 19 {
		t.Fatal("old session won over manual login")
	}
	empty(t, h.sessions)
	if _, err := h.store.Load(m.key); !errors.Is(err, ErrNotFound) {
		t.Fatal("successful replacement left the old credential")
	}
	check(t, m.Close())
	receive(t, h.sessions)
	m = h.manager(t)
	check(t, m.Start())
	if restored := receive(t, h.sessions); restored.Account != 19 || restored.Token != "fixture-B" {
		t.Fatal("replacement account did not survive restart")
	}
	empty(t, h.opened)
}

func TestQuitCancelsInFlightServerAuthentication(t *testing.T) {
	entered, exited := make(chan struct{}), make(chan struct{})
	h := setup(t, func(w http.ResponseWriter, r *http.Request) { close(entered); <-r.Context().Done(); close(exited) })
	m := h.manager(t)
	check(t, m.Start())
	a := callback(t, receive(t, h.opened))
	done := make(chan struct{})
	go func() {
		defer close(done)
		if resp, err := http.Get(withToken(a, "fixture-A")); err == nil {
			resp.Body.Close()
		}
	}()
	receive(t, entered)
	check(t, m.Close())
	receive(t, exited)
	receive(t, done)
	empty(t, h.sessions)
	if _, err := h.store.Load(m.key); !errors.Is(err, ErrNotFound) {
		t.Fatal("quit committed an unfinished authentication")
	}
}

func TestFailedReplacementReadbackRestoresOriginalAccount(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	h.login(t, callback(t, receive(t, h.opened)), "fixture-A")
	check(t, m.Close())
	receive(t, h.sessions)
	h.store.locked.Store(true)
	m = h.manager(t)
	check(t, m.Start())
	check(t, m.Action("login"))
	cb := callback(t, receive(t, h.opened))
	h.store.locked.Store(false)
	h.store.badSave = true
	if doCode(t, withToken(cb, "fixture-B"), h.backend.URL) != 500 || m.Status().Authenticated {
		t.Fatal("failed replacement was published")
	}
	empty(t, h.sessions)
	check(t, m.Close())
	h.store.badSave = false
	m = h.manager(t)
	check(t, m.Start())
	if restored := receive(t, h.sessions); restored.Account != 42 || restored.Token != "fixture-A" {
		t.Fatal("failed readback replaced the durable original account")
	}
	empty(t, h.opened)
}

func TestPrivateProfileRequiresExplicitCompleteURLs(t *testing.T) {
	p := t.TempDir()
	for _, bad := range []string{`{}`, `{"ActionBase":"https://example.invalid"}`, `{"ActionBase":"https://user:pass@example.invalid","ActionBase_LOGIN":"https://example.invalid","ActionBaseWWW":"https://example.invalid","ActionDashboard":"https://example.invalid"}`} {
		check(t, os.WriteFile(filepath.Join(p, "profile.json"), []byte(bad), 0600))
		if _, err := Open(context.Background(), Options{StateDir: p, Store: &memoryStore{}}); err == nil {
			t.Fatal("accepted invalid profile")
		}
	}
	if _, err := Open(context.Background(), Options{StateDir: "."}); err == nil {
		t.Fatal("relative profile allowed")
	}
}
