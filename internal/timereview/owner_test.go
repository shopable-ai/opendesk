package timereview

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type migrationFixture struct {
	AccountID int64
	ReplayAt  time.Time
	Samples   []struct {
		ID                   string
		ObservedAt, ReportAt time.Time
		IdleMs               int
		UploadInitially      bool
		Foreground           struct {
			Name, Path string
			HWND       uint32
		}
		WantForm map[string]string
	}
	Guards []struct {
		ID, SampleID  string
		AgeMs, IdleMs int
		WantSlice     bool
	}
	Late401 []struct {
		ID                                string
		SameToken, WantReplacementSession bool
	}
}

func loadMigrationFixture(t *testing.T) migrationFixture {
	t.Helper()
	data, err := os.ReadFile("../../tests/timereview-migration/fixtures/deterministic.json")
	if err != nil {
		t.Fatal(err)
	}
	var f migrationFixture
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Samples) != 3 || len(f.Guards) == 0 || len(f.Late401) != 2 {
		t.Fatal("incomplete migration fixture")
	}
	return f
}

func privateState(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	root, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return root
}

func openTestOwner(t *testing.T, root string, now *time.Time) *Owner {
	t.Helper()
	o, err := Open(context.Background(), Options{StateDir: root, Clock: func() time.Time { return *now }, Ignore: []string{"  IGnoRED "}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := o.Close(); err != nil {
			t.Error(err)
		}
	})
	return o
}

func connectTest(t *testing.T, o *Owner, session Session) {
	t.Helper()
	if err := o.Connect(session); err != nil {
		t.Fatal(err)
	}
}

func observeApp(name, path string, pid uint32) Observation {
	return Observation{AppID: "fixture." + name, Name: name, Path: path, PID: pid, Trusted: true}
}

func queueApp(t *testing.T, o *Owner, name string) string {
	t.Helper()
	o.Observe(observeApp(name, "/fixture/"+name+".app", 11))
	key, err := o.Report(time.Second, true)
	if err != nil || key == "" {
		t.Fatalf("enqueue %s: key = %q, error = %v", name, key, err)
	}
	return key
}

type durableRow struct {
	Backend    string
	Account    int64
	AppID      string
	OccurredMS int64
	Key, Form  string
}

func readDurable(t *testing.T, root string) []durableRow {
	t.Helper()
	dsn := (&url.URL{Scheme: "file", Path: filepath.Join(root, queueFile), RawQuery: "mode=ro"}).String()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	rows, err := db.Query(`SELECT backend, account, app_id, occurred_unix_ms, event_key, form FROM activity_queue ORDER BY sequence`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var result []durableRow
	for rows.Next() {
		var r durableRow
		if err := rows.Scan(&r.Backend, &r.Account, &r.AppID, &r.OccurredMS, &r.Key, &r.Form); err != nil {
			t.Fatal(err)
		}
		result = append(result, r)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return result
}

type receipt struct{ Key, Token, Form string }

func recordRequest(r *http.Request) receipt {
	body, _ := io.ReadAll(r.Body)
	return receipt{r.Header.Get("Idempotency-Key"), r.Header.Get("Authorization"), string(body)}
}

func TestSharedEventsAndDurableReplay(t *testing.T) {
	fixture := loadMigrationFixture(t)
	var mu sync.Mutex
	var requests []receipt
	var accepted []receipt
	respond := true
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		req := recordRequest(r)
		requests = append(requests, req)
		if !respond {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		accepted = append(accepted, req)
		fmt.Fprint(w, `{"code":1000}`)
	}))
	defer receiver.Close()
	root := privateState(t)
	now := fixture.Samples[0].ObservedAt
	owner := openTestOwner(t, root, &now)
	login := Session{Backend: receiver.URL, Account: fixture.AccountID, Index: 42, Token: "fixture-A"}
	connectTest(t, owner, login)
	if duplicate, err := Open(context.Background(), Options{StateDir: root, Clock: time.Now}); !errors.Is(err, ErrQueueUnavailable) {
		if duplicate != nil {
			duplicate.Close()
		}
		t.Fatalf("second owner: %v", err)
	}
	var offline []durableRow
	var all []durableRow
	for index, sample := range fixture.Samples {
		if index > 0 {
			prior := fixture.Samples[index-1]
			for now = prior.ObservedAt.Add(time.Second); now.Before(sample.ObservedAt); now = now.Add(time.Second) {
				owner.Observe(observeApp(prior.Foreground.Name, prior.Foreground.Path, prior.Foreground.HWND))
			}
		}
		now = sample.ObservedAt
		owner.Observe(observeApp(sample.Foreground.Name, sample.Foreground.Path, sample.Foreground.HWND))
		now = sample.ReportAt
		key, err := owner.Report(time.Duration(sample.IdleMs)*time.Millisecond, true)
		if err != nil || key == "" {
			t.Fatalf("%s did not enqueue: %v", sample.ID, err)
		}
		rows := readDurable(t, root)
		row := rows[len(rows)-1]
		want := url.Values{}
		for field, value := range sample.WantForm {
			want.Set(field, value)
		}
		want.Set("title", "")
		if row != (durableRow{receiver.URL, fixture.AccountID, "fixture." + sample.Foreground.Name, now.UnixMilli(), key, want.Encode()}) {
			t.Fatalf("%s durable row = %+v, want form %s", sample.ID, row, want.Encode())
		}
		all = append(all, row)
		mu.Lock()
		respond = sample.UploadInitially
		mu.Unlock()
		err = owner.Flush()
		if sample.UploadInitially {
			if err != nil || len(readDurable(t, root)) != 0 {
				t.Fatalf("%s valid ACK did not checkpoint: %v", sample.ID, err)
			}
		} else {
			if err == nil {
				t.Fatalf("%s 503 acknowledged", sample.ID)
			}
			offline = append(offline, row)
			if got := readDurable(t, root); !reflect.DeepEqual(got, offline) {
				t.Fatalf("%s offline rows = %+v", sample.ID, got)
			}
		}
	}
	if err := owner.Close(); err != nil {
		t.Fatal(err)
	}
	now = fixture.ReplayAt
	owner = openTestOwner(t, root, &now)
	connectTest(t, owner, login)
	if got := readDurable(t, root); !reflect.DeepEqual(got, offline) {
		t.Fatalf("reopened rows = %+v", got)
	}
	mu.Lock()
	respond = true
	mu.Unlock()
	if err := owner.Flush(); err != nil {
		t.Fatal(err)
	}
	if got := readDurable(t, root); len(got) != 0 {
		t.Fatalf("rows after ACK = %+v", got)
	}
	mu.Lock()
	defer mu.Unlock()
	var wantAccepted []receipt
	for _, row := range all {
		wantAccepted = append(wantAccepted, receipt{row.Key, login.Token, row.Form})
	}
	if !reflect.DeepEqual(accepted, wantAccepted) {
		t.Fatalf("accepted = %+v", accepted)
	}
	// F2 remains the queue head during both offline attempts. F3 first reaches
	// the receiver after the recovery ACK and checkpoint for F2.
	wantRequests := []receipt{wantAccepted[0], wantAccepted[1], wantAccepted[1], wantAccepted[1], wantAccepted[2]}
	if !reflect.DeepEqual(requests, wantRequests) {
		t.Fatalf("requests = %+v", requests)
	}
}

func TestSharedSamplingBoundaries(t *testing.T) {
	f := loadMigrationFixture(t)
	for _, guard := range f.Guards {
		t.Run(guard.ID, func(t *testing.T) {
			for _, sample := range f.Samples {
				if sample.ID != guard.SampleID {
					continue
				}
				now := sample.ReportAt.Add(-time.Duration(guard.AgeMs) * time.Millisecond)
				root := privateState(t)
				o := openTestOwner(t, root, &now)
				connectTest(t, o, Session{Backend: "http://127.0.0.1:61579", Account: f.AccountID, Index: 42, Token: "fixture-A"})
				o.Observe(observeApp(sample.Foreground.Name, sample.Foreground.Path, sample.Foreground.HWND))
				now = sample.ReportAt
				key, err := o.Report(time.Duration(guard.IdleMs)*time.Millisecond, true)
				if err != nil || (key != "") != guard.WantSlice || (len(readDurable(t, root)) != 0) != guard.WantSlice {
					t.Fatalf("slice key=%q, want %v, error %v", key, guard.WantSlice, err)
				}
				return
			}
			t.Fatalf("unknown sample %s", guard.SampleID)
		})
	}
}

func TestSharedLate401CannotClearReplacementSession(t *testing.T) {
	for _, example := range loadMigrationFixture(t).Late401 {
		t.Run(example.ID, func(t *testing.T) {
			arrived, release := make(chan receipt, 2), make(chan struct{})
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				arrived <- recordRequest(r)
				select {
				case <-release:
				case <-r.Context().Done():
					return
				}
				w.WriteHeader(http.StatusUnauthorized)
				w.(http.Flusher).Flush()
			}))
			defer server.Close()
			timeBound, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			var releaseOnce sync.Once
			unblock := func() { releaseOnce.Do(func() { close(release) }) }
			defer unblock()
			now := time.Now()
			root := privateState(t)
			o := openTestOwner(t, root, &now)
			login := Session{Backend: server.URL, Account: 42, Index: 42, Token: "fixture-original"}
			connectTest(t, o, login)
			key := queueApp(t, o, "Editor")
			finished := make(chan error, 1)
			go func() { finished <- o.Flush() }()
			select {
			case r := <-arrived:
				if r.Key != key || r.Token != login.Token || len(readDurable(t, root)) != 1 {
					t.Fatalf("request before 401 = %+v", r)
				}
			case <-timeBound.Done():
				t.Fatal("request never reached loopback")
			}
			if !example.SameToken {
				login.Token = "fixture-replacement"
			}
			connectTest(t, o, login)
			unblock()
			if err := <-finished; !errors.Is(err, ErrSessionChanged) || errors.Is(err, ErrUnauthorized) {
				t.Fatalf("old 401 was not fenced: %v", err)
			}
			status, err := o.Status()
			if err != nil || status.Connected != example.WantReplacementSession || status.Pending != 1 {
				t.Fatalf("status after old 401: %+v, %v", status, err)
			}
			if err := o.Flush(); !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("current 401 = %v", err)
			}
			attempt := <-arrived
			if attempt.Key != key || attempt.Token != login.Token {
				t.Fatalf("current request = %+v", attempt)
			}
			status, err = o.Status()
			if err != nil || status.Connected || len(readDurable(t, root)) != 1 {
				t.Fatalf("current 401 outcome: %+v, %v", status, err)
			}
		})
	}
}

func TestSessionsKeepAccountAndBackendPartitions(t *testing.T) {
	var mu sync.Mutex
	var x, y []receipt
	serve := func(list *[]receipt) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			defer mu.Unlock()
			*list = append(*list, recordRequest(r))
			fmt.Fprint(w, `{"code":0}`)
		}))
	}
	serverX, serverY := serve(&x), serve(&y)
	defer serverX.Close()
	defer serverY.Close()
	root := privateState(t)
	now := time.Now()
	o := openTestOwner(t, root, &now)
	ax := Session{serverX.URL, 42, 42, "fixture-AX"}
	bx := Session{serverX.URL, 7, 7, "fixture-BX"}
	ay := Session{serverY.URL, 42, 42, "fixture-AY"}
	connectTest(t, o, ax)
	axKey := queueApp(t, o, "Editor")
	for _, session := range []Session{bx, ay} {
		connectTest(t, o, session)
		if err := o.Flush(); err != nil {
			t.Fatal(err)
		}
		if got := readDurable(t, root); len(got) != 1 || got[0].Key != axKey {
			t.Fatalf("scope leaked: %+v", got)
		}
	}
	now = now.Add(time.Second)
	ayKey := queueApp(t, o, "Browser")
	if err := o.Flush(); err != nil {
		t.Fatal(err)
	}
	connectTest(t, o, bx)
	now = now.Add(time.Second)
	bxKey := queueApp(t, o, "Chat")
	if err := o.Flush(); err != nil {
		t.Fatal(err)
	}
	connectTest(t, o, ax)
	if err := o.Flush(); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(x) != 2 || x[0].Key != bxKey || x[0].Token != bx.Token || !strings.Contains(x[0].Form, "userId=7") ||
		x[1].Key != axKey || x[1].Token != ax.Token || !strings.Contains(x[1].Form, "userId=42") ||
		len(y) != 1 || y[0].Key != ayKey || y[0].Token != ay.Token || !strings.Contains(y[0].Form, "userId=42") {
		t.Fatalf("partition readback X=%+v Y=%+v", x, y)
	}
	if got := readDurable(t, root); len(got) != 0 {
		t.Fatalf("rows after authorized ACKs = %+v", got)
	}
}

func TestQueueRetainsHeadOnInvalidACKAndWriteFailures(t *testing.T) {
	for _, outcome := range []string{"invalid-ack", "enqueue-full", "ack-checkpoint"} {
		t.Run(outcome, func(t *testing.T) {
			requests := make(chan receipt, 8)
			var mu sync.Mutex
			valid := outcome != "invalid-ack"
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requests <- recordRequest(r)
				mu.Lock()
				defer mu.Unlock()
				if valid {
					fmt.Fprint(w, `{"code":0}`)
				} else {
					fmt.Fprint(w, `{"code":0} false`)
				}
			}))
			defer server.Close()
			root := privateState(t)
			now := time.Now()
			o := openTestOwner(t, root, &now)
			login := Session{server.URL, 42, 42, "fixture-owner"}
			connectTest(t, o, login)
			firstKey := queueApp(t, o, "Editor")
			now = now.Add(time.Second)
			secondKey := queueApp(t, o, "Browser")
			before := readDurable(t, root)
			wantFault := ""
			if outcome == "enqueue-full" {
				var pages int
				if err := o.queue.db.QueryRow("PRAGMA page_count").Scan(&pages); err != nil {
					t.Fatal(err)
				}
				if _, err := o.queue.db.Exec(fmt.Sprintf("PRAGMA max_page_count = %d", pages)); err != nil {
					t.Fatal(err)
				}
				now = now.Add(time.Second)
				o.Observe(observeApp("LargeFixture", "/fixture/"+strings.Repeat("x", 1<<18), 12))
				if key, err := o.Report(time.Second, true); key != "" || !errors.Is(err, ErrQueueUnavailable) || !strings.Contains(err.Error(), "database or disk is full") {
					t.Fatalf("expected actual SQLite full, key=%q, error=%v", key, err)
				}
				wantFault = "enqueue_failed"
			}
			if outcome == "ack-checkpoint" {
				if _, err := o.queue.db.Exec("PRAGMA query_only = ON"); err != nil {
					t.Fatal(err)
				}
				wantFault = "ack_checkpoint_failed"
			}
			err := o.Flush()
			if err == nil || (wantFault != "" && !errors.Is(err, ErrQueueUnavailable)) {
				t.Fatalf("fault flush = %v", err)
			}
			status, err := o.Status()
			if err != nil || status.Pending != 2 || status.Fault != wantFault {
				t.Fatalf("fault status = %+v, %v", status, err)
			}
			if got := readDurable(t, root); !reflect.DeepEqual(got, before) {
				t.Fatalf("rows changed under failure: %+v", got)
			}
			if outcome != "enqueue-full" {
				if len(requests) != 1 {
					t.Fatalf("head deliveries = %d", len(requests))
				}
				if got := <-requests; got != (receipt{firstKey, login.Token, before[0].Form}) {
					t.Fatalf("fault request = %+v", got)
				}
			}
			if wantFault != "" {
				if err := o.Flush(); !errors.Is(err, ErrQueueUnavailable) {
					t.Fatalf("same owner resumed after storage fault: %v", err)
				}
			}
			if len(requests) != 0 {
				t.Fatalf("unexpected suffix requests = %d", len(requests))
			}
			if err := o.Close(); err != nil {
				t.Fatal(err)
			}
			o = openTestOwner(t, root, &now)
			connectTest(t, o, login)
			mu.Lock()
			valid = true
			mu.Unlock()
			if err := o.Flush(); err != nil {
				t.Fatal(err)
			}
			if len(requests) != 2 {
				t.Fatalf("recovery deliveries = %d", len(requests))
			}
			if a, b := <-requests, <-requests; a != (receipt{firstKey, login.Token, before[0].Form}) || b != (receipt{secondKey, login.Token, before[1].Form}) {
				t.Fatalf("replay changed order or payload: %+v / %+v", a, b)
			}
			if got := readDurable(t, root); len(got) != 0 {
				t.Fatalf("replay did not checkpoint: %+v", got)
			}
		})
	}
}

func TestPauseIgnoreAndClockRollbackRequireNewObservation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"code":0}`) }))
	defer server.Close()
	root := privateState(t)
	now := time.Now().Round(0)
	o := openTestOwner(t, root, &now)
	connectTest(t, o, Session{server.URL, 42, 42, "test"})
	app := observeApp("Editor", "/fixture/Editor.app", 11)
	queueApp(t, o, "Editor")
	assertNoSlice := func(reason string) {
		t.Helper()
		if key, err := o.Report(0, true); key != "" || err != nil {
			t.Fatalf("%s produced key %q (%v)", reason, key, err)
		}
	}
	o.SetPaused(true)
	o.Observe(app)
	assertNoSlice("paused")
	if err := o.Flush(); err != nil || len(readDurable(t, root)) != 0 {
		t.Fatalf("paused queue did not drain: %v", err)
	}
	o.SetPaused(false)
	assertNoSlice("resume without observation")
	o.Observe(observeApp("SomeIgnoredProcess", "/fixture/ignored.app", 42))
	assertNoSlice("ignored")
	o.Observe(app)
	now = now.Add(-time.Second)
	assertNoSlice("rollback")
	now = now.Add(time.Second)
	assertNoSlice("clock caught up without fresh observation")
	queueApp(t, o, "Editor")
}

func TestDisconnectCancelsRequestAndFencesLateResults(t *testing.T) {
	for _, code := range []int{http.StatusOK, http.StatusUnauthorized} {
		t.Run(http.StatusText(code), func(t *testing.T) {
			root := privateState(t)
			now := time.Now()
			o := openTestOwner(t, root, &now)
			login := Session{"http://127.0.0.1:61579", 42, 42, "same-token"}
			connectTest(t, o, login)
			queueApp(t, o, "Editor")
			before := readDurable(t, root)
			started := make(chan struct{})
			canceled := make(chan struct{})
			release := make(chan struct{})
			var releaseOnce sync.Once
			unblock := func() { releaseOnce.Do(func() { close(release) }) }
			defer unblock()
			o.client = &http.Client{Transport: activityTestRoundTripper(func(r *http.Request) (*http.Response, error) {
				close(started)
				<-r.Context().Done()
				close(canceled)
				// Deliberately return a late response despite cancellation.
				<-release
				return &http.Response{StatusCode: code, Header: make(http.Header),
					Body: io.NopCloser(strings.NewReader(`{"code":1000}`))}, nil
			})}
			finished := make(chan error, 1)
			go func() { finished <- o.Flush() }()
			select {
			case <-started:
			case <-time.After(3 * time.Second):
				t.Fatal("attempt did not start")
			}
			o.Disconnect()
			o.Disconnect()
			select {
			case <-canceled:
			case <-time.After(3 * time.Second):
				t.Fatal("disconnect did not cancel the in-flight request")
			}
			status, err := o.Status()
			if err != nil || status.Connected {
				t.Fatalf("after disconnect: %+v, %v", status, err)
			}
			o.Observe(observeApp("Browser", "/fixture/Browser.app", 22))
			if key, err := o.Report(0, true); key != "" || err != nil {
				t.Fatalf("disconnected report: %q, %v", key, err)
			}
			connectTest(t, o, login)
			if key, err := o.Report(0, true); key != "" || err != nil {
				t.Fatalf("replacement reused old observation: %q, %v", key, err)
			}
			unblock()
			select {
			case err := <-finished:
				if !errors.Is(err, ErrSessionChanged) || errors.Is(err, ErrUnauthorized) {
					t.Fatalf("detached attempt returned %v", err)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("detached request did not finish")
			}
			status, err = o.Status()
			if err != nil || !status.Connected || status.Pending != 1 || !reflect.DeepEqual(readDurable(t, root), before) {
				t.Fatalf("late response touched replacement or queue: %+v, %v", status, err)
			}
		})
	}
}

func TestConfiguredProductHTTPSQueuesAndSendsOnlyToExactBase(t *testing.T) {
	requests := make(chan receipt, 2)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/timereview"+activityUploadPath {
			http.NotFound(w, r)
			return
		}
		requests <- recordRequest(r)
		fmt.Fprint(w, `{"code":1000}`)
	}))
	defer server.Close()
	root := privateState(t)
	now := time.Now()
	base := server.URL + "/api/timereview"
	login := Session{base, 42, 42, "fixture-tls"}
	loopbackOnly := openTestOwner(t, root, &now)
	if err := loopbackOnly.Connect(login); err == nil {
		t.Fatal("unconfigured prefixed HTTPS base accepted")
	}
	if err := loopbackOnly.Close(); err != nil {
		t.Fatal(err)
	}
	o, err := Open(context.Background(), Options{StateDir: root, Clock: func() time.Time { return now }, ProductBackend: base + "/"})
	if err != nil {
		t.Fatal(err)
	}
	defer o.Close()
	for _, rejected := range []string{strings.Replace(base, "https:", "http:", 1), base + "/other", server.URL,
		"https://unconfigured.invalid", "http://127.0.0.1:61579"} {
		if err := o.Connect(Session{rejected, 42, 42, "fixture-tls"}); err == nil {
			t.Errorf("connected to disallowed base %q", rejected)
		}
	}
	connectTest(t, o, login)
	key := queueApp(t, o, "Editor")
	before := readDurable(t, root)
	if len(before) != 1 || before[0].Backend != base {
		t.Fatalf("noncanonical partition: %+v", before)
	}
	// The normal TLS client must reject the fixture's untrusted certificate.
	if err := o.Flush(); err == nil || len(requests) != 0 || !reflect.DeepEqual(readDurable(t, root), before) {
		t.Fatalf("untrusted TLS changed queue or sent activity: %v", err)
	}
	// Trust the local test certificate only in this isolated test transport.
	o.client.CloseIdleConnections()
	o.client = server.Client()
	if err := o.Flush(); err != nil {
		t.Fatal(err)
	}
	if len(requests) != 1 {
		t.Fatalf("TLS request count = %d", len(requests))
	}
	if got := <-requests; got != (receipt{key, login.Token, before[0].Form}) {
		t.Fatalf("TLS receipt = %+v", got)
	}
	if got := readDurable(t, root); len(got) != 0 {
		t.Fatalf("trusted HTTPS ACK did not checkpoint: %+v", got)
	}
}

func waitIconTest[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case value := <-ch:
		return value
	case <-time.After(3 * time.Second):
		t.Fatal("icon test timed out")
		var zero T
		return zero
	}
}

func waitIconFlight(t *testing.T, o *Owner) {
	t.Helper()
	o.mu.Lock()
	flight := o.icons.inFlight
	o.mu.Unlock()
	if flight != nil {
		waitIconTest(t, flight.done)
	}
}

func iconTestReply(status int, json string) *http.Response {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(json))}
}

func TestIconRetryAndCacheKeepActivityIndependent(t *testing.T) {
	root := privateState(t)
	now := time.Now()
	o := openTestOwner(t, root, &now)
	login := Session{Backend: "http://127.0.0.1:61579", Account: 42, Token: "fixture"}
	connectTest(t, o, login)
	app := observeApp("Editor.EXE", "/fixture/Editor.app", 7)
	key := iconKey{login.Backend, login.Account, app.Path}
	receipts := make(chan receipt, 3)
	release := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	defer unblock()
	var requests, loads atomic.Int32
	o.client = &http.Client{Transport: activityTestRoundTripper(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == activityUploadPath && r.Header.Get("Idempotency-Key") != "" {
			return iconTestReply(200, `{"code":1000}`), nil
		}
		if r.URL.Path != iconUploadPath || r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			return nil, errors.New("unexpected upload request")
		}
		receipts <- recordRequest(r)
		if requests.Add(1) == 1 {
			<-release
			return iconTestReply(200, "{}"), nil
		}
		return iconTestReply(200, `{"code":0}`), nil
	})}
	load := func(context.Context, Observation) ([]byte, error) {
		if loads.Add(1) == 1 {
			return nil, errors.New("fixture extraction fails once")
		}
		return []byte("fixture-icon"), nil
	}
	o.SetPaused(true)
	o.ObserveWithIcon(app, load, nil)
	o.SetPaused(false)
	o.ObserveWithIcon(observeApp("Ignored Tool", app.Path, 7), load, nil)
	idle := app
	idle.Idle = 30 * time.Second
	o.ObserveWithIcon(idle, load, nil)
	waitIconFlight(t, o)
	if loads.Load() != 0 {
		t.Fatal("icon extraction bypassed the foreground sampling gates")
	}
	if key, err := o.Report(0, true); key != "" || err != nil {
		t.Fatalf("invalid observation did not discard its report opportunity: %q, %v", key, err)
	}
	// Simulate expiry only after checking the real backoff was installed.
	expire := func(since time.Time) {
		t.Helper()
		o.mu.Lock()
		deadline := o.icons.retryAfter[key]
		o.mu.Unlock()
		if deadline.Before(since.Add(30*time.Second)) || deadline.After(time.Now().Add(30*time.Second)) {
			t.Fatalf("unexpected deadline %v", deadline)
		}
		o.ObserveWithIcon(app, load, nil)
		o.mu.Lock()
		defer o.mu.Unlock()
		if o.icons.inFlight != nil {
			t.Fatal("retried during backoff")
		}
		o.icons.retryAfter[key] = time.Now().Add(-time.Second)
	}

	start := time.Now()
	o.ObserveWithIcon(app, load, nil)
	waitIconFlight(t, o)
	expire(start)
	start = time.Now()
	o.ObserveWithIcon(app, load, nil)
	got := waitIconTest(t, receipts)
	form, err := url.ParseQuery(got.Form)
	want := url.Values{"base64": {"Zml4dHVyZS1pY29u"}, "title": {"Editor"}, "userId": {"42"}, "url": {app.Path}}
	if err != nil || !reflect.DeepEqual(form, want) || got.Key != "" || got.Token != login.Token {
		t.Fatalf("unexpected icon request %+v, %v", got, err)
	}
	o.ObserveWithIcon(observeApp("Browser", "/fixture/Browser.app", 8), load, nil)
	queueApp(t, o, "Editor")
	if err := o.Flush(); err != nil || len(readDurable(t, root)) != 0 || loads.Load() != 2 {
		t.Fatalf("activity or single icon slot failed during icon upload: %v, loads=%d", err, loads.Load())
	}
	unblock()
	waitIconFlight(t, o)
	expire(start)
	o.ObserveWithIcon(app, load, nil)
	waitIconTest(t, receipts)
	waitIconFlight(t, o)
	o.ObserveWithIcon(app, load, nil)
	o.mu.Lock()
	deadline, cached := o.icons.retryAfter[key]
	inFlight := o.icons.inFlight != nil
	o.mu.Unlock()
	if !cached || !deadline.IsZero() || inFlight || loads.Load() != 3 {
		t.Fatal("successful acknowledgement was not cached")
	}
}

func TestIconResultFollowsSessionGeneration(t *testing.T) {
	for _, tc := range []struct {
		name           string
		status         int
		body           string
		change         func(Session) Session
		wantCanceled   bool
		wantInvalidate bool
	}{
		{"same token late ACK", 200, `{"code":1000}`, func(s Session) Session { return s }, false, false},
		{"same token late HTTP 401", 401, "", func(s Session) Session { return s }, false, false},
		{"new token late business 401", 200, `{"code":401}`, func(s Session) Session { s.Token = "other"; return s }, false, false},
		{"other account cancels", 401, "", func(s Session) Session { s.Account++; return s }, true, false},
		{"same account at other backend cancels", 200, `{"code":401}`, func(s Session) Session { s.Backend = "http://127.0.0.1:6158"; return s }, true, false},
		{"current HTTP 401", 401, "", nil, false, true},
		{"current business 401", 200, `{"code":401}`, nil, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := privateState(t)
			now := time.Now()
			o := openTestOwner(t, root, &now)
			login := Session{Backend: "http://127.0.0.1:6157", Account: 42, Token: "fixture"}
			connectTest(t, o, login)
			queueApp(t, o, "Editor")
			before := readDurable(t, root)
			entered := make(chan struct{})
			release := make(chan struct{})
			canceled := make(chan bool, 1)
			unblock := sync.OnceFunc(func() { close(release) })
			defer unblock()
			o.client = &http.Client{Transport: activityTestRoundTripper(func(r *http.Request) (*http.Response, error) {
				close(entered)
				<-release
				canceled <- r.Context().Err() != nil
				return iconTestReply(tc.status, tc.body), nil
			})}
			invalidated := false
			load := func(context.Context, Observation) ([]byte, error) { return []byte("fixture"), nil }
			o.ObserveWithIcon(observeApp("Editor", "/fixture/Editor.app", 7), load, func() { invalidated = true })
			waitIconTest(t, entered)
			if tc.change != nil {
				connectTest(t, o, tc.change(login))
			}
			unblock()
			waitIconFlight(t, o)

			status, err := o.Status()
			if waitIconTest(t, canceled) != tc.wantCanceled || err != nil || status.Connected == tc.wantInvalidate || invalidated != tc.wantInvalidate {
				t.Fatalf("status=%+v err=%v invalidated=%t", status, err, invalidated)
			}
			if len(o.icons.retryAfter) != 0 || !reflect.DeepEqual(readDurable(t, root), before) {
				t.Fatal("icon response changed the cache or activity outbox")
			}
		})
	}
}
