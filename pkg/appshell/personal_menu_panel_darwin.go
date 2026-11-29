//go:build darwin && cgo

package appshell

/*
#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"encoding/json"
	"runtime/cgo"
	"unsafe"
)

// ShowPersonalMenuPanel queues a modeless panel on the AppKit thread. done is
// called once, with -1 on dismissal or host shutdown. It must not block.
func ShowPersonalMenuPanel(panel PersonalMenuPanel, done func(int)) {
	data, err := json.Marshal(panel)
	if err != nil {
		if done != nil {
			done(-1)
		}
		return
	}
	var handle C.uintptr_t
	if done != nil {
		handle = C.uintptr_t(cgo.NewHandle(done))
	}
	raw := C.CString(string(data))
	defer C.free(unsafe.Pointer(raw))
	C.ODAppShellPresentPersonalMenuPanel(raw, handle)
}

//export opendeskAppShellDarwinPersonalMenuResponse
func opendeskAppShellDarwinPersonalMenuResponse(token C.uintptr_t, response C.int) {
	if token == 0 {
		return
	}
	handle := cgo.Handle(token)
	done := handle.Value().(func(int))
	handle.Delete()
	done(int(response))
}

type personalMenuEditorCallbacks struct {
	handle func(PersonalMenuEditorEvent) PersonalMenuEditorResult
	close  func()
}

func ShowPersonalMenuEditor(editor PersonalMenuEditor, handle func(PersonalMenuEditorEvent) PersonalMenuEditorResult, close func()) {
	data, err := json.Marshal(editor)
	if err != nil {
		close()
		return
	}
	token := C.uintptr_t(cgo.NewHandle(personalMenuEditorCallbacks{handle, close}))
	raw := C.CString(string(data))
	defer C.free(unsafe.Pointer(raw))
	C.ODAppShellPresentMenuEditor(raw, token)
}

func FocusPersonalMenuEditor() { C.ODAppShellFocusMenuEditor() }

//export opendeskAppShellDarwinMenuEditorEvent
func opendeskAppShellDarwinMenuEditorEvent(token C.uintptr_t, raw *C.char) {
	handle := cgo.Handle(token)
	callbacks := handle.Value().(personalMenuEditorCallbacks)
	if raw == nil {
		handle.Delete()
		callbacks.close()
		return
	}
	var event PersonalMenuEditorEvent
	if json.Unmarshal([]byte(C.GoString(raw)), &event) != nil {
		return
	}
	go func() {
		result, _ := json.Marshal(callbacks.handle(event))
		raw := C.CString(string(result))
		defer C.free(unsafe.Pointer(raw))
		C.ODAppShellFinishMenuEditor(token, raw)
	}()
}
