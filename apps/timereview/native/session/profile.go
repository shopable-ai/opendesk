// Package session owns the TimeReview browser login and its private profile.
// The caller owns the single-instance lease on StateDir for the manager lifetime.
package session

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

type profile struct {
	Backend   string `json:"ActionBase"`
	Login     string `json:"ActionBase_LOGIN"`
	WWW       string `json:"ActionBaseWWW"`
	Dashboard string `json:"ActionDashboard"`
}

func loadProfile(dir string) (profile, error) {
	var p profile
	data, err := os.ReadFile(filepath.Join(dir, "profile.json"))
	switch {
	case errors.Is(err, os.ErrNotExist):
		p = profile{Backend: "https://api.todo6.com", Login: "https://todo6.com/login", WWW: "https://todo6.com/", Dashboard: "https://todo6.com/todo/time-review"}
	case err != nil:
		return p, err
	default:
		if err = json.Unmarshal(data, &p); err != nil {
			return p, errors.New("invalid TimeReview profile.json")
		}
	}
	for _, field := range []*string{&p.Backend, &p.Login, &p.WWW, &p.Dashboard} {
		u, err := url.Parse(*field)
		if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || strings.HasSuffix(u.Host, ":") {
			return p, errors.New("invalid TimeReview profile URL")
		}
		if _, err = url.ParseQuery(u.RawQuery); err != nil {
			return p, errors.New("invalid TimeReview URL query")
		}
		if u.Scheme == "http" && !isLoopback(u.Hostname()) {
			u.Scheme = "https"
		}
		if field == &p.Backend && (u.ForceQuery || u.RawQuery != "" || u.Fragment != "") {
			return p, errors.New("API base cannot include query or fragment")
		}
		*field = u.String()
	}
	p.Backend = strings.TrimRight(p.Backend, "/")
	return p, nil
}

func isLoopback(host string) bool {
	return strings.EqualFold(host, "localhost") || net.ParseIP(host).IsLoopback()
}

type transaction struct {
	State   string    `json:"state"`
	Port    int       `json:"port"`
	Created time.Time `json:"createdAt"`
	Login   string    `json:"loginPage"`
}

func (t *transaction) valid(login string, now time.Time) bool {
	if t == nil || len(t.State) != 43 || t.Login != login || t.Port < 1 || t.Port > 65535 {
		return false
	}
	age := now.Sub(t.Created)
	return age >= -time.Minute && age < 10*time.Minute
}

type localState struct {
	HasCredential       bool         `json:"hasCredential,omitempty"`
	AlternateCredential bool         `json:"alternateCredential,omitempty"`
	ManuallySignedOut   bool         `json:"manuallySignedOut,omitempty"`
	Device              string       `json:"ukeyPC,omitempty"`
	Language            string       `json:"language,omitempty"` // Empty follows system.
	Pending             *transaction `json:"pending,omitempty"`
}

// Two bounded secure-store slots preserve the previous confirmed account
// until the replacement record and its metadata commit have both succeeded.
func (m *Manager) credentialKey(alternate bool) string {
	if !alternate {
		return m.key
	}
	digest := sha256.Sum256([]byte(m.key + "/alternate"))
	return fmt.Sprintf("session-%x", digest)
}

func privatePaths(root, backend string) (dir, key string, err error) {
	if !filepath.IsAbs(root) {
		return "", "", errors.New("TimeReview StateDir must be an absolute profile directory")
	}
	dir = filepath.Join(root, "session")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return
	}
	if dir, err = filepath.EvalSymlinks(dir); err != nil {
		return
	}
	sum := sha256.Sum256([]byte(dir + "\x00" + backend))
	return dir, fmt.Sprintf("session-%x", sum), nil
}

func readState(path string) (localState, error) {
	data, err := os.ReadFile(path)
	var state localState
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	if json.Unmarshal(data, &state) != nil || (state.Language != "" && state.Language != "zh-CN" && state.Language != "en") {
		return state, errors.New("invalid private TimeReview session state")
	}
	return state, nil
}

func writePrivate(path string, data []byte) error {
	dir := filepath.Dir(path)
	f, err := os.CreateTemp(dir, ".session-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := os.Rename(f.Name(), path); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		return nil
	}
	parent, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer parent.Close()
	return parent.Sync()
}
