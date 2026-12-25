//go:build !windows

package voiceinputingress

import (
	"errors"
	"net"
)

func receiverInterfaceIndex(ip net.IP) (int, error) {
	iface, err := net.InterfaceByName(receiverInterfaceName)
	if err == nil {
		addresses, err := iface.Addrs()
		if err == nil && receiverInterfaceMatches(*iface, addresses, ip) {
			return iface.Index, nil
		}
	}
	return 0, errors.New("selected address is unavailable on en0")
}
