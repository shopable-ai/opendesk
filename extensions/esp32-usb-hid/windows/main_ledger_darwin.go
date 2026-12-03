package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

type macLedger struct {
	file  *os.File
	state ledgerSnapshot
}

func macLedgerOpener(path string) func(bool, bool, uint32) (lockedLedger, error) {
	return func(write, provision bool, _ uint32) (lockedLedger, error) {
		if provision || !filepath.IsAbs(path) {
			return nil, errors.New("macOS requires the absolute path of an existing C2 ledger")
		}
		mode := syscall.O_RDONLY
		if write {
			mode = syscall.O_RDWR
		}
		fd, err := syscall.Open(path, mode|syscall.O_NOFOLLOW|syscall.O_CLOEXEC|syscall.O_NONBLOCK, 0)
		if err != nil {
			return nil, err
		}
		file := os.NewFile(uintptr(fd), path)
		if err := syscall.Flock(fd, syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
			file.Close()
			return nil, fmt.Errorf("cannot lock Mac ledger: %w", err)
		}
		var info syscall.Stat_t
		if err := syscall.Fstat(fd, &info); err != nil || info.Mode&syscall.S_IFMT != syscall.S_IFREG ||
			info.Nlink != 1 || info.Uid != uint32(os.Getuid()) || info.Mode&077 != 0 || info.Size != 11 {
			file.Close()
			return nil, errors.New("expected the original private, initialized Mac C2 ledger")
		}
		id := fmt.Sprintf("%08x%016x", uint32(info.Dev), info.Ino)
		var text [11]byte
		if _, err := file.ReadAt(text[:], 0); err == nil && text[10] == '\n' {
			state, _, ok := parseSnapshot("macos:" + id + ":" + string(text[:10]) + ":0000000000")
			if ok {
				return &macLedger{file, state}, nil
			}
		}
		file.Close()
		return nil, errors.New("malformed Mac C2 ledger")
	}
}

func (f *macLedger) snapshot() ledgerSnapshot { return f.state }

func (f *macLedger) record(sequence, pending uint32) error {
	if pending != 0 || sequence <= f.state.Sequence {
		return errors.New("Mac handoff requires a strictly increasing reservation")
	}
	if _, err := f.file.WriteAt([]byte(fmt.Sprintf("%010d\n", sequence)), 0); err != nil {
		return err
	}
	return f.file.Sync()
}

func (f *macLedger) close() { f.file.Close() }

func main() {
	if len(os.Args) < 4 || os.Args[1] != "--mac-ledger" {
		fmt.Fprintln(os.Stderr, "usage: c2-ledger-mac --mac-ledger ABSOLUTE_PATH ledger inspect | ledger apply REVIEW.json --review-sha256 SHA256")
		os.Exit(2)
	}
	os.Exit(runLedgerCommand(os.Args[3:], macLedgerOpener(os.Args[2]), os.Stdout, os.Stderr))
}
