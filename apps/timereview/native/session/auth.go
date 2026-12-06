package session

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Only the secure store sees the complete record. Account and index are paired
// with the token in a single atomic provider operation.
type savedLogin struct {
	Backend  string `json:"backend"`
	Token    string `json:"token"`
	Account  int64  `json:"userId"`
	Index    int    `json:"index"`
	Username string `json:"username,omitempty"`
}

func validToken(s string) bool {
	return len(s) > 0 && len(s) <= 16<<10 && !strings.ContainsFunc(s, func(r rune) bool { return r <= 32 || r >= 127 })
}
func (s savedLogin) valid(backend string) bool {
	return s.Backend == backend && s.Account > 0 && s.Index >= 0 && s.Index <= 999 && validToken(s.Token)
}

func (m *Manager) activate(s savedLogin) error {
	if err := m.ctx.Err(); err != nil {
		return err
	}
	id := generation.Add(1)
	c := Credential{Backend: s.Backend, Token: s.Token, Account: s.Account, Index: s.Index, Generation: id}
	if err := m.opt.OnSession(&c); err != nil {
		m.status.MessageKey = "login.failed"
		return errors.New("TimeReview core rejected session")
	}
	m.status.Authenticated = true
	m.status.Restoring = false
	m.status.Generation = id
	m.status.Username = s.Username
	m.status.MessageKey = ""
	m.notify()
	return nil
}
func (m *Manager) restore() error {
	if m.ctx.Err() != nil {
		return m.ctx.Err()
	}
	data, err := m.opt.Store.Load(m.credentialKey(m.state.AlternateCredential))
	if errors.Is(err, ErrNotFound) {
		next := m.state
		next.HasCredential = false
		if err = m.persist(next); err != nil {
			return err
		}
		m.status.Restoring = false
		m.status.MessageKey = ""
		m.notify()
		return nil
	}
	var saved savedLogin
	if err != nil || json.Unmarshal(data, &saved) != nil || !saved.valid(m.profile.Backend) {
		changed := !m.status.Restoring
		m.status.Restoring = true
		m.status.MessageKey = "login.restoring"
		if changed {
			m.notify()
		}
		return nil
	}
	if err = m.activate(saved); err != nil {
		// Keep the tray and the saved credential available for a later retry.
		// The core has not accepted this session, so status stays signed out.
		m.status.Restoring = true
		m.notify()
	}
	return nil
}

func authenticate(ctx context.Context, backend, token string) (savedLogin, error) {
	s := savedLogin{Backend: backend, Token: token}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, backend+"/app/todo/action/config?type=exe", nil)
	if err != nil {
		return s, errors.New("invalid authentication endpoint")
	}
	req.Header.Set("Authorization", token)
	client := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return s, errors.New("TimeReview authentication service unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return s, errors.New("TimeReview authentication rejected")
	}
	const limit = 1 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(body) > limit {
		return s, errors.New("invalid authentication response")
	}
	var result struct {
		Code *int `json:"code"`
		Data *struct {
			Account  int64  `json:"userId"`
			Index    int    `json:"index"`
			Username string `json:"username"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &result) != nil || result.Code == nil || (*result.Code != 0 && *result.Code != 1000) || result.Data == nil {
		return s, errors.New("invalid authentication acknowledgement")
	}
	s.Account = result.Data.Account
	s.Index = result.Data.Index
	s.Username = result.Data.Username
	if !s.valid(backend) {
		return s, errors.New("invalid authenticated account")
	}
	return s, nil
}

func origin(raw string) string {
	u, _ := url.Parse(raw)
	host := strings.ToLower(u.Hostname())
	port := u.Port()
	if (u.Scheme == "https" && port == "443") || (u.Scheme == "http" && port == "80") {
		port = ""
	}
	if port != "" {
		host = net.JoinHostPort(host, port)
	} else if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	return u.Scheme + "://" + host
}
func (m *Manager) handleCallback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Add("Vary", "Origin")
	if r.URL.Path != "/login" || r.Host != net.JoinHostPort("127.0.0.1", strconv.Itoa(m.port)) {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodOptions {
		w.Header().Set("Allow", "GET, OPTIONS")
		http.Error(w, "Method not allowed", 405)
		return
	}
	origins := r.Header.Values("Origin")
	expected := origin(m.profile.Login)
	if len(origins) > 0 || r.Method == http.MethodOptions {
		if len(origins) != 1 || origins[0] != expected {
			http.Error(w, "Origin not allowed", 403)
			return
		}
		w.Header().Set("Access-Control-Allow-Origin", expected)
	}
	if r.Method == http.MethodOptions {
		if r.Header.Get("Access-Control-Request-Method") != "GET" || r.Header.Get("Access-Control-Request-Headers") != "" {
			http.Error(w, "Unsupported preflight", 403)
			return
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET")
		if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
			w.Header().Set("Access-Control-Allow-Private-Network", "true")
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(q["state"]) != 1 || len(q["token"]) != 1 || !validToken(q.Get("token")) {
		http.Error(w, "Malformed login callback", 400)
		return
	}
	status := m.complete(r.Context(), q.Get("state"), q.Get("token"))
	if status != http.StatusOK {
		http.Error(w, http.StatusText(status), status)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "message": "login in"})
}

func (m *Manager) complete(ctx context.Context, state, token string) int {
	m.mu.Lock()
	t := m.state.Pending
	if m.ctx.Err() != nil || !t.valid(m.profile.Login, time.Now()) || t.Port != m.port || subtle.ConstantTimeCompare([]byte(t.State), []byte(state)) != 1 {
		m.mu.Unlock()
		return http.StatusUnauthorized
	}
	// Consume on disk before sending the candidate token to the configured API.
	next := m.state
	next.Pending = nil
	if err := m.persist(next); err != nil {
		m.mu.Unlock()
		return http.StatusInternalServerError
	}
	epoch := m.epoch
	m.verifying = true
	m.status.Restoring = false
	m.status.Pending = true
	m.notify()
	m.mu.Unlock()
	login, err := authenticate(ctx, m.profile.Backend, token)
	m.mu.Lock()
	defer m.mu.Unlock()
	if epoch != m.epoch || m.ctx.Err() != nil {
		return http.StatusUnauthorized
	}
	m.verifying = false
	m.status.Pending = false
	defer m.notify()
	if err != nil || ctx.Err() != nil {
		m.status.MessageKey = "login.failed"
		return http.StatusInternalServerError
	}
	data, err := json.Marshal(login)
	old := m.state
	next = old
	next.HasCredential = true
	next.AlternateCredential = old.HasCredential && !old.AlternateCredential
	next.ManuallySignedOut = false
	key := m.credentialKey(next.AlternateCredential)
	store := m.opt.Store
	if interactive, ok := store.(interface{ ForUserLogin() Store }); ok {
		store = interactive.ForUserLogin()
	}
	if err == nil {
		err = store.Save(key, data)
	}
	if err == nil {
		var readback []byte
		readback, err = store.Load(key)
		if err == nil && !bytes.Equal(readback, data) {
			err = errors.New("credential readback mismatch")
		}
	}
	if err != nil {
		_ = store.Delete(key)
		m.status.MessageKey = "login.failed"
		return http.StatusInternalServerError
	}
	if err = m.persist(next); err != nil {
		// The previous slot still contains its original verified record.
		// Restore its pointer before removing the candidate if rename may have run.
		if m.persist(old) == nil {
			_ = store.Delete(key)
		}
		m.status.MessageKey = "login.failed"
		return http.StatusInternalServerError
	}
	var cleanupErr error
	if old.HasCredential {
		cleanupErr = store.Delete(m.credentialKey(old.AlternateCredential))
	}
	if err = m.activate(login); err != nil {
		_ = m.disconnect()
		m.status.Restoring = true
		return http.StatusInternalServerError
	}
	if cleanupErr != nil {
		m.status.MessageKey = "common.error"
	}
	return http.StatusOK
}
