package main

/*
#cgo CFLAGS: -std=c11 -Wall -Wextra -Werror -I${SRCDIR}/../../../internal/esp32usbhid/codec
#cgo LDFLAGS: -lwinusb -lsetupapi -lole32 -loleaut32 -ladvapi32 -lshell32 -luser32 -luuid
#include "hid_windows.h"
*/
import "C"

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/signal"
	"unicode/utf16"
)

func run(ctx context.Context, req request) map[string]any {
	args := C.hid_request{
		device: C.uint64_t(req.device), window: C.uint64_t(req.window), cursor: C.uint32_t(req.cursor),
		pid: C.uint32_t(req.pid), layout: C.uint32_t(req.layout), usage: C.uint8_t(req.usage),
	}
	for i, unit := range utf16.Encode([]rune(req.focus)) {
		args.focus[i] = C.WCHAR(unit)
	}
	cancel := C.CreateEventW(nil, C.TRUE, C.FALSE, nil)
	if cancel == nil {
		return map[string]any{"state": "unavailable", "reason": "unavailable"}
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
		return map[string]any{"state": "cancelled", "reason": "cancelled"}
	}
	var got C.hid_result
	C.hid_run(&args, &got, cancel)
	result := map[string]any{"state": C.GoString(got.state)}
	if got.reason != nil {
		result["reason"] = C.GoString(got.reason)
	}
	if got.device != 0 {
		result["deviceId"] = fmt.Sprintf("%016x", uint64(got.device))
	}
	if got.firmware[0] != 0 {
		result["firmware"] = C.GoString(&got.firmware[0])
	}
	if got.cursor != 0 {
		result["cursor"] = displayCursor(uint64(got.device), uint32(got.cursor))
	}
	if got.observed {
		result["status"] = map[string]any{"connectionFlags": got.connection, "stuckFlags": got.stuck,
			"queueDepth": got.queue, "lastExecutedSequence": got.last_executed}
	}
	if got.pending != 0 {
		result["pendingSequence"] = got.pending
	}
	if got.sequence != 0 {
		result["sequence"], result["usage"] = got.sequence, req.usage
		result["txMonotonicNs"] = fmt.Sprint(got.tx_ns)
		result["release"] = "unverified"
		if got.released {
			result["release"] = "verified"
		}
	}
	if got.ack != 0 {
		result["ack"] = map[string]any{"acknowledgedSequence": got.ack, "frameHex": C.GoString(&got.frame_hex[0]),
			"commandAccepted": true, "commandExecuted": true, "hidReportSent": true, "resultCode": 0}
	}
	return result
}

func main() {
	if len(os.Args) != 1 {
		os.Exit(runLedgerCommand(os.Args[1:], windowsLedgerOpener(""), os.Stdout, os.Stderr))
	}
	data, err := io.ReadAll(io.LimitReader(os.Stdin, maxRequest+1))
	if err != nil {
		data = nil
	}
	req, reply := parseWire(data)
	if reply.Error == nil {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
		defer stop()
		reply.OK = true
		reply.Result = run(ctx, req)
	}
	if json.NewEncoder(os.Stdout).Encode(reply) != nil {
		os.Exit(1)
	}
}
