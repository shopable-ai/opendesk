//go:build windows || voice_fixture

package voiceinputingress

import (
	"context"
	"encoding/json"
	"errors"

	"opendesk/pkg/securestore"
)

// Keep the key, receiver identity and authorization epochs in one DPAPI item.
// Missing or corrupt material inside an existing item must not be regenerated.
const windowsTrustName = "voice-input-trust-v1"

type windowsTrust struct {
	Key   []byte
	State json.RawMessage
}

type receiverTrustStore struct{ backing securestore.MutableStore }

func (s receiverTrustStore) read(ctx context.Context, initialize bool) (windowsTrust, error) {
	raw, err := s.backing.Load(ctx, windowsTrustName)
	if initialize && errors.Is(err, securestore.ErrNotFound) {
		var id string
		id, err = newUUID()
		if err != nil {
			return windowsTrust{}, err
		}
		key, err := generateTLSKey()
		if err != nil {
			return windowsTrust{}, err
		}
		state, err := json.Marshal(pairedState{DeviceID: id})
		if err != nil {
			return windowsTrust{}, err
		}
		raw, err = json.Marshal(windowsTrust{Key: key, State: state})
		if err != nil {
			return windowsTrust{}, err
		}
		if err = s.backing.Create(ctx, windowsTrustName, raw); err != nil && !errors.Is(err, securestore.ErrAlreadyExists) {
			return windowsTrust{}, err
		}
		raw, err = s.backing.Load(ctx, windowsTrustName)
	}
	if err != nil {
		return windowsTrust{}, err
	}
	var trust windowsTrust
	if err := json.Unmarshal(raw, &trust); err != nil {
		return windowsTrust{}, err
	}
	if _, err := parseTLSKey(trust.Key); err != nil {
		return windowsTrust{}, err
	}
	if _, err := parsePairedState(trust.State); err != nil {
		return windowsTrust{}, err
	}
	return trust, nil
}

func (s receiverTrustStore) Load(ctx context.Context, name string) ([]byte, error) {
	if name != keyName && name != pairingStateKey {
		return nil, securestore.ErrNotFound
	}
	trust, err := s.read(ctx, name == pairingStateKey)
	if name == keyName {
		return trust.Key, err
	}
	return trust.State, err
}

func (s receiverTrustStore) Create(context.Context, string, []byte) error {
	// The first read creates the complete identity atomically as a unit.
	return securestore.ErrAlreadyExists
}

func (s receiverTrustStore) Save(ctx context.Context, name string, value []byte) error {
	if name != pairingStateKey {
		return securestore.ErrAccessDenied
	}
	trust, err := s.read(ctx, false)
	if err != nil {
		return err
	}
	before, err := parsePairedState(trust.State)
	if err != nil {
		return err
	}
	after, err := parsePairedState(value)
	if err != nil || before.DeviceID != after.DeviceID {
		return errors.New("invalid receiver identity change")
	}
	trust.State = value
	raw, err := json.Marshal(trust)
	if err != nil {
		return err
	}
	return s.backing.Save(ctx, windowsTrustName, raw)
}
