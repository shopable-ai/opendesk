//go:build windows && amd64

package nativeextension

import (
	"crypto/rand"
	"fmt"
	"os"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

type appLaunchPipe struct {
	parent *os.File
	child  windows.Handle
}

func (p *appLaunchPipe) closeChild() {
	if p.child != 0 {
		_ = windows.CloseHandle(p.child)
		p.child = 0
	}
}

func (p *appLaunchPipe) close() {
	p.closeChild()
	if p.parent != nil {
		_ = p.parent.Close()
	}
}

// Only the child end is inheritable. Overlapped parent ends keep deadline and
// close operations independent of whether the child consumes or writes stdio.
func newAppLaunchPipe(sd *windows.SECURITY_DESCRIPTOR, stdin bool) (appLaunchPipe, error) {
	name, err := windows.UTF16PtrFromString("\\\\.\\pipe\\OpenDesk.NativeExtension-" + rand.Text())
	if err != nil {
		return appLaunchPipe{}, err
	}
	mode, childAccess := uint32(windows.PIPE_ACCESS_INBOUND), uint32(windows.GENERIC_WRITE)
	if stdin {
		mode, childAccess = windows.PIPE_ACCESS_OUTBOUND, windows.GENERIC_READ
	}
	security := windows.SecurityAttributes{
		Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: sd,
	}
	server, err := windows.CreateNamedPipe(name, mode|windows.FILE_FLAG_OVERLAPPED|windows.FILE_FLAG_FIRST_PIPE_INSTANCE,
		windows.PIPE_TYPE_BYTE|windows.PIPE_REJECT_REMOTE_CLIENTS, 1, 16<<10, 16<<10, 0, &security)
	if err != nil {
		return appLaunchPipe{}, err
	}
	security.InheritHandle = 1
	// A client can connect to this instance as soon as CreateNamedPipe returns.
	// Both ends are acquired here, so the server has no separate accept loop.
	client, err := windows.CreateFile(name, childAccess, 0, &security, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		_ = windows.CloseHandle(server)
		return appLaunchPipe{}, err
	}
	pipe := appLaunchPipe{parent: os.NewFile(uintptr(server), "app extension stdio"), child: client}
	if err := pipe.parent.SetDeadline(time.Time{}); err != nil {
		pipe.close()
		return appLaunchPipe{}, fmt.Errorf("enable cancelable stdio: %w", err)
	}
	return pipe, nil
}
