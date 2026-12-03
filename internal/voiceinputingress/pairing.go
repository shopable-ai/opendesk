package voiceinputingress

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/netip"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/mendsec/cpace"
	"opendesk/internal/voiceinputingress/pairingcode"
	"opendesk/pkg/securestore"
)

const (
	pairingRateWindow = 120 * time.Second
	attemptLifetime   = 20 * time.Second
	attemptLimit      = 8
	startsPerIP       = 4
	startsTotal       = 16
	deviceLimit       = 48
	pairingStateKey   = "paired-devices-v1"
)

var pairingScopes = []string{"receive", "query", "cancel", "self_revoke"}

type pairedDevice struct {
	Name     string `json:"name"`
	SenderID string `json:"senderId"`
	Epoch    string `json:"epoch"`
	Digest   string `json:"digest"`
	Revoked  bool   `json:"revoked,omitempty"`
}

type pairedState struct {
	DeviceID string         `json:"deviceId"`
	Devices  []pairedDevice `json:"devices"`
}

type pairingAttempt struct {
	sender, name   string
	nonce, channel []byte
	responder      *cpace.Responder
	expires        time.Time
}

type pairingCode struct {
	value, state string
	attempts     map[string]pairingAttempt
}

type pairingStart struct {
	source netip.Addr
	at     time.Time
}

// PairingHost owns one App Mode execution's explicit LAN listener and peer
// authorizations. The receiver's separate loopback fixture never handles an
// authorized phone's requests.
type PairingHost struct {
	mu          sync.Mutex
	ctx         context.Context
	store       securestore.MutableStore
	name        string
	listener    *Listener
	cancel      context.CancelFunc
	paused      bool
	state       pairedState
	code        *pairingCode
	lastCode    string
	starts      []pairingStart
	lastContact map[string]time.Time
}

func NewPairingHost(ctx context.Context, store securestore.MutableStore) *PairingHost {
	name, _ := os.Hostname()
	if !validName(name) {
		name = "OpenDesk"
	}
	return &PairingHost{ctx: ctx, store: store, name: name, lastContact: make(map[string]time.Time)}
}

func validName(name string) bool {
	return name != "" && len(name) <= 128 && strings.IndexFunc(name, unicode.IsControl) < 0
}

// PrivateInterfaces only offers currently assigned IPv4 private addresses on
// up, non-loopback interfaces. Start verifies the selection a second time.
func PrivateInterfaces() ([]map[string]string, error) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	choices := []map[string]string{}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, address := range addresses {
			ip, ok := address.(*net.IPNet)
			if ok && ip.IP.To4() != nil && ip.IP.IsPrivate() {
				choices = append(choices, map[string]string{"address": ip.IP.String(), "name": iface.Name})
			}
		}
	}
	return choices, nil
}

func newUUID() (string, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", err
	}
	id[6] = (id[6] & 0x0f) | 0x40
	id[8] = (id[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:]), nil
}

func (h *PairingHost) enable(ctx context.Context, address string) error {
	if h.listener != nil {
		return errors.New("LAN listener already running")
	}
	if h.store == nil {
		return errors.New("secure storage unavailable")
	}
	ip := net.ParseIP(address)
	if ip == nil || ip.To4() == nil || ip.String() != address || !ip.IsPrivate() || !localIP(ip) {
		return errors.New("select an assigned private IPv4 address")
	}
	data, err := h.store.Load(ctx, pairingStateKey)
	var state pairedState
	if errors.Is(err, securestore.ErrNotFound) {
		state.DeviceID, err = newUUID()
		if err != nil {
			return err
		}
		data, err = json.Marshal(state)
		if err != nil {
			return err
		}
		err = h.store.Create(ctx, pairingStateKey, data)
		if errors.Is(err, securestore.ErrAlreadyExists) {
			data, err = h.store.Load(ctx, pairingStateKey)
		}
	}
	if err != nil {
		return err
	}
	if json.Unmarshal(data, &state) != nil || !uuid.MatchString(state.DeviceID) || len(state.Devices) > deviceLimit {
		return errors.New("pairing state is invalid")
	}
	for _, device := range state.Devices {
		if !validName(device.Name) || !uuid.MatchString(device.SenderID) || !uuid.MatchString(device.Epoch) || len(device.Digest) != 64 {
			return errors.New("pairing state is invalid")
		}
	}
	listenerCtx, cancel := context.WithCancel(h.ctx)
	listener, err := Start(listenerCtx, Options{Approved: true, IP: ip, Store: h.store, Owner: h})
	if err != nil {
		cancel()
		return err
	}
	h.state, h.listener, h.cancel = state, listener, cancel
	h.paused = false
	if err := h.generateCode(); err != nil {
		h.disable()
		return err
	}
	go func() {
		<-listener.Done()
		h.mu.Lock()
		defer h.mu.Unlock()
		if h.listener == listener {
			h.disable()
		}
	}()
	return nil
}

func (h *PairingHost) disable() {
	h.endCode("CANCELLED")
	h.code = nil
	if h.listener == nil {
		return
	}
	h.cancel()
	_ = h.listener.Close()
	h.listener, h.cancel = nil, nil
	h.paused = false
	h.state = pairedState{}
	clear(h.lastContact)
}

func (h *PairingHost) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.disable()
}

// Control is only exposed by the receiver's local App Shell bridge.
func (h *PairingHost) Control(ctx context.Context, action, argument string) (map[string]any, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	switch action {
	case "enable":
		if err := h.enable(ctx, argument); err != nil {
			return nil, err
		}
	case "disable":
		h.disable()
	case "generate":
		if h.listener == nil || h.paused {
			return nil, errors.New("LAN pairing unavailable")
		}
		if err := h.generateCode(); err != nil {
			return nil, err
		}
	case "cancel":
		if h.code != nil && h.code.state == "OPEN" {
			h.endCode("CANCELLED")
		}
	case "pause", "resume":
		if h.listener != nil {
			h.paused = action == "pause"
			if h.paused && h.code != nil {
				clear(h.code.attempts)
			}
		}
	case "revoke":
		if h.listener == nil {
			return nil, errors.New("LAN pairing unavailable")
		}
		if err := h.revoke(ctx, argument); err != nil {
			return nil, err
		}
	case "status":
	default:
		return nil, errors.New("unsupported pairing action")
	}
	return h.view(), nil
}

func (h *PairingHost) view() map[string]any {
	address := ""
	if h.listener != nil {
		address = h.listener.Address
	}
	devices := []map[string]string{}
	for _, device := range h.state.Devices {
		if device.Revoked {
			continue
		}
		entry := map[string]string{"name": device.Name, "senderId": device.SenderID, "epoch": device.Epoch}
		if last := h.lastContact[device.Epoch]; !last.IsZero() {
			entry["lastContact"] = last.UTC().Format(time.RFC3339)
		}
		devices = append(devices, entry)
	}
	networkReady := h.networkReady()
	result := map[string]any{"name": h.name, "enabled": h.listener != nil, "networkReady": networkReady, "paused": h.paused, "devices": devices, "codeState": ""}
	if networkReady && !h.paused {
		result["address"] = address
	}
	if h.code != nil {
		result["codeState"] = h.code.state
		if h.code.state == "OPEN" && networkReady && !h.paused {
			result["code"] = h.code.value
		}
	}
	return result
}

func (h *PairingHost) networkReady() bool {
	if h.listener == nil {
		return false
	}
	address, _, err := net.SplitHostPort(h.listener.Address)
	if err != nil {
		return false
	}
	choices, err := PrivateInterfaces()
	return err == nil && slices.ContainsFunc(choices, func(choice map[string]string) bool {
		return choice["address"] == address
	})
}

func (h *PairingHost) save(ctx context.Context, devices []pairedDevice) error {
	state := pairedState{DeviceID: h.state.DeviceID, Devices: devices}
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if err := h.store.Save(ctx, pairingStateKey, data); err != nil {
		return err
	}
	h.state = state
	return nil
}

func (h *PairingHost) revoke(ctx context.Context, epoch string) error {
	devices := slices.Clone(h.state.Devices)
	for i := range devices {
		if devices[i].Epoch != epoch {
			continue
		}
		if devices[i].Revoked {
			return nil
		}
		devices[i].Revoked = true
		if err := h.save(ctx, devices); err != nil {
			return err
		}
		delete(h.lastContact, epoch)
		return nil
	}
	return errors.New("paired device unavailable")
}

func hashToken(token string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(token))) }

func (h *PairingHost) Lookup(ctx context.Context, digest [32]byte) (Peer, bool, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Peer{}, false, err
	}
	if h.listener == nil {
		return Peer{}, false, nil
	}
	hash := fmt.Sprintf("%x", digest)
	for _, device := range h.state.Devices {
		if subtle.ConstantTimeCompare([]byte(hash), []byte(device.Digest)) != 1 {
			continue
		}
		return Peer{TokenHash: digest, SenderID: device.SenderID, TargetDeviceID: h.state.DeviceID, Epoch: device.Epoch,
			Active: !device.Revoked, Scopes: map[string]bool{"receive": true, "query": true, "cancel": true, "self_revoke": true}}, true, nil
	}
	return Peer{}, false, nil
}

func pairReply(status int, value any) (int, []byte) {
	data, err := json.Marshal(value)
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	return status, data
}

func pairError(status int, code string) (int, []byte) {
	return pairReply(status, map[string]any{"error": map[string]string{"code": code}})
}

func (h *PairingHost) Authenticated(ctx context.Context, route Route, peer Peer, body []byte) (int, []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if ctx.Err() != nil || !h.networkReady() {
		return pairError(503, "NOT_READY")
	}
	current := slices.ContainsFunc(h.state.Devices, func(d pairedDevice) bool { return d.Epoch == peer.Epoch && !d.Revoked })
	if !current {
		return pairError(403, "EPOCH_REVOKED")
	}
	h.lastContact[peer.Epoch] = time.Now()
	switch route.Name {
	case "health":
		return pairReply(200, map[string]any{"version": 1, "deviceId": peer.TargetDeviceID, "senderId": peer.SenderID, "pairingEpoch": peer.Epoch,
			"receiveReady": false, "applyReady": false, "capabilities": []string{}})
	case "pairing.revoke":
		var input struct {
			Operation string `json:"operationId"`
			Epoch     string `json:"pairingEpoch"`
		}
		if !decodePairBody(body, &input) || !uuid.MatchString(input.Operation) || input.Epoch != peer.Epoch {
			return pairError(400, "INVALID_REQUEST")
		}
		if err := h.revoke(ctx, peer.Epoch); err != nil {
			return pairError(503, "NOT_READY")
		}
		return pairReply(200, map[string]string{"state": "REVOKED", "pairingEpoch": peer.Epoch})
	default:
		if h.paused {
			return pairError(503, "PAUSED")
		}
		return pairError(503, "NOT_READY")
	}
}

func (h *PairingHost) endCode(state string) {
	if h.code == nil {
		return
	}
	h.code.value = ""
	h.code.state = state
	h.code.attempts = nil
}

func (h *PairingHost) generateCode() error {
	var value string
	for {
		number, err := rand.Int(rand.Reader, big.NewInt(1000000))
		if err != nil {
			return err
		}
		value = fmt.Sprintf("%06d", number.Int64())
		if value != h.lastCode {
			break
		}
	}
	h.endCode("CANCELLED")
	h.code = &pairingCode{value: value, state: "OPEN", attempts: make(map[string]pairingAttempt)}
	h.lastCode = value
	return nil
}

func decodePairBody(body []byte, destination any) bool {
	if len(body) > 4096 {
		return false
	}
	decoder := json.NewDecoder(strings.NewReader(string(body)))
	decoder.DisallowUnknownFields()
	return decoder.Decode(destination) == nil
}

func (h *PairingHost) Public(request *http.Request, route Route, body []byte, pin string) (int, []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if request.Context().Err() != nil || !h.networkReady() {
		return pairError(503, "NOT_READY")
	}
	code := h.code
	if route.Name == "device.info" {
		return pairReply(200, map[string]any{"version": 1, "deviceId": h.state.DeviceID, "name": h.name,
			"capabilities": []string{}, "pairingOpen": !h.paused && code != nil && code.state == "OPEN"})
	}
	if h.paused {
		return pairError(503, "PAUSED")
	}
	if code == nil || code.state != "OPEN" {
		return pairError(410, "PAIRING_CODE_UNAVAILABLE")
	}
	for id, attempt := range code.attempts {
		if !time.Now().Before(attempt.expires) {
			delete(code.attempts, id)
		}
	}
	switch route.Name {
	case "pairing.start":
		return h.startPairing(request, body, code, pin)
	case "pairing.finish":
		return h.finishPairing(request, body, code)
	default:
		return pairError(404, "NOT_FOUND")
	}
}

// Wire protocol and attempt limits follow Voice Input's pairing_code.go at
// 08b2158b809fbfe98e60283b0d876f224f05b68e. The same TLS connection is required.
func (h *PairingHost) startPairing(r *http.Request, body []byte, code *pairingCode, pin string) (int, []byte) {
	var start pairingcode.Start
	if !decodePairBody(body, &start) {
		return pairError(400, "INVALID_REQUEST")
	}
	if start.Version != 1 {
		return pairError(426, "VERSION_UNSUPPORTED")
	}
	nonce, nonceOK := pairingcode.Decode(start.Nonce, 32)
	message, messageOK := pairingcode.Decode(start.Message, pairingcode.StartSize)
	if !nonceOK || !messageOK || !uuid.MatchString(start.Sender) || !validName(start.Name) {
		return pairError(400, "INVALID_REQUEST")
	}
	if start.Target != h.state.DeviceID {
		return pairError(403, "PAIRING_IDENTITY_MISMATCH")
	}
	channel, err := pairingcode.Channel(r.TLS, nonce)
	if err != nil {
		return pairError(403, "PAIRING_CHANNEL_MISMATCH")
	}
	remote, _ := netip.ParseAddrPort(r.RemoteAddr)
	ip := remote.Addr().Unmap().WithZone("")
	now := time.Now()
	if len(code.attempts) >= attemptLimit || !h.allowStart(ip, now) {
		return pairError(429, "RATE_LIMIT")
	}
	config, err := pairingcode.Config(code.value, start, pin, channel, pairingcode.ReceiverAD)
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	defer clear(config.PRS)
	responder, reply, err := cpace.NewResponder(config, message)
	if err != nil {
		return pairError(403, "PAIRING_PROOF_FAILED")
	}
	id, err := newUUID()
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	code.attempts[id] = pairingAttempt{sender: start.Sender, name: start.Name, nonce: nonce, channel: channel, responder: responder, expires: now.Add(attemptLifetime)}
	return pairReply(200, pairingcode.Started{Version: 1, Attempt: id, Message: pairingcode.Encode(reply)})
}

func (h *PairingHost) allowStart(ip netip.Addr, now time.Time) bool {
	h.starts = slices.DeleteFunc(h.starts, func(start pairingStart) bool {
		return now.Sub(start.at) >= pairingRateWindow
	})
	if !ip.IsValid() || len(h.starts) >= startsTotal {
		return false
	}
	sourceCount := 0
	for _, start := range h.starts {
		if start.source == ip {
			sourceCount++
		}
	}
	if sourceCount >= startsPerIP {
		return false
	}
	h.starts = append(h.starts, pairingStart{source: ip, at: now})
	return true
}

func (h *PairingHost) finishPairing(r *http.Request, body []byte, code *pairingCode) (int, []byte) {
	var finish pairingcode.Finish
	if !decodePairBody(body, &finish) {
		return pairError(400, "INVALID_REQUEST")
	}
	if finish.Version != 1 {
		return pairError(426, "VERSION_UNSUPPORTED")
	}
	proof, proofOK := pairingcode.Decode(finish.Message, pairingcode.FinishSize)
	_, tokenOK := pairingcode.Decode(finish.Token, 32)
	if !proofOK || !tokenOK || !uuid.MatchString(finish.Attempt) {
		return pairError(400, "INVALID_REQUEST")
	}
	attempt, found := code.attempts[finish.Attempt]
	if !found {
		return pairError(410, "PAIRING_ATTEMPT_UNAVAILABLE")
	}
	channel, err := pairingcode.Channel(r.TLS, attempt.nonce)
	if err != nil || subtle.ConstantTimeCompare(channel, attempt.channel) != 1 {
		return pairError(403, "PAIRING_CHANNEL_MISMATCH")
	}
	delete(code.attempts, finish.Attempt)
	result, err := attempt.responder.Finish(proof)
	if err != nil || string(result.PeerAD) != pairingcode.SenderAD {
		return pairError(403, "PAIRING_PROOF_FAILED")
	}
	epoch, err := newUUID()
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	digest := hashToken(finish.Token)
	devices := slices.Clone(h.state.Devices)
	for i := range devices {
		if subtle.ConstantTimeCompare([]byte(devices[i].Digest), []byte(digest)) == 1 {
			return pairError(409, "ID_CONFLICT")
		}
		if devices[i].SenderID == attempt.sender {
			devices[i].Revoked = true
		}
	}
	if len(devices) == deviceLimit {
		oldestRevoked := slices.IndexFunc(devices, func(d pairedDevice) bool { return d.Revoked })
		if oldestRevoked < 0 {
			return pairError(409, "ID_CONFLICT")
		}
		devices = slices.Delete(devices, oldestRevoked, oldestRevoked+1)
	}
	devices = append(devices, pairedDevice{Name: attempt.name, SenderID: attempt.sender, Epoch: epoch, Digest: digest})
	if err := h.save(r.Context(), devices); err != nil {
		return pairError(503, "NOT_READY")
	}
	for previousEpoch := range h.lastContact {
		if !slices.ContainsFunc(devices, func(d pairedDevice) bool { return !d.Revoked && d.Epoch == previousEpoch }) {
			delete(h.lastContact, previousEpoch)
		}
	}
	h.lastContact[epoch] = time.Now()
	return pairReply(200, pairingcode.Credentials{Version: 1, State: "ACTIVE", Sender: attempt.sender, Target: h.state.DeviceID, Epoch: epoch, Scopes: pairingScopes})
}
