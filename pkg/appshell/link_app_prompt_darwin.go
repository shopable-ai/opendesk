//go:build darwin && cgo

package appshell

/*
#include <stdint.h>
#include <stdlib.h>

void ODAppShellPresentLinkAppPrompt(const char *request, uintptr_t token, int startup);
void ODAppShellCancelLinkAppPrompt(uintptr_t token);
*/
import "C"

import (
	"context"
	"encoding/json"
	"runtime/cgo"
	"unsafe"
)

type linkAppPromptResult struct {
	value    string
	accepted bool
}

type linkAppPromptRequest struct {
	ctx    context.Context
	result chan linkAppPromptResult
}

// PromptLinkApp waits for a native alert from a worker goroutine. A dismissed
// or canceled prompt returns an empty value and false.
func PromptLinkApp(ctx context.Context, prompt LinkAppPrompt) (value string, accepted bool) {
	return promptLinkApp(ctx, prompt, 0)
}

// PromptAppStartup runs a modal alert on the App Mode main thread before its event loop.
func PromptAppStartup(ctx context.Context, prompt LinkAppPrompt) (string, bool) {
	return promptLinkApp(ctx, prompt, 1)
}

func promptLinkApp(ctx context.Context, prompt LinkAppPrompt, startup C.int) (string, bool) {
	if ctx.Err() != nil {
		return "", false
	}
	data, err := json.Marshal(map[string]any{
		"title": prompt.Title, "body": prompt.Body,
		"accept": prompt.Accept, "cancel": prompt.Cancel, "inputLabel": prompt.InputLabel, "defaultCancel": prompt.DefaultCancel,
	})
	if err != nil {
		return "", false
	}
	request := linkAppPromptRequest{ctx: ctx, result: make(chan linkAppPromptResult, 1)}
	token := C.uintptr_t(cgo.NewHandle(request))
	raw := C.CString(string(data))
	stop := context.AfterFunc(ctx, func() { C.ODAppShellCancelLinkAppPrompt(token) })
	defer stop()
	C.ODAppShellPresentLinkAppPrompt(raw, token, startup)
	C.free(unsafe.Pointer(raw))

	select {
	case result := <-request.result:
		if ctx.Err() == nil {
			return result.value, result.accepted
		}
	case <-ctx.Done():
	}
	return "", false
}

//export opendeskAppShellDarwinLinkAppCanceled
func opendeskAppShellDarwinLinkAppCanceled(token C.uintptr_t) C.int {
	if cgo.Handle(token).Value().(linkAppPromptRequest).ctx.Err() != nil {
		return 1
	}
	return 0
}

//export opendeskAppShellDarwinLinkAppResponse
func opendeskAppShellDarwinLinkAppResponse(token C.uintptr_t, value *C.char, size C.int, accepted C.int) {
	handle := cgo.Handle(token)
	request := handle.Value().(linkAppPromptRequest)
	handle.Delete()
	result := linkAppPromptResult{accepted: accepted != 0}
	if size > 0 {
		result.value = C.GoStringN(value, size)
	}
	request.result <- result
}
