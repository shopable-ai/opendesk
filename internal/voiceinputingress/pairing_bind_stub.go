//go:build !darwin && !windows

package voiceinputingress

import (
	"errors"
	"syscall"
)

func bindReceiverSocket(syscall.RawConn, int) error {
	return errors.New("receiver interface binding requires macOS or Windows")
}
