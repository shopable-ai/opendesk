//go:build windows

package automation

import (
	"os"
	"runtime"

	"golang.org/x/sys/windows"
)

func fileHandleTryLock(file *os.File) (bool, error) {
	// Windows enforces byte locks on ordinary I/O. Reserve one byte at 2^60,
	// beyond the runtime's safe integer range, without extending the file.
	offset := windows.Overlapped{OffsetHigh: 1 << 28}
	err := windows.LockFileEx(windows.Handle(file.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &offset)
	runtime.KeepAlive(file)
	if err == windows.ERROR_LOCK_VIOLATION {
		return false, nil
	}
	return err == nil, err
}
