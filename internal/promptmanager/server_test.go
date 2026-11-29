package promptmanager

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type fixtureClient struct {
	s      *Service
	client *http.Client
}

type fixtureReply struct {
	status int
	header http.Header
	body   []byte
	err    error
}

func fixture(t *testing.T, dispatch func(context.Context, *Request) Result, now func() time.Time) fixtureClient {
	t.Helper()
	if now == nil {
		now = time.Now
	}
	s, err := startService(dispatch, now, faultHooks{}, func() bool { return true })
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{
		Transport:     &http.Transport{DisableKeepAlives: true},
		Timeout:       4 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	t.Cleanup(s.Close)
	return fixtureClient{s: s, client: client}
}

func (f fixtureClient) request(path, jsonBody, token string) *http.Request {
	r, err := http.NewRequest(http.MethodPost, f.s.origin+path, strings.NewReader(jsonBody))
	if err != nil {
		panic(err)
	}
	r.Header.Set("Origin", f.s.origin)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-OpenDesk-Protocol", "1")
	r.Header.Set("X-OpenDesk-Editor", f.s.assets.build)
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	return r
}

func (f fixtureClient) send(r *http.Request) fixtureReply {
	res, err := f.client.Do(r)
	if err != nil {
		return fixtureReply{err: err}
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	return fixtureReply{status: res.StatusCode, header: res.Header, body: body, err: err}
}

func (f fixtureClient) api(op, body, token string) fixtureReply {
	return f.send(f.request("/api/"+op, body, token))
}

func (r fixtureReply) require(t *testing.T, status int, ok bool, code string) map[string]any {
	t.Helper()
	if r.err != nil || r.status != status {
		t.Fatalf("HTTP result: status %d, error %v; want %d", r.status, r.err, status)
	}
	var m map[string]any
	if err := json.Unmarshal(r.body, &m); err != nil || m["ok"] != ok || (code != "" && m["code"] != code) {
		t.Fatalf("invalid JSON result: ok=%v, code matched=%t, parse error=%v", m["ok"], code == "" || m["code"] == code, err)
	}
	if r.header.Get("Cache-Control") != "no-store" || r.header.Get("Referrer-Policy") != "no-referrer" ||
		r.header.Get("Access-Control-Allow-Origin") != "" || r.header.Get("Set-Cookie") != "" {
		t.Fatal("unexpected privacy headers")
	}
	return m
}

func requireOpen(t *testing.T, s *Service) {
	t.Helper()
	if err := s.OpenRound(); err != nil {
		t.Fatal(err)
	}
}

type pairing struct{ code, challenge string }

func (s *Service) Approve(code, permission, slot string) error {
	return s.ApproveRound(context.Background(), s.State().RoundID, code, permission, slot)
}

func (f fixtureClient) apply(t *testing.T) pairing {
	t.Helper()
	m := f.api("apply", "{}", "").require(t, 200, true, "")
	code, _ := m["code"].(string)
	challenge, _ := m["challenge"].(string)
	if !validShortCode(code) || !validToken(challenge) {
		t.Fatal("invalid pairing result shape")
	}
	return pairing{code, challenge}
}

func (f fixtureClient) redeem(p pairing) fixtureReply {
	return f.api("redeem", `{"challenge":"`+p.challenge+`"}`, "")
}

func (f fixtureClient) approve(t *testing.T, p pairing, permission, slot string) {
	t.Helper()
	if err := f.s.Approve(p.code, permission, slot); err != nil {
		t.Fatal(err)
	}
}

func (f fixtureClient) grant(t *testing.T, permission, slot string) string {
	t.Helper()
	requireOpen(t, f.s)
	p := f.apply(t)
	f.approve(t, p, permission, slot)
	m := f.redeem(p).require(t, 200, true, "")
	token, _ := m["grant"].(string)
	if m["permission"] != permission || !validToken(token) {
		t.Fatal("invalid grant shape")
	}
	return token
}

func TestBundledAssetsAndEntryPolicy(t *testing.T) {
	f := fixture(t, nil, nil)
	if !strings.HasPrefix(f.s.URL(), "http://127.0.0.1:") || !strings.HasSuffix(f.s.URL(), "/manager") {
		t.Fatal("unexpected loopback URL")
	}
	r, _ := http.NewRequest(http.MethodGet, f.s.URL(), nil)
	r.Header.Set("Sec-Fetch-Mode", "navigate")
	r.Header.Set("Sec-Fetch-Site", "none")
	r.Header.Set("Sec-Fetch-Dest", "document")
	page := f.send(r)
	js, _ := http.NewRequest(http.MethodGet, f.s.origin+"/manager.js", nil)
	js.Header.Set("Sec-Fetch-Site", "same-origin")
	js.Header.Set("Sec-Fetch-Mode", "no-cors")
	js.Header.Set("Sec-Fetch-Dest", "script")
	script := f.send(js)
	if page.err != nil || script.err != nil || page.status != 200 || script.status != 200 {
		t.Fatal("bundled page and script were not served")
	}
	hash := sha256.Sum256(script.body)
	sri := "sha256-" + base64.StdEncoding.EncodeToString(hash[:])
	if !strings.Contains(string(page.body), `integrity="`+sri+`"`) ||
		!strings.Contains(page.header.Get("Content-Security-Policy"), "script-src '"+sri+"';") ||
		page.header.Get("Cache-Control") != "no-store" || page.header.Get("X-Frame-Options") != "DENY" ||
		page.header.Get("Referrer-Policy") != "no-referrer" {
		t.Fatal("the bundled page does not prove the expected script and privacy policy")
	}
	r.Header.Set("Sec-Fetch-Dest", "iframe")
	f.send(r).require(t, 403, false, "FORBIDDEN")
	r.Header.Set("Sec-Fetch-Dest", "document")
	r.Header.Set("Sec-Fetch-Site", "cross-site")
	f.send(r).require(t, 403, false, "FORBIDDEN")
	for _, path := range []string{"/", "/web/manager.html", "/manager?token=synthetic", "/%6danager", "/assets/../manager"} {
		r, err := http.NewRequest(http.MethodGet, f.s.origin+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		f.send(r).require(t, 404, false, "NOT_FOUND")
	}
	info := f.api("hello", "{}", "").require(t, 200, true, "")
	if info["canApply"] != false || info["protocol"] != float64(1) || info["build"] != f.s.assets.build {
		t.Fatal("an unstarted pairing leaked permission or an incorrect build")
	}
	f.api("apply", "{}", "").require(t, 409, false, "PAIRING_CLOSED")
}

func TestHTTPBoundaryBeforeDispatch(t *testing.T) {
	var calls atomic.Int32
	f := fixture(t, func(_ context.Context, _ *Request) Result {
		calls.Add(1)
		return success(map[string]any{"sentinel": "synthetic-data"})
	}, nil)
	grant := f.grant(t, "write", "slot-boundary")
	alterHeader := func(name, value string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set(name, value) }
	}
	checks := []struct {
		name   string
		alter  func(*http.Request)
		status int
		code   string
	}{
		{"wrong Host", func(r *http.Request) { r.Host = "localhost"; r.Header.Set("X-Forwarded-Host", f.s.host) }, 403, "FORBIDDEN"},
		{"absent Origin", func(r *http.Request) { r.Header.Del("Origin") }, 403, "FORBIDDEN"},
		{"null Origin", alterHeader("Origin", "null"), 403, "FORBIDDEN"},
		{"foreign Origin", alterHeader("Origin", "http://127.0.0.1:55000"), 403, "FORBIDDEN"},
		{"duplicate Origin", func(r *http.Request) { r.Header.Add("Origin", f.s.origin) }, 403, "FORBIDDEN"},
		{"contradictory site", alterHeader("Sec-Fetch-Site", "same-site"), 403, "FORBIDDEN"},
		{"contradictory mode", alterHeader("Sec-Fetch-Mode", "navigate"), 403, "FORBIDDEN"},
		{"contradictory dest", alterHeader("Sec-Fetch-Dest", "script"), 403, "FORBIDDEN"},
		{"fetch user", alterHeader("Sec-Fetch-User", "?1"), 403, "FORBIDDEN"},
		{"get", func(r *http.Request) { r.Method = http.MethodGet }, 405, "METHOD"},
		{"preflight", func(r *http.Request) { r.Method = http.MethodOptions }, 405, "METHOD"},
		{"protocol major", alterHeader("X-OpenDesk-Protocol", "2"), 400, "PROTOCOL"},
		{"missing protocol", func(r *http.Request) { r.Header.Del("X-OpenDesk-Protocol") }, 400, "PROTOCOL"},
		{"missing build", func(r *http.Request) { r.Header.Del("X-OpenDesk-Editor") }, 409, "EDITOR_BUILD_MISMATCH"},
		{"old build", alterHeader("X-OpenDesk-Editor", strings.Repeat("8", 64)), 409, "EDITOR_BUILD_MISMATCH"},
		{"form", alterHeader("Content-Type", "application/x-www-form-urlencoded"), 415, "CONTENT_TYPE"},
		{"content coding", alterHeader("Content-Encoding", "gzip"), 415, "CONTENT_TYPE"},
		{"missing grant", func(r *http.Request) { r.Header.Del("Authorization"); r.Header.Set("Cookie", "grant="+grant) }, 401, "UNAUTHORIZED"},
		{"wrong bearer", alterHeader("Authorization", "Bearer "+newToken()), 401, "UNAUTHORIZED"},
		{"duplicate bearer", func(r *http.Request) { r.Header.Add("Authorization", "Bearer "+grant) }, 401, "UNAUTHORIZED"},
		{"arbitrary method", func(r *http.Request) { r.URL.Path = "/api/file" }, 404, "NOT_FOUND"},
	}
	for _, c := range checks {
		t.Run(c.name, func(t *testing.T) {
			r := f.request("/api/snapshot", "{}", grant)
			c.alter(r)
			f.send(r).require(t, c.status, false, c.code)
		})
	}
	for _, body := range []string{"[]", "null", "{} {}", `{"path":"synthetic"}`, `{"x":1,"x":2}`} {
		f.api("snapshot", body, grant).require(t, 400, false, "BAD_REQUEST")
	}
	f.api("snapshot", "{}"+strings.Repeat(" ", 4097), grant).require(t, 413, false, "TOO_LARGE")
	r := f.request("/api/snapshot", "{}"+strings.Repeat(" ", 4097), grant)
	r.ContentLength = -1
	f.send(r).require(t, 413, false, "TOO_LARGE")
	if calls.Load() != 0 {
		t.Fatal("denied request reached dispatch")
	}
	r = f.request("/api/snapshot", "{}", grant)
	r.Header.Set("Sec-Fetch-Mode", "same-origin")
	r.Header.Set("Sec-Fetch-Dest", "empty")
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	if m := f.send(r).require(t, 200, true, ""); m["sentinel"] != "synthetic-data" || calls.Load() != 1 {
		t.Fatal("authorized request was not dispatched exactly once")
	}
}

func TestPairingConsumeOnceAndCappedSlots(t *testing.T) {
	f := fixture(t, nil, nil)
	requireOpen(t, f.s)
	a, b := f.apply(t), f.apply(t)
	if a.challenge == b.challenge || a.code == b.code || !f.s.State().Pending {
		t.Fatal("candidates were not isolated")
	}
	f.redeem(a).require(t, 200, false, "PENDING")
	f.api("redeem", `{"challenge":"`+a.code+`"}`, "").require(t, 403, false, "PAIRING_INVALID")
	f.approve(t, a, "write", "slot-a")
	f.redeem(b).require(t, 403, false, "PAIRING_INVALID")
	redemptions := make(chan fixtureReply, 2)
	for range 2 {
		go func() { redemptions <- f.redeem(a) }()
	}
	var bearer string
	for range 2 {
		r := <-redemptions
		if r.status == 200 && bearer == "" {
			bearer, _ = r.require(t, 200, true, "")["grant"].(string)
		} else {
			r.require(t, 403, false, "PAIRING_INVALID")
		}
	}
	native := f.s.State()
	if !validToken(bearer) || native.Pending || len(native.Grants) != 1 || native.Grants[0].Slot != "slot-a" {
		t.Fatal("exactly one grant should exist after redemption")
	}
	stateJSON, _ := json.Marshal(native)
	if strings.Contains(string(stateJSON), bearer) || strings.Contains(string(stateJSON), a.challenge) ||
		native.Grants[0].ID == bearer {
		t.Fatal("the native state exposes a credential")
	}
	f.api("status", "{}", native.Grants[0].ID).require(t, 401, false, "UNAUTHORIZED")
	requireOpen(t, f.s)
	b = f.apply(t)
	if err := f.s.Approve(b.code, "write", "slot-a"); err == nil {
		t.Fatal("existing grant's slot was approved again")
	}
	f.approve(t, b, "read", "")
	readBearer := f.redeem(b).require(t, 200, true, "")["grant"].(string)
	if f.s.OpenRound() == nil {
		t.Fatal("opened a round above the grant capacity")
	}
	f.s.Revoke(native.Grants[0].ID)
	f.api("status", "{}", bearer).require(t, 401, false, "UNAUTHORIZED")
	f.api("status", "{}", readBearer).require(t, 200, true, "")
	f.api("end", "{}", readBearer).require(t, 200, true, "")
	f.api("status", "{}", readBearer).require(t, 401, false, "UNAUTHORIZED")
}

func TestGrantDisplayLabelAndSelectiveRevoke(t *testing.T) {
	f := fixture(t, nil, nil)
	labelPattern := regexp.MustCompile(`^[0-9A-F]{6}$`)
	redeemRead := func() (token, label string) {
		t.Helper()
		requireOpen(t, f.s)
		p := f.apply(t)
		f.approve(t, p, "read", "")
		m := f.redeem(p).require(t, 200, true, "")
		token, _ = m["grant"].(string)
		label, _ = m["displayLabel"].(string)
		if !validToken(token) || !labelPattern.MatchString(label) || m["permission"] != "read" || m["id"] != nil {
			t.Fatal("invalid redemption identity")
		}
		return token, label
	}
	a, labelA := redeemRead()
	b, labelB := redeemRead()
	grants := f.s.State().Grants
	if len(grants) != 2 || labelA == labelB || grants[0].DisplayLabel != labelA || grants[1].DisplayLabel != labelB {
		t.Fatal("native and redeem labels must match and identify distinct grants")
	}
	f.api("status", "{}", labelA).require(t, 401, false, "UNAUTHORIZED")
	f.s.Revoke(labelA)
	f.api("status", "{}", a).require(t, 200, true, "")
	f.s.Revoke(grants[0].ID)
	f.api("status", "{}", a).require(t, 401, false, "UNAUTHORIZED")
	f.api("status", "{}", b).require(t, 200, true, "")
	remaining := f.s.State().Grants
	if len(remaining) != 1 || remaining[0] != grants[1] {
		t.Fatal("the surviving grant changed identity")
	}
	if _, replacement := redeemRead(); replacement == labelA || replacement == labelB {
		t.Fatal("a new grant reused a display label")
	}
}

func TestPairingCancellationAndBudgets(t *testing.T) {
	f := fixture(t, nil, nil)
	for _, cancel := range []func(){f.s.Cancel, func() { requireOpen(t, f.s) }, func() { f.s.Revoke("") }} {
		requireOpen(t, f.s)
		p := f.apply(t)
		f.approve(t, p, "write", "")
		cancel()
		f.redeem(p).require(t, 403, false, "PAIRING_INVALID")
		if len(f.s.State().Grants) != 0 {
			t.Fatal("cancelled candidate became a grant")
		}
	}
	requireOpen(t, f.s)
	p := f.apply(t)
	wrong := "000000"
	if wrong == p.code {
		wrong = "111111"
	}
	for range maxCodeAttempts {
		if f.s.Approve(wrong, "read", "") == nil {
			t.Fatal("wrong code approved")
		}
	}
	if f.s.State().RoundOpen || f.s.Approve(p.code, "read", "") == nil {
		t.Fatal("approval attempt budget did not cancel the round")
	}
	requireOpen(t, f.s)
	for range maxCandidates {
		f.apply(t)
	}
	f.api("apply", "{}", "").require(t, 429, false, "RATE_LIMIT")
	if f.s.State().RoundOpen {
		t.Fatal("candidate budget did not cancel the round")
	}
	requireOpen(t, f.s)
	p = f.apply(t)
	f.approve(t, p, "write", "")
	// Ignore the first reply, as if lost before the document can use it.
	_ = f.redeem(p)
	f.s.Cancel()
	f.redeem(p).require(t, 403, false, "PAIRING_INVALID")
	g := f.s.State().Grants
	if len(g) != 1 || !strings.HasPrefix(g[0].Slot, "slot_") {
		t.Fatal("a lost reply must leave a revocable grant in its own slot")
	}
	f.s.Revoke(g[0].ID)
	if len(f.s.State().Grants) != 0 {
		t.Fatal("could not revoke the residual grant")
	}
}

func TestExpiryAndListenerGeneration(t *testing.T) {
	var elapsed atomic.Int64
	zero := time.Unix(1000, 0)
	now := func() time.Time { return zero.Add(time.Duration(elapsed.Load())) }
	advance := func(d time.Duration) { elapsed.Add(int64(d)) }
	read := func(_ context.Context, _ *Request) Result { return success(nil) }
	f := fixture(t, read, now)
	requireOpen(t, f.s)
	p := f.apply(t)
	f.approve(t, p, "read", "")
	advance(pairingLifetime)
	f.redeem(p).require(t, 403, false, "PAIRING_INVALID")
	token := f.grant(t, "read", "")
	advance(idleLifetime - time.Second)
	f.api("status", "{}", token).require(t, 200, true, "")
	advance(time.Second)
	f.api("status", "{}", token).require(t, 401, false, "UNAUTHORIZED")
	token = f.grant(t, "read", "")
	for since := 10 * time.Minute; since < hardLifetime; since += 10 * time.Minute {
		advance(10 * time.Minute)
		f.api("snapshot", "{}", token).require(t, 200, true, "")
	}
	advance(10 * time.Minute)
	f.api("snapshot", "{}", token).require(t, 401, false, "UNAUTHORIZED")
	token = f.grant(t, "write", "slot-old")
	other := fixture(t, read, now)
	other.grant(t, "write", "slot-old")
	other.api("snapshot", "{}", token).require(t, 401, false, "UNAUTHORIZED")
	f.s.Close()
	if f.s.Active() || f.s.State().Active || len(f.s.State().Grants) != 0 || f.s.OpenRound() == nil {
		t.Fatal("closed endpoint still accepts native control or has an effective grant")
	}
}

const disablePrompt = `{"operationId":"op-fixture","revision":3,"action":"enable","id":"ps_synth1","enabled":false}`

func TestPrepareMutationSchema(t *testing.T) {
	for _, tc := range []struct {
		body string
		want bool
	}{
		{`{"action":"prepare"}`, true},
		{`{"action":"prepare","operationId":"client-pick"}`, false},
		{`{"action":"prepare","revision":0}`, false},
		{`{"action":"prepare","slot":"other-slot"}`, false},
		{`{"action":"prepare","action":"create"}`, false},
	} {
		if _, ok := validatedObject("mutate", []byte(tc.body)); ok != tc.want {
			t.Errorf("prepare schema for %s: got %v, want %v", tc.body, ok, tc.want)
		}
	}
}

func TestWritePermissionAndInputSchemas(t *testing.T) {
	var called atomic.Int32
	var readsCrossingWriteFence atomic.Int32
	f := fixture(t, func(_ context.Context, req *Request) Result {
		called.Add(1)
		if req.Op == "snapshot" {
			err := req.Fence(func() error { readsCrossingWriteFence.Add(1); return nil })
			if !errors.Is(err, ErrUnauthorized) {
				return reject(500, "FENCE_TEST_FAILED")
			}
		}
		return success(map[string]any{"slot": req.Slot})
	}, nil)
	reader := f.grant(t, "read", "read-slot")
	writer := f.grant(t, "write", "write-slot")
	for _, op := range []string{"mutate", "preview", "draft", "checkpoint", "discard", "reconcile"} {
		f.api(op, "{}", reader).require(t, 403, false, "READ_ONLY")
	}
	for _, bad := range []struct{ op, body string }{
		{"mutate", `{"operationId":"op","revision":3,"action":"delete","id":"ps_synth1","confirmed":false}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"order","ids":[null]}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"order","ids":null}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"readFile","path":"synthetic"}`},
		{"mutate", `{"operationId":"op","revision":9007199254740992,"action":"import","previewId":"p"}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"import","previewId":"p","path":"synthetic"}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"enable","id":"p","enabled":true,"\u0069d":"second"}`},
		{"preview", `{"revision":3,"text":[]}`},
		{"preview", `{"revision":3,"text":"` + strings.Repeat("a", maxImportBytes+1) + `"}`},
		{"checkpoint", `{"revision":3,"name":"","body":"hi","label":"中","enabled":true}`},
		{"checkpoint", `{"revision":3,"id":"prompt","name":"","body":"hi","label":"中","enabled":true,"basis":"not-a-digest"}`},
		{"reconcile", `{"operationId":"op","slot":"another"}`},
	} {
		f.api(bad.op, bad.body, writer).require(t, 400, false, "BAD_REQUEST")
	}
	if called.Load() != 0 {
		t.Fatal("invalid or read-only input reached dispatch")
	}
	f.api("snapshot", "{}", reader).require(t, 200, true, "")
	f.api("snapshot", "{}", writer).require(t, 200, true, "")
	if readsCrossingWriteFence.Load() != 0 {
		t.Fatal("a read route crossed the write fence")
	}
	for _, good := range []struct{ op, body string }{
		{"mutate", `{"operationId":"op","revision":3,"action":"create","body":"多行\n文字","label":"中","name":"测试","enabled":true}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"edit","id":"p","body":"文字","label":"中","name":"测试","enabled":true}`},
		{"mutate", disablePrompt},
		{"mutate", `{"operationId":"op","revision":3,"action":"order","ids":["a","b"]}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"delete","id":"ps_synth1","confirmed":true}`},
		{"mutate", `{"operationId":"op","revision":3,"action":"import","previewId":"p"}`},
		{"preview", `{"revision":3,"text":"{}"}`},
		{"checkpoint", `{"revision":3,"id":null,"name":"","body":"hi","label":"中","enabled":true}`},
		{"checkpoint", `{"revision":3,"id":"prompt","name":"","body":"hi","label":"中","enabled":true,"basis":"` + strings.Repeat("a", 64) + `"}`},
		{"reconcile", `{"operationId":"op"}`},
	} {
		if m := f.api(good.op, good.body, writer).require(t, 200, true, ""); m["slot"] != "write-slot" {
			t.Fatal("dispatch did not receive the slot from the matching lease")
		}
	}
}

func TestPresentationRequiresGrantAndRejectsUnknownFields(t *testing.T) {
	var invalid atomic.Bool
	f := fixture(t, func(_ context.Context, _ *Request) Result {
		en := map[string]string{"heading": "Prompts"}
		if invalid.Load() {
			en["unexpected"] = "synthetic-upstream-data"
		}
		return success(map[string]any{
			"version": 2, "status": "current", "notice": nil,
			"locales": map[string]any{"en-US": en, "zh-CN": map[string]string{"subtitle": "提示词"}},
		})
	}, nil)
	f.api("presentation", "{}", "").require(t, 401, false, "UNAUTHORIZED")
	token := f.grant(t, "read", "")
	f.api("presentation", "{}", token).require(t, 200, true, "")
	invalid.Store(true)
	r := f.api("refreshPresentation", "{}", token)
	r.require(t, 502, false, "PRESENTATION_INVALID")
	if strings.Contains(string(r.body), "synthetic-upstream-data") {
		t.Fatal("an upstream field escaped the presentation boundary")
	}
}

func wait[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(3 * time.Second):
		t.Fatal("test fixture did not reach its next stage")
		var zero T
		return zero
	}
}

func TestRevokeBeforeDispatchHandoffOrReplacement(t *testing.T) {
	for _, op := range []string{"snapshot", "export", "mutate", "checkpoint"} {
		t.Run(op, func(t *testing.T) {
			preparing := make(chan struct{})
			resume := make(chan struct{})
			var replacements atomic.Int32
			f := fixture(t, func(_ context.Context, req *Request) Result {
				close(preparing)
				<-resume
				if op == "mutate" || op == "checkpoint" {
					if err := req.Fence(func() error { replacements.Add(1); return nil }); !errors.Is(err, ErrUnauthorized) {
						return reject(500, "FENCE_TEST_FAILED")
					}
				}
				return success(map[string]any{"sentinel": "synthetic-result"})
			}, nil)
			token := f.grant(t, "write", "revoked-before")
			body := "{}"
			if op == "mutate" {
				body = disablePrompt
			}
			if op == "checkpoint" {
				body = `{"revision":3,"id":null,"name":"","body":"synthetic","label":"中","enabled":true}`
			}
			reply := make(chan fixtureReply, 1)
			go func() { reply <- f.api(op, body, token) }()
			wait(t, preparing)
			revoked := make(chan struct{})
			go func() { f.s.Revoke(f.s.State().Grants[0].ID); close(revoked) }()
			wait(t, revoked) // dispatch is still blocked in preparation
			close(resume)
			r := wait(t, reply)
			r.require(t, 401, false, "UNAUTHORIZED")
			if replacements.Load() != 0 || strings.Contains(string(r.body), "synthetic-result") {
				t.Fatal("revoke-first permitted a replacement or disclosed prepared bytes")
			}
		})
	}
}

// A deliberately stalled transport only unblocks when its connection closes.
// Ignore write deadlines here so a fence held through Flush fails deterministically.
type stalledDelivery struct {
	*httptest.ResponseRecorder
	conn    net.Conn
	entered chan struct{}
}

func (w stalledDelivery) SetWriteDeadline(time.Time) error { return nil }

func (w stalledDelivery) FlushError() error {
	close(w.entered)
	_, err := w.conn.Write(w.Body.Bytes())
	return err
}

func TestRevokeInterruptsDeliveryWithoutWaitingForFlush(t *testing.T) {
	t.Run("single-grant", func(t *testing.T) { testRevocationInterruptsDelivery(t, false) })
	t.Run("terminal", func(t *testing.T) { testRevocationInterruptsDelivery(t, true) })
}

func testRevocationInterruptsDelivery(t *testing.T, terminal bool) {
	f := fixture(t, nil, nil)
	token := f.grant(t, "write", "stalled-transport")
	id := f.s.State().Grants[0].ID
	receiver, sender := net.Pipe()
	t.Cleanup(func() { _ = receiver.Close(); _ = sender.Close() })
	conn := &boundedConn{Conn: sender, release: func() {}}
	r := f.request("/api/export", "{}", token)
	r = r.WithContext(context.WithValue(r.Context(), deliveryConnKey{}, conn))
	req := &Request{Op: "export", ctx: r.Context(), key: keyFor(token)}
	w := stalledDelivery{ResponseRecorder: httptest.NewRecorder(), conn: sender, entered: make(chan struct{})}
	handler := make(chan any, 1)
	go func() {
		defer func() { handler <- recover() }()
		f.s.deliverBusiness(w, r, req, http.StatusOK, []byte(`{"ok":true,"synthetic":true}`))
	}()
	wait(t, w.entered)
	revoked := make(chan bool, 1)
	status, code := 401, "UNAUTHORIZED"
	if terminal {
		f.s.BeginEnd()
		id = ""
		status, code = 503, "CLOSED"
	}
	go func() { f.s.Revoke(id); revoked <- true }()
	wait(t, revoked)
	if wait(t, handler) != http.ErrAbortHandler {
		t.Fatal("revoked response did not abort")
	}
	if n, err := receiver.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("closed response delivered data: bytes=%d error=%v", n, err)
	}
	f.api("status", "{}", token).require(t, status, false, code)
}

func TestReplacementBeforeRevokeAndNoStaleReadback(t *testing.T) {
	inside, replaced := make(chan struct{}), make(chan struct{})
	finishReplace, finishReadback := make(chan struct{}), make(chan struct{})
	var count atomic.Int32
	f := fixture(t, func(_ context.Context, req *Request) Result {
		err := req.Fence(func() error {
			close(inside)
			<-finishReplace // test-only stand-in for an in-progress replacement
			count.Add(1)
			return nil
		})
		if err != nil {
			return reject(500, "FENCE_TEST_FAILED")
		}
		close(replaced)
		<-finishReadback
		return success(map[string]any{"revision": 4, "sentinel": "synthetic-result"})
	}, nil)
	token := f.grant(t, "write", "commit-first")
	id := f.s.State().Grants[0].ID
	reply := make(chan fixtureReply, 1)
	go func() { reply <- f.api("mutate", disablePrompt, token) }()
	wait(t, inside)
	started, revoked := make(chan struct{}), make(chan struct{})
	go func() { close(started); f.s.Revoke(id); close(revoked) }()
	wait(t, started)
	select {
	case <-revoked:
		t.Fatal("revocation acknowledged before the held replacement")
	case <-time.After(25 * time.Millisecond):
	}
	close(finishReplace)
	wait(t, replaced)
	wait(t, revoked) // must not wait for readback
	close(finishReadback)
	r := wait(t, reply)
	r.require(t, 401, false, "UNAUTHORIZED")
	if count.Load() != 1 || strings.Contains(string(r.body), "synthetic-result") {
		t.Fatal("commit-first did not finish once, or its stale readback leaked")
	}
	f.api("mutate", disablePrompt, token).require(t, 401, false, "UNAUTHORIZED")
}

func TestCloseDoesNotWaitForFence(t *testing.T) {
	inside, release, writeDone := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	f := fixture(t, func(_ context.Context, req *Request) Result {
		writeDone <- req.Fence(func() error { close(inside); <-release; return nil })
		return success(nil)
	}, nil)
	token := f.grant(t, "write", "close-test")
	reply := make(chan fixtureReply, 1)
	go func() { reply <- f.api("mutate", disablePrompt, token) }()
	wait(t, inside)
	closed := make(chan struct{})
	go func() { f.s.Close(); close(closed) }()
	wait(t, closed)
	if f.s.Active() || len(f.s.State().Grants) != 0 {
		t.Fatal("closed service is still usable")
	}
	close(release)
	if err := wait(t, writeDone); err != nil {
		t.Fatal("already fenced replacement was rolled back")
	}
	if r := wait(t, reply); r.err == nil {
		r.require(t, 401, false, "UNAUTHORIZED")
	}
}

func TestTerminalEndOrdersReplacementAndReply(t *testing.T) {
	for _, commitFirst := range []bool{false, true} {
		name := "end-first"
		if commitFirst {
			name = "replacement-first"
		}
		t.Run(name, func(t *testing.T) {
			entered, release := make(chan struct{}), make(chan struct{})
			settled, replyAllowed := make(chan error, 1), make(chan struct{})
			var replacements atomic.Int32
			f := fixture(t, func(ctx context.Context, req *Request) Result {
				if !commitFirst {
					close(entered)
					<-release
				}
				err := req.Fence(func() error {
					if commitFirst {
						close(entered)
						<-release
					}
					if ctx.Err() != nil {
						return ctx.Err()
					}
					replacements.Add(1)
					return nil
				})
				settled <- err
				<-replyAllowed
				return success(map[string]any{"sentinel": "synthetic-result"})
			}, nil)
			t.Cleanup(func() {
				for _, gate := range []chan struct{}{release, replyAllowed} {
					select {
					case <-gate:
					default:
						close(gate)
					}
				}
			})
			token := f.grant(t, "write", "terminal-test")
			requireOpen(t, f.s)
			pending := f.apply(t)
			reply := make(chan fixtureReply, 1)
			go func() { reply <- f.api("mutate", disablePrompt, token) }()
			wait(t, entered)
			f.s.BeginEnd()
			f.api("status", "{}", token).require(t, 503, false, "CLOSED")
			f.redeem(pending).require(t, 503, false, "CLOSED")
			if _, ok := f.s.TryState(); !ok || f.s.Active() {
				t.Fatal("terminal admission did not close immediately")
			}
			started, revoked := make(chan struct{}), make(chan int32, 1)
			go func() {
				close(started)
				f.s.Revoke("")
				revoked <- replacements.Load()
			}()
			wait(t, started)
			if commitFirst {
				select {
				case <-revoked:
					t.Fatal("revocation completed with a held replacement fence")
				default:
				}
				close(release)
				if err := wait(t, settled); err != nil || replacements.Load() != 1 {
					t.Fatalf("held replacement must finish once: %v, count=%d", err, replacements.Load())
				}
			}
			// Revocation observes the replacement outcome, but does not wait
			// for readback or the reply.
			if count := wait(t, revoked); (count == 1) != commitFirst {
				t.Fatalf("revocation observed %d replacements, commitFirst=%v", count, commitFirst)
			}
			if !commitFirst {
				close(release)
				if err := wait(t, settled); !errors.Is(err, ErrUnauthorized) || replacements.Load() != 0 {
					t.Fatalf("post-end replacement was not denied: %v, count=%d", err, replacements.Load())
				}
			}
			close(replyAllowed)
			r := wait(t, reply)
			r.require(t, 401, false, "UNAUTHORIZED")
			if strings.Contains(string(r.body), "synthetic-result") {
				t.Fatal("ended grant received a prepared reply")
			}
			f.s.mu.Lock()
			hasAuth := len(f.s.grants) != 0 || f.s.round != nil
			f.s.mu.Unlock()
			if hasAuth {
				t.Fatal("terminal revocation left pairing or grants behind")
			}
			f.s.CloseAndWait()
			if r := f.api("status", "{}", token); r.err == nil {
				t.Fatal("terminal close completed while listener was reachable")
			}
		})
	}
}

func TestReadOnlyDispatchGuardOverHTTP(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var guards atomic.Int32
	var fenceRan atomic.Bool
	var exportCalls atomic.Int32
	f := fixture(t, func(_ context.Context, req *Request) Result {
		if err := req.Fence(func() error { fenceRan.Store(true); return nil }); !errors.Is(err, ErrUnauthorized) {
			return reject(500, "FENCE_NOT_DENIED")
		}
		if req.Op == "export" && exportCalls.Add(1) == 2 {
			close(entered)
			<-release
		}
		if err := req.Guard(func() error { guards.Add(1); return nil }); err != nil {
			return unauthorized()
		}
		return success(map[string]any{"value": "synthetic"})
	}, nil)
	defer func() {
		select {
		case <-release:
		default:
			close(release)
		}
	}()
	token := f.grant(t, "read", "")
	for _, op := range []string{"snapshot", "export"} {
		if m := f.api(op, "{}", token).require(t, 200, true, ""); m["value"] != "synthetic" {
			t.Fatal("guard did not serve read")
		}
	}
	result := make(chan fixtureReply, 1)
	go func() { result <- f.api("export", "{}", token) }()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("export did not reach dispatch")
	}
	f.s.Revoke("")
	close(release)
	(<-result).require(t, 401, false, "UNAUTHORIZED")
	f.api("snapshot", "{}", token).require(t, 401, false, "UNAUTHORIZED")
	if guards.Load() != 2 || fenceRan.Load() {
		t.Fatal("invalid fence/guard execution")
	}
}
