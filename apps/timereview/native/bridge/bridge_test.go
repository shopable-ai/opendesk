//go:build (darwin || linux) && timereview_fixture

package main

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Use the race-instrumented test executable for process boundaries as well.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "serve", "ctl":
			main()
			return
		case "bridge-test-parent":
			child := exec.Command(os.Args[0], os.Args[2:]...)
			if err := child.Start(); err != nil {
				os.Exit(1)
			}
			fmt.Fprintln(os.Stdout, child.Process.Pid)
			io.Copy(io.Discard, os.Stdin)
			return
		}
	}
	os.Exit(m.Run())
}
func command(args ...string) *exec.Cmd {
	cmd := exec.Command(os.Args[0], args...)
	cmd.Env = append(os.Environ(), "GORACE=atexit_sleep_ms=0")
	return cmd
}
func within(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("condition did not become true")
		}
		time.Sleep(20 * time.Millisecond)
	}
}
func profile(t *testing.T, origin string) string {
	t.Helper()
	root := filepath.Join(t.TempDir(), strings.Repeat("private-profile-", 8))
	if err := os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	writeJSON(t, filepath.Join(root, "profile.json"), map[string]string{"ActionBase": origin, "ActionBase_LOGIN": origin + "/login", "ActionBaseWWW": origin + "/", "ActionDashboard": origin + "/#/report"})
	return root
}
func writeJSON(t *testing.T, path string, v any) {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path+".tmp", data, 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(path+".tmp", path); err != nil {
		t.Fatal(err)
	}
}
func serveArgs(t *testing.T, root string) []string {
	t.Helper()
	pkg, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	return []string{"serve", "--profile", root, "--runtime", os.Args[0], "--package", pkg, "--capture-urls"}
}
func startOwner(t *testing.T, root string) *exec.Cmd {
	t.Helper()
	cmd := command(serveArgs(t, root)...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if cmd.ProcessState == nil {
			cmd.Process.Kill()
			cmd.Wait()
		}
		if !cmd.ProcessState.Success() {
			t.Logf("serve exited %v: %s", cmd.ProcessState, stderr.String())
		}
	})
	within(t, func() bool { _, err := os.Stat(filepath.Join(root, socketName)); return err == nil })
	return cmd
}
func ctl(t *testing.T, root, id string) state {
	t.Helper()
	out, err := command("ctl", "--profile", root, id).CombinedOutput()
	if err != nil {
		t.Fatalf("%s failed: %s %v", id, out, err)
	}
	var s state
	if err = json.Unmarshal(out, &s); err != nil {
		t.Fatal(err)
	}
	return s
}
func stopOwner(t *testing.T, root string, cmd *exec.Cmd) {
	t.Helper()
	ctl(t, root, "quit")
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(filepath.Join(root, socketName)); !os.IsNotExist(err) {
		t.Fatalf("socket after owner exit: %v", err)
	}
}

func loginFixture(t *testing.T, root, token string) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, "fixture-urls.ndjson"))
	if err != nil {
		t.Fatal(err)
	}
	var first struct{ URL string }
	lines := bytes.Split(bytes.TrimSpace(data), []byte{'\n'})
	if err = json.Unmarshal(lines[len(lines)-1], &first); err != nil {
		t.Fatal(err)
	}
	page, err := url.Parse(first.URL)
	if err != nil {
		t.Fatal(err)
	}
	callback, err := url.Parse(page.Query().Get("callback"))
	if err != nil || callback.Hostname() != "127.0.0.1" {
		t.Fatal("invalid callback")
	}
	q := callback.Query()
	q.Set("token", token)
	callback.RawQuery = q.Encode()
	res, err := http.Get(callback.String())
	if err != nil {
		t.Fatal("callback request failed")
	}
	res.Body.Close()
	if res.StatusCode != 200 || !ctl(t, root, "state").Connected {
		t.Fatal("login did not connect core")
	}
}

func TestFixtureIconOptInAndUnauthorized(t *testing.T) {
	token := rand.Text()
	icons := make(chan url.Values, 4)
	canceled := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != token {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		switch r.URL.Path {
		case "/app/todo/action/config":
			fmt.Fprint(w, `{"code":1000,"data":{"userId":42,"index":1,"username":"fixture"}}`)
		case "/app/todo/exe/add":
			if r.Method != http.MethodPost || r.Header.Get("Idempotency-Key") != "" || r.ParseForm() != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			icons <- r.PostForm
			switch r.PostForm.Get("title") {
			case "Held":
				select {
				case <-r.Context().Done():
					close(canceled)
				case <-time.After(5 * time.Second):
				}
				w.WriteHeader(http.StatusUnauthorized)
			case "Rejected":
				fmt.Fprint(w, `{"code":401}`)
			default:
				fmt.Fprint(w, `{"code":1000}`)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	root := profile(t, srv.URL)
	cmd := startOwner(t, root)
	loginFixture(t, root, token)
	start := time.Now()
	tick := func(seq int, name string, icon bool) {
		path := filepath.Join(root, "fixture-ticks", fmt.Sprintf("%06d", seq))
		data := map[string]any{"at": start.Add(time.Duration(seq) * time.Second), "appId": "fixture." + name,
			"name": name, "path": "/fixture/" + name + ".app", "pid": 7, "idleMs": 0, "trusted": true}
		if icon {
			data["icon"] = true
		}
		writeJSON(t, path+".json", data)
		within(t, func() bool { _, err := os.Stat(path + ".done"); return err == nil })
	}
	tick(0, "Disabled", false)
	tick(1, "Held", true)
	select {
	case form := <-icons:
		if len(form) != 4 || form.Get("title") != "Held" || form.Get("userId") != "42" || form.Get("url") != "/fixture/Held.app" {
			t.Fatalf("unexpected fixture icon form %v", form)
		}
		data, err := base64.StdEncoding.DecodeString(form.Get("base64"))
		if err != nil {
			t.Fatal(err)
		}
		image, err := png.Decode(bytes.NewReader(data))
		if err != nil || image.Bounds().Dx() != 1 || image.Bounds().Dy() != 1 {
			t.Fatalf("invalid fixture PNG: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("enabled fixture icon POST was not received")
	}
	if s := ctl(t, root, "logout"); s.Connected || s.Authenticated {
		t.Fatal("logout left an active session")
	}
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("logout did not cancel the icon request")
	}
	if !ctl(t, root, "login").LoginPending {
		t.Fatal("login did not start after logout")
	}
	loginFixture(t, root, token)
	// The replacement generation must accept its own authorization result.
	for seq := 2; ctl(t, root, "state").Authenticated; seq++ {
		if seq == 12 {
			t.Fatal("current icon 401 did not invalidate login")
		}
		tick(seq, "Rejected", true)
	}
	select {
	case form := <-icons:
		if form.Get("title") != "Rejected" {
			t.Fatalf("unexpected replacement icon request %v", form)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("replacement icon POST was not received")
	}
	within(t, func() bool {
		s := ctl(t, root, "state")
		return !s.Connected && !s.Authenticated && s.Pending == 0
	})
	stopOwner(t, root, cmd)
}

func TestProfileLeaseFollowsParent(t *testing.T) {
	root := profile(t, "http://127.0.0.1:1")
	parent := command(append([]string{"bridge-test-parent"}, serveArgs(t, root)...)...)
	stdin, err := parent.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdin.Close()
	if err = parent.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if parent.ProcessState == nil {
			parent.Process.Kill()
			parent.Wait()
		}
	}()
	within(t, func() bool { _, err := os.Stat(filepath.Join(root, socketName)); return err == nil })
	s := ctl(t, root, "state")
	if !s.LoginPending || s.Authenticated {
		t.Fatal("first login state")
	}
	if err = command(serveArgs(t, root)...).Run(); err == nil {
		t.Fatal("duplicate serve acquired profile")
	}
	if !ctl(t, root, "state").LoginPending {
		t.Fatal("duplicate changed login transaction")
	}
	if err = stdin.Close(); err != nil {
		t.Fatal(err)
	}
	if err = parent.Wait(); err != nil {
		t.Fatal(err)
	}
	within(t, func() bool { _, err := os.Lstat(filepath.Join(root, socketName)); return os.IsNotExist(err) })
	cmd := startOwner(t, root)
	stopOwner(t, root, cmd)
}

func TestDurableReportAndRestart(t *testing.T) {
	var ack atomic.Bool
	token := rand.Text()
	requests := make(chan url.Values, 10)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != token {
			w.WriteHeader(403)
			return
		}
		switch r.URL.Path {
		case "/app/todo/action/config":
			fmt.Fprint(w, `{"code":1000,"data":{"userId":42,"index":1,"username":"fixture"}}`)
		case "/app/todo/action/add":
			if err := r.ParseForm(); err != nil {
				w.WriteHeader(400)
				return
			}
			requests <- r.PostForm
			if !ack.Load() {
				w.WriteHeader(503)
				return
			}
			fmt.Fprint(w, `{"code":0}`)
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()
	root := profile(t, srv.URL)
	cmd := startOwner(t, root)
	loginFixture(t, root, token)
	start := time.Now().Truncate(time.Second)
	for i := 0; i <= 60; i++ {
		tick := map[string]any{"at": start.Add(time.Duration(i) * time.Second), "appId": "fixture.editor", "name": "Editor", "pid": 7, "idleMs": 0, "trusted": true}
		writeJSON(t, filepath.Join(root, "fixture-ticks", fmt.Sprintf("%06d.json", i)), tick)
	}
	next := func() url.Values {
		t.Helper()
		select {
		case form := <-requests:
			return form
		case <-time.After(10 * time.Second):
			t.Fatal("upload was not attempted")
			return nil
		}
	}
	original := next()
	if original.Get("timestamp") != strconv.FormatInt(start.Add(time.Minute).UnixMilli(), 10) || original.Get("name") != "Editor" || original.Get("title") != "" {
		t.Fatal("unexpected activity form")
	}
	if s := ctl(t, root, "pause"); !s.Paused || s.Pending != 1 {
		t.Fatal("pause did not retain pending report")
	}
	stopOwner(t, root, cmd)
	query := func() int {
		t.Helper()
		dsn := (&url.URL{Scheme: "file", Path: filepath.Join(root, "timereview-queue.sqlite"), RawQuery: "mode=ro"}).String()
		db, err := sql.Open("sqlite", dsn)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		var n int
		if err = db.QueryRow("SELECT count(*) FROM activity_queue").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if query() != 1 {
		t.Fatal("offline activity not durable")
	}
	ack.Store(true)
	cmd = startOwner(t, root)
	replayed := next()
	if replayed.Encode() != original.Encode() {
		t.Fatal("replayed form changed")
	}
	within(t, func() bool { return ctl(t, root, "state").Pending == 0 })
	if s := ctl(t, root, "state"); !s.Connected || s.Paused || s.Pending != 0 {
		t.Fatal("queue or pause not restored correctly")
	}
	if s := ctl(t, root, "logout"); s.Connected || s.Authenticated || s.LoginPending {
		t.Fatal("logout left an active session")
	}
	stopOwner(t, root, cmd)
	if query() != 0 {
		t.Fatal("acknowledged row survived owner shutdown")
	}
}
