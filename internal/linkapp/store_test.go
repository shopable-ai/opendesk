package linkapp

import (
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"opendesk/internal/processlock"
	"opendesk/pkg/appshell"
	"opendesk/pkg/nativeextension"
)

func TestCheckNativeLaunch(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	const id, version = "com.example.native", "1.0.0"
	source := filepath.Join(root, "app.zip")
	if err := os.WriteFile(source, storeTestArchive(t, id, version), 0600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	candidate, err := s.Prepare(ctx, source, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer candidate.Close()
	if err := s.Confirm(ctx, candidate); err != nil {
		t.Fatal(err)
	}
	entry := listEntries(t, s)[0]
	key := entry.Current.Key
	path, err := s.ResolveLaunch(ctx, entry)
	if err != nil {
		t.Fatal(err)
	}
	app, err := appshell.LoadPackage(path)
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := os.ReadFile(app.EntryPath)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := s.CheckNativeLaunch(ctx, key, app, loaded); got != "" || err != nil {
		t.Fatalf("ordinary package launch = %q, %v; want no approval and no error", got, err)
	}

	// Model the registry attached by package validation to exercise the store
	// checks without building or loading a platform-specific native executable.
	app.NativeExtensions = &nativeextension.Registry{}
	if got, err := s.CheckNativeLaunch(ctx, key, app, loaded); got != "" || !errors.Is(err, ErrNativeReviewRequired) {
		t.Fatalf("legacy native launch = %q, %v; want ErrNativeReviewRequired", got, err)
	}

	resource := filepath.Join(app.Root, "resource.txt")
	if err := os.WriteFile(resource, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	review, err := reviewNativePackage(ctx, app, nil)
	if err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf("%x", sha256.Sum256(loaded)); review.EntrySHA256 != want {
		t.Fatalf("entry fingerprint = %q, want %q", review.EntrySHA256, want)
	}
	entry.Current.NativePackageSHA256 = review.SHA256
	if err := s.save([]Entry{entry}); err != nil {
		t.Fatal(err)
	}
	if got, err := s.CheckNativeLaunch(ctx, key, app, loaded); got != review.SHA256 || err != nil {
		t.Fatalf("approved native launch = %q, %v; want %q", got, err, review.SHA256)
	}
	if got, err := s.CheckNativeLaunch(ctx, rand.Text(), app, loaded); got != "" || !errors.Is(err, ErrChanged) {
		t.Fatalf("launch with a different release key = %q, %v; want ErrChanged", got, err)
	}
	changed := []byte("modified")
	if got, err := s.CheckNativeLaunch(ctx, key, app, changed); got != "" || !errors.Is(err, ErrNativePackageChanged) {
		t.Fatalf("launch with different loaded entry bytes = %q, %v; want ErrNativePackageChanged", got, err)
	}
	for _, file := range []string{resource, app.EntryPath} {
		t.Run(filepath.Base(file), func(t *testing.T) {
			original, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := os.WriteFile(file, original, 0600); err != nil {
					t.Error(err)
				}
			})
			if err := os.WriteFile(file, changed, 0600); err != nil {
				t.Fatal(err)
			}
			current, err := os.ReadFile(app.EntryPath)
			if err != nil {
				t.Fatal(err)
			}
			if got, err := s.CheckNativeLaunch(ctx, key, app, current); got != "" || !errors.Is(err, ErrNativePackageChanged) {
				t.Fatalf("launch after editing %s = %q, %v; want ErrNativePackageChanged", file, got, err)
			}
		})
	}
}

func TestLinkedAppLifecycle(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	var content atomic.Value
	var requests atomic.Int64
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		_, _ = w.Write(content.Load().([]byte))
	}))
	defer server.Close()
	s, err := Open(ctx, root, server.Client())
	if err != nil {
		t.Fatal(err)
	}
	content.Store(storeTestArchive(t, "com.example.linked", "1.0.0"))
	c, err := s.Prepare(ctx, server.URL+"/app.zip", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(listEntries(t, s)) != 0 {
		t.Fatal("download published an entry before confirmation")
	}
	if _, err := os.Stat(filepath.Join(s.root, "entries.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("download wrote a registry: %v", err)
	}
	staging := c.staging
	c.Close()
	if _, err := os.Stat(staging); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("cancel did not delete staging: %v", err)
	}
	c, err = s.Prepare(ctx, server.URL+"/app.zip", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	// The URL can change after review; confirm must only publish reviewed bytes.
	content.Store(storeTestArchive(t, "com.example.linked", "1.1.0"))
	if err := s.Confirm(ctx, c); err != nil {
		t.Fatal(err)
	}
	v1 := listEntries(t, s)[0]
	if requests.Load() != 2 || v1.Current.Version != "1.0.0" {
		t.Fatalf("confirm fetched unreviewed bytes: %+v", v1)
	}
	path1, err := s.ResolveLaunch(ctx, v1)
	if err != nil {
		t.Fatal(err)
	}
	if restore, err := s.WindowRestoreEntries(ctx); err != nil || len(restore) != 0 {
		t.Fatalf("install alone selected a restore: %v, %v", restore, err)
	}
	windowSession, err := s.BeginWindowSession(ctx, v1.ID, path1, false)
	if err != nil || windowSession == nil {
		t.Fatalf("register window session: %v, %v", windowSession, err)
	}
	defer windowSession.Close(ctx)
	if err := windowSession.SetOpen(ctx, true); err != nil {
		t.Fatal(err)
	}
	if restore, err := s.WindowRestoreEntries(ctx); err != nil || !slices.Equal(restore, []Entry{v1}) {
		t.Fatalf("shown app restore = %v, %v", restore, err)
	}
	if duplicate, err := s.BeginWindowSession(ctx, v1.ID, path1, true); err != nil || duplicate != nil {
		t.Fatalf("restoration duplicated a running app: %v, %v", duplicate, err)
	}
	windowSession.Close(ctx)
	restoredWindow, err := s.BeginWindowSession(ctx, v1.ID, path1, true)
	if err != nil || restoredWindow == nil {
		t.Fatalf("restore after exit: %v, %v", restoredWindow, err)
	}
	defer restoredWindow.Close(ctx)
	if err := restoredWindow.SetOpen(ctx, false); err != nil {
		t.Fatal(err)
	}
	if restore, err := s.WindowRestoreEntries(ctx); err != nil || len(restore) != 0 {
		t.Fatalf("hidden app was selected for restore: %v, %v", restore, err)
	}
	if err := restoredWindow.SetOpen(ctx, true); err != nil {
		t.Fatal(err)
	}

	for _, invalid := range [][]byte{[]byte("bad ZIP"), storeTestArchive(t, "com.other.linked", "2.0.0")} {
		content.Store(invalid)
		if bad, err := s.Prepare(ctx, "", &v1); err == nil {
			bad.Close()
			t.Fatal("accepted an invalid update")
		}
		if got, err := s.ResolveLaunch(ctx, v1); err != nil || got != path1 {
			t.Fatalf("invalid update affected old release: %q %v", got, err)
		}
	}
	content.Store(storeTestArchive(t, "com.example.linked", "1.0.0+same"))
	if same, err := s.Prepare(ctx, "", &v1); !errors.Is(err, ErrNoUpdate) {
		if same != nil {
			same.Close()
		}
		t.Fatalf("same precedence: %v", err)
	}
	content.Store(storeTestArchive(t, "com.example.linked", "1.1.0"))
	update, err := s.Prepare(ctx, "", &v1)
	if err != nil {
		t.Fatal(err)
	}
	defer update.Close()
	saved := filepath.Join(s.root, "entries.json")
	if err := os.Rename(saved, saved+".backup"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(saved, 0700); err != nil {
		t.Fatal(err)
	}
	if err := s.Confirm(ctx, update); err == nil {
		t.Fatal("expected an invalid registry to block confirmation")
	}
	if _, err := os.Stat(update.root); err != nil {
		t.Fatalf("failed confirmation changed the staged candidate: %v", err)
	}
	if err := os.Remove(saved); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(saved+".backup", saved); err != nil {
		t.Fatal(err)
	}
	if got, err := s.ResolveLaunch(ctx, v1); err != nil || got != path1 {
		t.Fatalf("failed confirmation affected old release: %q %v", got, err)
	}
	// Retry the exact staged candidate after the registry is available again.
	if err := s.Confirm(ctx, update); err != nil {
		t.Fatal(err)
	}
	v2 := listEntries(t, s)[0]
	if restore, err := s.WindowRestoreEntries(ctx); err != nil || len(restore) != 0 {
		t.Fatalf("an unopened update was selected for restore: %v, %v", restore, err)
	}
	if v2.Previous != v1.Current || v2.Current.Version != "1.1.0" {
		t.Fatalf("bad replacement: %+v", v2)
	}
	if _, err := s.ResolveLaunch(ctx, v1); err == nil {
		t.Fatal("accepted an obsolete menu token")
	}

	server.Close()
	s, err = Open(ctx, root, server.Client())
	if err != nil {
		t.Fatal(err)
	}
	if entries := listEntries(t, s); len(entries) != 1 || entries[0] != v2 {
		t.Fatalf("lost release across reopen: %+v", entries)
	}
	if path2, err := s.ResolveLaunch(ctx, v2); err != nil || path1 == path2 {
		t.Fatalf("cannot resolve the new app offline: %q %v", path2, err)
	}
	if err := s.Rollback(ctx, v2); err != nil {
		t.Fatal(err)
	}
	restored := listEntries(t, s)[0]
	if got, err := s.ResolveLaunch(ctx, restored); err != nil || got != path1 {
		t.Fatalf("rollback did not restore exact local copy: %q %v", got, err)
	}
	business := filepath.Join(root, "business-data")
	if err := os.WriteFile(business, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.Remove(ctx, restored); err != nil {
		t.Fatal(err)
	}
	s, err = Open(ctx, root, server.Client())
	if err != nil || len(listEntries(t, s)) != 0 {
		t.Fatalf("removed app came back after reopening: %v", err)
	}
	if got, err := os.ReadFile(business); err != nil || string(got) != "keep" {
		t.Fatalf("business data affected: %q %v", got, err)
	}
	if _, err := os.Stat(path1); err != nil {
		t.Fatalf("could not retain resources for a running release: %v", err)
	}
}

func TestLocalArchiveInstallAndUpdate(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	source := filepath.Join(t.TempDir(), "Example App.ZIP")
	write := func(data []byte) {
		t.Helper()
		if err := os.WriteFile(source, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	const id = "com.example.local"
	write(storeTestArchive(t, id, "1.0.0"))
	s, err := Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	c, err := s.Prepare(ctx, source, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if preview := c.Entry(); preview.Source != source || preview.Current.FinalSource != source || preview.Current.Version != "1.0.0" || len(listEntries(t, s)) != 0 {
		t.Fatalf("invalid local preview: %+v", preview)
	}
	if err := os.Remove(source); err != nil {
		t.Fatal(err)
	}
	if err := s.Confirm(ctx, c); err != nil {
		t.Fatal(err)
	}
	s, err = Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	entries := listEntries(t, s)
	if len(entries) != 1 || entries[0] != c.Entry() {
		t.Fatalf("local entry not saved: %+v", entries)
	}
	old := entries[0]
	path, err := s.ResolveLaunch(ctx, old)
	if err != nil {
		t.Fatal(err)
	}
	write([]byte("bad ZIP"))
	if bad, err := s.Prepare(ctx, "", &old); err == nil {
		bad.Close()
		t.Fatal("accepted an invalid local update")
	}
	if got, err := s.ResolveLaunch(ctx, old); err != nil || got != path {
		t.Fatalf("invalid update affected the installed app: %q, %v", got, err)
	}
	write(storeTestArchive(t, id, "1.1.0"))
	update, err := s.Prepare(ctx, "", &old)
	if err != nil {
		t.Fatal(err)
	}
	defer update.Close()
	if err := s.Confirm(ctx, update); err != nil {
		t.Fatal(err)
	}
	if got := listEntries(t, s)[0]; got.Current.Version != "1.1.0" || got.Previous != old.Current {
		t.Fatalf("invalid local update: %+v", got)
	}
}

func TestBundledArchiveInstallVerifiesSnapshotAndRepairsSameVersion(t *testing.T) {
	ctx := context.Background()
	source := filepath.Join(t.TempDir(), "Native-Probe.zip")
	data := storeTestArchive(t, "com.example.bundled", "1.0.0")
	if err := os.WriteFile(source, data, 0600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(ctx, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if candidate, err := s.PrepareBundledInstall(ctx, source, sha256.Sum256([]byte("different archive"))); !errors.Is(err, ErrNativePackageChanged) {
		if candidate != nil {
			candidate.Close()
		}
		t.Fatalf("mismatched digest error = %v", err)
	}
	digest := sha256.Sum256(data)
	candidate, err := s.PrepareBundledInstall(ctx, source, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer candidate.Close()
	if err = s.Confirm(ctx, candidate); err != nil {
		t.Fatal(err)
	}
	if duplicate, err := s.PrepareBundledInstall(ctx, source, digest); !errors.Is(err, ErrAlreadyInstalled) {
		if duplicate != nil {
			duplicate.Close()
		}
		t.Fatalf("healthy same version error = %v", err)
	}
	if err := os.Remove(filepath.Join(s.releasePath(candidate.Entry().Current), "opendesk.app.json")); err != nil {
		t.Fatal(err)
	}
	repair, err := s.PrepareBundledInstall(ctx, source, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer repair.Close()
	if !repair.ReplacesApp() {
		t.Fatal("same-version repair should require explicit replacement")
	}
}

func TestRegistryTransactionsUseCurrentEntries(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	open := func() *Store {
		t.Helper()
		s, err := Open(ctx, root, nil)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	prepare := func(s *Store, id, version string, update *Entry) *Candidate {
		t.Helper()
		source := filepath.Join(root, id+".zip")
		if err := os.WriteFile(source, storeTestArchive(t, id, version), 0600); err != nil {
			t.Fatal(err)
		}
		candidate, err := s.Prepare(ctx, source, update)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(candidate.Close)
		return candidate
	}
	confirm := func(s *Store, candidate *Candidate) {
		t.Helper()
		if err := s.Confirm(ctx, candidate); err != nil {
			t.Fatal(err)
		}
	}
	const firstID, secondID = "com.example.first", "com.example.second"
	first, second := open(), open()
	firstAdd := prepare(first, firstID, "1.0.0", nil)
	secondAdd := prepare(second, secondID, "1.0.0", nil)
	duplicate := prepare(second, firstID, "1.0.0", nil)
	confirm(first, firstAdd)
	confirm(second, secondAdd)
	if entries := listEntries(t, open()); len(entries) != 2 || entries[0] != firstAdd.Entry() || entries[1] != secondAdd.Entry() {
		t.Errorf("confirm from another Store lost a registration: %+v", entries)
	}
	if err := second.Confirm(ctx, duplicate); !errors.Is(err, ErrChanged) || !errors.Is(err, ErrAlreadyInstalled) {
		t.Errorf("stale duplicate add: %v", err)
	}
	firstEntry := firstAdd.Entry()
	update := prepare(first, firstID, "2.0.0", &firstEntry)
	confirm(first, update)
	updatedEntry := update.Entry()
	updatedEntry.Previous = firstEntry.Current
	remover := open()
	pendingUpdate := prepare(first, firstID, "3.0.0", &updatedEntry)
	if err := remover.Remove(ctx, updatedEntry); err != nil {
		t.Fatal(err)
	}
	if err := first.Confirm(ctx, pendingUpdate); !errors.Is(err, ErrChanged) {
		t.Errorf("old update after removal: %v", err)
	}
	if err := first.Rollback(ctx, updatedEntry); !errors.Is(err, ErrChanged) {
		t.Errorf("old rollback after removal: %v", err)
	}
	if _, err := first.ResolveLaunch(ctx, updatedEntry); !errors.Is(err, ErrChanged) {
		t.Errorf("old launch after removal: %v", err)
	}
	confirm(first, prepare(first, "com.example.third", "1.0.0", nil))
	if entries := listEntries(t, open()); len(entries) != 2 || find(entries, firstID) >= 0 || find(entries, secondID) < 0 {
		t.Errorf("unrelated add restored a removed entry or lost a current entry: %+v", entries)
	}
}

func TestRegistryWaitsForOtherProcess(t *testing.T) {
	const lockPathEnv = "OPENDESK_LINKAPP_TEST_LOCK_PATH"
	if path := os.Getenv(lockPathEnv); path != "" {
		lease, acquired, err := processlock.TryAcquire(path)
		if err != nil || !acquired {
			t.Fatalf("child could not acquire the registry lock: %v", err)
		}
		defer lease.Close()
		fmt.Println("locked")
		if _, err := io.Copy(io.Discard, os.Stdin); err != nil {
			t.Fatal(err)
		}
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	root := t.TempDir()
	s, err := Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	source := filepath.Join(root, "app.zip")
	if err := os.WriteFile(source, storeTestArchive(t, "com.example.locked", "1.0.0"), 0600); err != nil {
		t.Fatal(err)
	}
	candidate, err := s.Prepare(ctx, source, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer candidate.Close()
	command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestRegistryWaitsForOtherProcess$")
	command.Env = append(os.Environ(), lockPathEnv+"="+filepath.Join(s.root, "entries.lock"))
	command.Stderr = os.Stderr
	stdin, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cancel()
		_ = command.Wait()
	}()
	if line, err := bufio.NewReader(stdout).ReadString('\n'); line != "locked\n" || err != nil {
		t.Fatalf("child did not acquire lock: %q, %v", line, err)
	}
	short, stop := context.WithTimeout(ctx, 100*time.Millisecond)
	defer stop()
	if err := s.Confirm(short, candidate); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("confirmation did not wait for the other process: %v", err)
	}
	if _, err := os.Stat(filepath.Join(s.root, "entries.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("waiting for the lock changed the registry: %v", err)
	}
	if err := stdin.Close(); err != nil {
		t.Fatal(err)
	}
	if err := s.Confirm(ctx, candidate); err != nil {
		t.Fatalf("could not retry when the other process released the lock: %v", err)
	}
	if entries := listEntries(t, s); len(entries) != 1 || entries[0] != candidate.Entry() {
		t.Fatalf("unexpected entries after retry: %+v", entries)
	}
}

func TestPinPreferencesAcrossRegistryChanges(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	open := func() *Store {
		t.Helper()
		s, err := Open(ctx, root, nil)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := open()
	confirm := func(id, version string, update *Entry) Entry {
		t.Helper()
		return confirmPinTestApp(t, s, root, id, version, update)
	}
	assertPins := func(want ...string) []Entry {
		t.Helper()
		entries, pins, err := s.ListWithPins(ctx)
		if err != nil || !slices.Equal(pins, want) {
			t.Fatalf("pins = %v, want %v: %v", pins, want, err)
		}
		if !slices.Equal(entries, listEntries(t, s)) {
			t.Fatalf("projection changed registry order or contents: %+v", entries)
		}
		return entries
	}
	const a, b, c, d, e, f, g = "com.example.a", "com.example.b", "com.example.c", "com.example.d", "com.example.e", "com.example.f", "com.example.g"
	for _, id := range []string{a, b, c, d, e} {
		confirm(id, "1.0.0", nil)
	}
	if _, err := os.Stat(filepath.Join(s.root, pinFile)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("legacy operations initialized pin preferences: %v", err)
	}
	entries := assertPins(a, b, c, d)
	if err := s.SetPinned(ctx, entries[4], true); !errors.Is(err, ErrPinnedAppsFull) {
		t.Fatalf("pinning beyond capacity: %v", err)
	}
	if err := s.SetPinned(ctx, entries[1], false); err != nil {
		t.Fatal(err)
	}
	s = open()
	assertPins(a, c, d)
	confirm(f, "1.0.0", nil)
	assertPins(a, c, d, f)

	confirm(c, "2.0.0", &entries[2])
	if err := s.SetPinned(ctx, entries[2], false); !errors.Is(err, ErrChanged) {
		t.Fatalf("pinning with an obsolete release: %v", err)
	}
	updated := assertPins(a, c, d, f)[2]
	if err := s.Rollback(ctx, updated); err != nil {
		t.Fatal(err)
	}
	assertPins(a, c, d, f)

	// The install happens while all slots are occupied. Removing a pin before
	// the next projection must not promote that install or an older unpinned app.
	confirm(g, "1.0.0", nil)
	if err := s.Remove(ctx, entries[0]); err != nil {
		t.Fatal(err)
	}
	if err := s.SetPinned(ctx, entries[0], true); !errors.Is(err, ErrChanged) {
		t.Fatalf("pinning a removed app: %v", err)
	}
	s = open()
	assertPins(c, d, f)
	if err := s.SetPinned(ctx, entries[4], true); err != nil {
		t.Fatal(err)
	}
	assertPins(c, d, f, e)

	// Reinstall the same ID without projecting the intervening removal.
	if err := s.Remove(ctx, entries[3]); err != nil {
		t.Fatal(err)
	}
	confirm(d, "1.0.0", nil)
	assertPins(c, f, e, d)
}

func TestPinPreferencesSeparateFromRegistryCommit(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	s, err := Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ListWithPins(ctx); err != nil {
		t.Fatal(err)
	}
	entry := confirmPinTestApp(t, s, root, "com.example.committed", "1.0.0", nil)
	file := filepath.Join(s.root, pinFile)
	if err := os.Rename(file, file+".backup"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(file, 0700); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ListWithPins(ctx); err == nil {
		t.Fatal("projection accepted an invalid pin file")
	}
	if _, err := Open(ctx, root, nil); err != nil {
		t.Fatalf("pin preferences blocked the registry from opening: %v", err)
	}
	if err := s.Remove(ctx, entry); err == nil {
		t.Fatal("removal proceeded without being able to checkpoint pin preferences")
	}
	if entries := listEntries(t, s); !slices.Equal(entries, []Entry{entry}) {
		t.Fatalf("pin failure changed the committed registry: %+v", entries)
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(file+".backup", file); err != nil {
		t.Fatal(err)
	}
	_, pins, err := s.ListWithPins(ctx)
	if err != nil || !slices.Equal(pins, []string{entry.ID}) {
		t.Fatalf("projection did not recover the committed installation: %v, %v", pins, err)
	}
}

func confirmPinTestApp(t *testing.T, s *Store, root, id, version string, update *Entry) Entry {
	t.Helper()
	ctx := context.Background()
	source := filepath.Join(root, id+".zip")
	if err := os.WriteFile(source, storeTestArchive(t, id, version), 0600); err != nil {
		t.Fatal(err)
	}
	candidate, err := s.Prepare(ctx, source, update)
	if err != nil {
		t.Fatal(err)
	}
	defer candidate.Close()
	if err := s.Confirm(ctx, candidate); err != nil {
		t.Fatal(err)
	}
	return candidate.Entry()
}

func TestSelectedPackageReplacesInstalledAppAtCapacity(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	s, err := Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	const id = "com.example.replacement"
	first := confirmPinTestApp(t, s, root, id, "1.0.0", nil)
	current := confirmPinTestApp(t, s, root, id, "2.0.0", &first)
	for i := 1; i < MaxEntries; i++ {
		confirmPinTestApp(t, s, root, fmt.Sprintf("com.example.capacity-%d", i), "1.0.0", nil)
	}
	_, before, err := s.ListWithPins(ctx)
	if err != nil {
		t.Fatal(err)
	}
	selected := filepath.Join(root, "replacement.zip")
	if err := os.WriteFile(selected, storeTestArchive(t, "com.example.another-app", "1.0.0"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PrepareInstall(ctx, selected); !errors.Is(err, ErrMenuFull) {
		t.Fatalf("accepted a new app at capacity: %v", err)
	}
	if err := os.WriteFile(selected, storeTestArchive(t, id, "2.0.0"), 0600); err != nil {
		t.Fatal(err)
	}
	prepare := func() *Candidate {
		t.Helper()
		candidate, err := s.PrepareInstall(ctx, selected)
		if err != nil || !candidate.ReplacesApp() || candidate.Entry().Source != selected {
			t.Fatalf("expected replacement from the selected source: %v", err)
		}
		t.Cleanup(candidate.Close)
		return candidate
	}
	replacement, stale := prepare(), prepare()
	if err := os.Remove(selected); err != nil {
		t.Fatal(err)
	}
	var oldPath string
	var lease *os.File
	if runtime.GOOS == "darwin" {
		oldPath, lease, err = s.LeaseLaunch(ctx, current)
		if err != nil {
			t.Fatal(err)
		}
		defer lease.Close()
	}
	if err := s.Confirm(ctx, replacement); err != nil {
		t.Fatal(err)
	}
	if err := s.Confirm(ctx, stale); !errors.Is(err, ErrChanged) {
		t.Fatalf("accepted a replacement reviewed against an obsolete release: %v", err)
	}
	entries, after, err := s.ListWithPins(ctx)
	if err != nil || len(entries) != MaxEntries || entries[0] != replacement.Entry() || !slices.Equal(before, after) {
		t.Fatalf("replacement changed registration count, order, history or pins: %v", err)
	}
	if lease != nil {
		if err := s.PruneReleases(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(oldPath); err != nil {
			t.Fatalf("cleanup removed a leased package: %v", err)
		}
		if err := lease.Close(); err != nil {
			t.Fatal(err)
		}
		if err := s.PruneReleases(ctx); err != nil {
			t.Fatal(err)
		}
		for _, obsolete := range []Release{first.Current, current.Current} {
			if _, err := os.Stat(s.releasePath(obsolete)); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("obsolete package still present: %v", err)
			}
		}
		if _, err := s.ResolveLaunch(ctx, replacement.Entry()); err != nil {
			t.Fatalf("cleanup removed the current package: %v", err)
		}
	}
}

func listEntries(t *testing.T, store *Store) []Entry {
	t.Helper()
	entries, err := store.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return entries
}

func storeTestArchive(t *testing.T, id, version string) []byte {
	t.Helper()
	var data bytes.Buffer
	w := zip.NewWriter(&data)
	for name, body := range map[string]string{
		"opendesk.app.json": fmt.Sprintf(`{"schemaVersion":1,"id":%q,"name":"Linked App","version":%q,"entry":"main.js","window":{"mainId":"main","closeBehavior":"quit"}}`, id, version),
		"main.js":           "throw Error('This file must not execute during add or update')",
	} {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}
