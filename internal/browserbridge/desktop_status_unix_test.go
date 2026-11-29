//go:build darwin || linux

package browserbridge

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestDesktopStatusRegistrationAndLegacyAuthentication(t *testing.T) {
	home := isolatedInstanceHome(t)
	unsetNativeInstance(t)
	ctx := context.Background()
	if got := DetectDesktopStatus(ctx); got.State != "not-configured" {
		t.Fatalf("clean home: %+v", got)
	}
	if _, err := os.Stat(filepath.Join(home, ".opendesk-browser")); !os.IsNotExist(err) {
		t.Fatalf("status changed setup state: %v", err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = Setup(testExtensionID, "chrome", "", exe); err != nil {
		t.Fatal(err)
	}
	if got := DetectDesktopStatus(ctx); got.State != "inactive" {
		t.Fatalf("registered but inactive: %+v", got)
	}
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	in, w := io.Pipe()
	host, err := NewHost(cfg, "chrome-extension://"+cfg.ExtensionID+"/", in, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- host.Run() }()
	t.Cleanup(func() {
		host.Close()
		_ = w.Close()
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Error("legacy Host did not stop")
		}
	})
	for end := time.Now().Add(time.Second); time.Now().Before(end); {
		if _, err := requireSocket(cfg.SocketPath); err == nil {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if got := DetectDesktopStatus(ctx); got.State != "unconfirmed" || got.Unconfirmed != 1 {
		t.Fatalf("socket without Chrome welcome: %+v", got)
	}
	welcome(t, host, w, true)
	got := DetectDesktopStatus(ctx)
	if got.State != "connected" || len(got.Connections) != 1 || got.Connections[0].ID != "legacy" || got.Connections[0].ExtensionVersion != "0.1.0" {
		t.Fatalf("authenticated legacy: %+v", got)
	}
	if rows, err := got.Connections[0].Workspaces(ctx); rows != nil || err != errDesktopWorkspaceUnsupported {
		t.Fatalf("Host without negotiated files support: %+v %v", rows, err)
	}
	host.Close()
	if _, err := got.Connections[0].Projects(ctx); err != errDesktopConnectionGone {
		t.Fatalf("retired legacy scope remained selectable: %v", err)
	}
	if err := os.WriteFile(filepath.Join(cfg.InstallRoot, "native-host"), []byte("old wrapper\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if got := DetectDesktopStatus(ctx); got.State != "unconfirmed" || got.Code != "E_MIGRATION_REQUIRED" {
		t.Fatalf("migration diagnostic: %+v", got)
	}
}

func TestDesktopWorkspaceStatusOlderHostDoesNotReceiveListRequest(t *testing.T) {
	cfg := connectionInstallation(t)
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: cfg.SocketPath, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	if err := os.Chmod(cfg.SocketPath, 0600); err != nil {
		t.Fatal(err)
	}
	if err := listener.SetDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	serveOldHost := func() error {
		conn, err := listener.AcceptUnix()
		if err != nil {
			return err
		}
		defer conn.Close()
		if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
			return err
		}
		reader := bufio.NewReaderSize(conn, MaxBytes+2)
		frame, err := ReadLine(reader)
		if err != nil {
			return err
		}
		auth, err := Decode(frame)
		if err != nil || String(auth, "kind") != "auth" || String(auth, "credential") != cfg.ClientCredential {
			return errors.New("incorrect local authentication")
		}
		if err := WriteLine(conn, MustEncode(map[string]any{"v": 1, "kind": "authenticated", "browserReady": true,
			"extensionId": cfg.ExtensionID, "localFilesVersion": FilesVersion})); err != nil {
			return err
		}
		if _, err := reader.ReadByte(); err != io.EOF {
			return errors.New("older Host did not receive an auth-only probe")
		}
		return nil
	}
	served := make(chan error, 2)
	go func() {
		served <- serveOldHost()
		served <- serveOldHost()
	}()
	ctx := context.Background()
	status := DetectDesktopStatus(ctx)
	if status.State != "connected" || len(status.Connections) != 1 {
		t.Fatalf("older Host should still show as connected: %+v", status)
	}
	if rows, err := status.Connections[0].Workspaces(ctx); rows != nil || err != errDesktopWorkspaceUnsupported {
		t.Fatalf("older Host should report unsupported workspaces: %+v %v", rows, err)
	}
	for range 2 {
		if err := <-served; err != nil {
			t.Fatal(err)
		}
	}
}

func TestDesktopProjectsStayOnReviewedConnectionAndGrant(t *testing.T) {
	cfg := connectionInstallation(t)
	a, _, aReader := openConnection(t, cfg)
	b, _, bReader := openConnection(t, cfg)
	go io.Copy(io.Discard, aReader)
	go io.Copy(io.Discard, bReader)
	for _, host := range []*Host{a, b} {
		host.mu.Lock()
		host.localDev = true // Negotiate the single-file capability in this fixture.
		host.mu.Unlock()
	}
	ctx := context.Background()
	status := DetectDesktopStatus(ctx)
	if status.State != "connected" || len(status.Connections) != 2 || status.Unconfirmed != 0 {
		t.Fatalf("two verified scopes: %+v", status)
	}
	scopes := make(map[string]DesktopConnection)
	for _, c := range status.Connections {
		scopes[c.ID] = c
	}
	first, second := scopes[a.cfg.ConnectionID], scopes[b.cfg.ConnectionID]
	home, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(home, "same-name.js")
	if err := os.WriteFile(path, []byte("return 1;\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for i, scope := range []DesktopConnection{first, second} {
		origin := []string{"https://first.test", "https://second.test"}[i]
		t.Setenv(ConnectionEnvironment, scope.ID)
		if _, err := ProjectAdd(path, "controller", "async-main", origin); err != nil {
			t.Fatal(err)
		}
	}
	readOne := func(c DesktopConnection) DesktopProject {
		t.Helper()
		projects, err := c.Projects(ctx)
		if err != nil || len(projects) != 1 {
			t.Fatalf("list %s: %v %#v", c.ID, err, projects)
		}
		return projects[0]
	}
	aGrant, bGrant := readOne(first), readOne(second)
	if aGrant.BindingID != bGrant.BindingID || aGrant.Name != bGrant.Name || aGrant.SiteOrigin != "https://first.test" || bGrant.SiteOrigin != "https://second.test" {
		t.Fatalf("unexpected fixture grants: %v and %v", aGrant, bGrant)
	}
	if err := first.RevokeProject(ctx, bGrant); DesktopErrorCode(err) != "E_DEV_CONFLICT" {
		t.Fatalf("revoke accepted different reviewed metadata: %v", err)
	}
	if err := first.RevokeProject(ctx, aGrant); err != nil {
		t.Fatal(err)
	}
	if rows, err := first.Projects(ctx); err != nil || len(rows) != 0 {
		t.Fatalf("revoked scope list: %v %v", rows, err)
	}
	if readOne(second) != bGrant {
		t.Fatal("same binding on another scope was changed")
	}
	t.Setenv(ConnectionEnvironment, first.ID)
	if _, err := ProjectAdd(path, "controller", "async-main", "https://first.test"); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ConnectionEnvironment, second.ID)
	a.Close() // Simulate losing the selected connection while the sheet was open.
	if err := first.RevokeProject(ctx, aGrant); err != errDesktopConnectionGone {
		t.Fatalf("stale confirmation: %v", err)
	}
	remaining := DetectDesktopStatus(ctx)
	if remaining.State != "connected" || len(remaining.Connections) != 1 || remaining.Connections[0].ID != second.ID || readOne(second) != bGrant {
		t.Fatalf("surviving scope changed or obscured: %+v", remaining)
	}
}

func TestDesktopWorkspaceStatusUsesSelectedLiveHost(t *testing.T) {
	parent := connectionInstallation(t)
	a, _, aReader := openConnection(t, parent)
	b, _, bReader := openConnection(t, parent)
	go io.Copy(io.Discard, aReader)
	go io.Copy(io.Discard, bReader)
	for _, host := range []*Host{a, b} {
		host.mu.Lock()
		host.localFiles, host.localDevMulti, host.localDevAccess = true, true, true
		host.mu.Unlock()
	}
	ctx := context.Background()
	scopes := make(map[string]DesktopConnection)
	for _, scope := range DetectDesktopStatus(ctx).Connections {
		scopes[scope.ID] = scope
	}
	first, second := scopes[a.cfg.ConnectionID], scopes[b.cfg.ConnectionID]
	check := func(scope DesktopConnection, want ...DesktopWorkspace) {
		t.Helper()
		got, err := scope.Workspaces(ctx)
		if err != nil || got == nil || !slices.Equal(got, want) {
			t.Fatalf("workspace list on %s: got %+v, want %+v, err %v", scope.ID, got, want, err)
		}
	}
	check(first)
	check(second)

	home, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	aDir := filepath.Join(home, "A", "same-name")
	bDir := filepath.Join(home, "B", "same-name")
	for _, path := range []string{aDir, bDir} {
		if err := os.MkdirAll(path, 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv(ConnectionEnvironment, second.ID)
	grant, err := WorkspaceAdd(bDir, "read-only")
	if err != nil {
		t.Fatal(err)
	}
	firstOwner, _ := r17Attach(t, a.cfg, aDir, "read-write")
	writable := DesktopWorkspace{DisplayName: "same-name", Access: "read-write", Temporary: true, SessionActive: true}
	readonly := DesktopWorkspace{DisplayName: "same-name", Access: "read-only"}
	check(first, writable)
	check(second, readonly)
	r17Attach(t, b.cfg, bDir, "read-write") // Reuses the existing read-only grant.
	readonly.SessionActive = true
	check(second, readonly)

	probe := r17Local(t, a.cfg)
	probe.send(t, map[string]any{"v": 1, "kind": desktopWorkspacesList})
	fields := probe.next(t)
	var published []Fields
	if err := json.Unmarshal(fields["workspaces"], &published); err != nil || len(published) != 1 || len(published[0]) != 4 ||
		String(published[0], "displayName") != "same-name" || String(published[0], "access") != "read-write" ||
		!Bool(published[0], "temporary") || !Bool(published[0], "sessionActive") {
		t.Fatalf("unexpected desktop wire projection: %s", fields["workspaces"])
	}

	if err := os.Rename(aDir, aDir+"-original"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(aDir, 0700); err != nil {
		t.Fatal(err)
	}
	if rows, err := first.Workspaces(ctx); rows != nil || err != errDesktopWorkspaceUnavailable {
		t.Fatalf("replaced root was reported as confirmed: %+v %v", rows, err)
	}
	check(second, readonly)
	if err := os.Remove(aDir); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(aDir+"-original", aDir); err != nil {
		t.Fatal(err)
	}
	check(first, writable)
	if err := firstOwner.conn.Close(); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(time.Second); time.Now().Before(end); {
		a.mu.Lock()
		active := len(a.leases)
		a.mu.Unlock()
		if active == 0 {
			break
		}
		time.Sleep(time.Millisecond)
	}
	check(first)
	check(second, readonly)
	a.Close()
	if rows, err := first.Workspaces(ctx); rows != nil || err != errDesktopConnectionGone {
		t.Fatalf("disconnected scope fell back to another Host: %+v %v", rows, err)
	}
	check(second, readonly)
	if _, err := WorkspaceRevoke(grant["workspaceId"].(string)); err != nil {
		t.Fatal(err)
	}
	check(second)
}

func TestDesktopOfflineProjectsRevokeSavedGrant(t *testing.T) {
	unsetNativeInstance(t)
	_, path := projectFixture(t)
	ctx := context.Background()
	if _, err := ProjectAdd(path, "controller", "async-main", "https://example.test"); err != nil {
		t.Fatal(err)
	}
	rows, revoke, err := ReviewDesktopOfflineProjects(ctx)
	if err != nil || len(rows) != 1 {
		t.Fatalf("offline review: %d %v", len(rows), err)
	}
	if err := revoke(ctx, rows[0]); err != nil {
		t.Fatal(err)
	}
	if rows, _, err := ReviewDesktopOfflineProjects(ctx); err != nil || len(rows) != 0 {
		t.Fatalf("offline review did not remove the reviewed grant: %d %v", len(rows), err)
	}
}
