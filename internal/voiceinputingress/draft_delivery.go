package voiceinputingress

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const draftKind = "opendesk-panel"
const maxDraftPayload = 64 * 1024

type draftRequest struct {
	Version  int    `json:"version"`
	ID       string `json:"deliveryId"`
	Segment  string `json:"segmentId"`
	Sender   string `json:"senderId"`
	Receiver string `json:"targetDeviceId"`
	Epoch    string `json:"pairingEpoch"`
	Sequence int64  `json:"sequence"`
	Kind     string `json:"kind"`
	Format   int    `json:"formatVersion"`
	Payload  string `json:"payload"`
	Hash     string `json:"payloadHash"`
	Binding  string `json:"bindingId"`
}

type draftAnchor struct {
	Document   string `json:"documentId"`
	Generation int    `json:"documentGeneration"`
	Revision   int64  `json:"revision"`
	Start      int    `json:"rangeStart"`
	End        int    `json:"rangeEnd"`
	Unit       string `json:"rangeUnit"`
	Hash       string `json:"rangeHash"`
	Kind       string `json:"targetRef"`
}

type draftReceipt struct {
	draftRequest
	ReceiptID   string       `json:"receiptId"`
	State       string       `json:"state"`
	Revision    int          `json:"revision"`
	ApplyStatus string       `json:"applyStatus"`
	Reason      string       `json:"reason,omitempty"`
	Anchor      *draftAnchor `json:"appliedAnchor,omitempty"`
}

type draftJob struct {
	request  draftRequest
	receipt  draftReceipt
	listener *Listener
	done     chan struct{}
	expires  time.Time
	claimed  bool
	result   draftReceipt
}

type draftDelivery struct {
	db       *sql.DB
	binding  string
	revision int64
	job      *draftJob
}

type draftStore interface {
	openDraftDB() (*sql.DB, error)
}

func openDraftDB(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	_, err = db.Exec(`
 PRAGMA synchronous = FULL;
 CREATE TABLE IF NOT EXISTS draft_receipts (
    epoch TEXT NOT NULL,
    id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    receipt TEXT NOT NULL,
    PRIMARY KEY (epoch, id),
    UNIQUE (epoch, sequence)
 ) WITHOUT ROWID;`)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

// ControlDraft is called only by the receiver's local App Shell. It limits LAN
// writes to the explicitly selected, read-only panel document.
func (h *PairingHost) ControlDraft(ctx context.Context, action, argument string) (map[string]any, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if h.closed {
		return nil, errors.New("LAN pairing host is closed")
	}
	d := &h.draft
	switch action {
	case "bind":
		if d.db == nil {
			store, ok := h.store.(draftStore)
			if !ok {
				return nil, errors.New("draft receipt storage unavailable")
			}
			db, err := store.openDraftDB()
			if err != nil {
				return nil, err
			}
			d.db = db
		}
		binding, err := newUUID()
		if err != nil {
			return nil, err
		}
		d.binding, d.revision = binding, 0
		return nil, nil
	case "unbind":
		d.binding = ""
		if d.job != nil && !d.job.claimed {
			h.completeDraft("NOT_APPLIED", "REJECTED", "TARGET_BINDING_CHANGED", nil)
		}
		return nil, nil
	case "take":
		job := d.job
		if job == nil || job.claimed {
			return nil, nil
		}
		if !h.canWriteDraft(job) {
			h.completeDraft("NOT_APPLIED", "REJECTED", "TARGET_BINDING_CHANGED", nil)
			return nil, nil
		}
		job.claimed = true
		return map[string]any{"id": job.receipt.ReceiptID, "text": job.request.Payload}, nil
	case "allowed":
		job := d.job
		return map[string]any{"allowed": job != nil && job.claimed && job.receipt.ReceiptID == argument && h.canWriteDraft(job)}, nil
	case "complete":
		var completion struct {
			ID    string `json:"id"`
			State string `json:"state"`
			Start int    `json:"start"`
		}
		if !decodePairBody([]byte(argument), &completion) {
			return nil, errors.New("invalid draft completion")
		}
		job := d.job
		if job == nil || !job.claimed || job.receipt.ReceiptID != completion.ID {
			return nil, errors.New("stale draft completion")
		}
		switch completion.State {
		case "APPLIED":
			if completion.Start < 0 || completion.Start > 2*maxDraftPayload-len(job.request.Payload) {
				return nil, errors.New("invalid draft write range")
			}
			d.revision++
			anchor := &draftAnchor{Document: job.request.Binding, Generation: 1, Revision: d.revision,
				Start: completion.Start, End: completion.Start + len(job.request.Payload), Unit: "utf8_bytes", Hash: job.request.Hash, Kind: draftKind}
			return map[string]any{"saved": h.completeDraft("APPLIED", "PROVED", "", anchor)}, nil
		case "NOT_APPLIED":
			return map[string]any{"saved": h.completeDraft("NOT_APPLIED", "REJECTED", "EDITOR_NOT_READY", nil)}, nil
		case "UNKNOWN":
			return map[string]any{"saved": h.completeDraft("UNKNOWN", "UNCERTAIN", "READBACK_UNCONFIRMED", nil)}, nil
		}
	}
	return nil, errors.New("unsupported draft action")
}

func (h *PairingHost) canWriteDraft(job *draftJob) bool {
	return time.Now().Before(job.expires) && h.checkListener() && h.listener == job.listener && !h.paused &&
		h.draft.binding == job.request.Binding && h.currentPeer(job.request.Epoch)
}

func (h *PairingHost) draftHealth(peer Peer) map[string]any {
	d := &h.draft
	result := map[string]any{"version": 1, "deviceId": peer.TargetDeviceID, "senderId": peer.SenderID, "pairingEpoch": peer.Epoch,
		"receiveReady": false, "applyReady": false, "capabilities": map[string]bool{"panelDraftV1": true}}
	switch {
	case h.paused:
		result["receiveBlockReason"] = "receiver-paused"
	case d.binding == "":
		result["receiveBlockReason"] = "panel-draft-unbound"
	default:
		result["receiveReady"], result["applyReady"] = true, true
		result["target"] = map[string]string{"id": d.binding, "kind": draftKind, "label": "OpenDesk 面板文稿"}
	}
	return result
}

func (h *PairingHost) draftReceipt(ctx context.Context, epoch, id string) (draftReceipt, error) {
	var receipt draftReceipt
	d := &h.draft
	if d.db == nil {
		// A previous process may have journaled an incomplete delivery, even if
		// this process hasn't selected a draft yet.
		store, ok := h.store.(draftStore)
		if !ok {
			return receipt, sql.ErrNoRows
		}
		db, err := store.openDraftDB()
		if err != nil {
			return receipt, err
		}
		d.db = db
	}
	var raw []byte
	if err := d.db.QueryRowContext(ctx, "SELECT receipt FROM draft_receipts WHERE epoch = ? AND id = ?", epoch, id).Scan(&raw); err != nil {
		return receipt, err
	}
	err := json.Unmarshal(raw, &receipt)
	return receipt, err
}

func draftReply(receipt draftReceipt) (int, []byte) {
	// The payload itself never enters the database or the receipt.
	encoded, err := json.Marshal(receipt)
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &fields); err != nil {
		return pairError(503, "NOT_READY")
	}
	for _, field := range []string{"kind", "formatVersion", "payload", "bindingId"} {
		delete(fields, field)
	}
	return pairReply(200, fields)
}

func (h *PairingHost) queryDraft(ctx context.Context, peer Peer, id string) (int, []byte) {
	if job := h.draft.job; job != nil && job.request.Epoch == peer.Epoch && job.request.ID == id {
		receipt := job.receipt
		receipt.State, receipt.ApplyStatus, receipt.Reason, receipt.Revision = "APPLYING", "IN_PROGRESS", "", 1
		return draftReply(receipt)
	}
	receipt, err := h.draftReceipt(ctx, peer.Epoch, id)
	if errors.Is(err, sql.ErrNoRows) {
		return pairError(404, "NOT_FOUND")
	}
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	return draftReply(receipt)
}

func (h *PairingHost) acceptDraft(ctx context.Context, peer Peer, body []byte) (int, []byte) {
	var input draftRequest
	if !decodePairBody(body, &input) || input.Version != 1 || input.Format != 1 ||
		!uuid.MatchString(input.ID) || !uuid.MatchString(input.Segment) || !uuid.MatchString(input.Binding) ||
		input.Sequence < 1 || input.Sequence > (1<<53)-1 || (input.Kind != "segment" && input.Kind != "draft") ||
		input.Payload == "" || strings.ContainsRune(input.Payload, 0) || hashToken(input.Payload) != input.Hash {
		return pairError(400, "INVALID_REQUEST")
	}
	if len(input.Payload) > maxDraftPayload {
		return pairError(413, "PAYLOAD_TOO_LARGE")
	}
	if input.Epoch != peer.Epoch || input.Receiver != peer.TargetDeviceID || input.Sender != peer.SenderID {
		return pairError(403, "TARGET_MISMATCH")
	}
	h.mu.Lock()
	job, status, reply := h.queueDraft(ctx, peer, input)
	h.mu.Unlock()
	if job == nil {
		return status, reply
	}
	timer := time.NewTimer(3 * time.Second)
	defer timer.Stop()
	select {
	case <-job.done:
		return draftReply(job.result)
	case <-timer.C:
	case <-ctx.Done():
	}
	return pairError(503, "RECEIPT_PENDING")
}

func (h *PairingHost) queueDraft(ctx context.Context, peer Peer, input draftRequest) (*draftJob, int, []byte) {
	fail := func(status int, code string) (*draftJob, int, []byte) {
		status, body := pairError(status, code)
		return nil, status, body
	}
	if ctx.Err() != nil || !h.checkListener() {
		return fail(503, "NOT_READY")
	}
	if !h.currentPeer(peer.Epoch) {
		return fail(403, "EPOCH_REVOKED")
	}
	h.lastContact[peer.Epoch] = time.Now()
	d := &h.draft
	payload := input.Payload
	input.Payload = ""
	prior, err := h.draftReceipt(ctx, peer.Epoch, input.ID)
	if err == nil {
		if prior.draftRequest != input {
			return fail(409, "ID_CONFLICT")
		}
		if job := d.job; job != nil && job.receipt.ReceiptID == prior.ReceiptID {
			return job, 0, nil
		}
		status, body := draftReply(prior)
		return nil, status, body
	}
	if !errors.Is(err, sql.ErrNoRows) || d.db == nil {
		return fail(503, "NOT_READY")
	}
	if h.paused {
		return fail(503, "PAUSED")
	}
	if input.Binding != d.binding {
		return fail(409, "TARGET_BINDING_CHANGED")
	}
	if d.job != nil {
		if d.job.claimed || time.Now().Before(d.job.expires) {
			return fail(429, "BUSY")
		}
		h.completeDraft("NOT_APPLIED", "REJECTED", "EDITOR_NOT_READY", nil)
	}
	receiptID, err := newUUID()
	if err != nil {
		return fail(503, "NOT_READY")
	}
	receipt := draftReceipt{draftRequest: input, ReceiptID: receiptID, State: "UNKNOWN", Revision: 2,
		ApplyStatus: "UNCERTAIN", Reason: "READBACK_UNCONFIRMED"}
	raw, err := json.Marshal(receipt)
	if err != nil {
		return fail(503, "NOT_READY")
	}
	inserted, err := d.db.ExecContext(ctx, `INSERT INTO draft_receipts (epoch,id,sequence,receipt)
  SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM draft_receipts WHERE epoch = ? AND sequence >= ?)`,
		peer.Epoch, input.ID, input.Sequence, string(raw), peer.Epoch, input.Sequence)
	if err != nil {
		return fail(503, "NOT_READY")
	}
	count, err := inserted.RowsAffected()
	if err != nil {
		return fail(503, "NOT_READY")
	}
	if count != 1 {
		return fail(409, "STALE_SEQUENCE")
	}
	input.Payload = payload
	job := &draftJob{request: input, receipt: receipt, listener: h.listener, done: make(chan struct{}), expires: time.Now().Add(5 * time.Second)}
	d.job = job
	return job, 0, nil
}

func (h *PairingHost) completeDraft(state, apply, reason string, anchor *draftAnchor) bool {
	d := &h.draft
	job := d.job
	d.job = nil
	job.result = job.receipt
	final := job.receipt
	final.State, final.ApplyStatus, final.Reason, final.Anchor, final.Revision = state, apply, reason, anchor, final.Revision+1
	defer close(job.done)
	raw, err := json.Marshal(final)
	if err != nil {
		return false
	}
	_, err = d.db.Exec("UPDATE draft_receipts SET receipt = ? WHERE epoch = ? AND id = ?", string(raw), final.Epoch, final.ID)
	if err != nil {
		return false
	}
	job.result = final
	return true
}
