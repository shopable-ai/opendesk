package session

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type memoryStore struct {
	mu        sync.Mutex
	items     map[string][]byte
	locked    atomic.Bool
	badSave   bool
	deleteErr error
}

func (s *memoryStore) Save(key string, b []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.items == nil {
		s.items = map[string][]byte{}
	}
	if s.badSave {
		b = []byte("invalid")
	}
	s.items[key] = bytes.Clone(b)
	return nil
}
func (s *memoryStore) Load(key string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.locked.Load() {
		return nil, ErrUnavailable
	}
	b, ok := s.items[key]
	if !ok {
		return nil, ErrNotFound
	}
	return bytes.Clone(b), nil
}
func (s *memoryStore) Delete(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.deleteErr != nil {
		return s.deleteErr
	}
	delete(s.items, key)
	return nil
}

type harness struct {
	dir      string
	store    *memoryStore
	opened   chan string
	sessions chan *Credential
	backend  *httptest.Server
	hits     atomic.Int32
}

func setup(t *testing.T, handler http.HandlerFunc) *harness {
	t.Helper()
	h := &harness{dir: t.TempDir(), store: &memoryStore{}, opened: make(chan string, 32), sessions: make(chan *Credential, 32)}
	h.backend = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.RequestURI() != "/app/todo/action/config?type=exe" {
			t.Errorf("incorrect auth endpoint %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		h.hits.Add(1)
		if handler != nil {
			handler(w, r)
			return
		}
		switch r.Header.Get("Authorization") {
		case "fixture-A":
			io.WriteString(w, `{"code":1000,"data":{"userId":42,"index":7,"username":"A"}}`)
		case "fixture-B":
			io.WriteString(w, `{"code":0,"data":{"userId":19,"index":1,"username":"B"}}`)
		default:
			w.WriteHeader(401)
		}
	}))
	t.Cleanup(h.backend.Close)
	h.configure(t, h.backend.URL)
	return h
}
func (h *harness) configure(t *testing.T, backend string) {
	t.Helper()
	b, err := json.Marshal(profile{Backend: backend, Login: backend + "/#/login?ref=a%26b", WWW: backend + "/web/#!/", Dashboard: backend + "/report?outside=keep&uiLocale=old#/day?ref=a%26b&uiLocale=old"})
	check(t, err)
	check(t, os.WriteFile(filepath.Join(h.dir, "profile.json"), b, 0600))
}
func (h *harness) manager(t *testing.T) *Manager {
	t.Helper()
	m, err := Open(context.Background(), Options{StateDir: h.dir, Store: h.store, OpenURL: func(_ context.Context, u string) error { h.opened <- u; return nil }, OnSession: func(c *Credential) error { h.sessions <- c; return nil }})
	check(t, err)
	m.retryInterval = 10 * time.Millisecond
	t.Cleanup(func() {
		if err := m.Close(); err != nil {
			t.Error(err)
		}
	})
	return m
}
func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
func receive[T any](t *testing.T, c <-chan T) T {
	t.Helper()
	select {
	case x := <-c:
		return x
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for event")
		var zero T
		return zero
	}
}
func empty[T any](t *testing.T, c <-chan T) {
	t.Helper()
	select {
	case <-c:
		t.Fatal("unexpected event")
	default:
	}
}
func callback(t *testing.T, page string) *url.URL {
	t.Helper()
	u, err := url.Parse(page)
	check(t, err)
	raw := u.Query().Get("callback")
	if raw == "" {
		_, query, _ := strings.Cut(u.EscapedFragment(), "?")
		v, err := url.ParseQuery(query)
		check(t, err)
		if v.Get("from") != "exe" || len(v.Get("ukeyPC")) != 19 || v.Get("ref") != "a&b" {
			t.Fatal("login hints or route changed")
		}
		raw = v.Get("callback")
	}
	cb, err := url.Parse(raw)
	check(t, err)
	if cb.Scheme != "http" || cb.Hostname() != "127.0.0.1" || cb.Path != "/login" || len(cb.Query().Get("state")) != 43 {
		t.Fatal("invalid loopback callback")
	}
	return cb
}
func withToken(cb *url.URL, token string) string {
	u := *cb
	q := u.Query()
	q.Set("token", token)
	u.RawQuery = q.Encode()
	return u.String()
}
func doCode(t *testing.T, raw, origin string) int {
	t.Helper()
	req, err := http.NewRequest("GET", raw, nil)
	check(t, err)
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	resp, err := http.DefaultClient.Do(req)
	check(t, err)
	defer resp.Body.Close()
	_, err = io.Copy(io.Discard, resp.Body)
	check(t, err)
	return resp.StatusCode
}
func (h *harness) login(t *testing.T, cb *url.URL, token string) *Credential {
	t.Helper()
	if code := doCode(t, withToken(cb, token), h.backend.URL); code != 200 {
		t.Fatalf("callback status %d", code)
	}
	c := receive(t, h.sessions)
	if c == nil || c.Token != token || c.Generation == 0 {
		t.Fatal("missing authenticated session")
	}
	return c
}

func TestLoginQuitRestoreLogoutAndGeneration(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	cb := callback(t, receive(t, h.opened))
	check(t, m.Action("login"))
	check(t, m.Start())
	empty(t, h.opened)
	if s := m.Status(); !s.Pending || s.Authenticated || s.MessageKey != "login.waiting" {
		t.Fatalf("first login status %+v", s)
	}
	c := h.login(t, cb, "fixture-A")
	if c.Account != 42 || c.Index != 7 || c.Backend != h.backend.URL || m.Backend() != c.Backend {
		t.Fatal("session identity did not match config service")
	}
	status := m.Status()
	if !status.Authenticated || status.Username != "A" || status.Pending {
		t.Fatalf("authenticated status %+v", status)
	}
	receive(t, m.Changes())
	files, err := os.ReadDir(filepath.Join(h.dir, "session"))
	check(t, err)
	for _, file := range files {
		data, err := os.ReadFile(filepath.Join(h.dir, "session", file.Name()))
		check(t, err)
		if bytes.Contains(data, []byte(c.Token)) || bytes.Contains(data, []byte(cb.Query().Get("state"))) {
			t.Fatal("private file still contains token or consumed state")
		}
	}
	check(t, m.Close())
	if receive(t, h.sessions) != nil {
		t.Fatal("quit did not disconnect core")
	}
	m = h.manager(t)
	check(t, m.Start())
	restored := receive(t, h.sessions)
	if restored.Account != 42 || restored.Generation == c.Generation || h.hits.Load() != 1 {
		t.Fatal("offline restore did not install a fresh instance")
	}
	empty(t, h.opened)
	check(t, m.Action("logout"))
	if receive(t, h.sessions) != nil || m.Status().Authenticated {
		t.Fatal("logout did not disconnect")
	}
	empty(t, h.opened)
	if _, err = h.store.Load(m.key); !errors.Is(err, ErrNotFound) {
		t.Fatal("credential not deleted")
	}
	check(t, m.Close())
	m = h.manager(t)
	check(t, m.Start())
	if s := m.Status(); s.Authenticated || s.Restoring || s.Pending || h.hits.Load() != 1 {
		t.Fatalf("manual logout did not survive restart: %+v", s)
	}
	empty(t, h.opened)
	empty(t, h.sessions)
	check(t, m.Action("login"))
	next := callback(t, receive(t, h.opened))
	if next.Query().Get("state") == cb.Query().Get("state") {
		t.Fatal("state reused")
	}
	current := h.login(t, next, "fixture-A")
	check(t, m.Invalidate(restored.Generation))
	if m.Status().Generation != current.Generation {
		t.Fatal("stale 401 invalidated same-token relogin")
	}
	check(t, m.Close())
	receive(t, h.sessions)
	m = h.manager(t)
	check(t, m.Start())
	current = receive(t, h.sessions)
	if current == nil || current.Account != c.Account || current.Token != "fixture-A" || h.hits.Load() != 2 {
		t.Fatal("explicit relogin did not restore after restart")
	}
	empty(t, h.opened)
	check(t, m.Invalidate(current.Generation))
	if receive(t, h.sessions) != nil || m.Status().Authenticated {
		t.Fatal("current generation stayed logged in")
	}
	check(t, m.Close())
	m = h.manager(t)
	check(t, m.Start())
	callback(t, receive(t, h.opened))
	empty(t, h.sessions)
}

func TestUnavailableCredentialRestoresWithoutBrowser(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	h.login(t, callback(t, receive(t, h.opened)), "fixture-A")
	check(t, m.Close())
	receive(t, h.sessions)
	h.store.locked.Store(true)
	m = h.manager(t)
	check(t, m.Start())
	if !m.Status().Restoring || m.Status().Authenticated {
		t.Fatal("missing recovery status")
	}
	empty(t, h.opened)
	h.store.locked.Store(false)
	c := receive(t, h.sessions)
	if c.Account != 42 || m.Status().Restoring || h.hits.Load() != 1 {
		t.Fatal("credential recovery failed")
	}
	empty(t, h.opened)
}

func TestValidPendingTransactionRestartsListener(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	cb := callback(t, receive(t, h.opened))
	data, err := os.ReadFile(m.path)
	check(t, err)
	check(t, m.Close()) // Restore the last state from a crash before clean quit.
	check(t, os.WriteFile(m.path, data, 0600))
	m = h.manager(t)
	check(t, m.Start())
	empty(t, h.opened)
	check(t, m.Action("login"))
	empty(t, h.opened)
	if !m.Status().Pending {
		t.Fatal("pending transaction lost")
	}
	h.login(t, cb, "fixture-B")
}

func TestWebActionsPreserveHashAndPreferences(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	receive(t, h.opened)
	check(t, m.Action("languageChinese"))
	for id, path := range map[string]string{"dash": "/day", "growth": "!/common/pay", "money": "!/todo/task"} {
		check(t, m.Action(id))
		u, err := url.Parse(receive(t, h.opened))
		check(t, err)
		r, q, _ := strings.Cut(u.EscapedFragment(), "?")
		v, err := url.ParseQuery(q)
		check(t, err)
		if r != path || v.Get("uiLocale") != "zh-CN" || v.Get("uiLocaleSource") != "native" || u.Query().Has("uiLocale") {
			t.Fatalf("incorrect %s route %s", id, u)
		}
		if id == "dash" && (v.Get("ref") != "a&b" || u.Query().Get("outside") != "keep") {
			t.Fatal("unrelated query changed")
		}
	}
	check(t, m.Close())
	m = h.manager(t)
	check(t, m.Start())
	receive(t, h.opened)
	if m.Status().LanguageMode != "manual" || m.Status().Locale != "zh-CN" {
		t.Fatal("language not persisted")
	}
	check(t, m.Action("languageEnglish"))
	if m.Status().Locale != "en" {
		t.Fatal("English action failed")
	}
	check(t, m.Action("languageSystem"))
	check(t, m.Action("languageReload"))
	if m.Status().LanguageMode != "system" {
		t.Fatal("system mode not restored")
	}
	raw, err := localizedWebpageURL("https://example.invalid/report?keep=1#anchor", "en")
	check(t, err)
	u, _ := url.Parse(raw)
	if u.Query().Get("uiLocale") != "en" || u.Fragment != "anchor" || u.Query().Get("keep") != "1" {
		t.Fatal("plain route/anchor changed")
	}
}

func TestAuthRejectsBadStateOriginProviderAndReplay(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	cb := callback(t, receive(t, h.opened))
	raw := withToken(cb, "fixture-A")
	bogus := *cb
	bogus.RawQuery = "state=wrong"
	for _, tc := range []struct {
		url, origin string
		code        int
	}{{raw + "&token=fixture-B", "", 400}, {raw + "&state=duplicate", "", 400}, {withToken(&bogus, "fixture-A"), "", 401}, {raw, "https://wrong.invalid", 403}} {
		if code := doCode(t, tc.url, tc.origin); code != tc.code {
			t.Fatalf("unexpected status %d", code)
		}
	}
	req, err := http.NewRequest("OPTIONS", cb.String(), nil)
	check(t, err)
	req.Header.Set("Origin", h.backend.URL)
	req.Header.Set("Access-Control-Request-Method", "GET")
	req.Header.Set("Access-Control-Request-Private-Network", "true")
	resp, err := http.DefaultClient.Do(req)
	check(t, err)
	resp.Body.Close()
	if resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != h.backend.URL || resp.Header.Get("Access-Control-Allow-Private-Network") != "true" {
		t.Fatal("configured browser preflight failed")
	}
	if h.hits.Load() != 0 {
		t.Fatal("invalid callback reached config endpoint")
	}
	if doCode(t, withToken(cb, "fixture-unknown"), "") != 500 || doCode(t, raw, "") != 401 || h.hits.Load() != 1 {
		t.Fatal("used state was reused")
	}
	empty(t, h.sessions)
	check(t, m.Action("login"))
	cb = callback(t, receive(t, h.opened))
	h.store.badSave = true
	if doCode(t, withToken(cb, "fixture-A"), "") != 500 || m.Status().Authenticated {
		t.Fatal("unverified storage enabled tracking")
	}
	empty(t, h.sessions)
}

func TestLateCallbackAfterLogoutCannotReplaceNewAccount(t *testing.T) {
	arrived, release := make(chan struct{}), make(chan struct{})
	h := setup(t, func(w http.ResponseWriter, r *http.Request) {
		id := 19
		if r.Header.Get("Authorization") == "fixture-A" {
			close(arrived)
			<-release
			id = 42
		}
		fmt.Fprintf(w, `{"code":1000,"data":{"userId":%d,"index":2}}`, id)
	})
	var once sync.Once
	unblock := func() { once.Do(func() { close(release) }) }
	defer unblock()
	m := h.manager(t)
	check(t, m.Start())
	a := callback(t, receive(t, h.opened))
	done := make(chan int, 1)
	go func() {
		resp, err := http.Get(withToken(a, "fixture-A"))
		if err != nil {
			done <- 0
			return
		}
		resp.Body.Close()
		done <- resp.StatusCode
	}()
	receive(t, arrived)
	check(t, m.Action("logout"))
	check(t, m.Action("login"))
	b := h.login(t, callback(t, receive(t, h.opened)), "fixture-B")
	unblock()
	if receive(t, done) != 401 || b.Account != 19 || m.Status().Generation != b.Generation {
		t.Fatal("late callback replaced new login")
	}
	empty(t, h.sessions)
}

func TestBackendAndProfileDoNotRestoreAnotherLogin(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	h.login(t, callback(t, receive(t, h.opened)), "fixture-A")
	check(t, m.Close())
	receive(t, h.sessions)
	originDir := h.dir
	y := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("old credential sent to other backend") }))
	defer y.Close()
	h.configure(t, y.URL)
	m = h.manager(t)
	check(t, m.Start())
	receive(t, h.opened)
	empty(t, h.sessions)
	check(t, m.Close())
	h.dir = t.TempDir()
	h.configure(t, h.backend.URL)
	m = h.manager(t)
	check(t, m.Start())
	receive(t, h.opened)
	empty(t, h.sessions)
	check(t, m.Close())
	h.dir = originDir
	h.configure(t, h.backend.URL)
	m = h.manager(t)
	check(t, m.Start())
	if receive(t, h.sessions).Account != 42 {
		t.Fatal("original partition lost")
	}
	empty(t, h.opened)
	check(t, m.Action("logout"))
	receive(t, h.sessions)
	check(t, m.Close())
	h.configure(t, y.URL)
	m = h.manager(t)
	check(t, m.Start())
	receive(t, h.opened)
	empty(t, h.sessions)
	check(t, m.Close())
	h.configure(t, h.backend.URL)
	m = h.manager(t)
	check(t, m.Start())
	if s := m.Status(); s.Authenticated || s.Restoring || s.Pending {
		t.Fatalf("original backend lost its logout intent: %+v", s)
	}
	empty(t, h.opened)
	empty(t, h.sessions)
}

func TestInvalidAuthenticationEnvelopesAndRedirect(t *testing.T) {
	var leaks atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { leaks.Add(1) }))
	defer other.Close()
	for i, bad := range []string{`{}`, `{"code":1000,"data":{"userId":0}}`, `{"code":401,"data":{"userId":42}}`, `{"code":0,"data":{"userId":42,"index":1000}}`, `{"code":0,"data":{"userId":42}}garbage`, strings.Repeat("x", (1<<20)+1), "redirect"} {
		t.Run(strconv.Itoa(i), func(t *testing.T) {
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if bad == "redirect" {
					http.Redirect(w, r, other.URL, 307)
					return
				}
				io.WriteString(w, bad)
			}))
			defer s.Close()
			_, err := authenticate(context.Background(), s.URL, "fixture-A")
			if err == nil || strings.Contains(err.Error(), "fixture-A") {
				t.Fatal("invalid ack accepted or token exposed")
			}
		})
	}
	if leaks.Load() != 0 {
		t.Fatal("followed redirect")
	}
}

func TestLogoutTombstoneSurvivesCredentialDeleteFailure(t *testing.T) {
	h := setup(t, nil)
	m := h.manager(t)
	check(t, m.Start())
	h.login(t, callback(t, receive(t, h.opened)), "fixture-A")
	h.store.deleteErr = ErrUnavailable
	if m.Action("logout") == nil || m.Status().Authenticated {
		t.Fatal("failed cleanup must stop core and report error")
	}
	receive(t, h.sessions)
	check(t, m.Close())
	m = h.manager(t)
	check(t, m.Start())
	if s := m.Status(); s.Authenticated || s.Restoring || s.Pending {
		t.Fatalf("failed credential deletion revived login: %+v", s)
	}
	empty(t, h.opened)
	empty(t, h.sessions)
}
