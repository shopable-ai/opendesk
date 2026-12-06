//go:build timereview_fixture

package session

import (
	"encoding/hex"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

type fixtureStore struct{ dir string }

// NewFixtureStore is available only to isolated helper builds. Its private files
// must contain synthetic credentials. Open requires all four endpoints to be local.
func NewFixtureStore(profileDir string) (Store, error) {
	if !filepath.IsAbs(profileDir) {
		return nil, errors.New("absolute fixture profile required")
	}
	dir := filepath.Join(profileDir, "session", "fixture-credentials")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return nil, err
	}
	return &fixtureStore{real}, nil
}
func (s *fixtureStore) validateProfile(dir string, p profile) error {
	if filepath.Dir(s.dir) != dir {
		return errors.New("fixture store must belong to the same profile")
	}
	for _, raw := range []string{p.Backend, p.Login, p.WWW, p.Dashboard} {
		u, err := url.Parse(raw)
		if err != nil || !isLoopback(u.Hostname()) {
			return errors.New("fixture profiles require four loopback URLs")
		}
	}
	return nil
}
func fixtureKey(key string) bool {
	identifier, ok := strings.CutPrefix(key, "session-")
	if !ok || len(identifier) != 64 {
		return false
	}
	_, err := hex.DecodeString(identifier)
	return err == nil
}

func (s *fixtureStore) Load(key string) ([]byte, error) {
	if !fixtureKey(key) {
		return nil, errors.New("invalid fixture key")
	}
	b, err := os.ReadFile(filepath.Join(s.dir, key))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	return b, err
}
func (s *fixtureStore) Save(key string, b []byte) error {
	if !fixtureKey(key) {
		return errors.New("invalid fixture key")
	}
	return writePrivate(filepath.Join(s.dir, key), b)
}
func (s *fixtureStore) Delete(key string) error {
	if !fixtureKey(key) {
		return errors.New("invalid fixture key")
	}
	err := os.Remove(filepath.Join(s.dir, key))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
