//go:build windows
// +build windows

package session

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

type windowsStore struct {
	dir string
}

func newPlatformStore(dataDir string) (Store, error) {
	dir := filepath.Join(dataDir, "credentials")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	return &windowsStore{dir: dir}, nil
}

func (s *windowsStore) Save(key string, value []byte) error {
	if len(value) == 0 {
		return errors.New("refusing to persist an empty credential")
	}
	protected, err := protectForCurrentUser(value)
	if err != nil {
		return fmt.Errorf("DPAPI protect credential: %w", err)
	}
	path := s.path(key)
	file, err := os.CreateTemp(s.dir, ".credential-*.tmp")
	if err != nil {
		return err
	}
	tmp := file.Name()
	defer os.Remove(tmp)
	defer file.Close()
	if _, err := file.Write(protected); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	return nil
}

func (s *windowsStore) Load(key string) ([]byte, error) {
	data, err := os.ReadFile(s.path(key))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	value, err := unprotectForCurrentUser(data)
	if err != nil {
		return nil, fmt.Errorf("DPAPI unprotect credential: %w", err)
	}
	return value, nil
}

func (s *windowsStore) Delete(key string) error {
	if err := os.Remove(s.path(key)); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func (s *windowsStore) path(key string) string {
	sum := sha256.Sum256([]byte(key))
	return filepath.Join(s.dir, fmt.Sprintf("%x.bin", sum[:16]))
}

func protectForCurrentUser(value []byte) ([]byte, error) {
	in := windows.DataBlob{Size: uint32(len(value)), Data: &value[0]}
	var out windows.DataBlob
	description, err := windows.UTF16PtrFromString("TimeReview credential")
	if err != nil {
		return nil, err
	}
	if err := windows.CryptProtectData(&in, description, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	if out.Data == nil || out.Size == 0 {
		return nil, errors.New("DPAPI returned empty ciphertext")
	}
	defer windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(out.Data))))
	return append([]byte(nil), unsafe.Slice(out.Data, int(out.Size))...), nil
}

func unprotectForCurrentUser(data []byte) ([]byte, error) {
	if len(data) == 0 {
		return nil, errors.New("empty DPAPI ciphertext")
	}
	in := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	if out.Data == nil {
		return nil, errors.New("DPAPI returned nil plaintext")
	}
	defer windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(out.Data))))
	return append([]byte(nil), unsafe.Slice(out.Data, int(out.Size))...), nil
}
