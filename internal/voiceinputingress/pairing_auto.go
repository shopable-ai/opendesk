package voiceinputingress

import (
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"net/http"
	"net/netip"
	"slices"
	"time"

	"opendesk/internal/voiceinputingress/pairingcode"
)

// The receiver and Voice Input web bridge share this v1 wire contract. Coordinate
// any changes to the routes, fields, or exporter label with both sides.
const autoPairingExporter = "EXPORTER-OpenDesk-Auto-Pairing-v1"

type autoPairingRequest struct {
	id, sender, name, digest string
	listener                 *Listener
	expires                  time.Time
	proof                    [32]byte
	credentials              *pairingcode.Credentials
}

func (h *PairingHost) clearAutoRequest() {
	if h.autoRequest != nil {
		clear(h.autoRequest.proof[:])
		h.autoRequest = nil
	}
}

func (h *PairingHost) currentAutoRequest(now time.Time) *autoPairingRequest {
	pending := h.autoRequest
	if pending == nil || !h.autoPairingActive(now, h.listener != nil) ||
		pending.listener != h.listener || !now.Before(pending.expires) {
		h.clearAutoRequest()
		return nil
	}
	return pending
}

func (h *PairingHost) startAutoPairing(r *http.Request, body []byte) (int, []byte) {
	var input struct {
		Version int    `json:"version"`
		Sender  string `json:"senderId"`
		Target  string `json:"targetDeviceId"`
		Name    string `json:"name"`
		Nonce   string `json:"nonce"`
		Digest  string `json:"tokenDigest"`
	}
	if !decodePairBody(body, &input) {
		return pairError(400, "INVALID_REQUEST")
	}
	if input.Version != 1 {
		return pairError(426, "VERSION_UNSUPPORTED")
	}
	nonce, ok := pairingcode.Decode(input.Nonce, 32)
	digest, err := hex.DecodeString(input.Digest)
	if !ok || err != nil || len(digest) != sha256.Size || hex.EncodeToString(digest) != input.Digest ||
		!uuid.MatchString(input.Sender) || !validName(input.Name) {
		return pairError(400, "INVALID_REQUEST")
	}
	if input.Target != h.state.DeviceID {
		return pairError(403, "PAIRING_IDENTITY_MISMATCH")
	}
	now := time.Now()
	if !h.autoPairingActive(now, h.listener != nil) {
		return pairError(410, "PAIRING_REQUEST_UNAVAILABLE")
	}
	if pending := h.currentAutoRequest(now); pending != nil && pending.credentials == nil {
		return pairError(409, "PAIRING_BUSY")
	}
	if r.TLS == nil || r.TLS.Version != tls.VersionTLS13 || !r.TLS.HandshakeComplete {
		return pairError(403, "PAIRING_CHANNEL_MISMATCH")
	}
	proof, err := r.TLS.ExportKeyingMaterial(autoPairingExporter, nonce, 32)
	if err != nil {
		return pairError(403, "PAIRING_CHANNEL_MISMATCH")
	}
	defer clear(proof)
	remote, _ := netip.ParseAddrPort(r.RemoteAddr)
	if !h.allowStart(remote.Addr().Unmap().WithZone(""), now) {
		return pairError(429, "RATE_LIMIT")
	}
	id, err := newUUID()
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	expires := now.Add(autoPairingWindow)
	if h.autoUntil.Before(expires) {
		expires = h.autoUntil
	}
	h.clearAutoRequest()
	h.autoRequest = &autoPairingRequest{
		id: id, sender: input.Sender, name: input.Name, digest: input.Digest,
		listener: h.listener, expires: expires, proof: [32]byte(proof),
	}
	return pairReply(200, map[string]any{"version": 1, "requestId": id})
}

func (h *PairingHost) finishAutoPairing(r *http.Request, body []byte) (int, []byte) {
	var input struct {
		Version int    `json:"version"`
		ID      string `json:"requestId"`
		Proof   string `json:"proof"`
	}
	if !decodePairBody(body, &input) {
		return pairError(400, "INVALID_REQUEST")
	}
	if input.Version != 1 {
		return pairError(426, "VERSION_UNSUPPORTED")
	}
	proof, ok := pairingcode.Decode(input.Proof, 32)
	if !ok || !uuid.MatchString(input.ID) {
		return pairError(400, "INVALID_REQUEST")
	}
	defer clear(proof)
	pending := h.currentAutoRequest(time.Now())
	if pending == nil || pending.id != input.ID {
		return pairError(410, "PAIRING_REQUEST_UNAVAILABLE")
	}
	if subtle.ConstantTimeCompare(proof, pending.proof[:]) != 1 {
		return pairError(403, "PAIRING_PROOF_FAILED")
	}
	if pending.credentials != nil {
		if !slices.ContainsFunc(h.state.Devices, func(device pairedDevice) bool {
			return device.Epoch == pending.credentials.Epoch && !device.Revoked
		}) {
			return pairError(410, "PAIRING_REQUEST_UNAVAILABLE")
		}
		return pairReply(200, pending.credentials)
	}
	status, response := h.persistPairing(r.Context(), pending.sender, pending.name, pending.digest, pending)
	if status == 409 {
		h.clearAutoRequest()
	}
	return status, response
}
