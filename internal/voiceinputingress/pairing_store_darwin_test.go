package voiceinputingress

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opendesk/pkg/securestore"
)

type legacyTrustFixture struct {
	values map[string][]byte
	errors map[string]error
	loads  int
}

func (s *legacyTrustFixture) Load(_ context.Context, name string) ([]byte, error) {
	s.loads++
	if err := s.errors[name]; err != nil {
		return nil, err
	}
	if value, found := s.values[name]; found {
		return value, nil
	}
	return nil, securestore.ErrNotFound
}

func (*legacyTrustFixture) Create(context.Context, string, []byte) error {
	panic("migration must never write to the legacy store")
}

func TestExpiredPairingTrustWritePreservesExistingState(t *testing.T) {
	store := localPairingStore{directory: filepath.Join(t.TempDir(), "pairing"), legacy: &legacyTrustFixture{}}
	if _, err := store.Load(t.Context(), pairingStateKey); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(store.directory)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	before, err := readPairingTrust(root)
	if err != nil {
		t.Fatal(err)
	}
	updated := before
	state, err := parsePairedState(before.State)
	if err != nil {
		t.Fatal(err)
	}
	state.Devices = append(state.Devices, pairedDevice{
		Name: "phone", SenderID: testID, Epoch: testID, Digest: strings.Repeat("0", 64),
	})
	updated.State, err = json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	expired, cancel := context.WithDeadline(t.Context(), time.Now().Add(-time.Second))
	defer cancel()
	if err := writePairingTrust(expired, root, updated); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expired write: %v", err)
	}
	after, err := readPairingTrust(root)
	if err != nil || !bytes.Equal(after.State, before.State) {
		t.Fatalf("expired write replaced the saved state: %v", err)
	}
}

func TestLocalPairingTrustLifecycle(t *testing.T) {
	ctx := context.Background()
	oldKey, err := generateTLSKey()
	if err != nil {
		t.Fatal(err)
	}
	oldState, err := json.Marshal(pairedState{DeviceID: testID, Devices: []pairedDevice{{
		Name: "phone", SenderID: testID, Epoch: testID, Digest: strings.Repeat("0", 64),
	}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"new", "migrated", "isolated"} {
		t.Run(name, func(t *testing.T) {
			legacy := &legacyTrustFixture{values: make(map[string][]byte), errors: make(map[string]error)}
			if name != "new" {
				legacy.values[pairingStateKey], legacy.values[keyName] = oldState, oldKey
			}
			if name == "isolated" {
				legacy.errors[keyName] = securestore.ErrAccessDenied
			}
			store := localPairingStore{directory: filepath.Join(t.TempDir(), "pairing"), legacy: legacy}
			stateBytes, err := store.Load(ctx, pairingStateKey)
			if err != nil {
				t.Fatal(err)
			}
			key, err := store.Load(ctx, keyName)
			if err != nil {
				t.Fatal(err)
			}
			state, err := parsePairedState(stateBytes)
			if err != nil {
				t.Fatal(err)
			}
			if name == "migrated" {
				if !bytes.Equal(stateBytes, oldState) || !bytes.Equal(key, oldKey) {
					t.Fatal("legacy identity or grant changed during migration")
				}
			} else if state.DeviceID == testID || len(state.Devices) != 0 || bytes.Equal(key, oldKey) {
				t.Fatal("fresh trust inherited legacy identity or grants")
			}
			state.Devices = nil
			updated, err := json.Marshal(state)
			if err != nil {
				t.Fatal(err)
			}
			if err := store.Save(ctx, pairingStateKey, updated); err != nil {
				t.Fatal(err)
			}
			if err := store.Create(ctx, keyName, oldKey); !errors.Is(err, securestore.ErrAlreadyExists) {
				t.Fatalf("existing TLS key may be replaced: %v", err)
			}
			clear(legacy.errors)
			reopened := localPairingStore{directory: store.directory, legacy: legacy}
			persisted, err := reopened.Load(ctx, pairingStateKey)
			if err != nil || !bytes.Equal(persisted, updated) || legacy.loads != 2 {
				t.Fatalf("restart re-read legacy state or lost the local update: calls=%d, err=%v", legacy.loads, err)
			}
			persistedKey, err := reopened.Load(ctx, keyName)
			if err != nil || !bytes.Equal(persistedKey, key) {
				t.Fatalf("restart changed local TLS identity: %v", err)
			}
			path := filepath.Join(store.directory, pairingStoreFile)
			info, err := os.Stat(path)
			if err != nil || info.Mode().Perm() != 0o600 {
				t.Fatalf("pairing state file should be private: %v", err)
			}
			if err := os.Remove(path); err != nil {
				t.Fatal(err)
			}
			if _, err := reopened.Load(ctx, keyName); err == nil || legacy.loads != 2 {
				t.Fatal("missing initialized state re-imported old grants")
			}
		})
	}
}

func TestLocalPairingTrustRejectsIndeterminateMigration(t *testing.T) {
	for _, readErr := range []error{securestore.ErrNotFound, securestore.ErrUnavailable} {
		legacy := &legacyTrustFixture{
			values: map[string][]byte{pairingStateKey: []byte("existing record")},
			errors: map[string]error{keyName: readErr},
		}
		store := localPairingStore{directory: filepath.Join(t.TempDir(), "pairing"), legacy: legacy}
		if _, err := store.Load(context.Background(), keyName); err == nil {
			t.Fatalf("expected %v to block incomplete migration", readErr)
		}
		if _, err := os.Stat(filepath.Join(store.directory, pairingStoreFile)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("incomplete migration committed state: %v", err)
		}
	}
}
