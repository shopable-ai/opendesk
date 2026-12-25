//go:build voice_fixture

// In-process synthetic sender + loopback TLS receiver. The only document is
// the Node fixture's simulated readonly control. No credentials are printed.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/mendsec/cpace"
	"opendesk/internal/voiceinputingress"
	"opendesk/internal/voiceinputingress/pairingcode"
)

const segments = "/v1/voice-input/segments"
const sender = "22222222-2222-4222-8222-222222222222"
const delivery = "33333333-3333-4333-8333-333333333333"

func require(ok bool, message string) {
	if !ok {
		panic(message)
	}
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func fixtureClient(listener *voiceinputingress.Listener) *http.Client {
	require(strings.HasPrefix(listener.Address, "127.0.0.1:"), "non-loopback endpoint")
	roots := x509.NewCertPool()
	require(roots.AppendCertsFromPEM(listener.CertificatePEM), "fixture certificate")
	return &http.Client{Timeout: 6 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{
		RootCAs: roots, MinVersion: tls.VersionTLS13, MaxVersion: tls.VersionTLS13}},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	var receiver voiceinputingress.SyntheticReceiver
	host, listener, err := receiver.Start(ctx)
	if err != nil {
		panic(err)
	}
	client := fixtureClient(listener)
	closeSession := func() { client.CloseIdleConnections(); host.Close() }
	defer closeSession()
	restart := func() {
		pin := listener.SPKISHA256
		closeSession()
		nextHost, nextListener, err := receiver.Start(ctx)
		if err != nil {
			panic(err)
		}
		host, listener = nextHost, nextListener
		client = fixtureClient(listener)
		require(listener.SPKISHA256 == pin, "receiver identity changed on restart")
	}
	request := func(path string, body any, token, epoch string, want int, output any) *tls.ConnectionState {
		var reader io.Reader
		method := "GET"
		if body != nil {
			method = "POST"
			reader = bytes.NewReader(must(json.Marshal(body)))
		}
		r := must(http.NewRequestWithContext(ctx, method, "https://"+listener.Address+path, reader))
		if body != nil {
			r.Header.Set("Content-Type", "application/json")
		}
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if epoch != "" {
			r.Header.Set("X-Voice-Pairing-Epoch", epoch)
		}
		resp := must(client.Do(r))
		defer resp.Body.Close()
		data := must(io.ReadAll(resp.Body))
		require(resp.StatusCode == want, fmt.Sprintf("%s: status %d, want %d", path, resp.StatusCode, want))
		if output != nil {
			require(json.Unmarshal(data, output) == nil, "invalid response")
		}
		return resp.TLS
	}
	control := func(action, arg string) map[string]any { return must(host.Control(ctx, action, arg)) }
	draft := func(action, arg string) map[string]any { return must(host.ControlDraft(ctx, action, arg)) }
	var info struct {
		DeviceID                     string
		PairingOpen, AutoPairingOpen bool
	}
	conn := request("/v1/device/info", nil, "", "", 200, &info)
	require(info.PairingOpen && !info.AutoPairingOpen, "manual pairing only")
	pin := pairingcode.SPKI(conn.PeerCertificates[0])
	require(pin == listener.SPKISHA256, "receiver identity")
	code := control("status", "")["code"].(string)
	require(pairingcode.ValidCode(code), "missing pairing code")
	nonce := make([]byte, 32)
	must(rand.Read(nonce))
	start := pairingcode.Start{Version: 1, Sender: sender, Target: info.DeviceID, Name: "Synthetic phone", Nonce: pairingcode.Encode(nonce)}
	channel := must(pairingcode.Channel(conn, nonce))
	initiator, first, err := cpace.NewInitiator(must(pairingcode.Config(code, start, pin, channel, pairingcode.SenderAD)))
	if err != nil {
		panic(err)
	}
	start.Message = pairingcode.Encode(first)
	var started pairingcode.Started
	request(pairingcode.StartPath, start, "", "", 200, &started)
	reply, ok := pairingcode.Decode(started.Message, pairingcode.ReplySize)
	require(ok, "invalid receiver reply")
	proof, result, err := initiator.Finish(reply)
	require(err == nil && string(result.PeerAD) == pairingcode.ReceiverAD, "receiver proof")
	secret := make([]byte, 32)
	must(rand.Read(secret))
	token := pairingcode.Encode(secret)
	var credentials pairingcode.Credentials
	finish := pairingcode.Finish{Version: 1, Attempt: started.Attempt, Message: pairingcode.Encode(proof), Token: token}
	request(pairingcode.FinishPath, finish, "", "", 200, &credentials)
	epoch := credentials.Epoch
	require(credentials.State == "ACTIVE" && credentials.Sender == sender && credentials.Target == info.DeviceID && epoch != "", "authorization")
	require(control("status", "")["code"] != code, "pairing code rotation")
	request("/v1/health", nil, "", "", 401, nil)
	request("/v1/health", nil, token, sender, 403, nil)
	restart()
	var restored struct {
		DeviceID   string
		ApplyReady bool
	}
	request("/v1/health", nil, token, epoch, 200, &restored)
	require(restored.DeviceID == info.DeviceID && !restored.ApplyReady, "trust or target lifetime mismatch")
	draft("bind", "")
	var health struct {
		ApplyReady bool
		Target     struct{ ID, Kind string }
	}
	request("/v1/health", nil, token, epoch, 200, &health)
	require(health.ApplyReady && health.Target.Kind == "opendesk-panel", "panel binding")
	payload := "# 合成文稿 🧪\nEnglish 与中文\n"
	hash := sha256.Sum256([]byte(payload))
	body := map[string]any{"version": 1, "deliveryId": delivery, "segmentId": "44444444-4444-4444-8444-444444444444",
		"senderId": sender, "targetDeviceId": info.DeviceID, "pairingEpoch": epoch, "sequence": 1, "kind": "segment",
		"formatVersion": 1, "payload": payload, "payloadHash": hex.EncodeToString(hash[:]), "bindingId": sender}
	request(segments, body, token, epoch, 409, nil)
	body["bindingId"] = health.Target.ID
	control("pause", "")
	request(segments, body, token, epoch, 503, nil)
	control("resume", "")
	body["payload"] = "different"
	request(segments, body, token, epoch, 400, nil)
	body["payload"] = payload
	require(draft("take", "") == nil, "rejected requests queued a write")
	var receipt struct {
		State, ApplyStatus, ReceiptID string
		AppliedAnchor                 struct{ RangeStart, RangeEnd int }
	}
	done := make(chan struct{})
	go func() { defer close(done); request(segments, body, token, epoch, 200, &receipt) }()
	var job map[string]any
	for attempts := 0; attempts < 200 && job == nil; attempts++ {
		time.Sleep(5 * time.Millisecond)
		job = draft("take", "")
	}
	require(job != nil && job["text"] == payload, "missing job")
	// Only the synthetic job crosses the pipe. The App Mode entry point calls
	// allowed immediately before its setter, then reports its own readback.
	out := json.NewEncoder(os.Stdout)
	in := json.NewDecoder(os.Stdin)
	require(out.Encode(job) == nil, "job output")
	var check string
	require(in.Decode(&check) == nil && check == job["id"], "authorization request")
	require(out.Encode(draft("allowed", check)) == nil, "authorization reply")
	var completion json.RawMessage
	require(in.Decode(&completion) == nil, "completion")
	saved := draft("complete", string(completion))
	require(saved["saved"] == true && out.Encode(saved) == nil, "durable receipt")
	<-done
	require(receipt.State == "APPLIED" && receipt.ApplyStatus == "PROVED" && receipt.ReceiptID == check, "unproved write")
	require(receipt.AppliedAnchor.RangeStart == len("原文\n") && receipt.AppliedAnchor.RangeEnd == len("原文\n"+payload), "UTF-8 range")
	for _, query := range []bool{false, true} {
		var replay map[string]any
		if query {
			request(segments+"/"+delivery, nil, token, epoch, 200, &replay)
		} else {
			request(segments, body, token, epoch, 200, &replay)
		}
		require(replay["state"] == "APPLIED" && replay["receiptId"] == check && replay["payload"] == nil && draft("take", "") == nil, "replayed write or exposed payload")
	}
	body["deliveryId"] = "55555555-5555-4555-8555-555555555555"
	request(segments, body, token, epoch, 409, nil)
	control("revoke", epoch)
	request(segments, body, token, epoch, 403, nil)
	require(draft("take", "") == nil, "revoked write")
	restart()
	request("/v1/health", nil, token, epoch, 403, nil)
}
