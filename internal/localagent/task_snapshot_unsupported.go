//go:build !darwin && !linux

package localagent

func ReadTaskSnapshot(_, _ string) (TaskSnapshot, error) {
	return TaskSnapshot{}, ErrTaskSnapshotStore
}
