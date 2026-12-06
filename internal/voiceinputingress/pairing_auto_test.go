package voiceinputingress

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/mendsec/cpace"
	"opendesk/internal/voiceinputingress/pairingcode"
)

const autoTestSender = "22222222-2222-4222-8222-222222222222"

var autoTestNonce = bytes.Repeat([]byte{1}, 32)

type autoTestStore struct {
	memoryStore
	saved []byte
}

func (s *autoTestStore) Save(ctx context.Context, _ string, value []byte) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.saved = bytes.Clone(value)
	return nil
}

type autoTestFixture struct {
	*testing.T
	host     *PairingHost
	listener *Listener
	store    *autoTestStore
}

func newAutoTestFixture(t *testing.T) autoTestFixture {
	t.Helper()
	store := &autoTestStore{}
	host := NewPairingHost(t.Context(), store)
	t.Cleanup(host.Close)
	state := pairedState{DeviceID: testID, Devices: []pairedDevice{{
		Name: "Existing Phone", SenderID: testID, Epoch: testID, Digest: hashToken(testToken),
	}}}
	return autoTestFixture{t, host, attachTestPairingListener(t, host, &store.memoryStore, state), store}
}

func (f autoTestFixture) client() *http.Client {
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(f.listener.CertificatePEM) {
		f.Fatal("test TLS certificate unavailable")
	}
	transport := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS13}}
	f.Cleanup(transport.CloseIdleConnections)
	return &http.Client{Transport: transport, Timeout: 3 * time.Second}
}

func (f autoTestFixture) post(client *http.Client, path string, payload map[string]any, want int) ([]byte, *tls.ConnectionState) {
	f.Helper()
	body, err := json.Marshal(payload)
	if err != nil {
		f.Fatal(err)
	}
	resp, err := client.Post("https://"+f.listener.Address+"/v1/pairing/"+path, "application/json", bytes.NewReader(body))
	if err != nil {
		f.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		f.Fatal(err)
	}
	if resp.StatusCode != want {
		f.Fatalf("%s status = %d, want %d (%s)", path, resp.StatusCode, want, data)
	}
	return data, resp.TLS
}

func (f autoTestFixture) saved() []byte {
	f.host.mu.Lock()
	defer f.host.mu.Unlock()
	return bytes.Clone(f.store.saved)
}

func autoTestInput(token string) map[string]any {
	return map[string]any{"version": 1, "senderId": autoTestSender, "targetDeviceId": testID, "name": "Voice Input Web",
		"nonce": pairingcode.Encode(autoTestNonce), "tokenDigest": hashToken(token)}
}

func (f autoTestFixture) start(client *http.Client, input map[string]any) (string, []byte) {
	f.Helper()
	body, connection := f.post(client, "auto/start", input, 200)
	var response map[string]any
	if json.Unmarshal(body, &response) != nil || len(response) != 2 || response["version"] != float64(1) {
		f.Fatalf("unexpected start response: %s", body)
	}
	id, ok := response["requestId"].(string)
	if !ok || !uuid.MatchString(id) {
		f.Fatal("missing request ID")
	}
	proof, err := connection.ExportKeyingMaterial("EXPORTER-OpenDesk-Auto-Pairing-v1", autoTestNonce, 32)
	if err != nil {
		f.Fatal(err)
	}
	return id, proof
}

func (f autoTestFixture) finish(client *http.Client, id string, proof []byte, want int) []byte {
	f.Helper()
	data, _ := f.post(client, "auto/finish", map[string]any{
		"version": 1, "requestId": id, "proof": pairingcode.Encode(proof),
	}, want)
	return data
}

func (f autoTestFixture) control(action, arg string) map[string]any {
	f.Helper()
	view, err := f.host.Control(f.Context(), action, arg)
	if err != nil {
		f.Fatal(err)
	}
	return view
}

func TestAutoPairingTLSProofAndPersistence(t *testing.T) {
	f := newAutoTestFixture(t)
	client, poll := f.client(), f.client()
	token := pairingcode.Encode(bytes.Repeat([]byte{2}, 32))
	input := autoTestInput(token)
	f.post(client, "auto/start", input, 410)
	open := f.control("auto-on", "")
	input["targetDeviceId"] = autoTestSender
	f.post(client, "auto/start", input, 403)
	input["targetDeviceId"] = testID
	input["tokenDigest"] = strings.Repeat("A", 64)
	f.post(client, "auto/start", input, 400)
	input["tokenDigest"] = hashToken(token)
	id, proof := f.start(client, input)
	f.post(client, "auto/start", input, 409)
	wrong := bytes.Clone(proof)
	wrong[0] ^= 1
	f.finish(poll, id, wrong, 403)
	body := f.finish(poll, id, proof, 200)
	var credentials pairingcode.Credentials
	if json.Unmarshal(body, &credentials) != nil || credentials.Version != 1 || credentials.State != "ACTIVE" ||
		credentials.Sender != autoTestSender || credentials.Target != testID || !uuid.MatchString(credentials.Epoch) ||
		!reflect.DeepEqual(credentials.Scopes, pairingScopes) {
		t.Fatalf("unexpected credentials: %s", body)
	}
	if retry := f.finish(poll, id, proof, 200); !bytes.Equal(body, retry) {
		t.Fatal("retry returned a new authorization")
	}
	saved, err := parsePairedState(f.saved())
	if err != nil || len(saved.Devices) != 2 || saved.Devices[0].Revoked || saved.Devices[1].Digest != hashToken(token) {
		t.Fatal("stored authorization did not preserve the original binding")
	}
	peer, found, err := f.host.Lookup(t.Context(), sha256.Sum256([]byte(token)))
	if err != nil || !found || !peer.Active || peer.Epoch != credentials.Epoch {
		t.Fatal("new bearer did not resolve to the saved authorization")
	}
	status := f.control("status", "")
	pairing, ok := status["lastPairing"].(map[string]string)
	if !ok || pairing["name"] != "Voice Input Web" || pairing["epoch"] != credentials.Epoch ||
		status["code"] == open["code"] || status["autoPairingUntilMs"] != open["autoPairingUntilMs"] {
		t.Fatal("success did not rotate the manual code and preserve the scan deadline")
	}
}

func TestAutoPairingRequestInvalidatedByLifecycle(t *testing.T) {
	for _, action := range []string{"auto-clear", "auto-off", "cancel", "pause", "expire-scan", "expire-request", "disable", "disconnect", "close"} {
		t.Run(action, func(t *testing.T) {
			f := newAutoTestFixture(t)
			client := f.client()
			f.control("auto-on", "")
			id, proof := f.start(client, autoTestInput("first token"))
			switch action {
			case "expire-scan", "expire-request":
				f.host.mu.Lock()
				expired := time.Now().Add(-time.Millisecond)
				if action == "expire-scan" {
					f.host.autoUntil = expired
				} else {
					f.host.autoRequest.expires = expired
				}
				f.host.mu.Unlock()
			case "close":
				f.host.Close()
			case "disconnect":
				if err := f.listener.Close(); err != nil {
					t.Fatal(err)
				}
				f.control("status", "")
				f.listener = attachTestPairingListener(t, f.host, &f.store.memoryStore, pairedState{DeviceID: testID})
				client = f.client()
			default:
				f.control(action, id)
			}
			if action != "close" && action != "disable" {
				f.finish(client, id, proof, 410)
			}
			f.host.mu.Lock()
			defer f.host.mu.Unlock()
			if f.host.autoRequest != nil || f.store.saved != nil {
				t.Fatal("invalidated request survived or saved an authorization")
			}
		})
	}
}

func TestAutoPairingUsesExistingStartBudgetAndProtectsExistingSender(t *testing.T) {
	f := newAutoTestFixture(t)
	client := f.client()
	f.control("auto-on", "")
	input := autoTestInput("replacement token")
	input["senderId"] = testID
	id, proof := f.start(client, input)
	f.finish(client, id, proof, 409)
	if f.saved() != nil {
		t.Fatal("automatic pairing replaced an existing sender authorization")
	}
	input["senderId"] = autoTestSender
	for i := 1; i < startsPerIP; i++ {
		f.start(client, input)
		f.control("auto-clear", "")
	}
	f.post(client, "auto/start", input, 429)
}

func TestManualPairingWhileAutomaticRequestIsPending(t *testing.T) {
	f := newAutoTestFixture(t)
	client := f.client()
	open := f.control("auto-on", "")
	id, autoProof := f.start(client, autoTestInput("auto sender token"))

	resp, err := client.Get("https://" + f.listener.Address + "/v1/device/info")
	if err != nil {
		t.Fatal(err)
	}
	_, err = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("device.info failed: %d %v", resp.StatusCode, err)
	}
	channel, err := pairingcode.Channel(resp.TLS, autoTestNonce)
	if err != nil {
		t.Fatal(err)
	}
	sender := "33333333-3333-4333-8333-333333333333"
	start := pairingcode.Start{Version: 1, Sender: sender, Target: testID, Name: "Manual Phone", Nonce: pairingcode.Encode(autoTestNonce)}
	config, err := pairingcode.Config(open["code"].(string), start, f.listener.SPKISHA256, channel, pairingcode.SenderAD)
	if err != nil {
		t.Fatal(err)
	}
	initiator, msg, err := cpace.NewInitiator(config)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := f.post(client, "start", map[string]any{
		"version": 1, "senderId": sender, "targetDeviceId": testID, "senderName": start.Name,
		"nonce": start.Nonce, "message": pairingcode.Encode(msg),
	}, 200)
	var started pairingcode.Started
	if err := json.Unmarshal(body, &started); err != nil {
		t.Fatal(err)
	}
	reply, ok := pairingcode.Decode(started.Message, pairingcode.ReplySize)
	if !ok {
		t.Fatal("invalid manual reply")
	}
	confirm, result, err := initiator.Finish(reply)
	if err != nil || string(result.PeerAD) != pairingcode.ReceiverAD {
		t.Fatalf("manual responder authentication failed: %v", err)
	}
	f.post(client, "finish", map[string]any{
		"version": 1, "attemptId": started.Attempt, "message": pairingcode.Encode(confirm),
		"clientToken": pairingcode.Encode(bytes.Repeat([]byte{3}, 32)),
	}, 200)
	state, err := parsePairedState(f.saved())
	if err != nil || len(state.Devices) != 2 || state.Devices[1].SenderID != sender {
		t.Fatal("manual pairing did not persist independently")
	}
	f.finish(client, id, autoProof, 200)
}
