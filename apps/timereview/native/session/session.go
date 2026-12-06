package session

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"opendesk/apps/timereview/native/session/internal/locale"
)

type Options struct {
	StateDir string
	// OnSession applies the new credential to the core, or disconnects it for nil.
	// Calls are serialized. It must not call the manager or wait for its callbacks.
	OnSession func(*Credential) error
	Store     Store
	// OpenURL defaults to the system browser. Errors returned to callers are redacted.
	OpenURL func(context.Context, string) error
}

// Credential is for the Go core only. Never put Token in status, IPC or logs.
type Credential struct {
	Backend    string
	Account    int64
	Index      int
	Token      string `json:"-"`
	Generation uint64
}

type Status struct {
	Authenticated bool   `json:"authenticated"`
	Restoring     bool   `json:"restoring"`
	Pending       bool   `json:"pending"`
	Username      string `json:"username,omitempty"`
	LanguageMode  string `json:"languageMode"`
	Locale        string `json:"locale"`
	MessageKey    string `json:"messageKey,omitempty"`
	Generation    uint64 `json:"generation"`
}

type Manager struct {
	ctx                context.Context
	cancel             context.CancelFunc
	opt                Options
	profile            profile
	key, path          string
	mu                 sync.Mutex
	state              localState
	status             Status
	changes            chan struct{}
	started, verifying bool
	epoch              uint64 // Also fences an in-flight authentication against login/logout/quit.
	port               int
	server             *http.Server
	wg                 sync.WaitGroup
	closeOnce          sync.Once
	closeErr           error
	retryInterval      time.Duration
}

var generation atomic.Uint64
var errLoginPageOpen = errors.New("unable to open TimeReview login page")

func Open(ctx context.Context, opt Options) (*Manager, error) {
	if !filepath.IsAbs(opt.StateDir) {
		return nil, errors.New("TimeReview StateDir must be absolute")
	}
	p, err := loadProfile(opt.StateDir)
	if err != nil {
		return nil, err
	}
	dir, key, err := privatePaths(opt.StateDir, p.Backend)
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, key+".json")
	state, err := readState(path)
	if err != nil {
		return nil, err
	}
	if opt.Store == nil {
		opt.Store, err = newPlatformStore(dir)
		if err != nil {
			return nil, err
		}
	}
	if validator, ok := opt.Store.(interface{ validateProfile(string, profile) error }); ok {
		if err = validator.validateProfile(dir, p); err != nil {
			return nil, err
		}
	}
	if opt.OpenURL == nil {
		opt.OpenURL = openBrowser
	}
	if opt.OnSession == nil {
		opt.OnSession = func(*Credential) error { return nil }
	}
	ctx, cancel := context.WithCancel(ctx)
	m := &Manager{
		ctx: ctx, cancel: cancel, opt: opt, profile: p, key: key, path: path,
		state: state, changes: make(chan struct{}, 1), retryInterval: 15 * time.Second,
	}
	m.resolveLanguage()
	return m, nil
}

// Backend returns the API base selected by the host profile, before any login.
func (m *Manager) Backend() string { return m.profile.Backend }

func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.status
}

// Changes coalesces snapshots. Read Status after a signal; use caller context to stop.
func (m *Manager) Changes() <-chan struct{} { return m.changes }
func (m *Manager) notify() {
	select {
	case m.changes <- struct{}{}:
	default:
	}
}
func (m *Manager) persist(next localState) error {
	data, err := json.Marshal(next)
	if err == nil {
		err = writePrivate(m.path, data)
	}
	if err == nil {
		m.state = next
	}
	return err
}
func (m *Manager) resolveLanguage() {
	if m.state.Language != "" {
		m.status.LanguageMode = "manual"
		m.status.Locale = m.state.Language
		return
	}
	m.status.LanguageMode = "system"
	m.status.Locale = "en"
	langs, _ := locale.SystemLanguages()
	for _, l := range langs {
		if normalized, ok := locale.NormalizeLocale(l); ok {
			m.status.Locale = normalized
			return
		}
	}
}

// Start attaches the callback server before dispatching the first browser action.
func (m *Manager) Start() error {
	m.mu.Lock()
	if err := m.ctx.Err(); err != nil {
		m.mu.Unlock()
		return err
	}
	if m.started {
		m.mu.Unlock()
		return nil
	}
	port := 0
	pending := m.state.Pending.valid(m.profile.Login, time.Now())
	if pending {
		port = m.state.Pending.Port
	} else if m.state.Pending != nil {
		next := m.state
		next.Pending = nil
		if err := m.persist(next); err != nil {
			m.mu.Unlock()
			return err
		}
	}
	ln, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		m.mu.Unlock()
		return err
	}
	m.port = ln.Addr().(*net.TCPAddr).Port
	m.server = &http.Server{
		Handler:           http.HandlerFunc(m.handleCallback),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 3 * time.Minute, // Explicit Keychain consent may take time.
		IdleTimeout:  30 * time.Second, MaxHeaderBytes: 32 << 10,
		BaseContext: func(net.Listener) context.Context { return m.ctx },
	}
	m.started = true
	m.status.Pending = pending
	if pending {
		m.status.MessageKey = "login.waiting"
	}
	m.wg.Add(2)
	go func() { defer m.wg.Done(); _ = m.server.Serve(ln) }()
	go m.maintain()
	if m.state.HasCredential && !m.state.ManuallySignedOut {
		err = m.restore()
	}
	begin := err == nil && !m.status.Authenticated && !m.status.Restoring && !pending && !m.state.ManuallySignedOut
	epoch := m.epoch
	m.notify()
	m.mu.Unlock()
	if begin {
		err = m.beginLogin(&epoch)
		// The tray remains available to retry an automatic browser launch.
		if errors.Is(err, errLoginPageOpen) {
			return nil
		}
	}
	return err
}

func (m *Manager) maintain() {
	defer m.wg.Done()
	ticker := time.NewTicker(m.retryInterval)
	defer ticker.Stop()
	for {
		select {
		case <-m.ctx.Done():
			return
		case <-ticker.C:
			m.mu.Lock()
			if m.status.Restoring {
				_ = m.restore()
			}
			if m.state.Pending != nil && !m.state.Pending.valid(m.profile.Login, time.Now()) {
				next := m.state
				next.Pending = nil
				if err := m.persist(next); err == nil {
					m.status.Pending = false
					m.status.MessageKey = "login.failed"
					m.notify()
				}
			}
			if m.status.LanguageMode == "system" {
				prev := m.status.Locale
				m.resolveLanguage()
				if prev != m.status.Locale {
					m.notify()
				}
			}
			m.mu.Unlock()
		}
	}
}

func (m *Manager) Action(id string) error {
	if id == "login" {
		return m.beginLogin(nil)
	}
	if id == "quit" {
		return m.Close()
	}
	m.mu.Lock()
	if err := m.ready(); err != nil {
		m.mu.Unlock()
		return err
	}
	var base string
	switch id {
	case "dash":
		base = m.profile.Dashboard
	case "growth":
		base = childPage(m.profile.WWW, "common/pay")
	case "money":
		base = childPage(m.profile.WWW, "todo/task")
	case "logout":
		defer m.mu.Unlock()
		return m.logout(true)
	case "languageSystem", "languageChinese", "languageEnglish", "languageReload":
		defer m.mu.Unlock()
		next := m.state
		switch id {
		case "languageSystem":
			next.Language = ""
		case "languageChinese":
			next.Language = "zh-CN"
		case "languageEnglish":
			next.Language = "en"
		}
		if next.Language != m.state.Language {
			if err := m.persist(next); err != nil {
				return err
			}
		}
		m.resolveLanguage()
		m.notify()
		return nil
	default:
		m.mu.Unlock()
		return errors.New("unknown TimeReview session action")
	}
	raw, err := localizedWebpageURL(base, m.status.Locale)
	m.mu.Unlock()
	if err != nil {
		return err
	}
	err = m.opt.OpenURL(m.ctx, raw)
	m.mu.Lock()
	defer m.mu.Unlock()
	if err != nil {
		m.status.MessageKey = "web.openFailed"
		m.notify()
		return errors.New("unable to open TimeReview webpage")
	}
	if m.status.MessageKey == "web.openFailed" {
		m.status.MessageKey = ""
		m.notify()
	}
	return nil
}
func (m *Manager) ready() error {
	if err := m.ctx.Err(); err != nil {
		return err
	}
	if !m.started {
		return errors.New("TimeReview session has not started")
	}
	return nil
}

func deviceID() (string, error) {
	const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	var b [19]byte
	for i := range b {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
		if err != nil {
			return "", err
		}
		b[i] = alphabet[n.Int64()]
	}
	return string(b[:]), nil
}
func (m *Manager) beginLogin(startEpoch *uint64) error {
	m.mu.Lock()
	if err := m.ready(); err != nil {
		m.mu.Unlock()
		return err
	}
	if (startEpoch != nil && *startEpoch != m.epoch) || m.status.Authenticated || m.verifying || m.state.Pending.valid(m.profile.Login, time.Now()) {
		m.mu.Unlock()
		return nil
	}
	next := m.state
	var err error
	if next.Device == "" {
		next.Device, err = deviceID()
		if err != nil {
			m.mu.Unlock()
			return err
		}
	}
	var nonce [32]byte
	if _, err = rand.Read(nonce[:]); err != nil {
		m.mu.Unlock()
		return err
	}
	t := transaction{Port: m.port, State: base64.RawURLEncoding.EncodeToString(nonce[:]), Login: m.profile.Login, Created: time.Now()}
	next.Pending = &t
	raw, err := loginWebpageURL(m.profile.Login, next.Device, m.status.Locale, t)
	if err == nil {
		err = m.persist(next)
	}
	if err != nil {
		m.mu.Unlock()
		return err
	}
	m.epoch++
	m.status.Restoring = false
	m.status.Pending = true
	m.status.MessageKey = "login.waiting"
	m.notify()
	m.mu.Unlock()
	if err = m.opt.OpenURL(m.ctx, raw); err != nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.state.Pending != nil && m.state.Pending.State == t.State {
			next = m.state
			next.Pending = nil
			err = m.persist(next)
			m.status.Pending = m.state.Pending != nil
			m.status.MessageKey = "login.openFailed"
			m.notify()
			return errors.Join(errLoginPageOpen, err)
		}
	}
	return nil
}

// Invalidate acts on the generation captured by the request that received a 401.
func (m *Manager) Invalidate(id uint64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.ready(); err != nil {
		return err
	}
	if id == 0 || id != m.status.Generation {
		return nil
	}
	return m.logout(false)
}
func (m *Manager) disconnect() error {
	if !m.status.Authenticated {
		return nil
	}
	m.status.Authenticated = false
	m.status.Username = ""
	m.status.Generation = 0
	if err := m.opt.OnSession(nil); err != nil {
		return errors.New("could not disconnect TimeReview core")
	}
	return nil
}
func (m *Manager) logout(manual bool) error {
	m.epoch++
	m.verifying = false
	m.status.Restoring = false
	m.status.Pending = false
	m.status.MessageKey = ""
	err := m.disconnect()
	previous := m.state
	next := previous
	next.HasCredential = false
	next.AlternateCredential = false
	next.ManuallySignedOut = manual
	next.Pending = nil
	next.Device = ""
	if writeErr := m.persist(next); writeErr != nil {
		// A failed marker replacement must revoke in-flight callbacks immediately.
		// Removing the old marker independently prevents a cold restore as well.
		m.state = next
		removeErr := os.Remove(m.path)
		if errors.Is(removeErr, os.ErrNotExist) {
			removeErr = nil
		}
		err = errors.Join(err, writeErr, removeErr)
	}
	if previous.HasCredential {
		err = errors.Join(err, m.opt.Store.Delete(m.key), m.opt.Store.Delete(m.credentialKey(true)))
	}
	if err != nil {
		m.status.MessageKey = "common.error"
	}
	m.notify()
	return err
}

// Close cancels authentication, joins server and restore work, and keeps the saved login.
func (m *Manager) Close() error {
	m.closeOnce.Do(func() {
		m.cancel()
		m.mu.Lock()
		m.epoch++
		m.verifying = false
		m.status.Restoring = false
		m.status.Pending = false
		if m.started && m.state.Pending != nil {
			next := m.state
			next.Pending = nil
			m.closeErr = m.persist(next)
		}
		m.closeErr = errors.Join(m.closeErr, m.disconnect())
		m.notify()
		server := m.server
		m.mu.Unlock()
		if server != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if err := server.Shutdown(ctx); err != nil {
				m.closeErr = errors.Join(m.closeErr, err, server.Close())
			}
		}
		m.wg.Wait()
	})
	return m.closeErr
}
