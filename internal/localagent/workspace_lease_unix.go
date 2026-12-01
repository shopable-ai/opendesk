//go:build darwin || linux

package localagent

import (
	"errors"
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

func lockWorkspaceInode(root *os.File, exclusive bool) (string, bool, error) {
	fd := int(root.Fd())
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return "", false, err
	}
	mode := unix.LOCK_SH
	if exclusive {
		mode = unix.LOCK_EX
	}
	if err := unix.Flock(fd, mode|unix.LOCK_NB); err != nil {
		if errors.Is(err, unix.EWOULDBLOCK) || errors.Is(err, unix.EAGAIN) {
			return "", false, nil
		}
		return "", false, err
	}
	return fmt.Sprintf("%x-%x", stat.Dev, stat.Ino), true, nil
}
