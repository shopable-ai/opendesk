package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Runs on an authorized Windows test host. The path is synthetic and no HID code runs.
func TestSyntheticWindowsPrivateLedger(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.sequence")
	open := windowsLedgerOpener(path)
	file, err := open(true, true, 19)
	if err != nil {
		t.Fatal(err)
	}
	if err := file.record(21, 20); err != nil {
		file.close()
		t.Fatal(err)
	}
	pending := file.snapshot()
	args := reviewArgs(t, closeReview(pending))
	_, busy := ledgerCommand(args, open)
	file.close()
	if busy == nil || busy.Error() != "busy" {
		t.Fatalf("maintenance did not respect the production sharing mode: %v", busy)
	}
	closed, err := ledgerCommand(args, open)
	if err != nil {
		t.Fatal(err)
	}
	after := closed.(ledgerReceipt).After
	if after.Sequence != 21 || after.Pending != 0 || closed.(ledgerReceipt).Before != pending {
		t.Fatalf("bad closure receipt: %+v", closed)
	}
	if _, err := ledgerCommand(args, open); err == nil {
		t.Fatal("accepted replay")
	}
	from := snapshot("macos", macID, 32, 0)
	moved, err := ledgerCommand(reviewArgs(t, handoffReview(from, after, 33)), open)
	if err != nil {
		t.Fatal(err)
	}
	got, err := ledgerCommand([]string{"ledger", "inspect"}, open)
	if err != nil || got != moved.(ledgerReceipt).After || after != moved.(ledgerReceipt).Before {
		t.Fatalf("bad persisted snapshot: %+v %v", got, err)
	}
	bytes, err := os.ReadFile(path)
	if err != nil || string(bytes) != "0000000033\n0000000000\n" {
		t.Fatalf("bad Windows file bytes: %q %v", bytes, err)
	}
}
