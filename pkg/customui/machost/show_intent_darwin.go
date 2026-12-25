//go:build darwin && cgo

package machost

/*
#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"runtime"
	"unsafe"
)

// withShowIntentCommit exercises the native commit gate without creating a
// window. The callback models only effects inside the gate, never AppKit calls.
func withShowIntentCommit(frame string, commit func()) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	raw := C.CString(frame)
	defer C.free(unsafe.Pointer(raw))
	if C.OpenDeskUIBeginShowIntent(raw) != 1 {
		return false
	}
	committed := C.int(0)
	defer func() { C.OpenDeskUIEndShowIntent(raw, committed) }()
	commit()
	committed = 1
	return true
}

func receiveShowIntentFrame(frame string) {
	raw := C.CString(frame)
	defer C.free(unsafe.Pointer(raw))
	C.OpenDeskUIHandleCommand(raw)
}
