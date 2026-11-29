//go:build darwin && cgo

package automation

/*
#cgo LDFLAGS: -framework AppKit -framework ApplicationServices
#include <stdlib.h>
#include "window_app_watch_darwin.h"
*/
import "C"
import (
	"os"
	"unsafe"

	"golang.org/x/sys/unix"
)

type macAppWindowWatch struct {
	native      *C.ODAppWindowWatch
	read, write *os.File
}

func newAppWindowWatchBackend(pid int, path string) (appWindowWatchBackend, error) {
	read, write, err := os.Pipe()
	if err != nil {
		return nil, &WindowError{Code: WindowBackendFailed, Message: "could not open native hint readiness pipe"}
	}
	// The native observer owns neither descriptor. The write descriptor stays
	// live until its thread joins. Cancellation closes only the pollable reader;
	// F_SETNOSIGPIPE lets an in-flight native write observe EPIPE without a signal.
	fd := write.Fd()
	if err = unix.SetNonblock(int(fd), true); err == nil {
		_, err = unix.FcntlInt(fd, unix.F_SETNOSIGPIPE, 1)
	}
	if err != nil {
		_ = read.Close()
		_ = write.Close()
		return nil, &WindowError{Code: WindowBackendFailed, Message: "could not configure native hint readiness pipe"}
	}
	text := C.CString(path)
	defer C.free(unsafe.Pointer(text))
	var status C.int
	native := C.od_app_window_watch_start(C.int(pid), text, C.int(fd), &status)
	if native == nil {
		_ = read.Close()
		_ = write.Close()
		code := WindowBackendFailed
		if status == 1 {
			code = WindowStaleTarget
		}
		if status == 2 {
			code = WindowVerificationFailed
		}
		return nil, &WindowError{Code: code, Message: "exact process watch registration failed"}
	}
	return &macAppWindowWatch{native: native, read: read, write: write}, nil
}

func (w *macAppWindowWatch) Wait() bool {
	var wake [64]byte
	n, _ := w.read.Read(wake[:])
	return n > 0
}

func (w *macAppWindowWatch) Cancel() { _ = w.read.Close() }

func (w *macAppWindowWatch) Take() (uint32, interface{}, map[string]interface{}) {
	var statuses [13]C.int
	var nativeActive C.int
	bits := C.od_app_window_watch_take(w.native, &statuses[0], &nativeActive)
	names := []string{"appActive", "appTerminated", "axObserver", "focusedWindow", "windowCreated", "mainWindow", "focusedUIElement", "layoutChanged", "windowMoved", "windowResized", "windowDestroyed", "axAppActivated", "axAppDeactivated"}
	registrations := map[string]interface{}{}
	fallback := false
	for i, name := range names {
		supported := statuses[i] == 0
		if !supported {
			fallback = true
		}
		state := "failed"
		if supported {
			state = "registered"
		} else if statuses[i] == -1 {
			state = "not_registered"
		}
		registrations[name] = map[string]interface{}{"supported": supported, "status": int(statuses[i]), "state": state}
	}
	var active interface{}
	if nativeActive >= 0 {
		active = nativeActive == 1
	}
	return uint32(bits), active, map[string]interface{}{"platform": "darwin", "backend": "per-pid-kvo-ax", "registrations": registrations, "fallback": fallback, "fallbackMode": "caller-revalidation", "verified": false}
}
func (w *macAppWindowWatch) Close() {
	w.Cancel()
	if w.native != nil {
		C.od_app_window_watch_stop(w.native)
		w.native = nil
	}
	_ = w.write.Close()
}
