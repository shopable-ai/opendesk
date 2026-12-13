//go:build darwin && cgo

package main

/*
#include <libproc.h>
*/
import "C"

import (
	"errors"
	"os"
	"unsafe"

	"golang.org/x/sys/unix"
	"opendesk/internal/macosbundle"
)

func hasLinkedAppProductParent() bool {
	executable, err := os.Executable()
	if err != nil {
		return false
	}
	parent := os.Getppid()
	var path [C.PROC_PIDPATHINFO_MAXSIZE]C.char
	return parent > 1 && C.proc_pidpath(C.int(parent), unsafe.Pointer(&path[0]), C.uint32_t(len(path))) > 0 &&
		C.GoString(&path[0]) == macosbundle.MainExecutableForLinkedApp(executable)
}

func inheritedLinkedRelease(root string) (*os.File, error) {
	// startLinkedAppWindow inherits the shared directory lease as ExtraFiles[0].
	const fd = 3
	if _, err := unix.FcntlInt(fd, unix.F_GETFD, 0); err != nil {
		return nil, err
	}
	unix.CloseOnExec(fd)
	lease := os.NewFile(fd, "linked app release")
	leased, leaseErr := lease.Stat()
	installed, statErr := os.Lstat(root)
	if leaseErr != nil || statErr != nil || !installed.IsDir() || !os.SameFile(installed, leased) {
		_ = lease.Close()
		return nil, errors.New("linked app release does not match its directory lease")
	}
	return lease, nil
}
