// Package voiceinputingress implements the private, opt-in native Voice Input transport.
package voiceinputingress

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"mime"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf8"

	"opendesk/pkg/securestore"
)

const maxBody = 256 * 1024
const keyName = "voice-input-receiver-tls-p256-v1"
const receiverPairingPort = "48448"

var uuid = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

// Route contains only a fixed API v1 operation and an optional UUID, never an
// arbitrary URL, path, command, keyboard action, or execution target.
type Route struct {
	Name  string
	ID    string
	Scope string
}

func route(method, path string) (Route, bool) {
	switch method + " " + path {
	case "GET /v1/device/info":
		return Route{Name: "device.info"}, true
	case "POST /v1/pairing/start":
		return Route{Name: "pairing.start"}, true
	case "POST /v1/pairing/finish":
		return Route{Name: "pairing.finish"}, true
	case "POST /v1/pairing/auto/start":
		return Route{Name: "pairing.auto.start"}, true
	case "POST /v1/pairing/auto/finish":
		return Route{Name: "pairing.auto.finish"}, true
	case "GET /v1/health":
		return Route{Name: "health", Scope: "receive"}, true
	case "POST /v1/pairing/revoke":
		return Route{Name: "pairing.revoke", Scope: "self_revoke"}, true
	case "POST /v1/voice-input/segments":
		return Route{Name: "segments.create", Scope: "receive"}, true
	}
	parts := strings.Split(path, "/")
	if (len(parts) == 5 || len(parts) == 6) && parts[1] == "v1" && parts[2] == "voice-input" && uuid.MatchString(parts[4]) {
		if len(parts) == 5 && method == "GET" && parts[3] == "segments" {
			return Route{Name: "segments.get", ID: parts[4], Scope: "query"}, true
		}
		if len(parts) == 5 && method == "GET" && parts[3] == "operations" {
			return Route{Name: "operations.get", ID: parts[4], Scope: "query"}, true
		}
		if len(parts) == 6 && method == "POST" && parts[3] == "segments" && parts[5] == "undo" {
			return Route{Name: "segments.undo", ID: parts[4], Scope: "cancel"}, true
		}
	}
	return Route{}, false
}

// Peer is a snapshot returned from the authoritative local pairing owner.
// Lookup must read active/revoked state from that owner on EVERY request.
// The owner must recheck it at durable acceptance and before any effect.
type Peer struct {
	TokenHash                       [32]byte
	SenderID, TargetDeviceID, Epoch string
	Active                          bool
	Scopes                          map[string]bool
}

type Owner interface {
	Lookup(context.Context, [32]byte) (Peer, bool, error)
	// Public receives the actual TLS state and source address for pairing.
	Public(*http.Request, Route, []byte, string) (int, []byte)
	// Authenticated must enforce sender/target/epoch body binding, durable
	// receipt, operation idempotency, revocation and local input consent.
	Authenticated(context.Context, Route, Peer, []byte) (int, []byte)
}

type Options struct {
	Approved bool // must originate from explicit local user action
	IP       net.IP
	Store    securestore.Store
	Owner    Owner
}

type Listener struct {
	Address, SPKISHA256 string
	CertificatePEM      []byte
	interfaceIndex      int
	server              *http.Server
	done                chan error
	closing             atomic.Bool
	closeOnce           sync.Once
	closeErr            error
}

func (l *Listener) Done() <-chan error { return l.done }
func (l *Listener) Close() error {
	l.closeOnce.Do(func() {
		l.closing.Store(true)
		l.closeErr = l.server.Close()
	})
	return l.closeErr
}

func Start(ctx context.Context, o Options) (*Listener, error) {
	// No wildcard, public, auto-selected, or loopback bind in production.
	if !o.Approved || o.IP.To4() == nil || !o.IP.IsPrivate() || o.IP.IsLoopback() || o.Store == nil || o.Owner == nil {
		return nil, errors.New("explicit approved local private interface and pairing owner required")
	}
	index, err := receiverInterfaceIndex(o.IP)
	if err != nil {
		return nil, err
	}
	return startBound(ctx, o, index, receiverPairingPort)
}

func generateTLSKey() ([]byte, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	return x509.MarshalPKCS8PrivateKey(key)
}

func parseTLSKey(raw []byte) (*ecdsa.PrivateKey, error) {
	parsed, err := x509.ParsePKCS8PrivateKey(raw)
	if err != nil {
		return nil, errors.New("invalid persisted TLS identity")
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || key.Curve != elliptic.P256() {
		return nil, errors.New("unsupported persisted TLS identity")
	}
	return key, nil
}

func identity(ctx context.Context, store securestore.Store, ip net.IP) (tls.Certificate, []byte, string, error) {
	raw, err := store.Load(ctx, keyName)
	if errors.Is(err, securestore.ErrNotFound) {
		encoded, e := generateTLSKey()
		if e != nil {
			return tls.Certificate{}, nil, "", e
		}
		e = store.Create(ctx, keyName, encoded)
		if e != nil && !errors.Is(e, securestore.ErrAlreadyExists) {
			return tls.Certificate{}, nil, "", e
		}
		raw, err = store.Load(ctx, keyName)
	}
	if err != nil {
		return tls.Certificate{}, nil, "", err
	}
	key, err := parseTLSKey(raw)
	if err != nil {
		return tls.Certificate{}, nil, "", err
	}
	spki, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return tls.Certificate{}, nil, "", err
	}
	digest := sha256.Sum256(spki)
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return tls.Certificate{}, nil, "", err
	}
	if serial.Sign() == 0 {
		serial.SetInt64(1)
	}
	now := time.Now()
	template := &x509.Certificate{SerialNumber: serial, Subject: pkix.Name{CommonName: "OpenDesk Voice Input Receiver"}, NotBefore: now.Add(-5 * time.Minute), NotAfter: now.Add(30 * 24 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, BasicConstraintsValid: true, IPAddresses: []net.IP{ip}}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, nil, "", err
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), hex.EncodeToString(digest[:]), nil
}

type limitedListener struct {
	net.Listener
	ctx   context.Context
	slots chan struct{}
}
type limitedConn struct {
	net.Conn
	once              sync.Once
	slots             chan struct{}
	stopCloseOnCancel func() bool
}

func (c *limitedConn) Close() error {
	c.stopCloseOnCancel()
	err := c.Conn.Close()
	c.once.Do(func() { <-c.slots })
	return err
}

func (l limitedListener) Accept() (net.Conn, error) {
	for {
		c, e := l.Listener.Accept()
		if e != nil {
			return nil, e
		}
		select {
		case l.slots <- struct{}{}:
			// Cancellation aborts the underlying transport so TLS shutdown on an
			// unavailable interface cannot hold up the owner or retain old sockets.
			stop := context.AfterFunc(l.ctx, func() { _ = c.Close() })
			return &limitedConn{Conn: c, slots: l.slots, stopCloseOnCancel: stop}, nil
		default:
			_ = c.Close()
		}
	}
}

func start(ctx context.Context, o Options) (*Listener, error) {
	return startBound(ctx, o, 0, "0")
}

func startBound(ctx context.Context, o Options, interfaceIndex int, port string) (*Listener, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	cert, certPEM, pin, err := identity(ctx, o.Store, o.IP)
	if err != nil {
		return nil, err
	}
	var config net.ListenConfig
	network := "tcp"
	if interfaceIndex != 0 {
		network = "tcp4"
		config.Control = func(_, _ string, socket syscall.RawConn) error {
			if err := bindReceiverSocket(socket, interfaceIndex); err != nil {
				return err
			}
			return verifyReceiverBind(o.IP, interfaceIndex)
		}
	}
	raw, err := config.Listen(ctx, network, net.JoinHostPort(o.IP.String(), port))
	if err != nil {
		return nil, err
	}
	if interfaceIndex != 0 {
		if err := verifyReceiverBind(o.IP, interfaceIndex); err != nil {
			_ = raw.Close()
			return nil, err
		}
	}
	address := raw.Addr().String()
	h := &handler{host: address, pin: pin, owner: o.Owner, rate: map[string]rateWindow{}}
	server := &http.Server{Handler: h, BaseContext: func(net.Listener) context.Context { return ctx }, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 12 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 16 * 1024, ErrorLog: log.New(io.Discard, "", 0)}
	l := &Listener{Address: address, SPKISHA256: pin, CertificatePEM: certPEM, interfaceIndex: interfaceIndex, server: server, done: make(chan error, 1)}
	transport := tls.NewListener(limitedListener{Listener: raw, ctx: ctx, slots: make(chan struct{}, 32)}, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13, MaxVersion: tls.VersionTLS13})
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		defer close(l.done)
		e := server.Serve(transport)
		if errors.Is(e, http.ErrServerClosed) {
			e = nil
		}
		l.done <- e
	}()
	go func() {
		select {
		case <-ctx.Done():
			_ = l.Close()
		case <-stopped:
		}
	}()
	return l, nil
}

func verifyReceiverBind(ip net.IP, interfaceIndex int) error {
	current, err := receiverInterfaceIndex(ip)
	if err != nil || current != interfaceIndex {
		return errors.New("selected address or en0 changed during LAN bind")
	}
	return nil
}

type rateWindow struct {
	start time.Time
	n     int
}
type handler struct {
	host, pin string
	owner     Owner
	mu        sync.Mutex
	rate      map[string]rateWindow
}

func (h *handler) allow(ip string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	for k, w := range h.rate {
		if now.Sub(w.start) >= time.Second {
			delete(h.rate, k)
		}
	}
	w, exists := h.rate[ip]
	if !exists && len(h.rate) >= 512 {
		return false
	}
	if !exists {
		w = rateWindow{start: now}
	}
	if w.n >= 20 {
		return false
	}
	w.n++
	h.rate[ip] = w
	return true
}

func fail(w http.ResponseWriter, status int, code string) {
	var id [16]byte
	_, _ = rand.Read(id[:])
	id[6] = (id[6] & 0x0f) | 0x40
	id[8] = (id[8] & 0x3f) | 0x80
	requestID := fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:])
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"version": 1, "error": map[string]any{"code": code, "retryable": status == 429 || status == 503, "message": code, "requestId": requestID}})
}

func strictJSON(b []byte) bool {
	if !utf8.Valid(b) || !json.Valid(b) || !scalarEscapes(b) {
		return false
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	first, err := d.Token()
	if err != nil || first != json.Delim('{') {
		return false
	}
	return walk(d, first, 0) == nil
}

// Go's JSON decoder replaces lone escaped surrogates; reject them before
// dispatch instead of silently changing the text/hash.
func scalarEscapes(b []byte) bool {
	in := false
	for i := 0; i < len(b); i++ {
		if b[i] == '"' {
			in = !in
			continue
		}
		if !in || b[i] != '\\' {
			continue
		}
		i++
		if i >= len(b) {
			return false
		}
		if b[i] != 'u' {
			continue
		}
		if i+4 >= len(b) {
			return false
		}
		x, err := hex.DecodeString(string(b[i+1 : i+5]))
		if err != nil {
			return false
		}
		u := uint16(x[0])<<8 | uint16(x[1])
		i += 4
		if u >= 0xdc00 && u <= 0xdfff {
			return false
		}
		if u >= 0xd800 && u <= 0xdbff {
			if i+6 >= len(b) || b[i+1] != '\\' || b[i+2] != 'u' {
				return false
			}
			y, err := hex.DecodeString(string(b[i+3 : i+7]))
			if err != nil {
				return false
			}
			v := uint16(y[0])<<8 | uint16(y[1])
			if v < 0xdc00 || v > 0xdfff {
				return false
			}
			i += 6
		}
	}
	return true
}
func walk(d *json.Decoder, t json.Token, depth int) error {
	if depth > 32 {
		return errors.New("nesting limit")
	}
	switch t {
	case json.Delim('{'):
		seen := map[string]bool{}
		for d.More() {
			k, e := d.Token()
			if e != nil {
				return e
			}
			s, ok := k.(string)
			if !ok || seen[s] {
				return errors.New("duplicate key")
			}
			seen[s] = true
			v, e := d.Token()
			if e != nil {
				return e
			}
			if e = walk(d, v, depth+1); e != nil {
				return e
			}
		}
		_, e := d.Token()
		return e
	case json.Delim('['):
		for d.More() {
			v, e := d.Token()
			if e != nil {
				return e
			}
			if e = walk(d, v, depth+1); e != nil {
				return e
			}
		}
		_, e := d.Token()
		return e
	}
	return nil
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.TLS == nil || r.TLS.Version != tls.VersionTLS13 || r.Host != h.host || r.URL.RawQuery != "" || r.URL.Fragment != "" || r.URL.RawPath != "" || r.Header.Get("Origin") != "" {
		fail(w, 403, "TRANSPORT_REJECTED")
		return
	}
	for k := range r.Header {
		lk := strings.ToLower(k)
		if lk == "forwarded" || strings.HasPrefix(lk, "x-forwarded-") {
			fail(w, 403, "TRANSPORT_REJECTED")
			return
		}
	}
	route, ok := route(r.Method, r.URL.Path)
	if !ok {
		fail(w, 404, "NOT_FOUND")
		return
	}
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || !h.allow(ip) {
		w.Header().Set("Retry-After", "1")
		fail(w, 429, "RATE_LIMIT")
		return
	}
	var body []byte
	if r.Method == "POST" {
		mt, params, e := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if e != nil || mt != "application/json" || (params["charset"] != "" && !strings.EqualFold(params["charset"], "utf-8")) || r.Header.Get("Content-Encoding") != "" {
			fail(w, 415, "UNSUPPORTED_MEDIA")
			return
		}
		body, e = io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
		if e != nil {
			fail(w, 413, "PAYLOAD_TOO_LARGE")
			return
		}
		if !strictJSON(body) {
			fail(w, 400, "INVALID_REQUEST")
			return
		}
	} else if r.ContentLength != 0 || len(r.TransferEncoding) != 0 {
		fail(w, 400, "INVALID_REQUEST")
		return
	}
	var status int
	var out []byte
	if route.Scope == "" {
		status, out = h.owner.Public(r, route, body, h.pin)
	} else {
		auth := r.Header.Values("Authorization")
		epochs := r.Header.Values("X-Voice-Pairing-Epoch")
		if len(auth) != 1 || len(epochs) > 1 || !strings.HasPrefix(auth[0], "Bearer ") {
			fail(w, 401, "AUTH_REQUIRED")
			return
		}
		token := strings.TrimPrefix(auth[0], "Bearer ")
		if len(token) < 32 || len(token) > 512 || strings.ContainsAny(token, " \r\n\t") {
			fail(w, 401, "INVALID_TOKEN")
			return
		}
		digest := sha256.Sum256([]byte(token))
		peer, found, e := h.owner.Lookup(r.Context(), digest)
		if e != nil {
			fail(w, 503, "NOT_READY")
			return
		}
		if !found || subtle.ConstantTimeCompare(digest[:], peer.TokenHash[:]) != 1 {
			fail(w, 401, "INVALID_TOKEN")
			return
		}
		if !peer.Active {
			fail(w, 403, "EPOCH_REVOKED")
			return
		}
		if !uuid.MatchString(peer.Epoch) || !uuid.MatchString(peer.SenderID) || !uuid.MatchString(peer.TargetDeviceID) || !peer.Scopes[route.Scope] {
			fail(w, 403, "SCOPE_DENIED")
			return
		}
		if !(route.Name == "health" && len(epochs) == 0) && (len(epochs) != 1 || epochs[0] != peer.Epoch) {
			fail(w, 403, "EPOCH_REVOKED")
			return
		}
		status, out = h.owner.Authenticated(r.Context(), route, peer, body)
	}
	if status < 200 || status > 599 || len(out) > maxBody || !strictJSON(out) {
		fail(w, 503, "NOT_READY")
		return
	}
	w.WriteHeader(status)
	_, _ = w.Write(out)
}

// Verify that caller-supplied owner and secure storage exist at the native
// registration point; there is no alternate plaintext or unauthenticated mode.
func (l *Listener) String() string { return fmt.Sprintf("voice-input HTTPS %s", l.Address) }
