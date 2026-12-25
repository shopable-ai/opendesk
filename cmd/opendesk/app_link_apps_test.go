package main

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"opendesk/internal/linkapp"
	"opendesk/internal/macosbundle"
	"opendesk/pkg/appdata"
	"opendesk/pkg/appshell"
)

func TestLinkedAppExecutableSeparatesMacOSIdentity(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	contents := filepath.Join(root, "OpenDesk.app", "Contents")
	owner := filepath.Join(contents, "MacOS", "opendesk")
	helper := filepath.Join(contents, "Helpers", "opendesk-linked-app")
	if err := os.MkdirAll(filepath.Dir(helper), 0700); err != nil {
		t.Fatal(err)
	}
	if got, err := linkedAppExecutable(owner, "darwin", "com.example.other"); got != "" || err == nil {
		t.Fatalf("missing helper must not fall back to the main app: %q, %v", got, err)
	}
	if err := os.WriteFile(helper, nil, 0700); err != nil {
		t.Fatal(err)
	}
	if got, err := linkedAppExecutable(owner, "darwin", "com.example.other"); got != helper || err != nil {
		t.Fatalf("got %q, %v; want bundled helper %q", got, err, helper)
	}
	if got, err := linkedAppExecutable(owner, "windows", macosbundle.PromptShortcutsPackageID); got != owner || err != nil {
		t.Fatalf("Windows launcher changed: %q, %v", got, err)
	}
}

func TestLinkedPromptAppSelectsOnlyFixedManagedHelper(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	owner := filepath.Join(root, "OpenDesk.app", "Contents", "MacOS", "opendesk")
	helper := macosbundle.PromptShortcutsLinkedExecutablePath(owner)
	generic := filepath.Join(filepath.Dir(filepath.Dir(owner)), "Helpers", macosbundle.LinkedAppExecutable)
	for _, path := range []string{helper, generic} {
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{macosbundle.PromptShortcutsPackageID, "com.example.other", "", macosbundle.PromptShortcutsLinkedBundleID, macosbundle.PromptShortcutsPackageID + ".other"} {
		want := generic
		if id == macosbundle.PromptShortcutsPackageID {
			want = helper
		}
		if got, err := linkedAppExecutable(owner, "darwin", id); got != want || err != nil {
			t.Fatalf("id %q selected %q, %v; want %q", id, got, err, want)
		}
	}
	if err := os.Remove(helper); err != nil {
		t.Fatal(err)
	}
	if got, err := linkedAppExecutable(owner, "darwin", macosbundle.PromptShortcutsPackageID); err == nil || got != "" {
		t.Fatalf("missing prompt helper fell back to generic: %q, %v", got, err)
	}
	if err := os.Symlink(generic, helper); err != nil {
		t.Fatal(err)
	}
	if got, err := linkedAppExecutable(owner, "darwin", macosbundle.PromptShortcutsPackageID); err == nil || got != "" {
		t.Fatalf("symlink prompt helper was accepted: %q, %v", got, err)
	}
	if got, err := linkedAppExecutable(filepath.Join(root, "opendesk"), "darwin", macosbundle.PromptShortcutsPackageID); err == nil || got != "" {
		t.Fatalf("unbundled owner was accepted: %q, %v", got, err)
	}
}

func TestLinkedAppDemoIsolatesScriptHomeAndRuntimeData(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	owner := filepath.Join(root, "OpenDesk.app", "Contents", "MacOS", "opendesk")
	helper := macosbundle.PromptShortcutsLinkedExecutablePath(owner)
	if err := os.MkdirAll(filepath.Dir(helper), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(helper, nil, 0700); err != nil {
		t.Fatal(err)
	}
	c := &productLinkAppController{executable: owner, miniRunRoot: filepath.Join(root, "demo")}
	cmd, err := c.linkedAppProcess(filepath.Join(root, "installed-package"), macosbundle.PromptShortcutsPackageID)
	if err != nil {
		t.Fatal(err)
	}
	// exec.Cmd deduplicates inherited variables using the last value.
	env := map[string]string{}
	for _, pair := range cmd.Environ() {
		key, value, _ := strings.Cut(pair, "=")
		env[key] = value
	}
	wantHome := filepath.Join(c.miniRunRoot, "fixture-home", macosbundle.PromptShortcutsPackageID)
	if env["HOME"] != wantHome || env[appdata.RootEnvironment] != filepath.Join(c.miniRunRoot, "fixture-app-data", macosbundle.PromptShortcutsPackageID) {
		t.Fatalf("demo data isolation missing: HOME %q, data %q", env["HOME"], env[appdata.RootEnvironment])
	}
	if info, err := os.Stat(wantHome); err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		t.Fatalf("isolated HOME not prepared: %v, %v", info, err)
	}
}

func TestLinkedAppLaunchUsesDirectRuntimeAndLocalPath(t *testing.T) {
	t.Setenv("OPENDESK_APP_DATA_DIR", "product-state")
	t.Setenv("OPENDESK_APP_SCHEDULER_TOKEN", "product-token")
	t.Setenv("LINK_APP_TEST_ENV", "ordinary")
	runtimePath := filepath.Join(t.TempDir(), "OpenDesk Runtime")
	packageRoot := filepath.Join(t.TempDir(), "local app & resources")
	cmd := linkedAppCommand(runtimePath, packageRoot)
	want := []string{runtimePath, "-app", packageRoot, "-console-mode", "script"}
	if cmd.Path != runtimePath || !slices.Equal(cmd.Args, want) || cmd.Dir != filepath.Dir(runtimePath) {
		t.Fatalf("unexpected launch: %q, %q, cwd %q", cmd.Path, cmd.Args, cmd.Dir)
	}
	for _, pair := range cmd.Env {
		if strings.HasPrefix(strings.ToUpper(pair), "OPENDESK_") {
			t.Fatal("product environment reached the linked app")
		}
	}
	if !slices.Contains(cmd.Env, "LINK_APP_TEST_ENV=ordinary") {
		t.Fatal("expected the ordinary process environment to remain available")
	}
	if got := displayLinkSource("https://example.test/releases/app.zip?token=private"); got != "https://example.test/releases/app.zip" {
		t.Fatalf("unexpected source display: %q", got)
	}
}

func TestLinkedAppInstallCanOpenWhenMenuRefreshFails(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("tests the macOS linked-app launch helper")
	}
	ctx := context.Background()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	store, err := linkapp.Open(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	archivePath := filepath.Join(root, "app.zip")
	archive, err := os.Create(archivePath)
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	writer := zip.NewWriter(archive)
	for name, content := range map[string]string{
		"opendesk.app.json": "{\"schemaVersion\":1,\"id\":\"com.example.first-open\",\"name\":\"First Open\",\"version\":\"1.0.0\",\"entry\":\"main.js\",\"window\":{\"mainId\":\"main\",\"closeBehavior\":\"quit\"}}",
		"main.js":           "throw Error('the test uses a launcher fixture')",
	} {
		file, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	contents := filepath.Join(root, "OpenDesk.app", "Contents")
	launcherPath := filepath.Join(contents, "Helpers", "opendesk-linked-app")
	ownerPath := filepath.Join(contents, "MacOS", "opendesk")
	for _, path := range []string{launcherPath, ownerPath} {
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
	}
	launcher, err := os.ReadFile("/usr/bin/true")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(launcherPath, launcher, 0700); err != nil {
		t.Fatal(err)
	}
	app, err := appshell.LoadPackage(filepath.Join("..", "..", "apps", "opendesk"))
	if err != nil {
		t.Fatal(err)
	}
	// The unstarted shell refuses replacement after Confirm saves the registry.
	shell, err := appshell.New(app.Manifest, nil)
	if err != nil {
		t.Fatal(err)
	}
	controller := &productLinkAppController{ctx: ctx, store: store, shell: shell, executable: ownerPath}
	wizard := linkAppInstall{controller: controller, state: appshell.LinkAppInstallState{Stage: "source"}}
	defer wizard.discardCandidate()
	review := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "check", Source: archivePath})
	if review.Stage != "review" || review.ReviewToken == "" {
		t.Fatalf("package review failed: %+v", review)
	}
	if state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "install", Source: review.ReviewToken}); state.Stage != "review" {
		t.Fatalf("an ordinary install action bypassed review: %+v", state)
	}
	if state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "trustInstall", Source: review.ReviewToken}); state.Stage != "result" || !state.MenuPending || len(state.MenuPath) != 0 || state.Review == nil || state.LaunchRequested {
		t.Fatalf("unexpected result after menu refresh failure: %+v", state)
	}
	if state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "launch"}); !state.LaunchRequested || !state.MenuPending {
		t.Fatalf("persisted release could not launch while menu refresh was pending: %+v", state)
	}
	// A successful handoff can leave a previous version running. The same
	// result page must allow another attempt after that instance has quit.
	if err := os.Remove(launcherPath); err != nil {
		t.Fatal(err)
	}
	if state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "launch"}); state.LaunchRequested || state.Message == "" {
		t.Fatalf("reopening did not make another launch attempt: %+v", state)
	}
	if state := controller.managerState(ctx, ""); len(state.Apps) != 1 || state.Apps[0].Key != wizard.installed.Current.Key || !state.Apps[0].Pinned {
		t.Fatalf("saved release was not recoverable from the management view: %+v", state)
	}
}
