//go:build darwin && cgo

package appshell

/*
#cgo LDFLAGS: -framework WebKit
#include <stdint.h>
#include <stdlib.h>

void ODLinkInstallOpen(uintptr_t token, const char *html, const char *labels);
void ODLinkInstallPublish(uintptr_t token, const char *state);
void ODLinkInstallClose(uintptr_t token);
void ODLinkInstallFocus(uintptr_t token);
*/
import "C"

import (
	"context"
	"encoding/json"
	"errors"
	"runtime/cgo"
	"unsafe"
)

type darwinLinkInstallView struct {
	actions chan LinkAppInstallAction
	closed  chan struct{}
}

func RunLinkAppInstaller(ctx context.Context, labels map[string]string, html string, requests <-chan LinkAppInstallAction, handle func(context.Context, LinkAppInstallAction) LinkAppInstallState) error {
	if ctx.Err() != nil {
		return nil
	}
	view := &darwinLinkInstallView{actions: make(chan LinkAppInstallAction, 8), closed: make(chan struct{})}
	token := cgo.NewHandle(view)
	defer token.Delete()
	labelsJSON, err := json.Marshal(labels)
	if err != nil {
		return err
	}
	rawHTML, rawLabels := C.CString(html), C.CString(string(labelsJSON))
	C.ODLinkInstallOpen(C.uintptr_t(token), rawHTML, rawLabels)
	C.free(unsafe.Pointer(rawHTML))
	C.free(unsafe.Pointer(rawLabels))
	defer func() {
		C.ODLinkInstallClose(C.uintptr_t(token))
		<-view.closed
	}()

	result := make(chan LinkAppInstallState, 1)
	var active string
	var workCtx context.Context
	var stop context.CancelFunc
	var launchExit <-chan error
	manageEnabled := labels["manageTitle"] != ""
	var incoming <-chan LinkAppInstallAction
	var queued LinkAppInstallAction
	checking := func() bool { return active == "check" || active == "checkProbe" }
	start := func(action LinkAppInstallAction) {
		if active != "" {
			return
		}
		active = action.Type
		if active == "marketplace" {
			launchExit = nil
		}
		workCtx, stop = context.WithCancel(ctx)
		go func() { result <- handle(workCtx, action) }()
	}
	defer func() {
		if active != "" {
			stop()
			<-result
		}
	}()
	for {
		// Deliver launch failures only between controller actions. The controller
		// owns mutable wizard state, and manager actions return their own status.
		var exit <-chan error
		if active == "" {
			exit = launchExit
		}
		select {
		case <-ctx.Done():
			return nil
		case request := <-incoming:
			if request.Type == "marketplace-focus" {
				C.ODLinkInstallFocus(C.uintptr_t(token))
			} else if active == "" {
				start(request)
			} else {
				queued = request
				if checking() {
					stop()
				}
			}
		case action := <-view.actions:
			switch action.Type {
			case "failed":
				return errors.New("installer content could not be displayed")
			case "close":
				if active == "" || checking() || active == "marketplace" {
					return nil
				}
			case "stop":
				if checking() {
					stop()
				}
			case "check", "back", "trustInstall", "launch", "retryMenu":
				start(action)
			case "ready", "manage", "source", "open", "pin", "unpin", "remove", "checkProbe":
				if manageEnabled {
					start(action)
				}
			}
		case state := <-result:
			if checking() && workCtx.Err() != nil && state.Stage == "review" && ctx.Err() == nil {
				state = handle(ctx, LinkAppInstallAction{Type: "back"})
			}
			stop()
			if active == "launch" {
				launchExit = state.LaunchExit
			}
			if active == "ready" {
				incoming = requests
			}
			active = ""
			if ctx.Err() != nil {
				return nil
			}
			if queued.Type != "" {
				start(queued)
				queued = LinkAppInstallAction{}
				continue
			}
			if err := publishDarwinLinkInstall(token, state); err != nil {
				return err
			}
		case err := <-exit:
			launchExit = nil
			if err != nil && ctx.Err() == nil {
				state := handle(ctx, LinkAppInstallAction{Type: "launchFailed"})
				if err := publishDarwinLinkInstall(token, state); err != nil {
					return err
				}
			}
		}
	}
}

func publishDarwinLinkInstall(token cgo.Handle, state LinkAppInstallState) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	raw := C.CString(string(data))
	C.ODLinkInstallPublish(C.uintptr_t(token), raw)
	C.free(unsafe.Pointer(raw))
	return nil
}

//export opendeskLinkInstallAction
func opendeskLinkInstallAction(token C.uintptr_t, action *C.char, source *C.char) {
	view := cgo.Handle(token).Value().(*darwinLinkInstallView)
	view.actions <- LinkAppInstallAction{Type: C.GoString(action), Source: C.GoString(source)}
}

//export opendeskLinkInstallClosed
func opendeskLinkInstallClosed(token C.uintptr_t) {
	view := cgo.Handle(token).Value().(*darwinLinkInstallView)
	close(view.closed)
}
