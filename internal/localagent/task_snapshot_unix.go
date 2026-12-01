//go:build darwin || linux

package localagent

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"

	"golang.org/x/sys/unix"
)

var (
	journalIDPattern       = regexp.MustCompile(`^[0-9a-f]{64}$`)
	journalInstancePattern = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)
)

// ReadTaskSnapshot opens the exact retained journal without entering Manager
// recovery or taking a lease. A concurrent atomic checkpoint can leave this
// reader with the previous snapshot, which is still a valid recorded state.
func ReadTaskSnapshot(journalID, taskID string) (TaskSnapshot, error) {
	if !journalIDPattern.MatchString(journalID) || !canonicalUUID.MatchString(taskID) {
		return TaskSnapshot{}, ErrTaskSnapshotSelector
	}
	parts := []string{".opendesk-browser", "native-agent-r1"}
	if instance, set := os.LookupEnv("OPENDESK_NATIVE_INSTANCE"); set {
		if !journalInstancePattern.MatchString(instance) {
			return TaskSnapshot{}, errors.New("E_INSTALL_INSTANCE")
		}
		parts = []string{".opendesk-browser", "native-agent-instances", instance}
	}
	parts = append(parts, "local-agent.v1", journalID)
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	const dirFlags = unix.O_RDONLY | unix.O_DIRECTORY | unix.O_NOFOLLOW | unix.O_CLOEXEC
	fd, err := unix.Open(home, dirFlags, 0)
	if err != nil {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	defer func() { _ = unix.Close(fd) }()
	var info unix.Stat_t
	uid := uint32(os.Getuid())
	if unix.Fstat(fd, &info) != nil || info.Uid != uid || info.Mode&0o022 != 0 {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	for _, part := range parts {
		next, err := unix.Openat(fd, part, dirFlags, 0)
		if err != nil {
			return TaskSnapshot{}, snapshotOpenError(err)
		}
		_ = unix.Close(fd)
		fd = next
		if unix.Fstat(fd, &info) != nil || info.Uid != uid || info.Mode&0o077 != 0 {
			return TaskSnapshot{}, ErrTaskSnapshotStore
		}
	}
	const name = "journal.json"
	if err := unix.Fstatat(fd, name, &info, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return TaskSnapshot{}, snapshotOpenError(err)
	}
	if !privateSnapshotFile(info, uid) {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	journalFD, err := unix.Openat(fd, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		return TaskSnapshot{}, snapshotOpenError(err)
	}
	file := os.NewFile(uintptr(journalFD), name)
	defer file.Close()
	if unix.Fstat(journalFD, &info) != nil || !privateSnapshotFile(info, uid) {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	state, err := decodeJournal(file)
	if err != nil {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	task := state.Tasks[taskID]
	if task == nil {
		return TaskSnapshot{}, ErrTaskSnapshotMissing
	}
	result := task.Result
	if result.TaskID != taskID || task.Scope == "" || state.Requests[task.RequestID].Scope != task.Scope ||
		(!terminal(result.Status) && result.Status != "starting" && result.Status != "running" && result.Status != "unknown") {
		return TaskSnapshot{}, ErrTaskSnapshotStore
	}
	return TaskSnapshot{TaskID: taskID, RecordedStatus: result.Status, EventSeq: result.EventSeq}, nil
}

func privateSnapshotFile(info unix.Stat_t, uid uint32) bool {
	return info.Uid == uid && info.Mode&unix.S_IFMT == unix.S_IFREG && info.Mode&0o077 == 0 && info.Size <= maxStoreBytes
}

func snapshotOpenError(err error) error {
	if errors.Is(err, os.ErrNotExist) {
		return ErrTaskSnapshotMissing
	}
	return ErrTaskSnapshotStore
}
