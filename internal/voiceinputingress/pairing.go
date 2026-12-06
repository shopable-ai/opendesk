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
	receiverInterfaceName = "en0"
	pairingRateWindow     = 120 * time.Second
	autoPairingWindow     = 2 * time.Minute
	attemptLifetime       = 20 * time.Second
	attemptLimit          = 8
	startsPerIP           = 4
	startsTotal           = 16
	deviceLimit           = 48
	pairingStateKey       = "paired-devices-v1"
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

type pairingEvent struct {
	name  string
	epoch string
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
	closed      bool
	paused      bool
	state       pairedState
	code        *pairingCode
	lastCode    string
	interfaceID int
	autoUntil   time.Time
	autoRequest *autoPairingRequest
	lastPairing *pairingEvent
	starts      []pairingStart
	lastContact map[string]time.Time
	draft       draftDelivery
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

func receiverInterfaceIndex(ip net.IP) (int, error) {
	iface, err := net.InterfaceByName(receiverInterfaceName)
	if err == nil {
		addresses, err := iface.Addrs()
		if err == nil && receiverInterfaceMatches(*iface, addresses, ip) {
			return iface.Index, nil
		}
	}
	return 0, errors.New("selected address is unavailable on en0")
}

func receiverInterfaceMatches(iface net.Interface, addresses []net.Addr, ip net.IP) bool {
	return iface.Name == receiverInterfaceName && iface.Index > 0 && iface.Flags&net.FlagUp != 0 &&
		iface.Flags&net.FlagLoopback == 0 && interfaceAddressesContain(addresses, ip)
}

func parsePairedState(data []byte) (pairedState, error) {
	var state pairedState
	if json.Unmarshal(data, &state) != nil || !uuid.MatchString(state.DeviceID) || len(state.Devices) > deviceLimit {
		return pairedState{}, errors.New("pairing state is invalid")
	}
	for _, device := range state.Devices {
		if !validName(device.Name) || !uuid.MatchString(device.SenderID) || !uuid.MatchString(device.Epoch) || len(device.Digest) != 64 {
			return pairedState{}, errors.New("pairing state is invalid")
		}
	}
	return state, nil
}

func (h *PairingHost) enable(ctx context.Context, address string) error {
	if h.listener != nil {
		return errors.New("LAN listener already running")
	}
	if h.store == nil {
		return errors.New("secure storage unavailable")
	}
	ip := net.ParseIP(address)
	if ip == nil || ip.To4() == nil || ip.String() != address || !ip.IsPrivate() {
		return errors.New("select an assigned private IPv4 address")
	}
	if _, err := receiverInterfaceIndex(ip); err != nil {
		return err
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
	state, err = parsePairedState(data)
	if err != nil {
		return err
	}
	listenerCtx, cancel := context.WithCancel(h.ctx)
	listener, err := Start(listenerCtx, Options{Approved: true, IP: ip, Store: h.store, Owner: h})
	if err != nil {
		cancel()
		return err
	}
	if err := h.attachListener(listener, cancel, listener.interfaceIndex, state); err != nil {
		return err
	}
	go advertiseReceiver(listenerCtx, listener.interfaceIndex, listener.Address, h.name, state.DeviceID)
	return nil
}

func (h *PairingHost) attachListener(listener *Listener, cancel context.CancelFunc, interfaceID int, state pairedState) error {
	h.state, h.listener, h.cancel = state, listener, cancel
	h.interfaceID = interfaceID
	if err := h.generateCode(); err != nil {
		h.disconnect()
		return err
	}
	go h.watchListener(listener)
	return nil
}

func (h *PairingHost) watchListener(listener *Listener) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-listener.Done():
			h.mu.Lock()
			if h.listener == listener {
				h.disconnect()
			}
			h.mu.Unlock()
			return
		case <-ticker.C:
			h.mu.Lock()
			current := h.listener == listener && h.checkListener()
			h.mu.Unlock()
			if !current {
				return
			}
		}
	}
}

func (h *PairingHost) disable() {
	h.autoUntil = time.Time{}
	h.paused = false
	h.disconnect()
}

// disconnect clears the LAN session. The scan deadline belongs to the host
// and can still apply to a fresh listener if it rebinds before expiry.
func (h *PairingHost) disconnect() {
	h.clearAutoRequest()
	h.endCode("CANCELLED")
	h.code = nil
	h.lastPairing = nil
	if h.listener == nil {
		return
	}
	h.cancel()
	_ = h.listener.Close()
	// Close can precede Serve registering its socket. Wait until Serve has
	// released the bind before reporting disabled or accepting another enable.
	<-h.listener.Done()
	h.listener, h.cancel = nil, nil
	h.interfaceID = 0
	h.state = pairedState{}
	clear(h.lastContact)
}

func (h *PairingHost) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.closed = true
	h.disable()
	if h.draft.db != nil {
		_ = h.draft.db.Close()
	}
}

// Control is only exposed by the receiver's local App Shell bridge.
func (h *PairingHost) Control(ctx context.Context, action, argument string) (map[string]any, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if h.closed {
		return nil, errors.New("LAN pairing host is closed")
	}
	if action != "status" && action != "disable" {
		h.checkListener()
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
		h.clearAutoRequest()
		h.autoUntil = time.Time{}
		if h.code != nil && h.code.state == "OPEN" {
			h.endCode("CANCELLED")
		}
	case "pause":
		h.clearAutoRequest()
		h.paused = true
		h.autoUntil = time.Time{}
		if h.code != nil {
			clear(h.code.attempts)
		}
	case "resume":
		h.paused = false
	case "revoke":
		if h.listener == nil {
			return nil, errors.New("LAN pairing unavailable")
		}
		if err := h.revoke(ctx, argument); err != nil {
			return nil, err
		}
	case "status":
	case "auto-on":
		if h.listener == nil || h.paused || h.code == nil || h.code.state != "OPEN" {
			return nil, errors.New("LAN pairing unavailable")
		}
		now := time.Now()
		if !h.autoPairingActive(now, true) {
			h.autoUntil = now.Add(autoPairingWindow)
		}
	case "auto-off":
		h.clearAutoRequest()
		h.autoUntil = time.Time{}
	case "auto-clear":
		h.clearAutoRequest()
	default:
		return nil, errors.New("unsupported pairing action")
	}
	return h.view(), nil
}

func (h *PairingHost) view() map[string]any {
	networkReady := h.checkListener()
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
	result := map[string]any{"name": h.name, "enabled": h.listener != nil, "networkReady": networkReady, "paused": h.paused, "devices": devices, "codeState": ""}
	now := time.Now()
	if h.autoPairingActive(now, networkReady) {
		result["autoPairingUntilMs"] = h.autoUntil.UnixMilli()
	}
	if h.lastPairing != nil {
		result["lastPairing"] = map[string]string{"name": h.lastPairing.name, "epoch": h.lastPairing.epoch}
	}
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

func (h *PairingHost) autoPairingActive(now time.Time, networkReady bool) bool {
	if !now.Before(h.autoUntil) {
		h.autoUntil = time.Time{}
		h.clearAutoRequest()
	}
	return networkReady && !h.paused && !h.autoUntil.IsZero()
}

func (h *PairingHost) checkListener() bool {
	listener := h.listener
	if listener == nil {
		return false
	}
	if listener.closing.Load() {
		h.disconnect()
		return false
	}
	select {
	case <-listener.Done():
		h.disconnect()
		return false
	default:
	}
	address, _, err := net.SplitHostPort(listener.Address)
	if err == nil {
		ip := net.ParseIP(address)
		if listener.interfaceIndex == 0 { // Synthetic listeners use their fixture interface.
			if interfaceHasIP(h.interfaceID, ip) {
				return true
			}
		} else if index, err := receiverInterfaceIndex(ip); err == nil && index == h.interfaceID {
			return true
		}
	}
	h.disconnect()
	return false
}

func interfaceHasIP(index int, ip net.IP) bool {
	iface, err := net.InterfaceByIndex(index)
	if err != nil || iface.Flags&net.FlagUp == 0 {
		return false
	}
	addresses, err := iface.Addrs()
	return err == nil && interfaceAddressesContain(addresses, ip)
}

func interfaceAddressesContain(addresses []net.Addr, ip net.IP) bool {
	return slices.ContainsFunc(addresses, func(address net.Addr) bool {
		subnet, ok := address.(*net.IPNet)
		return ok && subnet.IP.Equal(ip)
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

func (h *PairingHost) currentPeer(epoch string) bool {
	return slices.ContainsFunc(h.state.Devices, func(d pairedDevice) bool { return d.Epoch == epoch && !d.Revoked })
}

func (h *PairingHost) Authenticated(ctx context.Context, route Route, peer Peer, body []byte) (int, []byte) {
	if route.Name == "segments.create" {
		return h.acceptDraft(ctx, peer, body)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if ctx.Err() != nil || !h.checkListener() {
		return pairError(503, "NOT_READY")
	}
	if !h.currentPeer(peer.Epoch) {
		return pairError(403, "EPOCH_REVOKED")
	}
	h.lastContact[peer.Epoch] = time.Now()
	switch route.Name {
	case "health":
		return pairReply(200, h.draftHealth(peer))
	case "segments.get":
		return h.queryDraft(ctx, peer, route.ID)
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
	code, err := newPairingCode(h.lastCode)
	if err != nil {
		return err
	}
	h.replaceCode(code)
	return nil
}

func newPairingCode(previous string) (string, error) {
	var value string
	for {
		number, err := rand.Int(rand.Reader, big.NewInt(1000000))
		if err != nil {
			return "", err
		}
		value = fmt.Sprintf("%06d", number.Int64())
		if value != previous {
			break
		}
	}
	return value, nil
}

func (h *PairingHost) replaceCode(value string) {
	h.endCode("CANCELLED")
	h.code = &pairingCode{value: value, state: "OPEN", attempts: make(map[string]pairingAttempt)}
	h.lastCode = value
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
	if request.Context().Err() != nil || !h.checkListener() {
		return pairError(503, "NOT_READY")
	}
	autoOpen := h.autoPairingActive(time.Now(), true)
	switch route.Name {
	case "pairing.auto.start":
		return h.startAutoPairing(request, body)
	case "pairing.auto.finish":
		return h.finishAutoPairing(request, body)
	}
	code := h.code
	if route.Name == "device.info" {
		return pairReply(200, map[string]any{"version": 1, "deviceId": h.state.DeviceID, "name": h.name,
			"capabilities": []string{}, "pairingOpen": !h.paused && code != nil && code.state == "OPEN", "autoPairingOpen": autoOpen})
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
	return h.persistPairing(r.Context(), attempt.sender, attempt.name, hashToken(finish.Token), nil)
}

func (h *PairingHost) persistPairing(ctx context.Context, sender, name, digest string, auto *autoPairingRequest) (int, []byte) {
	epoch, err := newUUID()
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	devices := slices.Clone(h.state.Devices)
	for i := range devices {
		if subtle.ConstantTimeCompare([]byte(devices[i].Digest), []byte(digest)) == 1 {
			return pairError(409, "ID_CONFLICT")
		}
		if devices[i].SenderID == sender {
			if auto != nil && !devices[i].Revoked {
				return pairError(409, "ID_CONFLICT")
			}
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
	devices = append(devices, pairedDevice{Name: name, SenderID: sender, Epoch: epoch, Digest: digest})
	nextCode, err := newPairingCode(h.lastCode)
	if err != nil {
		return pairError(503, "NOT_READY")
	}
	if auto != nil {
		if !h.checkListener() || h.currentAutoRequest(time.Now()) != auto {
			return pairError(410, "PAIRING_REQUEST_UNAVAILABLE")
		}
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, auto.expires)
		defer cancel()
		if err := ctx.Err(); err != nil {
			return pairError(410, "PAIRING_REQUEST_UNAVAILABLE")
		}
	}
	if err := h.save(ctx, devices); err != nil {
		if auto != nil && !time.Now().Before(auto.expires) {
			return pairError(410, "PAIRING_REQUEST_UNAVAILABLE")
		}
		return pairError(503, "NOT_READY")
	}
	for previousEpoch := range h.lastContact {
		if !slices.ContainsFunc(devices, func(d pairedDevice) bool { return !d.Revoked && d.Epoch == previousEpoch }) {
			delete(h.lastContact, previousEpoch)
		}
	}
	h.lastContact[epoch] = time.Now()
	h.replaceCode(nextCode)
	h.lastPairing = &pairingEvent{name: name, epoch: epoch}
	credentials := pairingcode.Credentials{Version: 1, State: "ACTIVE", Sender: sender, Target: h.state.DeviceID, Epoch: epoch, Scopes: pairingScopes}
	if auto != nil {
		auto.credentials = &credentials
	}
	return pairReply(200, credentials)
}
