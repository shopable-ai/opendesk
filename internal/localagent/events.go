package localagent

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxFinalBytes = 4096

type agentItem struct {
	Type     string
	Phase    string
	Text     string
	Status   string
	ExitCode *int
	Changes  []struct{ Path string }
}

func (r *run) consume(turnCtx context.Context, threadID, turnID string, notes <-chan notification) (string, string, *ResponseError) {
	var final string
	for {
		select {
		case <-turnCtx.Done():
			return "unknown", "", turnWaitFailure(turnCtx.Err())
		case note, ok := <-notes:
			// Closing the process can make both select cases ready at the deadline.
			if err := turnCtx.Err(); err != nil {
				return "unknown", "", turnWaitFailure(err)
			}
			if !ok {
				return "unknown", "", unknown("AGENT_UNAVAILABLE", "Codex disconnected before completing the turn.")
			}
			if !r.authorized() {
				return "unknown", "", revoked()
			}
			if note.method == "approvalDenied" {
				r.recordProgress(turnCtx, "An interactive Codex request was denied.", "", "", nil)
				continue
			}
			var payload struct {
				ThreadID string
				TurnID   string
				Turn     turnReceipt
				Item     agentItem
			}
			if json.Unmarshal(note.params, &payload) != nil || payload.ThreadID != threadID {
				continue
			}
			switch note.method {
			case "turn/completed":
				if payload.Turn.ID != turnID {
					continue
				}
				if err := turnCtx.Err(); err != nil {
					return "unknown", "", turnWaitFailure(err)
				}
				if !terminal(payload.Turn.Status) {
					return "unknown", "", invalidAgentReceipt()
				}
				return payload.Turn.Status, r.finalOutput(payload.Turn, final), nil
			case "item/completed":
				if payload.TurnID != turnID {
					continue
				}
				item := payload.Item
				switch item.Type {
				case "agentMessage":
					if r.retainsFinalOutput() && item.Phase == "final_answer" {
						final = boundText(item.Text, maxFinalBytes)
					}
				case "commandExecution":
					switch item.Status {
					case "completed", "failed", "declined":
						r.recordProgress(turnCtx, "Codex command finished.", "", item.Status, item.ExitCode)
					}
				case "fileChange":
					if item.Status != "completed" {
						continue
					}
					seen := make(map[string]bool)
					for _, change := range item.Changes {
						if len(seen) == 8 {
							break
						}
						path := relativeChange(r.binding.workspace, change.Path)
						if path != "" && !seen[path] {
							seen[path] = true
							r.recordProgress(turnCtx, "Codex changed a workspace file.", path, "", nil)
						}
					}
				}
			}
		}
	}
}

func turnWaitFailure(err error) *ResponseError {
	if err == context.DeadlineExceeded {
		return unknown("AGENT_TIMEOUT", "Codex did not confirm a terminal turn result before the deadline.")
	}
	return unknown("OUTCOME_UNKNOWN", "The Codex session stopped before completion.")
}

func (r *run) retainsFinalOutput() bool {
	return r.binding.mode == "full" || (r.binding.mode == "none" && r.request.Action == "create")
}

func (r *run) finalOutput(turn turnReceipt, final string) string {
	if !r.retainsFinalOutput() || turn.Status != "completed" {
		return ""
	}
	for i := len(turn.Items) - 1; i >= 0; i-- {
		var item agentItem
		if json.Unmarshal(turn.Items[i], &item) == nil && item.Type == "agentMessage" && (item.Phase == "final_answer" || item.Phase == "" && i == len(turn.Items)-1 && final == "") {
			return boundText(item.Text, maxFinalBytes)
		}
	}
	return final
}

func boundText(text string, maxBytes int) string {
	text = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, text)
	if len(text) <= maxBytes {
		return text
	}
	for !utf8.RuneStart(text[maxBytes]) {
		maxBytes--
	}
	return text[:maxBytes]
}

func (r *run) recordProgress(turnCtx context.Context, summary, path, commandStatus string, exitCode *int) {
	if r.binding.mode == "none" {
		return
	}
	m := r.manager
	m.mu.Lock()
	defer m.mu.Unlock()
	if turnCtx.Err() != nil {
		return
	}
	task := m.state.Tasks[r.request.TaskID]
	task.appendEvent("running", summary, path, exitCode)
	task.Result.Events[len(task.Result.Events)-1].CommandStatus = commandStatus
	if m.save() {
		r.queueLocked(task, nil)
	}
}

func (t *taskRecord) appendEvent(status, summary, path string, exitCode *int) {
	result := &t.Result
	result.Status = status
	result.EventSeq++
	if t.Mode == "none" {
		return
	}
	result.Summary = summary
	if len(result.Events) == maxEvents {
		result.Events = append(result.Events[:0], result.Events[1:]...)
	}
	result.Events = append(result.Events, Event{EventSeq: result.EventSeq, Status: status, Summary: summary, Path: path, ExitCode: exitCode})
}

func (t *taskRecord) reference() *Result {
	result := t.Result
	result.Summary, result.Output, result.Events = "", "", nil
	return &result
}

func (t *taskRecord) view(mode string) *Result {
	mode = minMode(mode, t.Mode)
	result := t.Result
	result.ObservedCommandExitCodes = nil
	if mode != "none" && terminal(result.Status) && result.ThreadID != "" && result.TurnID != "" && !t.RepairUsed {
		result.RepairReceipt = t.repairReceipt
	}
	if mode != "full" {
		result.Output = ""
	}
	if mode == "none" {
		result.Summary, result.Events = "", nil
	} else {
		if terminal(result.Status) {
			for i := len(result.Events) - 1; i >= 0 && len(result.ObservedCommandExitCodes) < maxObservedCommandExits; i-- {
				if code := result.Events[i].ExitCode; code != nil && *code >= -255 && *code <= 255 {
					result.ObservedCommandExitCodes = append(result.ObservedCommandExitCodes, *code)
				}
			}
			slices.Reverse(result.ObservedCommandExitCodes)
		}
		result.Events = append([]Event(nil), result.Events...)
		for i := range result.Events {
			if result.Events[i].ExitCode != nil {
				code := *result.Events[i].ExitCode
				result.Events[i].ExitCode = &code
			}
		}
	}
	return &result
}

func (r *run) queueLocked(task *taskRecord, issue *ResponseError) {
	if r.manager.outbox == nil {
		return
	}
	result := task.view(r.binding.mode)
	if len(result.Events) > 0 {
		result.Events = result.Events[len(result.Events)-1:]
	}
	revoked := issue != nil && issue.Code == "AUTHORIZATION_REVOKED"
	if revoked {
		result = &Result{TaskID: result.TaskID, Status: result.Status, EventSeq: result.EventSeq}
	}
	event := response(r.request.RequestID, result, nil)
	event.Kind = eventKind
	select {
	case r.manager.outbox <- delivery{run: r, response: event, revoked: revoked}:
	default: // Status reads recover the durable progress if the receiver falls behind.
	}
}

func within(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// resolvePath resolves symlinks in existing ancestors, including for deleted files.
func resolvePath(path string) (string, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if !errors.Is(err, os.ErrNotExist) {
		return resolved, err
	}
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		return "", errors.New("path cannot be resolved safely")
	}
	parent := filepath.Dir(path)
	if parent == path {
		return "", err
	}
	resolved, err = resolvePath(parent)
	if err != nil {
		return "", err
	}
	return filepath.Join(resolved, filepath.Base(path)), nil
}

func relativeChange(workspace, path string) string {
	if path == "" || len(path) > 4096 || strings.ContainsFunc(path, unicode.IsControl) {
		return ""
	}
	if !filepath.IsAbs(path) {
		if filepath.VolumeName(path) != "" || strings.Contains(path, ":") {
			return ""
		}
		path = filepath.Join(workspace, path)
	}
	if !within(workspace, path) {
		return ""
	}
	target, err := resolvePath(path)
	if err != nil || !within(workspace, target) {
		return ""
	}
	rel, err := filepath.Rel(workspace, path)
	if err != nil || rel == "." || len(rel) > 256 {
		return ""
	}
	rel = filepath.ToSlash(rel)
	encoded, _ := json.Marshal(rel)
	if strings.ContainsAny(rel, "\\:") || len(encoded) > 512 {
		return ""
	}
	return rel
}

func (r *run) stateDir() (string, error) {
	root := filepath.Join(r.manager.dir, "codex")
	if err := privateDir(root); err != nil {
		return "", err
	}
	path := filepath.Join(root, r.binding.stateKey)
	if err := privateDir(path); err != nil {
		return "", err
	}
	return path, nil
}
