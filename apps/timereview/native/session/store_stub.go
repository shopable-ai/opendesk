//go:build (!windows && !darwin && !linux) || (darwin && !cgo)

package session

import "fmt"

type unsupportedStore struct{}

func newPlatformStore(_ string) (Store, error) {
	return &unsupportedStore{}, nil
}

func (s *unsupportedStore) Save(string, []byte) error {
	return fmt.Errorf("%w: credential storage is unsupported on this platform", ErrUnavailable)
}

func (s *unsupportedStore) Load(string) ([]byte, error) {
	return nil, fmt.Errorf("%w: credential storage is unsupported on this platform", ErrUnavailable)
}

func (s *unsupportedStore) Delete(string) error {
	return fmt.Errorf("%w: credential storage is unsupported on this platform", ErrUnavailable)
}
