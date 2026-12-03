package main

// #include "hid_windows.h"
import "C"

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

type windowsLedger struct{ native C.hid_ledger }

// The executable uses the default account ledger. The path is supplied only by synthetic tests.
func windowsLedgerOpener(path string) func(bool, bool, uint32) (lockedLedger, error) {
	return func(write, provision bool, highWater uint32) (lockedLedger, error) {
		file := new(windowsLedger)
		var reason *C.char
		if path == "" {
			reason = C.hid_open_ledger(&file.native, C.bool(write), C.bool(provision), C.uint32_t(highWater))
		} else {
			wide, err := syscall.UTF16PtrFromString(path)
			if err != nil {
				return nil, err
			}
			reason = C.hid_open_ledger_path(&file.native, (*C.WCHAR)(unsafe.Pointer(wide)), C.bool(write), C.bool(provision), C.uint32_t(highWater))
		}
		if reason != nil {
			file.close()
			return nil, errors.New(C.GoString(reason))
		}
		return file, nil
	}
}

func (f *windowsLedger) snapshot() ledgerSnapshot {
	id := fmt.Sprintf("%08x%016x%016x", uint32(f.native.volume), uint64(f.native.file_index), uint64(f.native.created))
	return snapshot("windows", id, uint32(f.native.sequence), uint32(f.native.pending))
}

func (f *windowsLedger) record(sequence, pending uint32) error {
	if !C.hid_record(&f.native, C.uint32_t(sequence), C.uint32_t(pending)) {
		return errors.New("ledger_unavailable")
	}
	return nil
}

func (f *windowsLedger) close() { C.hid_close_ledger(&f.native) }
