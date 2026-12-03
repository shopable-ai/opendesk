package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyntheticRoundTripPreservesMacFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mac.sequence")
	if err := os.WriteFile(path, []byte("0000000100\n"), 0600); err != nil {
		t.Fatal(err)
	}
	inspect := []string{"ledger", "inspect"}
	macOpen := macLedgerOpener(path)
	before, err := ledgerCommand(inspect, macOpen)
	if err != nil {
		t.Fatal(err)
	}
	mac := before.(ledgerSnapshot)
	win := snapshot("windows", winID, 88, 0)
	forward, err := applyLedgerReview(handoffReview(mac, win, 101), evidenceDigest, win, func(sequence, pending uint32) error {
		win = snapshot("windows", winID, sequence, pending)
		return nil
	})
	if err != nil || win != forward.After || win.Sequence != 101 || win.Pending != 0 {
		t.Fatalf("outgoing handoff: %+v %v", forward, err)
	}
	win = snapshot("windows", winID, 120, 0)
	args := reviewArgs(t, handoffReview(win, mac, 121))
	owner, err := macOpen(false, false, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, busy := ledgerCommand(args, macOpen)
	owner.close()
	if busy == nil || !strings.Contains(busy.Error(), "cannot lock") {
		t.Fatalf("second opener did not respect lock: %v", busy)
	}
	got, err := ledgerCommand(args, macOpen)
	if err != nil {
		t.Fatal(err)
	}
	receipt := got.(ledgerReceipt)
	if receipt.Before != mac || receipt.After.Sequence != 121 ||
		strings.Split(receipt.After.Token, ":")[1] != strings.Split(mac.Token, ":")[1] {
		t.Fatalf("bad return handoff: %+v", receipt)
	}
	if read, err := ledgerCommand(inspect, macOpen); err != nil || read != receipt.After {
		t.Fatalf("bad persisted state: %+v %v", read, err)
	}
	if _, err := ledgerCommand(args, macOpen); err == nil {
		t.Fatal("old handoff was replayed")
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "0000000121\n" {
		t.Fatalf("bad Mac file bytes: %q %v", data, err)
	}
	link := path + ".link"
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	if _, err := ledgerCommand(inspect, macLedgerOpener(link)); err == nil {
		t.Fatal("accepted symlink")
	}
	if err := os.Link(path, path+".hard"); err != nil {
		t.Fatal(err)
	}
	if _, err := ledgerCommand(inspect, macOpen); err == nil {
		t.Fatal("accepted multiply linked ledger")
	}
}
