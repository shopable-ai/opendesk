//go:build voice_fixture

// The synthetic receiver is only built by the offline protocol fixture.
// It uses a loopback listener and in-memory trust and receipt stores.
package voiceinputingress

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"net"
	"time"

	"opendesk/pkg/securestore"
)

type syntheticStore struct{ data []byte }

func (s *syntheticStore) Load(context.Context, string) ([]byte, error) {
	if s.data == nil {
		return nil, securestore.ErrNotFound
	}
	return bytes.Clone(s.data), nil
}
func (s *syntheticStore) Create(ctx context.Context, key string, data []byte) error {
	if s.data != nil {
		return securestore.ErrAlreadyExists
	}
	return s.Save(ctx, key, data)
}
func (s *syntheticStore) Save(_ context.Context, key string, data []byte) error {
	if key != windowsTrustName || len(data) > securestore.MaxValueSize {
		return securestore.ErrAccessDenied
	}
	s.data = bytes.Clone(data)
	return nil
}

type fixtureStore struct{ receiverTrustStore }

func (*fixtureStore) openDraftDB() (*sql.DB, error) { return openDraftDB(":memory:") }

// SyntheticReceiver retains only synthetic trust across host restarts.
type SyntheticReceiver struct{ trust syntheticStore }

func (s *SyntheticReceiver) Start(ctx context.Context) (*PairingHost, *Listener, error) {
	ip := net.IPv4(127, 0, 0, 1)
	loopback := 0
	interfaces, err := net.Interfaces()
	if err != nil {
		return nil, nil, err
	}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagLoopback != 0 && interfaceHasIP(iface.Index, ip) {
			loopback = iface.Index
			break
		}
	}
	if loopback == 0 {
		return nil, nil, errors.New("no fixture loopback")
	}
	store := &fixtureStore{receiverTrustStore{&s.trust}}
	host := &PairingHost{ctx: ctx, store: store, name: "Synthetic PC", lastContact: make(map[string]time.Time)}
	raw, err := store.Load(ctx, pairingStateKey)
	if err != nil {
		return nil, nil, err
	}
	state, err := parsePairedState(raw)
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	listener, err := start(ctx, Options{IP: ip, Owner: host, Store: store})
	if err != nil {
		cancel()
		return nil, nil, err
	}
	host.mu.Lock()
	defer host.mu.Unlock()
	if err := host.attachListener(listener, cancel, loopback, state); err != nil {
		cancel()
		return nil, nil, err
	}
	return host, listener, nil
}
