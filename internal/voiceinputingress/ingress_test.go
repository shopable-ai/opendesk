package voiceinputingress

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"opendesk/pkg/securestore"
)

type memoryStore struct{ data []byte }

func (s *memoryStore) Load(context.Context, string) ([]byte, error) {
	if s.data == nil {
		return nil, securestore.ErrNotFound
	}
	return append([]byte(nil), s.data...), nil
}
func (s *memoryStore) Create(_ context.Context, _ string, b []byte) error {
	if s.data != nil {
		return securestore.ErrAlreadyExists
	}
	s.data = append([]byte(nil), b...)
	return nil
}

const testID = "11111111-1111-4111-8111-111111111111"
const testToken = "test-token-with-more-than-32-characters"

type owner struct{ calls atomic.Int32 }

func (o *owner) Lookup(_ context.Context, h [32]byte) (Peer, bool, error) {
	expected := sha256.Sum256([]byte(testToken))
	return Peer{TokenHash: expected, Active: true, SenderID: testID, TargetDeviceID: testID, Epoch: testID, Scopes: map[string]bool{"receive": true}}, h == expected, nil
}
func (o *owner) Public(*http.Request, Route, []byte, string) (int, []byte) { return 200, []byte("{}") }
func (o *owner) Authenticated(context.Context, Route, Peer, []byte) (int, []byte) {
	o.calls.Add(1)
	return 200, []byte("{}")
}
func TestStrictJSONAndRoutes(t *testing.T) {
	for _, v := range []string{"{\"a\":1,\"a\":2}", "{\"a\":{\"x\":1,\"x\":2}}", "{\"a\":\"\\ud800\"}", "{\"a\":\"\\udc00\"}", "[]"} {
		if strictJSON([]byte(v)) {
			t.Fatalf("accepted invalid JSON %s", v)
		}
	}
	if !strictJSON([]byte("{\"a\":\"\\ud83d\\udd4a\",\"b\":[{\"x\":1}]}")) {
		t.Fatal("valid Unicode rejected")
	}
	if _, ok := route("POST", "/v1/execute"); ok {
		t.Fatal("arbitrary action route")
	}
	if _, ok := route("GET", "/v1/voice-input/segments/not-a-uuid"); ok {
		t.Fatal("invalid ID")
	}
}
func TestNativeTLSAndAuth(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	store := &memoryStore{}
	o := &owner{}
	ip := net.ParseIP("127.0.0.1")
	if _, err := Start(ctx, Options{Approved: true, IP: ip, Store: store, Owner: o}); err == nil {
		t.Fatal("production loopback accepted")
	}
	// White-box isolated TLS socket; never qualifies LAN or OS secure storage.
	l, err := start(ctx, Options{IP: ip, Store: store, Owner: o})
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(l.CertificatePEM) {
		t.Fatal("certificate unavailable")
	}
	client := &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS13}}}
	send := func(token, epoch, path, body string, want int) {
		r, e := http.NewRequest("POST", "https://"+l.Address+path, strings.NewReader(body))
		if e != nil {
			t.Fatal(e)
		}
		r.Header.Set("Content-Type", "application/json")
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if epoch != "" {
			r.Header.Set("X-Voice-Pairing-Epoch", epoch)
		}
		res, e := client.Do(r)
		if e != nil {
			t.Fatal(e)
		}
		_, _ = io.Copy(io.Discard, res.Body)
		_ = res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("status %d, want %d", res.StatusCode, want)
		}
	}
	send("", "", "/v1/voice-input/segments", "{}", 401)
	send(testToken, "bad", "/v1/voice-input/segments", "{}", 403)
	send(testToken, testID, "/v1/execute", "{}", 404)
	send(testToken, testID, "/v1/voice-input/segments", "{\"x\":1,\"x\":2}", 400)
	send(testToken, testID, "/v1/voice-input/segments", "{}", 200)
	if n := o.calls.Load(); n != 1 {
		t.Fatalf("dispatch count %d", n)
	}
	_, _, pin, e := identity(ctx, store, ip)
	if e != nil || pin != l.SPKISHA256 {
		t.Fatal("identity changed")
	}
	if e = l.Close(); e != nil {
		t.Fatal(e)
	}
	select {
	case e = <-l.Done():
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("listener not released")
	}
}

func TestListenerKeepsRequestedPortAfterConflict(t *testing.T) {
	occupied, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	address := occupied.Addr().String()
	_, port, err := net.SplitHostPort(address)
	if err != nil {
		t.Fatal(err)
	}
	options := Options{IP: net.ParseIP("127.0.0.1"), Store: &memoryStore{}, Owner: &owner{}}
	if listener, err := startBound(t.Context(), options, 0, port); err == nil {
		_ = listener.Close()
		t.Fatal("opened a listener while the requested port was occupied")
	}
	if err := occupied.Close(); err != nil {
		t.Fatal(err)
	}
	listener, err := startBound(t.Context(), options, 0, port)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if listener.Address != address {
		t.Fatalf("listener address = %q, want %q", listener.Address, address)
	}
}

func TestPairingStartBudgetRecoversWithoutChangingCode(t *testing.T) {
	host := NewPairingHost(t.Context(), nil)
	if err := host.generateCode(); err != nil {
		t.Fatal(err)
	}
	source := netip.MustParseAddr("192.0.2.1")
	now := time.Now()
	original := host.code.value
	for range startsPerIP {
		if !host.allowStart(source, now) {
			t.Fatal("initial attempt budget was too small")
		}
	}
	if err := host.generateCode(); err != nil {
		t.Fatal(err)
	}
	rotated := host.code.value
	if original == rotated || host.allowStart(source, now.Add(pairingRateWindow-time.Second)) {
		t.Fatal("rotation repeated the code or reset the rate limit")
	}
	if !host.allowStart(source, now.Add(pairingRateWindow)) || host.code.value != rotated {
		t.Fatal("budget did not recover with the same code")
	}
}

func TestReceiverInterfaceRequiresEn0AndAssignedAddress(t *testing.T) {
	ip := net.ParseIP("192.168.100.20")
	assigned := []net.Addr{&net.IPNet{IP: ip, Mask: net.CIDRMask(24, 32)}}
	for _, test := range []struct {
		name  string
		iface net.Interface
		ip    net.IP
		want  bool
	}{
		{"selected", net.Interface{Name: "en0", Index: 5, Flags: net.FlagUp}, ip, true},
		{"same-address-on-en1", net.Interface{Name: "en1", Index: 6, Flags: net.FlagUp}, ip, false},
		{"en0-down", net.Interface{Name: "en0", Index: 5}, ip, false},
		{"en0-loopback", net.Interface{Name: "en0", Index: 5, Flags: net.FlagUp | net.FlagLoopback}, ip, false},
		{"stale-address", net.Interface{Name: "en0", Index: 5, Flags: net.FlagUp}, net.ParseIP("192.168.100.21"), false},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := receiverInterfaceMatches(test.iface, assigned, test.ip); got != test.want {
				t.Fatalf("receiver interface accepted = %v, want %v", got, test.want)
			}
		})
	}
}

func TestPairingPauseAndRotationInvalidatePendingAttempts(t *testing.T) {
	host := NewPairingHost(t.Context(), nil)
	t.Cleanup(host.Close)
	store := &memoryStore{}
	state := pairedState{DeviceID: testID}
	attachTestPairingListener(t, host, store, state)
	original := host.code.value
	host.code.attempts["pending"] = pairingAttempt{}
	if _, err := host.Control(t.Context(), "pause", ""); err != nil {
		t.Fatal(err)
	}
	if host.code.value != original || len(host.code.attempts) != 0 {
		t.Fatal("pause must clear pending attempts and keep the code")
	}
	if _, err := host.Control(t.Context(), "resume", ""); err != nil {
		t.Fatal(err)
	}
	host.code.attempts["pending"] = pairingAttempt{}
	if _, err := host.Control(t.Context(), "generate", ""); err != nil {
		t.Fatal(err)
	}
	if host.code.value == original || len(host.code.attempts) != 0 {
		t.Fatal("rotation must clear pending attempts and replace the code")
	}
	if _, err := host.Control(t.Context(), "pause", ""); err != nil {
		t.Fatal(err)
	}
	host.mu.Lock()
	host.interfaceID = 0
	host.mu.Unlock()
	offline, err := host.Control(t.Context(), "status", "")
	if err != nil || offline["enabled"] != false || offline["paused"] != true {
		t.Fatal("dropout cleared the user's pause")
	}
	attachTestPairingListener(t, host, store, state)
	paused, err := host.Control(t.Context(), "status", "")
	if err != nil || paused["paused"] != true || paused["code"] != nil || paused["address"] != nil {
		t.Fatal("rebind exposed pairing while explicitly paused")
	}
	resumed, err := host.Control(t.Context(), "resume", "")
	if err != nil || resumed["paused"] != false || resumed["code"] == nil || resumed["address"] == nil {
		t.Fatal("explicit resume did not restore pairing data")
	}
}

func TestAutoPairingWindowDoesNotChangeManualCode(t *testing.T) {
	host := NewPairingHost(t.Context(), nil)
	if err := host.generateCode(); err != nil {
		t.Fatal(err)
	}
	code := host.code.value
	now := time.Now()
	if host.autoPairingActive(now, true) {
		t.Fatal("automatic pairing opened without action")
	}
	host.autoUntil = now.Add(autoPairingWindow)
	if !host.autoPairingActive(now.Add(119*time.Second), true) || host.autoPairingActive(now.Add(120*time.Second), true) {
		t.Fatal("automatic pairing did not expire at two minutes")
	}
	host.autoUntil = now.Add(autoPairingWindow)
	if host.autoPairingActive(now, false) || !host.autoPairingActive(now.Add(119*time.Second), true) {
		t.Fatal("network loss did not suspend the existing automatic pairing window")
	}
	if host.autoPairingActive(now.Add(autoPairingWindow), false) || host.autoPairingActive(now.Add(autoPairingWindow), true) {
		t.Fatal("automatic pairing returned after its original deadline expired offline")
	}
	host.autoUntil = now.Add(autoPairingWindow)
	if _, err := host.Control(t.Context(), "auto-off", ""); err != nil {
		t.Fatal(err)
	}
	if !host.autoUntil.IsZero() || host.code.value != code {
		t.Fatal("closing the automatic pairing window changed the manual code")
	}
}

// Attach an isolated TLS listener to the real PairingHost lifecycle. Production
// Start still rejects loopback, as verified by TestNativeTLSAndAuth.
func attachTestPairingListener(t *testing.T, host *PairingHost, store *memoryStore, state pairedState) *Listener {
	t.Helper()
	ip := net.ParseIP("127.0.0.1")
	interfaces, err := net.Interfaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, iface := range interfaces {
		if !interfaceHasIP(iface.Index, ip) {
			continue
		}
		ctx, cancel := context.WithCancel(t.Context())
		t.Cleanup(cancel)
		listener, err := start(ctx, Options{IP: ip, Store: store, Owner: host})
		if err != nil {
			t.Fatal(err)
		}
		host.mu.Lock()
		err = host.attachListener(listener, cancel, iface.Index, state)
		host.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
		return listener
	}
	t.Fatal("test requires an IPv4 loopback interface")
	return nil
}

func TestPairingListenerDropoutAndRebind(t *testing.T) {
	for _, observedBy := range []string{"status", "watcher", "serve-exit"} {
		t.Run(observedBy, func(t *testing.T) {
			host := NewPairingHost(t.Context(), nil)
			t.Cleanup(host.Close)
			store := &memoryStore{}
			device := pairedDevice{Name: "Test Phone", SenderID: testID, Epoch: testID, Digest: hashToken(testToken)}
			state := pairedState{DeviceID: testID, Devices: []pairedDevice{device}}
			original := attachTestPairingListener(t, host, store, state)
			originalRequest := (&http.Request{}).WithContext(original.server.BaseContext(nil))
			open, err := host.Control(t.Context(), "auto-on", "")
			if err != nil {
				t.Fatal(err)
			}
			deadline, ok := open["autoPairingUntilMs"].(int64)
			if !ok || deadline <= time.Now().UnixMilli() || open["code"] == nil {
				t.Fatal("scan or manual code missing before dropout")
			}
			var client *tls.Conn
			if observedBy == "watcher" {
				roots := x509.NewCertPool()
				if !roots.AppendCertsFromPEM(original.CertificatePEM) {
					t.Fatal("certificate unavailable")
				}
				client, err = tls.DialWithDialer(&net.Dialer{Timeout: 3 * time.Second}, "tcp", original.Address,
					&tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS13})
				if err != nil {
					t.Fatal(err)
				}
				defer client.Close()
			}
			if observedBy == "serve-exit" {
				if err := original.Close(); err != nil {
					t.Fatal(err)
				}
			} else {
				host.mu.Lock()
				host.interfaceID = 0 // Simulate the loss of the selected interface.
				host.mu.Unlock()
			}
			if observedBy == "watcher" {
				select {
				case <-original.Done():
				case <-time.After(3 * time.Second):
					t.Fatal("native watcher left the listener open")
				}
			}
			offline, err := host.Control(t.Context(), "status", "")
			if err != nil || offline["enabled"] != false || offline["networkReady"] != false || offline["codeState"] != "" ||
				offline["code"] != nil || offline["address"] != nil || offline["autoPairingUntilMs"] != nil {
				t.Fatal("offline status exposed an active LAN session")
			}
			if conn, err := net.DialTimeout("tcp", original.Address, time.Second); err == nil {
				_ = conn.Close()
				t.Fatal("old endpoint still accepts connections")
			}
			if client != nil {
				if err := client.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
					t.Fatal(err)
				}
				var netErr net.Error
				if _, err := client.Read(make([]byte, 1)); err == nil || (errors.As(err, &netErr) && netErr.Timeout()) {
					t.Fatalf("old TLS connection remained open: %v", err)
				}
			}
			if status, _ := host.Public(&http.Request{}, Route{Name: "device.info"}, nil, ""); status != 503 {
				t.Fatalf("offline device.info = %d, want 503", status)
			}

			rebound := attachTestPairingListener(t, host, store, state)
			ready, err := host.Control(t.Context(), "status", "")
			if err != nil || ready["networkReady"] != true || ready["codeState"] != "OPEN" || ready["address"] != rebound.Address ||
				ready["code"] == nil || ready["code"] == open["code"] || ready["autoPairingUntilMs"] != deadline {
				t.Fatal("rebind did not expose current data and the original scan deadline")
			}
			if original.SPKISHA256 != rebound.SPKISHA256 {
				t.Fatal("rebind changed the TLS identity")
			}
			if _, ok, err := host.Lookup(t.Context(), sha256.Sum256([]byte(testToken))); err != nil || !ok {
				t.Fatal("rebind lost the existing pairing authorization")
			}
			if status, _ := host.Public(originalRequest, Route{Name: "device.info"}, nil, ""); status != 503 {
				t.Fatalf("old listener request used the rebound session: status %d", status)
			}
			status, payload := host.Public(&http.Request{}, Route{Name: "device.info"}, nil, "")
			var flags struct{ AutoPairingOpen bool }
			if status != 200 || json.Unmarshal(payload, &flags) != nil || !flags.AutoPairingOpen {
				t.Fatal("rebind did not resume scan visibility on the wire")
			}
		})
	}
}

func TestPairingWatcherClosesIdleLANSession(t *testing.T) {
	host := NewPairingHost(t.Context(), nil)
	t.Cleanup(host.Close)
	listener := attachTestPairingListener(t, host, &memoryStore{}, pairedState{DeviceID: testID})
	host.mu.Lock()
	host.interfaceID = 0
	host.mu.Unlock()
	select {
	case <-listener.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("network loss left the listener open with scan disabled")
	}
}

func TestPairingExplicitControlsClearSuspendedScan(t *testing.T) {
	for _, action := range []string{"disable", "cancel", "pause", "auto-off", "close"} {
		t.Run(action, func(t *testing.T) {
			host := NewPairingHost(t.Context(), nil)
			host.autoUntil = time.Now().Add(autoPairingWindow)
			if action == "close" {
				host.Close()
				if _, err := host.Control(t.Context(), "enable", ""); err == nil || err.Error() != "LAN pairing host is closed" {
					t.Fatalf("closed host accepted another enable: %v", err)
				}
			} else if _, err := host.Control(t.Context(), action, ""); err != nil {
				t.Fatal(err)
			}
			if !host.autoUntil.IsZero() {
				t.Fatal("control retained the suspended scan deadline")
			}
		})
	}
}
