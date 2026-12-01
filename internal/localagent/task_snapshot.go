package localagent

import "errors"

var (
	ErrTaskSnapshotSelector = errors.New("E_SCHEMA: specify the exact journal ID and task UUID")
	ErrTaskSnapshotMissing  = errors.New("E_LOCAL_AGENT_TASK_NOT_FOUND: no retained record for that journal and task")
	ErrTaskSnapshotStore    = errors.New("E_LOCAL_AGENT_STORE_UNAVAILABLE: the retained journal cannot be read safely")
)

// TaskSnapshot reports a checkpoint from the original journal. It is not a
// statement about the task's current execution or the workspace fence.
type TaskSnapshot struct {
	TaskID         string `json:"taskId"`
	RecordedStatus string `json:"recordedStatus"`
	EventSeq       uint64 `json:"eventSeq"`
}
