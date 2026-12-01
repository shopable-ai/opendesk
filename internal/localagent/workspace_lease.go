package localagent

import (
	"errors"
	"io"
	"os"
	"os/user"
	"path/filepath"
	"strings"
)

type workspaceLease struct {
	dirs      []*os.File
	ancestors []string
	intent    string
	marked    bool
}

func acquireWorkspaceLease(dir string, bound binding) (*workspaceLease, *ResponseError) {
	root, err := os.Open(bound.workspace)
	if err != nil {
		return nil, workspaceLeaseUnavailable()
	}
	lease := &workspaceLease{dirs: []*os.File{root}}
	keep := false
	defer func() {
		if !keep {
			lease.release(false)
		}
	}()
	info, err := root.Stat()
	if err != nil || !os.SameFile(info, bound.workspaceInfo) {
		return nil, denied()
	}
	key, acquired, err := lockWorkspaceInode(root, true)
	if err != nil {
		return nil, workspaceLeaseUnavailable()
	}
	if !acquired {
		return nil, workspaceBusy()
	}
	// A parent writer needs an exclusive lock on a directory that each child
	// writer holds shared. Sibling workspaces can still run independently.
	for path := bound.workspace; path != filepath.Dir(path); {
		path = filepath.Dir(path)
		ancestor, err := os.Open(path)
		if err != nil {
			return nil, workspaceLeaseUnavailable()
		}
		lease.dirs = append(lease.dirs, ancestor)
		ancestorKey, acquired, err := lockWorkspaceInode(ancestor, false)
		if err != nil {
			return nil, workspaceLeaseUnavailable()
		}
		if !acquired {
			return nil, workspaceBusy()
		}
		lease.ancestors = append(lease.ancestors, ancestorKey)
	}
	if dir == "" {
		// Native Hosts can have independent stores and environments. Use the
		// account's home directory so all of them see the same durable fence.
		account, err := user.Current()
		if err != nil || !filepath.IsAbs(account.HomeDir) {
			return nil, workspaceLeaseUnavailable()
		}
		dir = filepath.Join(account.HomeDir, ".opendesk-local-agent-leases.v1")
	}
	resolved, err := resolvePath(dir)
	if err != nil || within(bound.workspace, resolved) || within(resolved, bound.workspace) {
		return nil, workspaceLeaseUnavailable()
	}
	// Compare ancestors by identity too, including case-insensitive aliases.
	if containsDirectory(filepath.Dir(resolved), info) || privateDir(dir) != nil {
		return nil, workspaceLeaseUnavailable()
	}
	leaseInfo, err := os.Stat(resolved)
	if err != nil || containsDirectory(bound.workspace, leaseInfo) {
		return nil, workspaceLeaseUnavailable()
	}
	lease.intent = filepath.Join(resolved, key+".pending")
	if issue := checkWorkspaceIntents(resolved, key, lease.ancestors); issue != nil {
		return nil, issue
	}
	keep = true
	return lease, nil
}

func checkWorkspaceIntents(dir, key string, ancestors []string) *ResponseError {
	rootOrAncestor := map[string]bool{key: true}
	for _, ancestor := range ancestors {
		rootOrAncestor[ancestor] = true
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return workspaceLeaseUnavailable()
	}
	for _, entry := range entries {
		name, pending := strings.CutSuffix(entry.Name(), ".pending")
		if !pending {
			continue
		}
		if rootOrAncestor[name] {
			return workspaceOutcomeUnknown()
		}
		// The inverse test catches an unresolved child when a parent starts.
		// Legacy empty markers still fence their own inode.
		if !entry.Type().IsRegular() {
			return workspaceLeaseUnavailable()
		}
		file, err := os.Open(filepath.Join(dir, entry.Name()))
		if errors.Is(err, os.ErrNotExist) {
			continue // An independent writer finished while we read the index.
		}
		if err != nil {
			return workspaceLeaseUnavailable()
		}
		const maxRecordBytes = 64 << 10
		data, err := io.ReadAll(io.LimitReader(file, maxRecordBytes+1))
		closeErr := file.Close()
		if err != nil || closeErr != nil || len(data) > maxRecordBytes {
			return workspaceLeaseUnavailable()
		}
		for _, ancestor := range strings.Fields(string(data)) {
			if ancestor == key {
				return workspaceOutcomeUnknown()
			}
		}
	}
	return nil
}

func containsDirectory(path string, target os.FileInfo) bool {
	for {
		info, err := os.Stat(path)
		if err == nil && os.SameFile(info, target) {
			return true
		}
		parent := filepath.Dir(path)
		if path == parent {
			return false
		}
		path = parent
	}
}

func (l *workspaceLease) markIntent() error {
	dir := filepath.Dir(l.intent)
	f, err := os.CreateTemp(dir, ".intent-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, writeErr := io.WriteString(f, strings.Join(l.ancestors, "\n"))
	if err := errors.Join(writeErr, f.Sync(), f.Close()); err != nil {
		return err
	}
	// Publish the complete record atomically without overwriting an existing
	// intent. Independent leases may read the index while this one is created.
	if err := os.Link(f.Name(), l.intent); err != nil {
		return err
	}
	l.marked = true
	// A different workspace's Host may have just created the shared directory.
	return errors.Join(syncDirectory(dir), syncDirectory(filepath.Dir(dir)))
}

func (l *workspaceLease) release(clear bool) {
	if l == nil {
		return
	}
	if clear && l.marked && os.Remove(l.intent) == nil {
		_ = syncDirectory(filepath.Dir(l.intent))
	}
	// Close releases ownership. If a process died or a dispatched turn did
	// not confirm completion, the durable intent still fences other Hosts.
	for _, dir := range l.dirs {
		_ = dir.Close()
	}
	l.dirs = nil
}

func workspaceLeaseUnavailable() *ResponseError {
	return failure("WORKSPACE_LEASE_UNAVAILABLE", "The workspace execution lease is unavailable.")
}

func workspaceBusy() *ResponseError {
	return failure("WORKSPACE_BUSY", "The workspace overlaps an active Codex write session.")
}

func workspaceOutcomeUnknown() *ResponseError {
	return unknown("WORKSPACE_OUTCOME_UNKNOWN", "An overlapping Codex write turn has no confirmed terminal result.")
}
