package voiceinputingress

import (
	"errors"
	"math/bits"
	"net"
	"syscall"

	"golang.org/x/sys/windows"
)

// Windows permits arbitrary adapter names. The panel explicitly selects one
// assigned RFC1918 address. Resolve it again on bind and on each host check.
func receiverInterfaceIndex(ip net.IP) (int, error) {
	if ip.To4() == nil || !ip.IsPrivate() {
		return 0, errors.New("expected private IPv4")
	}
	interfaces, err := net.Interfaces()
	if err != nil {
		return 0, err
	}
	selected := 0
	for _, iface := range interfaces {
		if iface.Index <= 0 || iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, err := iface.Addrs()
		if err != nil {
			return 0, err
		}
		if !interfaceAddressesContain(addresses, ip) {
			continue
		}
		if selected != 0 {
			return 0, errors.New("ambiguous private address")
		}
		selected = iface.Index
	}
	if selected == 0 {
		return 0, errors.New("selected private address unavailable")
	}
	return selected, nil
}

func bindReceiverSocket(socket syscall.RawConn, index int) error {
	// Winsock ws2def.h / ws2ipdef.h. startBound also binds the exact IPv4
	// address, never INADDR_ANY. IP_UNICAST_IF takes a network-order DWORD.
	const exclusiveAddrUse = ^windows.SO_REUSEADDR
	const ipUnicastIF = 31
	var bindErr error
	if err := socket.Control(func(fd uintptr) {
		s := windows.Handle(fd)
		bindErr = windows.SetsockoptInt(s, windows.SOL_SOCKET, exclusiveAddrUse, 1)
		if bindErr == nil {
			bindErr = windows.SetsockoptInt(s, windows.IPPROTO_IP, ipUnicastIF, int(bits.ReverseBytes32(uint32(index))))
		}
	}); err != nil {
		return err
	}
	return bindErr
}
