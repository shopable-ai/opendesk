package voiceinputingress

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
	"opendesk/pkg/securestore"
)

type windowsPairingStore struct {
	receiverTrustStore
	directory string
	lock      windows.Handle
}

func NewAppPairingStore(store securestore.Store) (securestore.MutableStore, error) {
	backing, ok := store.(securestore.MutableStore)
	if !ok {
		return nil, securestore.ErrUnavailable
	}
	root, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, 0)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(root, "OpenDesk", "voice-input-receiver-pairing")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
		return nil, securestore.ErrAccessDenied
	}
	// Do not allow another portable copy to retain a stale authorization
	// snapshot or overwrite a committed revocation while this host is alive.
	path, err := windows.UTF16PtrFromString(filepath.Join(dir, "receiver.lock"))
	if err != nil {
		return nil, err
	}
	lock, err := windows.CreateFile(path, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil,
		windows.OPEN_ALWAYS, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	return &windowsPairingStore{receiverTrustStore{backing}, dir, lock}, nil
}

func (s *windowsPairingStore) close() {
	if s.lock != windows.InvalidHandle {
		_ = windows.CloseHandle(s.lock)
		s.lock = windows.InvalidHandle
	}
}

func (s *windowsPairingStore) openDraftDB() (*sql.DB, error) {
	// The shared durable receipt journal stores metadata only. Never create it
	// in the portable application folder or fall back to a temporary database.
	path := filepath.Join(s.directory, "panel-draft-receipts.sqlite3")
	if fi, err := os.Lstat(path); err == nil {
		if !fi.Mode().IsRegular() {
			return nil, securestore.ErrAccessDenied
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return openDraftDB(path)
}
