//go:build darwin || linux

package localagent

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
	"opendesk/internal/processlock"
)

func snapshotTestJournal(t *testing.T) (string, string, *journal) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("OPENDESK_NATIVE_INSTANCE", "snapshot-test")
	id := strings.Repeat("a", 64)
	dir := filepath.Join(home, ".opendesk-browser", "native-agent-instances", "snapshot-test", "local-agent.v1", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	state := &journal{Version: 1,
		Requests: map[string]*receipt{testRequest: {Scope: "scope", Pending: true}},
		Tasks: map[string]*taskRecord{testTask: {
			Scope: "scope", RequestID: testRequest, Title: "private title", Mode: "full",
			Result: Result{TaskID: testTask, Status: "running", EventSeq: 7, Output: "private output"},
		}},
		Threads: map[string]*threadRecord{"thread": {Scope: "scope", BusyTask: testTask}},
	}
	if err := writeJournal(dir, state); err != nil {
		t.Fatal(err)
	}
	return id, dir, state
}

func TestTaskSnapshotReadsWithoutRecoveryOrLease(t *testing.T) {
	id, dir, state := snapshotTestJournal(t)
	lock, ok, err := processlock.TryAcquire(filepath.Join(dir, "manager.lock"))
	if err != nil || !ok {
		t.Fatalf("acquire fixture lease: %v", err)
	}
	defer lock.Close()
	workspace, leaseDir := t.TempDir(), filepath.Join(t.TempDir(), "leases")
	info, err := os.Stat(workspace)
	if err != nil {
		t.Fatal(err)
	}
	bound := binding{workspace: workspace, workspaceInfo: info}
	lease, issue := acquireWorkspaceLease(leaseDir, bound)
	if issue != nil {
		t.Fatal(issue)
	}
	defer lease.release(false)
	if err := lease.markIntent(); err != nil {
		t.Fatal(err)
	}
	lease.release(false)
	for _, status := range []string{"starting", "running", "unknown", "completed", "failed", "interrupted"} {
		state.Tasks[testTask].Result.Status = status
		if err := writeJournal(dir, state); err != nil {
			t.Fatal(err)
		}
		file := filepath.Join(dir, "journal.json")
		before, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		snapshot, err := ReadTaskSnapshot(id, testTask)
		if want := (TaskSnapshot{TaskID: testTask, RecordedStatus: status, EventSeq: 7}); err != nil || snapshot != want {
			t.Fatalf("snapshot = %+v, %v; want %+v", snapshot, err, want)
		}
		after, err := os.ReadFile(file)
		if err != nil || !bytes.Equal(before, after) {
			t.Fatalf("journal changed during lookup: %v", err)
		}
	}
	if next, issue := acquireWorkspaceLease(leaseDir, bound); issue == nil || issue.Code != "WORKSPACE_OUTCOME_UNKNOWN" {
		next.release(false)
		t.Fatalf("lookup disturbed the durable workspace fence: %v", issue)
	}
	if _, ok, err := processlock.TryAcquire(filepath.Join(dir, "manager.lock")); err != nil || ok {
		t.Fatalf("lookup disturbed the held lease: acquired=%t err=%v", ok, err)
	}
}

func TestTaskSnapshotRequiresExactScopeAndTask(t *testing.T) {
	id, dir, state := snapshotTestJournal(t)
	for _, tc := range []struct {
		journalID, taskID string
		want              error
	}{
		{"../" + id, testTask, ErrTaskSnapshotSelector},
		{id, "../" + testTask, ErrTaskSnapshotSelector},
		{strings.Repeat("b", 64), testTask, ErrTaskSnapshotMissing},
		{id, testConversation, ErrTaskSnapshotMissing},
	} {
		if _, err := ReadTaskSnapshot(tc.journalID, tc.taskID); !errors.Is(err, tc.want) {
			t.Fatalf("lookup error = %v; want %v", err, tc.want)
		}
	}
	t.Setenv("OPENDESK_NATIVE_INSTANCE", "other-instance")
	if _, err := ReadTaskSnapshot(id, testTask); !errors.Is(err, ErrTaskSnapshotMissing) {
		t.Fatalf("lookup fell back across instances: %v", err)
	}
	t.Setenv("OPENDESK_NATIVE_INSTANCE", "snapshot-test")
	state.Requests[testRequest].Scope = "other-scope"
	if err := writeJournal(dir, state); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadTaskSnapshot(id, testTask); !errors.Is(err, ErrTaskSnapshotStore) {
		t.Fatalf("lookup accepted mismatched receipt scope: %v", err)
	}
}

func TestTaskSnapshotRejectsUnsafeJournals(t *testing.T) {
	for _, kind := range []string{"directory-symlink", "directory-permissions", "file-symlink", "file-fifo", "file-permissions", "oversized", "corrupt"} {
		t.Run(kind, func(t *testing.T) {
			id, dir, _ := snapshotTestJournal(t)
			file := filepath.Join(dir, "journal.json")
			var err error
			switch kind {
			case "directory-symlink":
				moved := dir + "-moved"
				if err := os.Rename(dir, moved); err != nil {
					t.Fatal(err)
				}
				err = os.Symlink(moved, dir)
			case "directory-permissions":
				err = os.Chmod(dir, 0o755)
			case "file-symlink", "file-fifo":
				moved := file + "-moved"
				if err := os.Rename(file, moved); err != nil {
					t.Fatal(err)
				}
				if kind == "file-symlink" {
					err = os.Symlink(moved, file)
				} else {
					err = unix.Mkfifo(file, 0o600)
				}
			case "file-permissions":
				err = os.Chmod(file, 0o644)
			case "oversized":
				err = os.Truncate(file, maxStoreBytes+1)
			case "corrupt":
				err = os.WriteFile(file, []byte("secret invalid JSON"), 0o600)
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, err := ReadTaskSnapshot(id, testTask); !errors.Is(err, ErrTaskSnapshotStore) {
				t.Fatalf("lookup error = %v", err)
			}
		})
	}
}
