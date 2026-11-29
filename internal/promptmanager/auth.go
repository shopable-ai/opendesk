package promptmanager

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"sort"
	"strings"
	"time"
)

const (
	pairingLifetime = 2 * time.Minute
	idleLifetime    = 15 * time.Minute
	hardLifetime    = 2 * time.Hour
	maxGrants       = 2
	maxCandidates   = 8
	maxCodeAttempts = 5
	tokenBytes      = 32
	maxDisplayLabel = 0xFFFFFF
)

type tokenKey [sha256.Size]byte

type pairingRound struct {
	id         string
	reached    bool
	expires    time.Time
	candidates map[tokenKey]string
	attempts   int
	approved   *approval
}

type approval struct {
	challenge  tokenKey
	permission string
	slot       string
}

type grant struct {
	id, permission, slot string
	displayLabel         string
	issued, lastBusiness time.Time
	pairedBy             tokenKey
	deliveries           map[*boundedConn]struct{}
}

// GrantState is native-only. DisplayLabel is separately sent to the paired
// page for comparison; only ID selects a grant for native revocation.
type GrantState struct {
	ID           string `json:"id"`
	Permission   string `json:"permission"`
	Slot         string `json:"slot"`
	DisplayLabel string `json:"displayLabel"`
}

type State struct {
	RoundID     string       `json:"roundId"`
	PageReached bool         `json:"pageReached"`
	Active      bool         `json:"active"`
	RoundOpen   bool         `json:"roundOpen"`
	Pending     bool         `json:"pending"`
	Grants      []GrantState `json:"grants"`
}

// State is for the native control plane. Neither pairing codes, challenges,
// nor bearer credentials are exposed through it.
func (s *Service) State() State {
	state := State{Grants: []GrantState{}}
	if !s.Active() {
		return state
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.stateLocked()
}

// TryState never waits for an in-progress operation or revocation. When
// acquired is false, the native caller must treat state as unavailable.
func (s *Service) TryState() (state State, acquired bool) {
	if !s.Active() {
		return State{Grants: []GrantState{}}, true
	}
	if !s.mu.TryLock() {
		return State{}, false
	}
	defer s.mu.Unlock()
	return s.stateLocked(), true
}

func (s *Service) stateLocked() State {
	state := State{Grants: []GrantState{}}
	if !s.Active() {
		return state
	}
	state.Active = true
	s.expire(s.now())
	if s.round != nil {
		state.RoundOpen = true
		state.RoundID, state.PageReached = s.round.id, s.round.reached
		state.Pending = len(s.round.candidates) != 0 || s.round.approved != nil
	}
	for _, g := range s.grants {
		state.Grants = append(state.Grants, GrantState{ID: g.id, Permission: g.permission, Slot: g.slot, DisplayLabel: g.displayLabel})
	}
	sort.Slice(state.Grants, func(i, j int) bool { return state.Grants[i].DisplayLabel < state.Grants[j].DisplayLabel })
	return state
}

// OpenRound cancels any earlier unredeemed pairing and creates a fresh
// native two-minute window. Existing grants remain valid.
func (s *Service) OpenRound() error {
	_, err := s.OpenTrackedRound()
	return err
}

// OpenTrackedRound returns the public label shown alongside the pairing code.
func (s *Service) OpenTrackedRound() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.Active() {
		return "", ErrUnauthorized
	}
	now := s.now()
	s.expire(now)
	if len(s.grants) >= maxGrants {
		return "", errors.New("prompt manager grant limit reached")
	}
	if !s.selectionValidLocked() || !s.Active() {
		return "", ErrUnauthorized
	}
	var label [6]byte
	_, _ = rand.Read(label[:])
	id := fmt.Sprintf("%X", label)
	s.round = &pairingRound{id: id, expires: now.Add(pairingLifetime), candidates: make(map[tokenKey]string)}
	return id, nil
}

// ApproveRound selects one candidate of the exact native round. A nonempty slot must be a safe opaque ID
// supplied by the native host; an empty write slot gets a distinct fresh ID.
// The host selects any previously saved inactive slot before calling ApproveRound.
func (s *Service) ApproveRound(ctx context.Context, roundID, code, permission, slot string) error {
	if roundID == "" || !validShortCode(code) || (permission != "read" && permission != "write") || !validSlot(slot) {
		return errors.New("invalid prompt manager approval")
	}
	if slot == "" && permission == "write" {
		slot = "slot_" + newToken()
	}
	if !s.lockRoundControl(ctx) {
		return ErrUnauthorized
	}
	defer s.mu.Unlock()
	s.expire(s.now())
	if !s.canApplyLocked() || s.round.id != roundID {
		return errors.New("prompt manager pairing is not available")
	}
	var selected tokenKey
	matched := false
	for key, candidate := range s.round.candidates {
		if subtle.ConstantTimeCompare([]byte(candidate), []byte(code)) == 1 {
			selected, matched = key, true
		}
	}
	// This is the actual approval boundary. The pure Go predicate uses the
	// identity bound when this listener started; no work is queued to JS.
	if !s.selectionValidLocked() {
		s.cancelRoundLocked(roundID)
		return ErrUnauthorized
	}
	s.expire(s.now())
	if ctx.Err() != nil || !s.canApplyLocked() {
		return ErrUnauthorized
	}
	if !matched {
		s.round.attempts++
		if s.round.attempts >= maxCodeAttempts {
			s.round = nil
		}
		return errors.New("prompt manager code did not match")
	}
	for _, g := range s.grants {
		if slot != "" && g.slot == slot {
			return errors.New("prompt manager slot already in use")
		}
	}
	s.round.approved = &approval{challenge: selected, permission: permission, slot: slot}
	s.round.candidates = nil
	return nil
}

// Cancel invalidates unredeemed candidates. A lost redemption reply cannot
// be reissued. Its grant remains until candidate cancellation, native revoke,
// listener close, or normal expiry (15 minutes idle or 2 hours absolute).
func (s *Service) Cancel() {
	s.mu.Lock()
	s.round = nil
	s.faults.grants("pairing-cancelled", len(s.grants))
	s.mu.Unlock()
}

// CancelRound must never invalidate a newer native pairing round.
func (s *Service) CancelRound(ctx context.Context, id string) bool {
	if !s.lockRoundControl(ctx) {
		return false
	}
	defer s.mu.Unlock()
	s.expire(s.now())
	return s.cancelRoundLocked(id)
}

func (s *Service) cancelRoundLocked(id string) bool {
	if id == "" || !s.Active() || s.round == nil || s.round.id != id {
		return false
	}
	s.round = nil
	s.faults.grants("pairing-cancelled", len(s.grants))
	return true
}

// Native controls run on workers, not the JS owner. Bound their wait for the
// coordinator and never queue work that could commit after the wait expires.
func (s *Service) lockRoundControl(ctx context.Context) bool {
	tick := time.NewTicker(5 * time.Millisecond)
	defer tick.Stop()
	for s.Active() && ctx.Err() == nil {
		if s.mu.TryLock() {
			if ctx.Err() == nil {
				return true
			}
			s.mu.Unlock()
			return false
		}
		select {
		case <-ctx.Done():
			return false
		case <-tick.C:
		}
	}
	return false
}

// cancelCandidate is scoped to the in-memory challenge of one browser tab.
// If redeem won the race, release that grant rather than leaving it usable.
func (s *Service) cancelCandidate(challenge string) Result {
	if !validToken(challenge) {
		return reject(http.StatusForbidden, "PAIRING_INVALID")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(s.now())
	if !s.Active() {
		return reject(http.StatusServiceUnavailable, "CLOSED")
	}
	key := keyFor(challenge)
	if s.round != nil {
		if s.round.approved != nil && s.round.approved.challenge == key {
			s.round = nil
		} else {
			delete(s.round.candidates, key)
		}
	}
	for token, g := range s.grants {
		if g.pairedBy == key {
			s.removeGrantLocked(token, g)
		}
	}
	return success(nil)
}

// Revoke is ordered against atomic replacement and response attachment. It
// closes attached sockets before completing, without waiting for the browser
// or a response flush. Bytes already handed off may still arrive. An empty ID
// revokes all grants and cancels the pending round.
func (s *Service) Revoke(id string) {
	s.faults.event("revocation-requested", "", 0, 0)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer func() { s.faults.grants("revocation-complete", len(s.grants)) }()
	if id == "" {
		s.round = nil
		for key, g := range s.grants {
			s.removeGrantLocked(key, g)
		}
		return
	}
	for key, g := range s.grants {
		if g.id == id {
			s.removeGrantLocked(key, g)
			return
		}
	}
}

func (s *Service) end(key tokenKey) Result {
	s.mu.Lock()
	defer s.mu.Unlock()
	g, deny := s.authorizeLocked(key, false)
	if deny.Status != 0 {
		return deny
	}
	s.removeGrantLocked(key, g)
	return success(nil)
}

// Called under the coordinator. The sockets belong to this grant's responses
// only. Closing a netpoll TCP socket interrupts blocked writes; do not wait on
// the handler or browser. After this returns no further bytes can enter TCP.
func (s *Service) removeGrantLocked(key tokenKey, g *grant) {
	delete(s.grants, key)
	for conn := range g.deliveries {
		_ = conn.Close()
	}
	clear(g.deliveries)
}

func (s *Service) canApply() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(s.now())
	if s.round != nil {
		s.round.reached = true
	}
	return s.selectionValidLocked() && s.canApplyLocked()
}

func (s *Service) canApplyLocked() bool {
	return s.Active() && s.round != nil && s.round.approved == nil && len(s.grants) < maxGrants
}

func (s *Service) apply() Result {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(s.now())
	if !s.canApplyLocked() || !s.selectionValidLocked() || !s.Active() {
		return reject(http.StatusConflict, "PAIRING_CLOSED")
	}
	if len(s.round.candidates) >= maxCandidates {
		s.round = nil
		return reject(http.StatusTooManyRequests, "RATE_LIMIT")
	}
	// The challenge and the independently chosen visible code are kept apart.
	challenge := newToken()
	key := keyFor(challenge)
	for range 16 {
		n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
		if err != nil {
			break
		}
		code := fmt.Sprintf("%06d", n.Int64())
		used := false
		for _, candidate := range s.round.candidates {
			used = used || candidate == code
		}
		if !used {
			s.round.candidates[key] = code
			return success(map[string]any{"challenge": challenge, "code": code, "roundId": s.round.id})
		}
	}
	s.round = nil
	return reject(http.StatusServiceUnavailable, "UNAVAILABLE")
}

func (s *Service) redeem(challenge string, trace uint64) Result {
	if !validToken(challenge) {
		return reject(http.StatusForbidden, "PAIRING_INVALID")
	}
	key := keyFor(challenge)
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.expire(now)
	if !s.Active() || s.round == nil || len(s.grants) >= maxGrants {
		return reject(http.StatusForbidden, "PAIRING_INVALID")
	}
	selected := s.round.approved
	if selected == nil {
		if _, ok := s.round.candidates[key]; !ok {
			return reject(http.StatusForbidden, "PAIRING_INVALID")
		}
	} else if key != selected.challenge {
		return reject(http.StatusForbidden, "PAIRING_INVALID")
	}
	// Only the matched browser challenge can retire this round. Recheck the
	// same native selection before issuing any bearer, even after approval.
	if !s.selectionValidLocked() {
		return reject(http.StatusForbidden, "PAIRING_INVALID")
	}
	now = s.now()
	s.expire(now)
	if !s.Active() || s.round == nil {
		return reject(http.StatusForbidden, "PAIRING_INVALID")
	}
	if selected == nil {
		return Result{Body: map[string]any{"ok": false, "code": "PENDING"}}
	}
	// Consume once, including when the approved response is lost. Assign
	// both the grant and its prepared reply while holding the coordinator.
	s.round = nil
	if s.lastDisplayLabel == maxDisplayLabel {
		return reject(http.StatusServiceUnavailable, "UNAVAILABLE")
	}
	s.lastDisplayLabel++
	label := fmt.Sprintf("%06X", s.lastDisplayLabel)
	token := newToken()
	s.grants[keyFor(token)] = &grant{
		id: newToken(), permission: selected.permission, slot: selected.slot, displayLabel: label,
		issued: now, lastBusiness: now, pairedBy: key,
	}
	s.faults.grantIssued(trace, len(s.grants))
	// The reply carries no library data. If revocation wins before it arrives,
	// a late bearer cannot authorize work.
	return success(map[string]any{"grant": token, "permission": selected.permission, "displayLabel": label})
}

func (s *Service) authorize(key tokenKey, writing bool) (*grant, Result) {
	if !s.Active() {
		return nil, unauthorized()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.authorizeLocked(key, writing)
}

func (s *Service) authorizeLocked(key tokenKey, writing bool) (*grant, Result) {
	if !s.Active() {
		return nil, unauthorized()
	}
	s.expire(s.now())
	g := s.grants[key]
	if g == nil {
		return nil, unauthorized()
	}
	if !s.selectionValidLocked() {
		s.removeGrantLocked(key, g)
		return nil, unauthorized()
	}
	s.expire(s.now())
	if !s.Active() || s.grants[key] != g {
		return nil, unauthorized()
	}
	if writing && g.permission != "write" {
		return nil, reject(http.StatusForbidden, "READ_ONLY")
	}
	return g, Result{}
}

// Every round and grant belongs to this immutable selection. A listener
// cannot recover authority by seeing the directory restored to the old name.
// Call only with mu held, except during construction before publication.
func (s *Service) selectionValidLocked() bool {
	if !s.selectionInvalid && (s.checkSelection == nil || !s.checkSelection()) {
		s.selectionInvalid = true
		s.BeginEnd()
		s.round = nil
		for key, g := range s.grants {
			s.removeGrantLocked(key, g)
		}
		if s.listener != nil {
			s.Close()
		}
	}
	return !s.selectionInvalid
}

func (s *Service) withGrant(req *Request, fn func(*grant) error) error {
	if !s.Active() || req.ctx.Err() != nil {
		return ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.withGrantLocked(req, fn)
}

func (s *Service) withGrantLocked(req *Request, fn func(*grant) error) error {
	if req.ctx.Err() != nil {
		return ErrUnauthorized
	}
	g, deny := s.authorizeLocked(req.key, req.write)
	if deny.Status != 0 {
		return ErrUnauthorized
	}
	return fn(g)
}

func (s *Service) fence(req *Request, fn func() error) error {
	return s.withGrant(req, func(_ *grant) error {
		if req.returned.Load() {
			return ErrUnauthorized
		}
		return fn()
	})
}

// expire is called only under the coordinator. Expiry ordering is checked
// again for an already running request when it enters its final fence.
func (s *Service) expire(now time.Time) {
	if s.round != nil && !now.Before(s.round.expires) {
		s.round = nil
	}
	for key, g := range s.grants {
		if !now.Before(g.issued.Add(hardLifetime)) || !now.Before(g.lastBusiness.Add(idleLifetime)) {
			s.removeGrantLocked(key, g)
		}
	}
}

func bearerKey(r *http.Request) (tokenKey, bool) {
	values := r.Header.Values("Authorization")
	if len(values) == 1 {
		token, ok := strings.CutPrefix(values[0], "Bearer ")
		if ok && validToken(token) {
			return keyFor(token), true
		}
	}
	return tokenKey{}, false
}

func newToken() string {
	var bytes [tokenBytes]byte
	// crypto/rand.Read is backed by the OS CSPRNG; Go does not recover on
	// failure of that primary security boundary.
	_, _ = rand.Read(bytes[:])
	return base64.RawURLEncoding.EncodeToString(bytes[:])
}

func validToken(token string) bool {
	if len(token) != base64.RawURLEncoding.EncodedLen(tokenBytes) {
		return false
	}
	decoded, err := base64.RawURLEncoding.Strict().DecodeString(token)
	return err == nil && len(decoded) == tokenBytes
}

func keyFor(token string) tokenKey { return sha256.Sum256([]byte(token)) }

func validShortCode(code string) bool {
	if len(code) != 6 {
		return false
	}
	for _, ch := range code {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	return true
}

func validSlot(slot string) bool {
	if len(slot) > 128 {
		return false
	}
	for _, ch := range slot {
		if (ch < 'a' || ch > 'z') && (ch < 'A' || ch > 'Z') && (ch < '0' || ch > '9') && ch != '_' && ch != '-' {
			return false
		}
	}
	return true
}
