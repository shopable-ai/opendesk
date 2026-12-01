package localagent

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestStoreKernelLease(t *testing.T) {
	const childStore = "OPENDESK_LOCAL_AGENT_LOCK_TEST_STORE"
	if dir := os.Getenv(childStore); dir != "" {
		lease, _, err := openStore(dir)
		if lease != nil {
			_ = lease.Close()
		}
		if !errors.Is(err, errStoreBusy) {
			t.Fatalf("separate process acquired the store: %v", err)
		}
		return
	}
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	lease, _, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close()
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	child := exec.Command(binary, "-test.run=^TestStoreKernelLease$")
	child.Env = append(os.Environ(), childStore+"="+dir)
	if output, err := child.CombinedOutput(); err != nil {
		t.Fatalf("lock probe: %v\n%s", err, output)
	}
}

func TestWorkspaceKernelLeaseAndCrashFence(t *testing.T) {
	const probe = "OPENDESK_LOCAL_AGENT_TEST_WORKSPACE"
	const leaseDir = "OPENDESK_LOCAL_AGENT_TEST_LEASE_DIR"
	const want = "OPENDESK_LOCAL_AGENT_TEST_LEASE_EXPECT"
	bind := func(path string) binding {
		t.Helper()
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		return binding{workspace: path, workspaceInfo: info}
	}
	if path := os.Getenv(probe); path != "" {
		lease, issue := acquireWorkspaceLease(os.Getenv(leaseDir), bind(path))
		if code := os.Getenv(want); code != "" {
			if lease != nil || issue == nil || issue.Code != code {
				t.Fatalf("child acquired workspace or got the wrong response: %v", issue)
			}
			return
		}
		if issue != nil {
			t.Fatal(issue)
		}
		if err := lease.markIntent(); err != nil {
			t.Fatal(err)
		}
		// Exit without localagent cleanup, as a Native Host crash would.
		os.Exit(0)
	}
	root, dir := t.TempDir(), filepath.Join(t.TempDir(), "leases")
	original, moved := filepath.Join(root, "original"), filepath.Join(root, "moved")
	if err := os.Mkdir(original, 0o700); err != nil {
		t.Fatal(err)
	}
	lease, issue := acquireWorkspaceLease(dir, bind(original))
	if issue != nil {
		t.Fatal(issue)
	}
	t.Cleanup(func() { lease.release(false) })
	if err := os.Rename(original, moved); err != nil {
		t.Fatal(err)
	}
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	child := func(code string) {
		t.Helper()
		cmd := exec.Command(binary, "-test.run=^TestWorkspaceKernelLeaseAndCrashFence$")
		cmd.Env = append(os.Environ(), probe+"="+moved, leaseDir+"="+dir, want+"="+code, "GORACE=atexit_sleep_ms=0")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("workspace lease probe: %v: %s", err, output)
		}
	}
	child("WORKSPACE_BUSY")
	lease.release(false)
	child("")
	child("WORKSPACE_OUTCOME_UNKNOWN")
}

func TestNestedWorkspaceLeases(t *testing.T) {
	parent := t.TempDir()
	child, sibling := filepath.Join(parent, "child"), filepath.Join(parent, "sibling")
	for _, dir := range []string{child, sibling} {
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	leaseDir := filepath.Join(t.TempDir(), "leases")
	acquire := func(path, code string) *workspaceLease {
		t.Helper()
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		lease, issue := acquireWorkspaceLease(leaseDir, binding{workspace: path, workspaceInfo: info})
		if code == "" {
			if issue != nil || lease == nil {
				t.Fatalf("acquire %s: %v", path, issue)
			}
			t.Cleanup(func() { lease.release(false) })
		} else if lease != nil || issue == nil || issue.Code != code {
			t.Fatalf("acquire %s: got %v, want %s", path, issue, code)
		}
		return lease
	}
	owner := acquire(parent, "")
	acquire(child, "WORKSPACE_BUSY")
	if err := owner.markIntent(); err != nil {
		t.Fatal(err)
	}
	owner.release(false)
	acquire(child, "WORKSPACE_OUTCOME_UNKNOWN")
	if err := os.Remove(owner.intent); err != nil {
		t.Fatal(err)
	}
	owner = acquire(child, "")
	acquire(parent, "WORKSPACE_BUSY")
	if err := owner.markIntent(); err != nil {
		t.Fatal(err)
	}
	owner.release(false)
	acquire(parent, "WORKSPACE_OUTCOME_UNKNOWN")
	acquire(sibling, "")
}
