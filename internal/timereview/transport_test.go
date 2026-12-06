package timereview

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestActivityTransportValidatesBackend(t *testing.T) {
	for _, tt := range []struct {
		input string
		want  string
	}{
		{"http://127.0.0.1:15750/", "http://127.0.0.1:15750"},
		{"HTTP://127.0.0.2:00080/", "http://127.0.0.2"},
		{"https://[0:0:0:0:0:0:0:1]:443", "https://[::1]"},
		{"http://[::1]:15750", "http://[::1]:15750"},
		{input: "http://localhost:15750"},
		{input: "http://127.0.0.1.example:15750"},
		{input: "http://127.1:15750"},
		{input: "http://[127.0.0.1]:15750"},
		{input: "http://[::ffff:127.0.0.1]:15750"},
		{input: "http://[::1%25lo0]:15750"},
		{input: "http://0.0.0.0:15750"},
		{input: "http://192.0.2.1:15750"},
		{input: "file://127.0.0.1"},
		{input: "//127.0.0.1:15750"},
		{input: "http:127.0.0.1:15750"},
		{input: "http://token@127.0.0.1:15750"},
		{input: "http://127.0.0.1:15750/prefix"},
		{input: "http://127.0.0.1:15750/%2F"},
		{input: "http://127.0.0.1:15750?"},
		{input: "http://127.0.0.1:15750#"},
		{input: "http://127.0.0.1:"},
		{input: "http://127.0.0.1:0"},
		{input: "http://127.0.0.1:65536"},
	} {
		t.Run(tt.input, func(t *testing.T) {
			got, err := validateBackend(tt.input)
			if got != tt.want || (err == nil) != (tt.want != "") {
				t.Fatalf("validateBackend() = (%q, %v), want %q", got, err, tt.want)
			}
		})
	}
}

func TestActivityTransportProductBase(t *testing.T) {
	const configured = "https://activity.example.invalid/api/timereview"
	policy := backendPolicy{product: configured}
	if base, err := policy.validate("https://Activity.Example.Invalid:443/api/timereview/"); err != nil || base != configured {
		t.Fatalf("canonical product base = %q, %v", base, err)
	}
	for _, malformed := range []string{
		"http://activity.example.invalid/api/timereview",
		"https://secret@activity.example.invalid/api/timereview",
		"https://activity.example.invalid/api/%74imereview",
		"https://activity.example.invalid/api/../timereview",
		"https://activity.example.invalid/api//timereview",
		"https://activity.example.invalid/api/timereview?x=1",
	} {
		if base, err := canonicalBackend(malformed, true); err == nil {
			t.Errorf("malformed product base accepted as %q", base)
		}
	}
}

func TestActivityTransportSendsFrozenFormWithoutProxy(t *testing.T) {
	const (
		token = "synthetic-session-token"
		key   = "synthetic-event-key"
		form  = "from=1&title=Synthetic+App&hwnd=42&name=Example&path=%2fApplications%2fExample.app&userId=17&createTime=2026-12-03+08%3a00%3a00&timestamp=1796256000000&duration=1&app=0"
	)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil || string(body) != form || r.Method != http.MethodPost || r.URL.RequestURI() != "/app/todo/action/add" {
			t.Error("request changed the method, path, or frozen form bytes")
		}
		if r.Header.Get("Authorization") != token || r.Header.Get("Idempotency-Key") != key ||
			r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			t.Error("request changed the protocol headers")
		}
		_, _ = io.WriteString(w, "{\"code\":1000}")
	}))
	defer server.Close()
	client := newTransport()
	defer client.CloseIdleConnections()
	if client.Timeout != 30*time.Second || client.Transport.(*http.Transport).Proxy != nil {
		t.Fatal("default client must have a 30-second timeout and a direct transport")
	}
	var proxyCalls atomic.Int32
	client.Transport.(*http.Transport).Proxy = func(*http.Request) (*url.URL, error) {
		proxyCalls.Add(1)
		return nil, errors.New("proxy used")
	}
	for i := 0; i < 2; i++ {
		if err := (backendPolicy{}).upload(context.Background(), client, server.URL+"/", token, key, form); err != nil {
			t.Fatal(err)
		}
	}
	if proxyCalls.Load() != 0 {
		t.Fatal("upload used the configured proxy")
	}
}

func TestActivityTransportRejectsRedirects(t *testing.T) {
	var forwarded atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		forwarded.Add(1)
	}))
	defer other.Close()
	for _, status := range []int{301, 302, 303, 307, 308} {
		for _, location := range []string{"/redirected", other.URL} {
			t.Run(fmt.Sprintf("%d/%s", status, location), func(t *testing.T) {
				redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path == activityUploadPath {
						http.Redirect(w, r, location, status)
						return
					}
					forwarded.Add(1)
				}))
				defer redirector.Close()
				client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return nil }}
				if err := (backendPolicy{}).upload(context.Background(), client, redirector.URL, "token", "key", "from=1"); err == nil {
					t.Fatal("redirect counted as an acknowledgement")
				}
				if forwarded.Load() != 0 {
					t.Fatal("upload followed a redirect")
				}
			})
		}
	}
}

func TestActivityTransportDoesNotReplayAfterLostResponseOnReusedConnection(t *testing.T) {
	const eventKey = "retry-event"
	var received atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil || string(body) != "from=1" {
			t.Error("server did not receive the complete POST")
		}
		attempt := received.Add(1)
		if attempt > 1 && r.Header.Get("Idempotency-Key") != eventKey {
			t.Error("retry changed the persisted idempotency key")
		}
		if attempt == 2 {
			conn, _, err := w.(http.Hijacker).Hijack()
			if err != nil {
				t.Error("could not disconnect before acknowledging the second POST")
				return
			}
			conn.Close()
			return
		}
		_, _ = io.WriteString(w, "{\"code\":0}")
	}))
	defer server.Close()
	client := newTransport()
	defer client.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := (backendPolicy{}).upload(ctx, client, server.URL, "token", "warm-up-event", "from=1"); err != nil {
		t.Fatal(err)
	}
	var reused atomic.Bool
	traceCtx := httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		GotConn: func(info httptrace.GotConnInfo) {
			if info.Reused {
				reused.Store(true)
			}
		},
	})
	err := (backendPolicy{}).upload(traceCtx, client, server.URL, "token", eventKey, "from=1")
	if !reused.Load() || err == nil || received.Load() != 2 {
		t.Fatalf("lost ACK on reused connection: connection reused = %t, error = %v, total POSTs = %d", reused.Load(), err, received.Load())
	}
	if err := (backendPolicy{}).upload(ctx, client, server.URL, "token", eventKey, "from=1"); err != nil || received.Load() != 3 {
		t.Fatalf("explicit retry: error = %v, total POSTs = %d", err, received.Load())
	}
}

type activityTestRoundTripper func(*http.Request) (*http.Response, error)

func (f activityTestRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

type activityTestResponseBody struct {
	reader  io.Reader
	bytes   int
	reads   int
	closed  bool
	onClose func()
}

func (b *activityTestResponseBody) Read(p []byte) (int, error) {
	n, err := b.reader.Read(p)
	b.bytes += n
	b.reads++
	return n, err
}

func (b *activityTestResponseBody) Close() error {
	b.closed = true
	if b.onClose != nil {
		b.onClose()
	}
	return nil
}

func TestActivityTransportAcknowledgementMatrix(t *testing.T) {
	const (
		secret = "synthetic-secret"
		ack    = "{\"code\":1000}"
	)
	for _, tt := range []struct {
		name         string
		status       int
		body         string
		success      bool
		unauthorized bool
	}{
		{name: "zero", status: 200, body: "{\"code\":0,\"data\":{\"code\":401}}", success: true},
		{name: "midway-success", status: 200, body: ack, success: true},
		{name: "legacy-key-case", status: 200, body: "{\"Code\":1000}", success: true},
		{name: "exactly-64-KiB", status: 200, body: ack + strings.Repeat(" ", 65536-len(ack)), success: true},
		{name: "over-limit", status: 200, body: ack + strings.Repeat(" ", 65537-len(ack))},
		{name: "empty", status: 200},
		{name: "missing-code", status: 200, body: "{}"},
		{name: "null", status: 200, body: "null"},
		{name: "null-code", status: 200, body: "{\"code\":null}"},
		{name: "string-code", status: 200, body: "{\"code\":\"1000\"}"},
		{name: "decimal-code", status: 200, body: "{\"code\":1000.0}"},
		{name: "exponent-code", status: 200, body: "{\"code\":1e3}"},
		{name: "rejected-code", status: 200, body: "{\"code\":200,\"token\":\"" + secret + "\"}"},
		{name: "duplicate-conflicting-code", status: 200, body: "{\"code\":401,\"Code\":0}"},
		{name: "partial", status: 200, body: "{\"code\":1000,\"data\":"},
		{name: "trailing-data", status: 200, body: ack + secret},
		{name: "trailing-json", status: 200, body: ack + "{}"},
		{name: "no-content", status: 204, body: ack},
		{name: "bad-request", status: 400, body: "{\"code\":401}"},
		{name: "unavailable", status: 503, body: ack},
		{name: "status-401", status: 401, body: secret, unauthorized: true},
		{name: "business-401", status: 200, body: "{\"code\":401}", unauthorized: true},
		{name: "incomplete-business-401", status: 200, body: "{\"code\":401,\"data\":"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			body := &activityTestResponseBody{reader: strings.NewReader(tt.body)}
			client := &http.Client{Transport: activityTestRoundTripper(func(*http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: tt.status, Body: body}, nil
			})}
			err := (backendPolicy{}).upload(context.Background(), client, "http://127.0.0.1:15750", secret, "key", "from=1")
			if (err == nil) != tt.success || errors.Is(err, ErrUnauthorized) != tt.unauthorized {
				t.Fatalf("upload error = %v", err)
			}
			if !body.closed || body.bytes > 65537 || (tt.status != 200 && body.reads != 0) {
				t.Fatal("incorrect response body read or cleanup")
			}
			if err != nil && strings.Contains(err.Error(), secret) {
				t.Fatal("response content leaked into the error")
			}
		})
	}
}

func TestActivityTransportLimitsDecompressedAcknowledgement(t *testing.T) {
	for _, size := range []int{65536, 65537} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				const ack = "{\"code\":0}"
				w.Header().Set("Content-Encoding", "gzip")
				writer := gzip.NewWriter(w)
				defer writer.Close()
				_, _ = io.WriteString(writer, ack+strings.Repeat(" ", size-len(ack)))
			}))
			defer server.Close()
			err := (backendPolicy{}).upload(context.Background(), nil, server.URL, "token", "key", "from=1")
			if (err == nil) != (size == 65536) {
				t.Fatalf("upload error = %v for a %d-byte decoded ACK", err, size)
			}
		})
	}
}

func TestActivityTransportRejectsCanceledAcknowledgement(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	body := &activityTestResponseBody{reader: strings.NewReader("{\"code\":1000}"), onClose: cancel}
	client := &http.Client{Transport: activityTestRoundTripper(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Body: body}, nil
	})}
	if err := (backendPolicy{}).upload(ctx, client, "http://127.0.0.1:15750", "token", "key", "from=1"); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled upload error = %v", err)
	}
}

func TestActivityTransportHTTP401DoesNotWaitForBody(t *testing.T) {
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		w.(http.Flusher).Flush()
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	defer server.Close()
	defer close(release)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := (backendPolicy{}).upload(ctx, nil, server.URL, "token", "key", "from=1"); !errors.Is(err, ErrUnauthorized) || ctx.Err() != nil {
		t.Fatalf("upload with stalled 401 body returned %v, context error %v", err, ctx.Err())
	}
}

func TestActivityTransportSanitizesTransferErrors(t *testing.T) {
	const origin = "http://127.0.0.1:15750"
	const token = "synthetic-secret"
	for _, tt := range []struct {
		name      string
		transport activityTestRoundTripper
	}{
		{name: "request", transport: func(*http.Request) (*http.Response, error) {
			return nil, errors.New(token)
		}},
		{name: "body", transport: func(*http.Request) (*http.Response, error) {
			reader, writer := io.Pipe()
			writer.CloseWithError(errors.New(token))
			return &http.Response{StatusCode: http.StatusOK, Body: reader}, nil
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			err := (backendPolicy{}).upload(context.Background(), &http.Client{Transport: tt.transport}, origin, token, "key", "from=1")
			if err == nil || strings.Contains(err.Error(), token) || strings.Contains(err.Error(), origin) {
				t.Fatal("low-level error was missing or exposed request metadata")
			}
		})
	}
}
