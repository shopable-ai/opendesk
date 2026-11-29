//go:build darwin && cgo

package appshell

/*
#cgo LDFLAGS: -framework UniformTypeIdentifiers
#include <stdlib.h>
#include "native_darwin.h"
#include "browser_status_darwin.h"
*/
import "C"

import (
	"context"
	"encoding/json"
	"fmt"
	"runtime/cgo"
	"sync/atomic"
	"unsafe"
)

var browserDialogToken atomic.Uint64

const nativeBrowserStatusAvailable = true

func (h *darwinNativeHost) BrowserPrompt(ctx context.Context, prompt BrowserPrompt) (BrowserChoice, error) {
	var choice BrowserChoice
	if err := ctx.Err(); err != nil {
		return choice, err
	}
	prompt.Token = browserDialogToken.Add(1)
	if deadline, ok := ctx.Deadline(); ok && (prompt.DeadlineMillis == 0 || deadline.UnixMilli() < prompt.DeadlineMillis) {
		prompt.DeadlineMillis = deadline.UnixMilli()
	}
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-done:
			return
		case <-ctx.Done():
			C.ODAppShellCancelBrowserPrompt(C.ulonglong(prompt.Token))
		}
	}()
	data, err := json.Marshal(prompt)
	if err != nil {
		return choice, err
	}
	request := C.CString(string(data))
	defer C.free(unsafe.Pointer(request))
	var response, nativeError *C.char
	if C.ODAppShellBrowserPrompt(request, &response, &nativeError) == 0 {
		return choice, darwinError("Browser dialog", nativeError)
	}
	if response == nil {
		return choice, fmt.Errorf("Browser dialog returned no choice")
	}
	defer C.ODAppShellFree(response)
	if err = ctx.Err(); err != nil {
		return choice, err
	}
	err = json.Unmarshal([]byte(C.GoString(response)), &choice)
	return choice, err
}

type browserStatusSession struct {
	ctx    context.Context
	cancel context.CancelFunc
	handle func(context.Context, BrowserStatusEvent) BrowserStatusView
}

func showBrowserStatus(ctx context.Context, options BrowserStatusOptions, handle func(context.Context, BrowserStatusEvent) BrowserStatusView) bool {
	data, err := json.Marshal(options)
	if err != nil || ctx.Err() != nil {
		return false
	}
	ctx, cancel := context.WithCancel(ctx)
	token := C.uintptr_t(cgo.NewHandle(browserStatusSession{ctx, cancel, handle}))
	raw := C.CString(string(data))
	defer C.free(unsafe.Pointer(raw))
	C.ODAppShellShowBrowserStatus(raw, token)
	go func() {
		<-ctx.Done()
		C.ODAppShellCloseBrowserStatus(token)
	}()
	return true
}

//export opendeskAppShellDarwinBrowserStatusEvent
func opendeskAppShellDarwinBrowserStatusEvent(token C.uintptr_t, raw *C.char) {
	handle := cgo.Handle(token)
	session := handle.Value().(browserStatusSession)
	if raw == nil {
		session.cancel()
		handle.Delete()
		return
	}
	var event BrowserStatusEvent
	if json.Unmarshal([]byte(C.GoString(raw)), &event) != nil {
		return
	}
	go func() {
		view := session.handle(session.ctx, event)
		if session.ctx.Err() != nil {
			return
		}
		data, err := json.Marshal(view)
		if err != nil {
			return
		}
		raw := C.CString(string(data))
		defer C.free(unsafe.Pointer(raw))
		C.ODAppShellUpdateBrowserStatus(raw, token)
	}()
}
