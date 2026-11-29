// Package promptmanager serves the bundled shortcut editor over an isolated
// loopback listener. A Service belongs to one host and one fixed library
// generation. Close it before changing the library; never retarget dispatch.
package promptmanager

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	protocol       = 1
	maxConnections = 32
	maxAPIRequests = 8
	apiBurst       = 80
	apiPerSecond   = 40
	deliveryBudget = 250 * time.Millisecond
)

// ErrUnauthorized means the request no longer holds a valid grant at its
// fence. A fence rejection never calls the supplied operation.
var ErrUnauthorized = errors.New("prompt manager authorization no longer valid")

// ErrBusy means a nonblocking guard could not acquire the auth fence.
var ErrBusy = errors.New("prompt manager authorization fence busy")

// Request carries only validated browser input and the host-assigned slot.
// The fields are for inspection by dispatch. Dispatch must not retain Request
// or use it after returning; a durable change must happen inside Fence.
type Request struct {
	Op   string
	Body json.RawMessage
	Slot string

	service  *Service
	ctx      context.Context
	key      tokenKey
	write    bool
	returned atomic.Bool
	trace    uint64
	traceOp  string
}

// Fence orders the final synchronous write (e.g. atomic replacement) against
// expiry and revocation. Only write routes may enter it. Prepare outside the
// fence and keep only the irreversible step inside it. fn must not wait for
// JS, network, other work that needs authorization, or a callback into Service.
// If fn ran, its return value describes the operation; later revocation cannot
// undo that operation.
func (r *Request) Fence(fn func() error) error {
	if !r.write {
		return ErrUnauthorized
	}
	return r.Guard(fn)
}

// Guard runs trusted synchronous work while the grant is valid. It works for
// both read and write routes, with the same ordering as Fence. Only write
// operations should call Fence for durable replacement.
func (r *Request) Guard(fn func() error) error {
	if r.service == nil || fn == nil {
		return ErrUnauthorized
	}
	return r.service.fence(r, fn)
}

// TryGuard is Guard without waiting to acquire the auth fence. The caller
// can report ErrBusy separately from ErrUnauthorized; fn never runs on
// either rejection.
func (r *Request) TryGuard(fn func() error) error {
	if r.service == nil || fn == nil || r.returned.Load() || !r.service.Active() || r.ctx.Err() != nil {
		return ErrUnauthorized
	}
	s := r.service
	if !s.mu.TryLock() {
		return ErrBusy
	}
	defer s.mu.Unlock()
	if r.returned.Load() {
		return ErrUnauthorized
	}
	return s.withGrantLocked(r, func(*grant) error { return fn() })
}

// Checkpoint is for trusted host dispatch only, and is inert outside a test
// service. It does not acquire the authorization mutex. Dispatch can wait for
// it in a worker goroutine, including while Fence owns that mutex.
func (r *Request) Checkpoint(name string) error {
	if r.service == nil {
		return nil
	}
	return r.service.faults.dispatchPoint(name, r)
}

// Result is an HTTP status and a JSON object. A zero status defaults to 200.
// Dispatch returns public error codes, never raw backend errors or paths.
type Result struct {
	Status int
	Body   map[string]any
}

type Service struct {
	server    *http.Server
	listener  net.Listener
	dispatch  func(context.Context, *Request) Result
	host      string
	origin    string
	assets    *bundledAssets
	now       func() time.Time
	ending    atomic.Bool
	closed    atomic.Bool
	closeDone chan struct{}
	api       chan struct{}
	faults    faultHooks

	limitMu  sync.Mutex
	budget   float64
	budgetAt time.Time

	mu               sync.Mutex  // pairing, grants, and the irreversible-operation fence
	checkSelection   func() bool // fixed for the listener lifetime; never calls JS
	selectionInvalid bool        // observed identity changes are terminal for this listener
	round            *pairingRound
	grants           map[tokenKey]*grant
	lastDisplayLabel uint32 // allocated under mu; never reused by this listener
}

// Start binds a new IPv4 loopback listener. It does not open a browser or
// permit pairing until the native caller opens a round.
func Start(dispatch func(context.Context, *Request) Result, checkSelection func() bool) (*Service, error) {
	return startService(dispatch, time.Now, faultHooks{}, checkSelection)
}

func startService(dispatch func(context.Context, *Request) Result, now func() time.Time, faults faultHooks, checkSelection func() bool) (*Service, error) {
	if checkSelection == nil || !checkSelection() {
		return nil, errors.New("prompt manager library is not selected")
	}
	assets, err := loadBundledAssets()
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, errors.New("prompt manager could not bind loopback")
	}
	limited := &boundedListener{Listener: ln, permits: make(chan struct{}, maxConnections), done: make(chan struct{})}
	s := &Service{
		dispatch: dispatch, host: ln.Addr().String(), origin: "http://" + ln.Addr().String(),
		assets: assets, now: now, api: make(chan struct{}, maxAPIRequests), listener: limited,
		budget: apiBurst, budgetAt: time.Now(), grants: make(map[tokenKey]*grant), faults: faults,
		checkSelection: checkSelection,
		closeDone:      make(chan struct{}),
	}
	s.server = &http.Server{
		Handler: http.HandlerFunc(s.serveHTTP), ErrorLog: log.New(io.Discard, "", 0),
		ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second,
		WriteTimeout: 25 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 8192,
		DisableGeneralOptionsHandler: true,
		ConnContext: func(ctx context.Context, conn net.Conn) context.Context {
			return context.WithValue(ctx, deliveryConnKey{}, conn)
		},
	}
	go func() {
		_ = s.server.Serve(limited)
		s.Close()
	}()
	return s, nil
}

// URL is the public, credential-free address for the current listener.
func (s *Service) URL() string { return s.origin + "/manager" }

func (s *Service) Done() <-chan struct{} { return s.closeDone }

func (s *Service) Active() bool { return !s.ending.Load() && !s.closed.Load() }

// BeginEnd immediately denies new authorization without taking the coordinator
// on the JS owner. It leaves existing sockets and a claimed replacement alone.
func (s *Service) BeginEnd() { s.ending.Store(true) }

// CloseAndWait observes listener teardown on a worker. Confirmed End Tool
// revokes and settles local work before using this; forced Close stays async.
func (s *Service) CloseAndWait() {
	s.Close()
	<-s.closeDone
}

// Close immediately denies new authorization and schedules listener and
// connection teardown. A replacement that already owns the fence may finish.
// Close does not wait for it, dispatch, or an HTTP response.
func (s *Service) Close() {
	if !s.closed.CompareAndSwap(false, true) {
		return
	}
	s.faults.event("listener-closing", "", 0, 0)
	go func() {
		defer close(s.closeDone)
		_ = s.listener.Close()
		_ = s.server.Close()
		s.faults.event("listener-closed", "", 0, 0)
		s.mu.Lock()
		s.round = nil
		for key, g := range s.grants {
			s.removeGrantLocked(key, g)
		}
		s.faults.grants("listener-grants-cleared", 0)
		s.mu.Unlock()
	}()
}

func (s *Service) serveHTTP(w http.ResponseWriter, r *http.Request) {
	editor, finish := s.editorProfile()
	defer finish()
	editor.setHeaders(w.Header())
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || peer != "127.0.0.1" || r.Host != s.host {
		writeResult(w, reject(http.StatusForbidden, "FORBIDDEN"))
		return
	}
	if !s.Active() {
		writeResult(w, reject(http.StatusServiceUnavailable, "CLOSED"))
		return
	}
	if r.URL.IsAbs() || r.URL.ForceQuery || r.URL.RawQuery != "" || r.URL.EscapedPath() != r.URL.Path {
		writeResult(w, reject(http.StatusNotFound, "NOT_FOUND"))
		return
	}
	if asset, ok := editor.files[r.URL.Path]; ok {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			writeResult(w, reject(http.StatusMethodNotAllowed, "METHOD"))
			return
		}
		if !s.staticSource(r, asset.kind) {
			writeResult(w, reject(http.StatusForbidden, "FORBIDDEN"))
			return
		}
		w.Header().Set("Content-Type", asset.contentType)
		_, _ = w.Write(asset.data)
		return
	}
	op := strings.TrimPrefix(r.URL.Path, "/api/")
	access, ok := operations[op]
	if r.URL.Path != "/api/"+op || !ok {
		writeResult(w, reject(http.StatusNotFound, "NOT_FOUND"))
		return
	}
	if r.Method != http.MethodPost {
		writeResult(w, reject(http.StatusMethodNotAllowed, "METHOD"))
		return
	}
	if !headerIs(r, "Origin", false, s.origin) ||
		!headerIs(r, "Sec-Fetch-Site", true, "same-origin") ||
		!headerIs(r, "Sec-Fetch-Mode", true, "cors", "same-origin") ||
		!headerIs(r, "Sec-Fetch-Dest", true, "empty") || len(r.Header.Values("Sec-Fetch-User")) != 0 {
		writeResult(w, reject(http.StatusForbidden, "FORBIDDEN"))
		return
	}
	if deny := editor.check(r, op); deny.Status != 0 {
		writeResult(w, deny)
		return
	}
	if !jsonContentType(r) || len(r.Header.Values("Content-Encoding")) != 0 {
		writeResult(w, reject(http.StatusUnsupportedMediaType, "CONTENT_TYPE"))
		return
	}
	select {
	case s.api <- struct{}{}:
		defer func() { <-s.api }()
	default:
		writeResult(w, reject(http.StatusTooManyRequests, "BUSY"))
		return
	}
	if !s.takeRequestBudget() {
		writeResult(w, reject(http.StatusTooManyRequests, "RATE_LIMIT"))
		return
	}

	// Authenticate protected routes before reading/validating the body and
	// repeat the grant check after parsing and at each delivery/commit fence.
	var key tokenKey
	if access == public {
		if len(r.Header.Values("Authorization")) != 0 {
			writeResult(w, reject(http.StatusBadRequest, "BAD_REQUEST"))
			return
		}
	} else {
		var ok bool
		key, ok = bearerKey(r)
		if !ok {
			writeResult(w, unauthorized())
			return
		}
		if _, deny := s.authorize(key, access == write); deny.Status != 0 {
			writeResult(w, deny)
			return
		}
	}

	limit := bodyLimit(op)
	if r.ContentLength > limit {
		writeResult(w, reject(http.StatusRequestEntityTooLarge, "TOO_LARGE"))
		return
	}
	defer r.Body.Close()
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeResult(w, reject(http.StatusRequestEntityTooLarge, "TOO_LARGE"))
		} else {
			writeResult(w, reject(http.StatusBadRequest, "BAD_REQUEST"))
		}
		return
	}
	fields, ok := validatedObject(op, body)
	if !ok {
		writeResult(w, reject(http.StatusBadRequest, "BAD_REQUEST"))
		return
	}
	if r.Context().Err() != nil {
		return
	}

	switch op {
	case "hello":
		writeResult(w, editor.hello(s.canApply()))
	case "apply":
		writeResult(w, s.apply())
	case "cancelPairing":
		var challenge string
		_ = json.Unmarshal(fields["challenge"], &challenge)
		writeResult(w, s.cancelCandidate(challenge))
	case "redeem":
		trace := s.faults.traceID()
		if err := s.faults.point(r.Context(), "redeem-before", op, trace, 0); err != nil {
			writeFault(w, err)
			return
		}
		if r.Context().Err() != nil {
			return
		}
		var challenge string
		_ = json.Unmarshal(fields["challenge"], &challenge)
		result := s.redeem(challenge, trace)
		status, encoded := encodeResult(result)
		if err := s.faults.point(r.Context(), "redeem-after", op, trace, status); err != nil {
			writeFault(w, err)
			return
		}
		writeJSON(w, status, encoded)
	case "status":
		// This returns authentication state only and does not renew idle time.
		g, deny := s.authorize(key, false)
		if deny.Status != 0 {
			writeResult(w, deny)
		} else {
			writeResult(w, editor.withOffer(map[string]any{"permission": g.permission}))
		}
	case "end":
		writeResult(w, s.end(key))
	default:
		s.serveBusiness(w, r, op, access, key, body)
	}
}

func (s *Service) serveBusiness(w http.ResponseWriter, r *http.Request, op string, access permission, key tokenKey, body []byte) {
	g, deny := s.authorize(key, access == write)
	if deny.Status != 0 {
		writeResult(w, deny)
		return
	}
	if s.dispatch == nil {
		writeResult(w, reject(http.StatusServiceUnavailable, "UNAVAILABLE"))
		return
	}
	req := &Request{Op: op, Body: body, Slot: g.slot, service: s, ctx: r.Context(), key: key, write: access == write, trace: s.faults.traceID(), traceOp: op}
	result := func() Result {
		defer req.returned.Store(true)
		return s.dispatch(r.Context(), req)
	}()
	if op == "presentation" || op == "refreshPresentation" {
		result = validatePresentation(result)
	}
	status, encoded := encodeResult(result)
	if err := s.faults.point(r.Context(), "delivery-before", op, req.trace, status); err != nil {
		writeFault(w, err)
		return
	}
	s.deliverBusiness(w, r, req, status, encoded)
}

type deliveryConnKey struct{}

func (s *Service) deliverBusiness(w http.ResponseWriter, r *http.Request, req *Request, status int, encoded []byte) {
	conn, ok := r.Context().Value(deliveryConnKey{}).(*boundedConn)
	if !ok {
		writeResult(w, reject(http.StatusServiceUnavailable, "UNAVAILABLE"))
		return
	}
	// net/http serves these cleartext HTTP/1 requests serially per socket.
	// Make the socket single use from here so revoke cannot interrupt a later
	// response belonging to a different grant on the same connection.
	w.Header().Set("Connection", "close")
	var g *grant
	var deadline time.Time
	if err := s.withGrant(req, func(current *grant) error {
		g = current
		now := s.now()
		budget := min(deliveryBudget, g.issued.Add(hardLifetime).Sub(now), g.lastBusiness.Add(idleLifetime).Sub(now))
		if budget <= 0 {
			return ErrUnauthorized
		}
		deadline = time.Now().Add(budget)
		if g.deliveries == nil {
			g.deliveries = make(map[*boundedConn]struct{})
		}
		g.deliveries[conn] = struct{}{}
		s.faults.event("delivery-attached", req.Op, req.trace, status)
		return nil
	}); err != nil {
		s.faults.event("delivery-denied", req.Op, req.trace, http.StatusUnauthorized)
		writeResult(w, unauthorized())
		return
	}
	// Flush outside the fence. If revoke wins before or during this call,
	// it shuts down the attached connection before returning to native UI.
	deliveryErr := deliverJSON(w, status, encoded, deadline)
	s.mu.Lock()
	delete(g.deliveries, conn)
	if deliveryErr == nil && s.grants[req.key] == g && status < 300 && req.Op != "presentation" && req.Op != "refreshPresentation" {
		now := s.now()
		s.expire(now)
		if s.grants[req.key] == g {
			g.lastBusiness = now
		}
	}
	s.mu.Unlock()
	if deliveryErr != nil {
		s.faults.event("delivery-interrupted", req.Op, req.trace, status)
		// The client may have received a prefix. Close the response rather
		// than claiming that a possibly committed mutation failed.
		panic(http.ErrAbortHandler)
	}
	s.faults.event("delivery-flushed", req.Op, req.trace, status)
	// This hook can delay handler return; it cannot rewrite flushed bytes.
	_ = s.faults.point(context.WithoutCancel(r.Context()), "delivery-after", req.Op, req.trace, status)
}

func deliverJSON(w http.ResponseWriter, status int, data []byte, deadline time.Time) error {
	controller := http.NewResponseController(w)
	if err := controller.SetWriteDeadline(deadline); err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(status)
	if _, err := w.Write(data); err != nil {
		return err
	}
	if err := controller.Flush(); err != nil {
		return err
	}
	return controller.SetWriteDeadline(time.Time{})
}

func headerIs(r *http.Request, key string, optional bool, choices ...string) bool {
	values := r.Header.Values(key)
	if len(values) == 0 {
		return optional
	}
	if len(values) != 1 {
		return false
	}
	for _, allowed := range choices {
		if values[0] == allowed {
			return true
		}
	}
	return false
}

func jsonContentType(r *http.Request) bool {
	values := r.Header.Values("Content-Type")
	if len(values) != 1 {
		return false
	}
	mt, params, err := mime.ParseMediaType(values[0])
	return err == nil && mt == "application/json" &&
		(len(params) == 0 || (len(params) == 1 && strings.EqualFold(params["charset"], "utf-8")))
}

func success(fields map[string]any) Result { return Result{Body: fields} }

func reject(status int, code string) Result {
	return Result{Status: status, Body: map[string]any{"ok": false, "code": code}}
}

func unauthorized() Result { return reject(http.StatusUnauthorized, "UNAUTHORIZED") }

func encodeResult(res Result) (int, []byte) {
	status := res.Status
	if status == 0 {
		status = http.StatusOK
	}
	// Avoid bodyless statuses and redirects: every API response is JSON.
	if status < 200 || status == 204 || status == 205 || (status >= 300 && status < 400) || status >= 600 {
		return http.StatusInternalServerError, []byte(`{"ok":false,"code":"INTERNAL"}`)
	}
	body := make(map[string]any, len(res.Body)+1)
	for key, value := range res.Body {
		body[key] = value
	}
	if ok, isBool := body["ok"].(bool); !isBool || (status >= 400 && ok) {
		body["ok"] = status < 300
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return http.StatusInternalServerError, []byte(`{"ok":false,"code":"INTERNAL"}`)
	}
	return status, encoded
}

func writeResult(w http.ResponseWriter, res Result) {
	status, encoded := encodeResult(res)
	writeJSON(w, status, encoded)
}

func writeJSON(w http.ResponseWriter, status int, data []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

func (s *Service) takeRequestBudget() bool {
	s.limitMu.Lock()
	defer s.limitMu.Unlock()
	now := time.Now()
	s.budget = min(apiBurst, s.budget+now.Sub(s.budgetAt).Seconds()*apiPerSecond)
	s.budgetAt = now
	if s.budget < 1 {
		return false
	}
	s.budget--
	return true
}

// Bound accepted connections, including clients that never complete headers.
type boundedListener struct {
	net.Listener
	permits chan struct{}
	done    chan struct{}
	once    sync.Once
}

func (l *boundedListener) Accept() (net.Conn, error) {
	select {
	case l.permits <- struct{}{}:
	case <-l.done:
		return nil, net.ErrClosed
	}
	c, err := l.Listener.Accept()
	if err != nil {
		<-l.permits
		return nil, err
	}
	return &boundedConn{Conn: c, release: func() { <-l.permits }}, nil
}

func (l *boundedListener) Close() error {
	l.once.Do(func() { close(l.done) })
	return l.Listener.Close()
}

type boundedConn struct {
	net.Conn
	release func()
	once    sync.Once
}

func (c *boundedConn) Close() error {
	err := c.Conn.Close()
	c.once.Do(c.release)
	return err
}
