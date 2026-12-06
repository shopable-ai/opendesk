//go:build darwin

package autostart

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func isolatedEntry(t *testing.T) (*Controller, entry) {
	t.Helper()
	root := t.TempDir()
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(root, "Time & Review's app")
	profile := filepath.Join(root, "user & data", "timereview")
	runtime := filepath.Join(root, "OpenDesk test")
	for _, dir := range []string{filepath.Join(pkg, "native", "autostart"), profile} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	script, err := os.ReadFile("launch.sh")
	if err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{
		filepath.Join(pkg, "opendesk.app.json"):          []byte(`{"id":"com.opendesk.timereview.dev"}`),
		filepath.Join(pkg, "native/autostart/launch.sh"): script,
		runtime: []byte("#!/bin/sh\nprintf '%s\\n' \"$OPENDESK_APP_DATA_DIR\" \"$@\"\n"),
	}
	for path, data := range files {
		if err := os.WriteFile(path, data, 0700); err != nil {
			t.Fatal(err)
		}
	}
	c := New(Options{PackageDir: pkg, RuntimePath: runtime, ProfileDir: profile, Isolated: true})
	e, err := c.entry()
	if err != nil {
		t.Fatal(err)
	}
	return c, e
}

func TestIsolatedLoginItemRoundTrip(t *testing.T) {
	c, e := isolatedEntry(t)
	for i := 0; i < 2; i++ {
		if s := c.Status(); s != (Status{State: "disabled"}) {
			t.Fatalf("initial status %+v", s)
		}
	}
	entries, err := os.ReadDir(c.opts.ProfileDir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("read-only launch changed profile: %v %v", entries, err)
	}
	if s := c.Toggle(); s != (Status{State: "configured", Desired: true}) {
		t.Fatalf("configure %+v", s)
	}
	if New(c.opts).Status() != c.Status() {
		t.Fatal("registration did not survive restart")
	}
	info, err := os.Stat(e.path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("private plist: %v %v", info, err)
	}
	out, err := exec.Command("/usr/bin/plutil", "-convert", "json", "-o", "-", e.path).Output()
	if err != nil {
		t.Fatal(err)
	}
	var plist struct {
		Label            string
		RunAtLoad        bool
		ProgramArguments []string
	}
	if err := json.Unmarshal(out, &plist); err != nil {
		t.Fatal(err)
	}
	data := filepath.Dir(c.opts.ProfileDir)
	want := []string{"/bin/sh", filepath.Join(c.opts.PackageDir, "native/autostart/launch.sh"), c.opts.RuntimePath, c.opts.PackageDir, data}
	if plist.Label != e.label || !plist.RunAtLoad || !reflect.DeepEqual(plist.ProgramArguments, want) {
		t.Fatalf("unexpected plist %+v", plist)
	}
	// Execute the decoded plist twice against a recording executable. Exercise
	// the real script and argument boundaries, without registering a system job.
	var lastLog string
	for i := 0; i < 2; i++ {
		args := plist.ProgramArguments
		raw, err := exec.Command(args[0], args[1:]...).Output()
		if err != nil {
			t.Fatal(err)
		}
		got := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n")
		if len(got) != 9 {
			t.Fatalf("unexpected invocation %q", got)
		}
		log := got[6]
		expected := []string{data, "-app", c.opts.PackageDir, "-scheduler-db", filepath.Join(data, "scheduler.db"), "-log-dir", log, "-console-mode", "script"}
		if !reflect.DeepEqual(got, expected) || filepath.Dir(log) != data || log == lastLog {
			t.Fatalf("launch argv/root/log mismatch: %q", got)
		}
		if info, err := os.Stat(log); err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
			t.Fatalf("invalid run directory: %v %v", info, err)
		}
		lastLog = log
	}
	if err := c.OpenSettings(); err == nil {
		t.Fatal("isolated settings must not open the real Settings app")
	}
	if s := c.Toggle(); s != (Status{State: "disabled"}) {
		t.Fatalf("disable %+v", s)
	}
	if _, err := os.Stat(e.path); !os.IsNotExist(err) {
		t.Fatalf("plist remains: %v", err)
	}
	if s := New(c.opts).Status(); s != (Status{State: "disabled"}) {
		t.Fatalf("restart after disable: %+v", s)
	}
}

func TestRevocationAndDependencyFailures(t *testing.T) {
	c, e := isolatedEntry(t)
	if s := c.Toggle(); s.State != "configured" {
		t.Fatal(s)
	}
	if err := os.Remove(e.path); err != nil {
		t.Fatal(err)
	}
	restored := New(c.opts)
	if s := restored.Status(); s.State != "notEnabled" || !s.Desired {
		t.Fatal(s)
	}
	if _, err := os.Stat(e.path); !os.IsNotExist(err) {
		t.Fatal("read-only restore repaired an externally removed item")
	}
	if s := restored.Toggle(); s.State != "configured" {
		t.Fatal(s)
	}
	if err := os.WriteFile(e.path, []byte(`<plist><dict><key>Disabled</key><true/></dict></plist>`), 0600); err != nil {
		t.Fatal(err)
	}
	if s := restored.Status(); s.State != "systemDisabled" || s.Checked || !s.Desired {
		t.Fatal(s)
	}
	if s := restored.Toggle(); s != (Status{State: "disabled"}) {
		t.Fatal(s)
	}
	if s := restored.Toggle(); s.State != "configured" {
		t.Fatal(s)
	}
	if err := os.Remove(c.opts.RuntimePath); err != nil {
		t.Fatal(err)
	}
	if s := restored.Toggle(); s.State != "failed" || s.ErrorCode != "entry_unavailable" {
		t.Fatal(s)
	}
	if _, err := os.Stat(e.path); err != nil {
		t.Fatal("an unavailable runtime removed the registration", err)
	}
}

func TestIsolatedSymlinkIsNotFollowed(t *testing.T) {
	c, e := isolatedEntry(t)
	other := t.TempDir()
	if err := os.Symlink(other, filepath.Dir(e.path)); err != nil {
		t.Fatal(err)
	}
	if s := c.Toggle(); s.State != "failed" {
		t.Fatal(s)
	}
	entries, err := os.ReadDir(other)
	if err != nil || len(entries) != 0 {
		t.Fatalf("symlink target changed: %v %v", entries, err)
	}
}

func TestFailedSaveRetriesOriginalIntent(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("requires an unprivileged profile owner")
	}
	c, e := isolatedEntry(t)
	if s := c.Toggle(); s.State != "configured" {
		t.Fatal(s)
	}
	if err := os.Chmod(c.opts.ProfileDir, 0500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(c.opts.ProfileDir, 0700) })
	want := Status{State: "failed", Desired: true, ErrorCode: "settings_save_failed"}
	if s := c.Toggle(); s != want {
		t.Fatalf("disable returned %+v, want %+v", s, want)
	}
	if s := c.Status(); s != want {
		t.Fatalf("poll lost the failure: %+v", s)
	}
	if err := os.Chmod(c.opts.ProfileDir, 0700); err != nil {
		t.Fatal(err)
	}
	if s := c.Toggle(); s != (Status{State: "disabled"}) {
		t.Fatalf("retry failed to turn off: %+v", s)
	}
	if _, err := os.Stat(e.path); !os.IsNotExist(err) {
		t.Fatalf("registration remains after retry: %v", err)
	}
}

func TestDisableIncompleteSurvivesRestart(t *testing.T) {
	c, e := isolatedEntry(t)
	if s := c.Toggle(); s.State != "configured" {
		t.Fatal(s)
	}
	if err := writePrivate(e.preference, []byte("false\n")); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(e.path, []byte(`<plist><dict><key>Disabled</key><true/></dict></plist>`)); err != nil {
		t.Fatal(err)
	}
	c = New(c.opts)
	if s := c.Status(); s != (Status{State: "disableIncomplete"}) {
		t.Fatalf("residual plist masked saved preference: %+v", s)
	}
	if s := c.Toggle(); s != (Status{State: "disabled"}) {
		t.Fatalf("retry enabled a partially disabled login item: %+v", s)
	}
}
