//go:build cgo

package esp32usbhid

/*
#cgo CFLAGS: -DC2_RUNTIME -fobjc-arc -I${SRCDIR}/codec -Wno-deprecated-declarations
#cgo darwin LDFLAGS: -framework AppKit -framework ApplicationServices -framework Carbon -framework IOKit
#include <mach/mach_time.h>
#include <stdlib.h>
#include "transport_darwin.h"
void c2_run_runtime(c2_request_t *request, c2_target_t *target, c2_result_t *result);
*/
import "C"

import (
	"context"
	"unsafe"
)

const Supported = true

func platformRun(ctx context.Context, request Request) Result {
	cancellation := C.c2_cancel_new()
	if cancellation == nil {
		return Result{State: "unavailable", Reason: "unavailable"}
	}
	defer C.free(unsafe.Pointer(cancellation))
	accepted := make(chan uint64, 1)
	stop := context.AfterFunc(ctx, func() {
		C.c2_cancel_request(cancellation)
		accepted <- uint64(C.mach_absolute_time())
	})
	args := C.c2_request_t{
		expected_device: C.uint64_t(request.Device), expected_cursor: C.uint32_t(request.Cursor),
		usage: C.uint8_t(request.Usage), cancel: cancellation,
	}
	if ledger, ok := configuredLedger(); ok {
		args.ledger_path = C.CString(ledger.Path)
		defer C.free(unsafe.Pointer(args.ledger_path))
		args.ledger_dev, args.ledger_ino = C.dev_t(ledger.Device), C.ino_t(ledger.Inode)
	}
	target := C.c2_target_t{pid: C.pid_t(request.PID), window: C.uint32_t(request.Window)}
	if request.Focus != "" {
		target.focus = C.CString(request.Focus)
		defer C.free(unsafe.Pointer(target.focus))
	}
	if request.InputSource != "" {
		target.input_source = C.CString(request.InputSource)
		defer C.free(unsafe.Pointer(target.input_source))
	}
	var native C.c2_result_t
	C.c2_run_runtime(&args, &target, &native)
	var acceptedTicks uint64
	if !stop() {
		acceptedTicks = <-accepted
	}
	return Result{
		State: C.GoString(native.state), Reason: C.GoString(native.reason), Firmware: C.GoString(&native.firmware[0]),
		FrameHex: C.GoString(&native.ack_frame_hex[0]), Device: uint64(native.device), Cursor: uint32(native.cursor),
		Sequence: uint32(native.sequence), TxMonotonicNS: uint64(native.tx_monotonic_ns), CancelMonotonicTicks: acceptedTicks,
		Ack: uint32(native.acknowledged_sequence), Connection: uint16(native.connection_flags),
		Stuck: uint16(native.stuck_flags), Queue: uint16(native.queue_depth), LastExecuted: uint32(native.last_executed),
		Observed: bool(native.status_observed), Released: bool(native.release_verified),
	}
}
