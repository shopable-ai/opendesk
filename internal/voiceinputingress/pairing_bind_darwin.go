package voiceinputingress

import (
	"syscall"

	"golang.org/x/sys/unix"
)

func bindReceiverSocket(socket syscall.RawConn, index int) error {
	var bindErr error
	if err := socket.Control(func(fd uintptr) {
		bindErr = unix.SetsockoptInt(int(fd), unix.IPPROTO_IP, unix.IP_BOUND_IF, index)
	}); err != nil {
		return err
	}
	return bindErr
}
