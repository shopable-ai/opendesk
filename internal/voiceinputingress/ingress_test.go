package voiceinputingress

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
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

func TestPairingPauseAndRotationInvalidatePendingAttempts(t *testing.T) {
	host := NewPairingHost(t.Context(), nil)
	host.listener = &Listener{}
	if err := host.generateCode(); err != nil {
		t.Fatal(err)
	}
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
}
