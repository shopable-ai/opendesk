package voiceinputingress

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
	"opendesk/pkg/securestore"
)

const pairingStoreFile = "trust-v2.json"

type localPairingStore struct {
	directory string
	legacy    securestore.Store
}

type pairingTrust struct {
	Origin string          `json:"origin"`
	State  json.RawMessage `json:"state"`
	Key    []byte          `json:"key"`
}

func (s localPairingStore) openDraftDB() (*sql.DB, error) {
	const name = "panel-draft-receipts.sqlite3"
	var db *sql.DB
	err := s.withTrust(context.Background(), func(root *os.Root, _ pairingTrust) error {
		file, err := root.OpenFile(name, os.O_CREATE|os.O_RDWR|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0o600)
		if err != nil {
			return err
		}
		private := safeRegularPairingFile(file)
		_ = file.Close()
		if !private {
			return errors.New("draft receipt database must be a private regular file")
		}
		db, err = openDraftDB(filepath.Join(s.directory, name))
		return err
	})
	return db, err
}

// NewAppPairingStore gives this receiver a stable, user-private identity that
// does not depend on a particular Runtime signature. The legacy store is read only.
func NewAppPairingStore(legacy securestore.Store) (securestore.MutableStore, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}
	return localPairingStore{directory: filepath.Join(dir, "OpenDesk", "voice-input-receiver-pairing"), legacy: legacy}, nil
}

func (s localPairingStore) Load(ctx context.Context, name string) ([]byte, error) {
	if name != pairingStateKey && name != keyName {
		return nil, securestore.ErrNotFound
	}
	var value []byte
	err := s.withTrust(ctx, func(_ *os.Root, trust pairingTrust) error {
		value = trust.State
		if name == keyName {
			value = trust.Key
		}
		return nil
	})
	return value, err
}

func (s localPairingStore) Create(context.Context, string, []byte) error {
	// The first Load initializes the identity and peer state in one transaction.
	return securestore.ErrAlreadyExists
}

func (s localPairingStore) Save(ctx context.Context, name string, value []byte) error {
	if name != pairingStateKey || len(value) > securestore.MaxValueSize {
		return errors.New("invalid pairing state update")
	}
	return s.withTrust(ctx, func(root *os.Root, trust pairingTrust) error {
		before, err := parsePairedState(trust.State)
		if err != nil {
			return err
		}
		after, err := parsePairedState(value)
		if err != nil || before.DeviceID != after.DeviceID {
			return errors.New("pairing state update must retain the receiver identity")
		}
		trust.State = value
		return writePairingTrust(ctx, root, trust)
	})
}

func (s localPairingStore) withTrust(ctx context.Context, operation func(*os.Root, pairingTrust) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.MkdirAll(s.directory, 0o700); err != nil {
		return err
	}
	info, err := os.Lstat(s.directory)
	if err != nil || !info.IsDir() || !privatePairingFile(info) {
		return errors.New("pairing state directory must be private and owned by the current user")
	}
	root, err := os.OpenRoot(s.directory)
	if err != nil {
		return err
	}
	defer root.Close()
	if opened, err := root.Stat("."); err != nil || !os.SameFile(info, opened) {
		return errors.New("pairing state directory changed while opening")
	}
	lock, err := root.OpenFile(".lock", os.O_CREATE|os.O_RDWR|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if !safeRegularPairingFile(lock) {
		return errors.New("pairing state lock must be a private regular file")
	}
	if err := unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		return fmt.Errorf("lock pairing state: %w", err)
	}
	var marker [1]byte
	n, markerErr := lock.ReadAt(marker[:], 0)
	if markerErr != nil && !errors.Is(markerErr, io.EOF) {
		return markerErr
	}
	if n != 0 && marker[0] != 1 {
		return errors.New("pairing state initialization marker is invalid")
	}
	trust, err := readPairingTrust(root)
	if errors.Is(err, os.ErrNotExist) {
		if n > 0 {
			return errors.New("initialized pairing trust is missing")
		}
		trust, err = s.initialize(ctx)
		if err == nil {
			err = writePairingTrust(ctx, root, trust)
			if err == nil {
				log.Printf("voice input pairing trust initialized (%s)", trust.Origin)
			}
		}
	}
	if err != nil {
		return err
	}
	if n == 0 {
		if _, err := lock.WriteAt([]byte{1}, 0); err != nil {
			return err
		}
		if err := lock.Sync(); err != nil {
			return err
		}
	}
	return operation(root, trust)
}

func (s localPairingStore) initialize(ctx context.Context) (pairingTrust, error) {
	if s.legacy == nil {
		return pairingTrust{}, errors.New("legacy pairing storage unavailable")
	}
	state, stateErr := s.legacy.Load(ctx, pairingStateKey)
	key, keyErr := s.legacy.Load(ctx, keyName)
	if err := ctx.Err(); err != nil {
		return pairingTrust{}, err
	}
	if stateErr == nil && keyErr == nil {
		trust := pairingTrust{Origin: "migrated", State: state, Key: key}
		return trust, trust.validate()
	}
	for _, err := range []error{stateErr, keyErr} {
		if err != nil && !errors.Is(err, securestore.ErrAccessDenied) && !errors.Is(err, securestore.ErrNotFound) {
			return pairingTrust{}, fmt.Errorf("read legacy pairing trust: %w", err)
		}
	}
	origin := "new"
	switch {
	case errors.Is(stateErr, securestore.ErrAccessDenied) || errors.Is(keyErr, securestore.ErrAccessDenied):
		origin = "isolated"
	case stateErr == nil || keyErr == nil:
		return pairingTrust{}, errors.New("legacy pairing trust is incomplete")
	}
	id, err := newUUID()
	if err != nil {
		return pairingTrust{}, err
	}
	state, err = json.Marshal(pairedState{DeviceID: id})
	if err != nil {
		return pairingTrust{}, err
	}
	key, err = generateTLSKey()
	return pairingTrust{Origin: origin, State: state, Key: key}, err
}

func (trust pairingTrust) validate() error {
	switch trust.Origin {
	case "new", "migrated", "isolated":
	default:
		return errors.New("pairing trust origin is invalid")
	}
	if len(trust.State) > securestore.MaxValueSize || len(trust.Key) > securestore.MaxValueSize {
		return errors.New("pairing trust exceeds its size limit")
	}
	if _, err := parsePairedState(trust.State); err != nil {
		return err
	}
	_, err := parseTLSKey(trust.Key)
	return err
}

func privatePairingFile(info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Uid == uint32(os.Geteuid()) && info.Mode().Perm()&0o077 == 0
}

func safeRegularPairingFile(file *os.File) bool {
	info, err := file.Stat()
	return err == nil && info.Mode().IsRegular() && privatePairingFile(info) && info.Sys().(*syscall.Stat_t).Nlink == 1
}

func readPairingTrust(root *os.Root) (pairingTrust, error) {
	var trust pairingTrust
	file, err := root.OpenFile(pairingStoreFile, os.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if err != nil {
		return trust, err
	}
	defer file.Close()
	if !safeRegularPairingFile(file) {
		return trust, errors.New("pairing trust must be a private regular file")
	}
	const maxRecordSize = 64 * 1024
	data, err := io.ReadAll(io.LimitReader(file, maxRecordSize+1))
	if err != nil {
		return trust, err
	}
	if len(data) > maxRecordSize || json.Unmarshal(data, &trust) != nil {
		return trust, errors.New("pairing trust file is invalid")
	}
	return trust, trust.validate()
}

func writePairingTrust(ctx context.Context, root *os.Root, trust pairingTrust) error {
	data, err := json.Marshal(trust)
	if err != nil {
		return err
	}
	id, err := newUUID()
	if err != nil {
		return err
	}
	name := ".trust-" + id
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	defer root.Remove(name)
	_, writeErr := file.Write(data)
	var syncErr error
	if writeErr == nil {
		syncErr = file.Sync()
	}
	if err := errors.Join(writeErr, syncErr, file.Close()); err != nil {
		return err
	}
	// Sync can outlast the automatic pairing window. Check the deadline at
	// the commit point, while the caller still holds the pairing lock.
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := root.Rename(name, pairingStoreFile); err != nil {
		return err
	}
	if dir, err := root.Open("."); err == nil {
		if err := dir.Sync(); err != nil {
			log.Print("voice input pairing directory sync failed")
		}
		dir.Close()
	}
	return nil
}
