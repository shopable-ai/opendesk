package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var evidenceDigest = strings.Repeat("e", 64)
var macID = strings.Repeat("a", 24)
var winID = strings.Repeat("b", 40)

func closeReview(s ledgerSnapshot) ledgerReview {
	return ledgerReview{Version: 1, Operation: "close-pending", BoardAssetID: "synthetic-board",
		Operator: "operator", Reviewer: "reviewer", Destination: s.Token, CustodyEvidence: evidenceDigest,
		ApplicationEvidence: evidenceDigest, DeviceEvidence: evidenceDigest, Disposition: "observed-not-applied"}
}

func handoffReview(source, destination ledgerSnapshot, highWater uint32) ledgerReview {
	return ledgerReview{Version: 1, Operation: "handoff", BoardAssetID: "synthetic-board",
		Operator: "operator", Reviewer: "reviewer", Source: source.Token, Destination: destination.Token,
		CustodyEvidence: evidenceDigest, SequenceEvidence: evidenceDigest, HighWater: highWater}
}

func reviewArgs(t *testing.T, review ledgerReview) []string {
	t.Helper()
	data, err := json.Marshal(review)
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(t.TempDir(), "review.json")
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	return []string{"ledger", "apply", file, "--review-sha256", fmt.Sprintf("%x", sha256.Sum256(data))}
}

func TestReviewedPendingClosure(t *testing.T) {
	before := snapshot("windows", winID, 80, 75) // diagnostics may reserve after the pending attempt
	for _, disposition := range []string{"observed-applied", "observed-not-applied"} {
		review := closeReview(before)
		review.Disposition = disposition
		writes := 0
		record := func(sequence, pending uint32) error {
			writes++
			if sequence != 80 || pending != 0 {
				t.Fatalf("unexpected write %d/%d", sequence, pending)
			}
			return nil
		}
		got, err := applyLedgerReview(review, evidenceDigest, before, record)
		if err != nil || writes != 1 || got.Before != before || got.After != snapshot("windows", winID, 80, 0) ||
			got.Disposition != disposition || got.ReviewSHA256 != evidenceDigest {
			t.Fatalf("bad closure: %+v %v writes=%d", got, err, writes)
		}
		if _, err := applyLedgerReview(review, evidenceDigest, got.After, record); err == nil || writes != 1 {
			t.Fatal("replay wrote the ledger")
		}
	}
	for name, change := range map[string]func(*ledgerReview){
		"unknown":           func(r *ledgerReview) { r.Disposition = "unknown" },
		"no device exhibit": func(r *ledgerReview) { r.DeviceEvidence = "" },
		"no app exhibit":    func(r *ledgerReview) { r.ApplicationEvidence = "" },
		"self review":       func(r *ledgerReview) { r.Reviewer = " OPERATOR " },
		"wrong pending":     func(r *ledgerReview) { r.Destination = snapshot("windows", winID, 80, 74).Token },
		"different inode":   func(r *ledgerReview) { r.Destination = snapshot("windows", strings.Repeat("c", 40), 80, 75).Token },
		"stale reservation": func(r *ledgerReview) { r.Destination = snapshot("windows", winID, 79, 75).Token },
	} {
		t.Run(name, func(t *testing.T) {
			review := closeReview(before)
			change(&review)
			if _, err := applyLedgerReview(review, evidenceDigest, before, func(uint32, uint32) error {
				t.Fatal("rejected review reached a write")
				return nil
			}); err == nil {
				t.Fatal("invalid close was accepted")
			}
		})
	}
}

func TestHandoffVetoes(t *testing.T) {
	mac := snapshot("macos", macID, 100, 0)
	win := snapshot("windows", winID, 200, 0)
	for name, review := range map[string]ledgerReview{
		"rollback":       handoffReview(mac, win, 199),
		"no advance":     handoffReview(mac, win, 200),
		"source pending": handoffReview(snapshot("windows", winID, 200, 170), mac, 201),
		"target pending": handoffReview(mac, snapshot("windows", winID, 200, 170), 201),
		"same platform":  handoffReview(win, win, 201),
		"exhausted":      handoffReview(mac, win, sequenceLimit),
	} {
		t.Run(name, func(t *testing.T) {
			current, _, _ := parseSnapshot(review.Destination)
			if _, err := review.next(current); err == nil {
				t.Fatal("unsafe handoff accepted")
			}
		})
	}
	if receipt, err := applyLedgerReview(handoffReview(mac, win, 201), evidenceDigest, win, func(uint32, uint32) error {
		return errors.New("synthetic flush failure")
	}); err == nil || !strings.Contains(err.Error(), "reconcile read-only") || receipt != (ledgerReceipt{}) {
		t.Fatalf("flush failure did not stop release: %+v %v", receipt, err)
	}
}

func TestReviewDigestAndSchemaBeforeOpen(t *testing.T) {
	win := snapshot("windows", winID, 8, 7)
	args := reviewArgs(t, closeReview(win))
	open := func(bool, bool, uint32) (lockedLedger, error) {
		t.Fatal("opened ledger before review checks")
		return nil, nil
	}
	if _, err := ledgerCommand(append(args[:4:4], evidenceDigest), open); err == nil {
		t.Fatal("unpinned review accepted")
	}
	for _, data := range []string{
		"[]", "{\"version\":1,\"Version\":1}", "{\"extra\":true}", "{}{}", strings.Repeat(" ", 16385),
	} {
		if err := os.WriteFile(args[2], []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		args[4] = fmt.Sprintf("%x", sha256.Sum256([]byte(data)))
		if _, err := ledgerCommand(args, open); err == nil {
			t.Fatalf("malformed approved review accepted: %.100s", data)
		}
	}
}
