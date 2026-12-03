package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

const sequenceLimit = uint32(1<<32 - 1)

var errLedgerUsage = errors.New("usage: ledger inspect | ledger provision --high-water DECIMAL (Windows only) | ledger apply REVIEW.json --review-sha256 SHA256")

type ledgerSnapshot struct {
	Sequence uint32 `json:"lastReservedSequence"`
	Pending  uint32 `json:"pendingSequence"`
	Token    string `json:"reviewSnapshot"`
}

func snapshot(platform, id string, sequence, pending uint32) ledgerSnapshot {
	return ledgerSnapshot{sequence, pending, fmt.Sprintf("%s:%s:%010d:%010d", platform, id, sequence, pending)}
}

func parseSnapshot(token string) (ledgerSnapshot, string, bool) {
	var platform, id string
	var sequence, pending uint32
	parts := strings.Split(token, ":")
	if len(parts) != 4 || (parts[0] != "windows" && parts[0] != "macos") {
		return ledgerSnapshot{}, "", false
	}
	platform, id = parts[0], parts[1]
	idBytes, err := hex.DecodeString(id)
	if err != nil || strings.ToLower(id) != id ||
		(platform == "macos" && len(idBytes) != 12) || (platform == "windows" && len(idBytes) != 20) {
		return ledgerSnapshot{}, "", false
	}
	_, err = fmt.Sscanf(parts[2]+":"+parts[3], "%d:%d", &sequence, &pending)
	parsed := snapshot(platform, id, sequence, pending)
	return parsed, platform, err == nil && token == parsed.Token && pending <= sequence &&
		(platform != "macos" || (pending == 0 && sequence != 0))
}

type ledgerReview struct {
	Version             int    `json:"version"`
	Operation           string `json:"operation"`
	BoardAssetID        string `json:"boardAssetId"`
	Operator            string `json:"operator"`
	Reviewer            string `json:"reviewer"`
	Destination         string `json:"destination"`
	Source              string `json:"source,omitempty"`
	HighWater           uint32 `json:"highWater,omitempty"`
	CustodyEvidence     string `json:"custodyEvidenceSha256"`
	SequenceEvidence    string `json:"sequenceEvidenceSha256,omitempty"`
	ApplicationEvidence string `json:"applicationEvidenceSha256,omitempty"`
	DeviceEvidence      string `json:"deviceEvidenceSha256,omitempty"`
	Disposition         string `json:"disposition,omitempty"`
}

type ledgerReceipt struct {
	Operation    string         `json:"operation"`
	BoardAssetID string         `json:"boardAssetId"`
	ReviewSHA256 string         `json:"reviewSha256"`
	Disposition  string         `json:"reviewedDisposition,omitempty"`
	Before       ledgerSnapshot `json:"before"`
	After        ledgerSnapshot `json:"after"`
}

func digestString(value string) bool {
	decoded, err := hex.DecodeString(value)
	return err == nil && len(decoded) == sha256.Size && strings.ToLower(value) == value
}

func readLedgerReview(path, digest string) (ledgerReview, error) {
	var review ledgerReview
	if !digestString(digest) {
		return review, errors.New("expected lowercase SHA-256 of the approved review")
	}
	file, err := os.Open(path)
	if err != nil {
		return review, err
	}
	defer file.Close()
	const maxReview = 16 * 1024
	data, err := io.ReadAll(io.LimitReader(file, maxReview+1))
	if err != nil {
		return review, err
	}
	if len(data) > maxReview || fmt.Sprintf("%x", sha256.Sum256(data)) != digest || !json.Valid(data) {
		return review, errors.New("invalid review file or approved SHA-256 mismatch")
	}
	// Reject duplicate keys so a reviewer and the tool cannot read different values.
	decoder := json.NewDecoder(bytes.NewReader(data))
	first, err := decoder.Token()
	if err != nil || first != json.Delim('{') {
		return review, errors.New("expected a review object")
	}
	seen := make(map[string]bool)
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return review, err
		}
		name := strings.ToLower(key.(string))
		if seen[name] {
			return review, errors.New("duplicate review field")
		}
		seen[name] = true
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return review, err
		}
	}
	decoder = json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	err = decoder.Decode(&review)
	return review, err
}

type lockedLedger interface {
	snapshot() ledgerSnapshot
	record(uint32, uint32) error
	close()
}

func runLedgerCommand(args []string, defaultOpen func(bool, bool, uint32) (lockedLedger, error), output, stderr io.Writer) int {
	result, err := ledgerCommand(args, defaultOpen)
	if err == nil {
		err = json.NewEncoder(output).Encode(result)
		if err != nil {
			err = fmt.Errorf("could not emit ledger receipt; inspect before proceeding: %w", err)
		}
	}
	if err != nil {
		fmt.Fprintln(stderr, err)
		if errors.Is(err, errLedgerUsage) {
			return 2
		}
		return 1
	}
	return 0
}

func ledgerCommand(args []string, open func(bool, bool, uint32) (lockedLedger, error)) (any, error) {
	if len(args) == 5 && args[0] == "ledger" && args[1] == "apply" && args[3] == "--review-sha256" {
		review, err := readLedgerReview(args[2], args[4])
		if err != nil {
			return nil, err
		}
		file, err := open(true, false, 0)
		if err != nil {
			return nil, err
		}
		defer file.close()
		return applyLedgerReview(review, args[4], file.snapshot(), file.record)
	}
	provision, highWater, ok := ledgerArgs(args)
	if !ok {
		return nil, errLedgerUsage
	}
	file, err := open(provision, provision, highWater)
	if err != nil {
		return nil, err
	}
	defer file.close()
	return file.snapshot(), nil
}

func (r ledgerReview) next(current ledgerSnapshot) (uint32, error) {
	operator, reviewer := strings.TrimSpace(r.Operator), strings.TrimSpace(r.Reviewer)
	if r.Version != 1 || strings.TrimSpace(r.BoardAssetID) == "" || operator == "" || reviewer == "" ||
		strings.EqualFold(operator, reviewer) || !digestString(r.CustodyEvidence) {
		return 0, errors.New("review needs board custody evidence and distinct operator and reviewer")
	}
	destination, destinationOS, ok := parseSnapshot(r.Destination)
	if !ok || destination != current {
		return 0, errors.New("destination snapshot mismatch; inspect and obtain a fresh review before any mutation")
	}
	switch r.Operation {
	case "close-pending":
		if destinationOS == "windows" && current.Pending != 0 && r.Source == "" && r.HighWater == 0 &&
			r.SequenceEvidence == "" && digestString(r.ApplicationEvidence) && digestString(r.DeviceEvidence) &&
			(r.Disposition == "observed-applied" || r.Disposition == "observed-not-applied") {
			return current.Sequence, nil
		}
	case "handoff":
		source, sourceOS, ok := parseSnapshot(r.Source)
		if ok && sourceOS != destinationOS && source.Pending == 0 && current.Pending == 0 &&
			r.HighWater > source.Sequence && r.HighWater > current.Sequence && r.HighWater < sequenceLimit &&
			digestString(r.SequenceEvidence) && r.Disposition == "" && r.ApplicationEvidence == "" && r.DeviceEvidence == "" {
			return r.HighWater, nil
		}
	}
	return 0, errors.New("review does not authorize this ledger transition; keep the board quarantined")
}

// The caller owns the production ledger lock from snapshot through the flushed write.
func applyLedgerReview(review ledgerReview, digest string, current ledgerSnapshot, record func(uint32, uint32) error) (ledgerReceipt, error) {
	sequence, err := review.next(current)
	if err != nil {
		return ledgerReceipt{}, err
	}
	if err := record(sequence, 0); err != nil {
		return ledgerReceipt{}, fmt.Errorf("ledger write or flush uncertain; freeze both hosts and reconcile read-only: %w", err)
	}
	parts := strings.Split(current.Token, ":")
	return ledgerReceipt{review.Operation, review.BoardAssetID, digest, review.Disposition,
		current, snapshot(parts[0], parts[1], sequence, 0)}, nil
}
