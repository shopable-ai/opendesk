package localagent

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestServerExecutableIgnoresPathAndHomeOverrides(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		t.Skip("native Local Agent launcher is Unix-only")
	}
	workspace, state := t.TempDir(), t.TempDir()
	before, beforeErr := discoverServerExecutable(workspace, state)
	pathDir := t.TempDir()
	foreign := filepath.Join(pathDir, "codex")
	writeServerExecutableFixture(t, foreign)
	fakeHome := t.TempDir()
	writeServerExecutableFixture(t, serverExecutableSlots(fakeHome)[0])
	t.Setenv("PATH", pathDir)
	t.Setenv("HOME", fakeHome)
	got, err := discoverServerExecutable(workspace, state)
	if got != before || err != beforeErr || got == foreign || within(fakeHome, got) {
		t.Fatalf("launcher depends on PATH or HOME: %q (%v), baseline %q (%v)", got, err, before, beforeErr)
	}
	t.Logf("native discovery before and after overrides: %q (%v)", got, err)
}

func TestServerExecutableRejectsUntrustedSlots(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		t.Skip("native Local Agent launcher is Unix-only")
	}
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	install := filepath.Join(root, "install")
	vendor := serverExecutableSlots(install)[0]
	writeServerExecutableFixture(t, vendor)
	uid := os.Geteuid()
	if !trustedServerPath(vendor, uid, nil) && runtime.GOOS == "linux" {
		t.Skip("test temp directory is below a nontrusted ancestor")
	}
	workspace, state := filepath.Join(root, "workspace"), filepath.Join(root, "state")
	for _, dir := range []string{workspace, state} {
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	assertRejected := func(path, workspace, state string) {
		t.Helper()
		if got, err := selectServerExecutable([]string{path}, workspace, state, uid); got != "" || !errors.Is(err, errServerMissing) {
			t.Fatalf("selected %q (%v) for untrusted slot %q", got, err, path)
		}
	}
	if got, err := selectServerExecutable([]string{vendor}, workspace, state, uid); got != vendor || err != nil {
		t.Fatalf("trusted native vendor slot rejected: %q (%v)", got, err)
	}
	assertRejected(vendor, install, state)
	assertRejected(vendor, workspace, install)
	alias := filepath.Join(root, "install-alias")
	if err := os.Symlink(install, alias); err != nil {
		t.Fatal(err)
	}
	assertRejected(vendor, alias, state)
	assertRejected(serverExecutableSlots(alias)[0], workspace, state)
	launcher := filepath.Join(install, "launcher")
	if err := os.WriteFile(launcher, []byte("#!/usr/bin/env node\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	assertRejected(launcher, workspace, state)
	link := filepath.Join(workspace, "codex")
	if err := os.Link(vendor, link); err != nil {
		t.Fatal(err)
	}
	assertRejected(vendor, workspace, state)
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Dir(vendor), 0o775); err != nil {
		t.Fatal(err)
	}
	assertRejected(vendor, workspace, state)
}

func writeServerExecutableFixture(t *testing.T, path string) {
	t.Helper()
	data, err := os.ReadFile(serverEnvExecutable)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o755); err != nil {
		t.Fatal(err)
	}
}
