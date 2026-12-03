//go:build cgo

package esp32usbhid

/*
#cgo CFLAGS: -std=c11 -Wall -Wextra -Werror -I${SRCDIR}/codec
#cgo LDFLAGS: -lwinusb -lsetupapi -lole32 -loleaut32 -ladvapi32 -lshell32 -luser32 -luuid
#include "hid_windows.h"
*/
import "C"

import (
	"context"
	"strconv"
	"strings"
	"unicode/utf16"
)

const Supported = true

func platformRun(ctx context.Context, req Request) Result {
	args := C.hid_request{
		device: C.uint64_t(req.Device),
		window: C.uint64_t(req.Window),
		cursor: C.uint32_t(req.Cursor),
		pid:    C.uint32_t(req.PID),
		usage:  C.uint8_t(req.Usage),
	}
	if req.InputSource != "" {
		layout, err := strconv.ParseUint(strings.TrimPrefix(req.InputSource, "0x"), 16, 32)
		if err != nil || layout == 0 {
			return Result{State: "invalid_params", Reason: "invalid_params"}
		}
		args.layout = C.uint32_t(layout)
	}
	for i, unit := range utf16.Encode([]rune(req.Focus)) {
		args.focus[i] = C.WCHAR(unit)
	}

	cancel := C.CreateEventW(nil, C.TRUE, C.FALSE, nil)
	if cancel == nil {
		return Result{State: "unavailable", Reason: "unavailable"}
	}
	defer C.CloseHandle(cancel)

	signaled := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		C.SetEvent(cancel)
		close(signaled)
	})
	defer func() {
		// Join a started callback before closing its event.
		if !stop() {
			<-signaled
		}
	}()
	if ctx.Err() != nil {
		return Result{State: "cancelled", Reason: "cancelled"}
	}

	var got C.hid_result
	C.hid_run(&args, &got, cancel)
	return Result{
		State:         C.GoString(got.state),
		Reason:        C.GoString(got.reason),
		Firmware:      C.GoString(&got.firmware[0]),
		FrameHex:      C.GoString(&got.frame_hex[0]),
		Device:        uint64(got.device),
		TxMonotonicNS: uint64(got.tx_ns),
		Cursor:        uint32(got.cursor),
		Sequence:      uint32(got.sequence),
		Pending:       uint32(got.pending),
		LastExecuted:  uint32(got.last_executed),
		Ack:           uint32(got.ack),
		Connection:    uint16(got.connection),
		Stuck:         uint16(got.stuck),
		Queue:         uint16(got.queue),
		Observed:      bool(got.observed),
		Released:      bool(got.released),
	}
}
