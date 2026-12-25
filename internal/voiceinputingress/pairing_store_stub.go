//go:build !darwin && !windows

package voiceinputingress

import "opendesk/pkg/securestore"

func NewAppPairingStore(securestore.Store) (securestore.MutableStore, error) {
	return nil, securestore.ErrUnavailable
}
