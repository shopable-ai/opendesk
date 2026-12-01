package localagent

import (
	"context"
	"encoding/json"
	"time"
)

const turnTimeout = 10 * time.Minute

type turnReceipt struct {
	ID     string
	Status string
	Items  []json.RawMessage
}

type notification struct {
	method string
	params json.RawMessage
}

func (r *run) execute() {
	r.executeWithTurnTimeout(turnTimeout)
}

func (r *run) executeWithTurnTimeout(timeout time.Duration) {
	defer r.manager.workers.Done()
	defer r.cancel()
	defer r.signalReady()
	issues := make(chan *ResponseError, 1)
	watchDone := make(chan struct{})
	go r.watch(issues, watchDone)
	defer func() { r.cancel(); <-watchDone }()

	if !r.authorized() {
		r.finish("unknown", "", revoked(), false)
		return
	}
	stateDir, err := r.stateDir()
	if err != nil {
		r.finish("failed", "", failure("STORE_UNAVAILABLE", "The private Codex state directory is unavailable."), false)
		return
	}
	// Startup shares the lifetime context because the transport may bind its process to it.
	timer := time.AfterFunc(callTimeout, func() {
		r.stop(issues, unknown("AGENT_TIMEOUT", "Codex startup timed out."))
	})
	agent, err := r.manager.start(r.ctx, r.binding.workspace, stateDir)
	timer.Stop()
	if err != nil {
		issue := agentFailure(err)
		issue.Outcome = "" // No semantic request has been dispatched.
		issue = r.stopReason(issues, issue)
		r.finish(runFailureStatus(issue), "", issue, false)
		return
	}
	notes := make(chan notification, 32)
	pumpDone := make(chan struct{})
	go r.pump(agent, notes, issues, pumpDone)
	threadTouched, status, output, issue := r.runTurn(agent, notes, issues, timeout)
	// A terminal receipt validated before expiry wins over the deadline callback.
	if cause := r.stopReason(issues, nil); cause != nil && !(r.turnConfirmed && cause.Code == "AGENT_TIMEOUT") {
		status, output, issue = "unknown", "", cause
	}
	r.cancel()
	agent.Close()
	<-pumpDone
	if !r.authorized() {
		status, output, issue = "unknown", "", revoked()
	}
	r.finish(status, output, issue, threadTouched)
}

func (r *run) watch(issues chan<- *ResponseError, done chan<- struct{}) {
	defer close(done)
	ticker := time.NewTicker(revocationInterval)
	defer ticker.Stop()
	for {
		select {
		case <-r.ctx.Done():
			return
		case <-ticker.C:
			if !r.authorized() {
				r.stop(issues, revoked())
				return
			}
		}
	}
}

func (r *run) stop(issues chan<- *ResponseError, issue *ResponseError) {
	select {
	case issues <- issue:
	default:
	}
	r.cancel()
}

func (r *run) stopReason(issues <-chan *ResponseError, fallback *ResponseError) *ResponseError {
	if !r.authorized() {
		return revoked()
	}
	select {
	case issue := <-issues:
		return issue
	default:
	}
	if r.ctx.Err() != nil {
		return unknown("OUTCOME_UNKNOWN", "The Codex run ended before a terminal result was confirmed.")
	}
	return fallback
}

func revoked() *ResponseError {
	return unknown("AUTHORIZATION_REVOKED", "Authorization changed while the local agent request was active.")
}

func (r *run) pump(agent Agent, notes chan<- notification, issues chan<- *ResponseError, done chan<- struct{}) {
	defer close(done)
	defer close(notes)
	stream := agent.Messages()
	for {
		var msg Message
		var ok bool
		select {
		case <-r.ctx.Done():
			return
		case msg, ok = <-stream:
		case <-agent.Done():
			// Preserve buffered terminal notifications when the process exits right after completion.
			select {
			case msg, ok = <-stream:
			default:
				return
			}
		}
		if !ok {
			return
		}
		note := notification{method: msg.Method, params: msg.Params}
		if len(msg.ID) != 0 && string(msg.ID) != "null" {
			if !r.authorized() {
				r.stop(issues, revoked())
				return
			}
			var answer any
			switch msg.Method {
			case "item/commandExecution/requestApproval", "item/fileChange/requestApproval":
				answer = map[string]string{"decision": "cancel"}
			case "item/permissions/requestApproval":
				answer = map[string]any{"permissions": map[string]any{}, "scope": "turn"}
			case "item/tool/requestUserInput":
				answer = map[string]any{"answers": map[string]any{}}
			default:
				// Close the session on an unsupported request, including dynamic tools.
				r.stop(issues, unknown("AGENT_REQUEST_DENIED", "Codex sent an unsupported request and the session was stopped."))
				return
			}
			if err := agent.Answer(msg.ID, answer); err != nil {
				r.stop(issues, unknown("AGENT_REQUEST_DENIED", "The denial could not be confirmed and the session was stopped."))
				return
			}
			note = notification{method: "approvalDenied"}
		} else {
			switch msg.Method {
			case "item/completed", "turn/completed":
			default:
				continue
			}
		}
		if len(note.params) > 1<<20 {
			if note.method != "turn/completed" {
				continue
			}
			r.stop(issues, invalidAgentReceipt())
			return
		}
		select {
		case notes <- note:
		case <-r.ctx.Done():
			return
		default:
			r.stop(issues, unknown("AGENT_EVENT_OVERFLOW", "Codex progress exceeded the local queue capacity."))
			return
		}
	}
}

func (r *run) call(agent Agent, method string, params any, result any) *ResponseError {
	if !r.authorized() {
		return revoked()
	}
	if r.ctx.Err() != nil {
		return unknown("OUTCOME_UNKNOWN", "The Codex session ended before the operation was confirmed.")
	}
	if method == "turn/start" {
		if err := r.workspaceLease.markIntent(); err != nil {
			return workspaceLeaseUnavailable()
		}
		if !r.authorized() {
			return revoked()
		}
	}
	switch method {
	case "thread/start", "thread/resume", "thread/fork", "thread/name/set", "turn/start":
		if r.manager.proveSource != nil {
			if !r.manager.proveSource(r.ctx, r.request) {
				return sourceChanged()
			}
			if !r.authorized() {
				return revoked()
			}
		}
	}
	if r.ctx.Err() != nil {
		return unknown("OUTCOME_UNKNOWN", "The Codex session ended before the operation was confirmed.")
	}
	if method == "turn/start" {
		r.turnDispatched = true
	}
	ctx, cancel := context.WithTimeout(r.ctx, callTimeout)
	defer cancel()
	raw, err := agent.Call(ctx, method, params)
	if err != nil {
		return agentFailure(err)
	}
	if !r.authorized() {
		return revoked()
	}
	if json.Unmarshal(raw, result) != nil {
		return invalidAgentReceipt()
	}
	return nil
}

func textInput(prompt string) []map[string]any {
	return []map[string]any{{"type": "text", "text": prompt, "text_elements": []any{}}}
}

func (r *run) runTurn(agent Agent, notes <-chan notification, issues chan<- *ResponseError, timeout time.Duration) (bool, string, string, *ResponseError) {
	req := r.request
	method := "thread/start"
	params := map[string]any{}
	switch req.Action {
	case "continue":
		method, params["threadId"] = "thread/resume", req.ThreadID
	case "fork":
		method, params["threadId"] = "thread/fork", req.ThreadID
		params["lastTurnId"] = req.ExpectedTurnID
	}
	var thread struct {
		Thread struct {
			ID    string
			Turns []turnReceipt
		}
	}
	if issue := r.call(agent, method, params, &thread); issue != nil {
		return req.Action == "continue" && issue.Outcome == "unknown", runFailureStatus(issue), "", issue
	}
	threadID := thread.Thread.ID
	if !providerID.MatchString(threadID) || (req.Action == "continue") != (threadID == req.ThreadID) {
		return req.Action == "continue", "unknown", "", invalidAgentReceipt()
	}
	lastTurn := req.ExpectedTurnID
	if req.Action == "continue" {
		var history struct{ Data []turnReceipt }
		if issue := r.call(agent, "thread/turns/list", map[string]any{"threadId": threadID}, &history); issue != nil {
			return false, runFailureStatus(issue), "", issue
		}
		if len(history.Data) != 1 || history.Data[0].ID != lastTurn || !terminal(history.Data[0].Status) {
			return false, "failed", "", failure("STALE_TURN", "Codex did not confirm the expected terminal turn as the latest turn.")
		}
	} else if turns := thread.Thread.Turns; len(turns) > 0 && req.ThreadID != "" {
		last := turns[len(turns)-1]
		if !providerID.MatchString(last.ID) || !terminal(last.Status) {
			return false, "unknown", "", invalidAgentReceipt()
		}
		lastTurn = last.ID
	}
	if issue := r.bindThread(threadID, lastTurn); issue != nil {
		return false, runFailureStatus(issue), "", issue
	}
	if req.Title != "" {
		var named map[string]json.RawMessage
		if issue := r.call(agent, "thread/name/set", map[string]any{"threadId": threadID, "name": req.Title}, &named); issue != nil {
			return false, runFailureStatus(issue), "", issue
		}
		if named == nil {
			return false, "unknown", "", invalidAgentReceipt()
		}
	}
	if req.Action == "fork" && req.Prompt == "" {
		return false, "completed", "", nil
	}
	var started struct{ Turn turnReceipt }
	if issue := r.call(agent, "turn/start", map[string]any{"threadId": threadID, "input": textInput(req.Prompt)}, &started); issue != nil {
		return r.turnDispatched, runFailureStatus(issue), "", issue
	}
	turnID := started.Turn.ID
	if !providerID.MatchString(turnID) || turnID == lastTurn || (!terminal(started.Turn.Status) && started.Turn.Status != "inProgress") {
		return true, "unknown", "", invalidAgentReceipt()
	}
	if terminal(started.Turn.Status) {
		r.turnConfirmed = true
		if !r.markRunning(agent, turnID, false) {
			return true, "unknown", "", storageUnknown()
		}
		return true, started.Turn.Status, r.finalOutput(started.Turn, ""), nil
	}
	turnCtx, cancel := context.WithTimeout(r.ctx, timeout)
	defer cancel()
	// Close the owned process even if a progress checkpoint is still in flight.
	stop := context.AfterFunc(turnCtx, func() {
		if turnCtx.Err() == context.DeadlineExceeded {
			r.stop(issues, turnWaitFailure(context.DeadlineExceeded))
			agent.Close()
		}
	})
	defer stop()
	if !r.markRunning(agent, turnID, true) {
		return true, "unknown", "", storageUnknown()
	}
	status, output, issue := r.consume(turnCtx, threadID, turnID, notes)
	r.turnConfirmed = terminal(status)
	return true, status, output, issue
}

func runFailureStatus(issue *ResponseError) string {
	if issue.Outcome == "unknown" {
		return "unknown"
	}
	return "failed"
}

func (r *run) bindThread(id string, lastTurn string) *ResponseError {
	m := r.manager
	m.mu.Lock()
	defer m.mu.Unlock()
	req := r.request
	if req.Action != "continue" {
		if m.state.Threads[id] != nil {
			return invalidAgentReceipt()
		}
		m.state.Threads[id] = &threadRecord{Scope: r.binding.scope, LastTurn: lastTurn, BusyTask: req.TaskID}
		if req.Action == "fork" {
			m.state.Threads[req.ThreadID].BusyTask = ""
		}
	}
	task := m.state.Tasks[req.TaskID]
	task.Result.ThreadID = id
	if req.Action == "fork" {
		task.Result.TurnID = lastTurn
	}
	if !m.save() {
		return storageUnknown()
	}
	return nil
}

func (r *run) markRunning(agent Agent, turnID string, signal bool) bool {
	m := r.manager
	m.mu.Lock()
	defer m.mu.Unlock()
	task := m.state.Tasks[r.request.TaskID]
	task.Result.TurnID = turnID
	if !signal {
		return m.save()
	}
	task.appendEvent("running", "Codex started the turn.", "", nil)
	receipt := m.state.Requests[r.request.RequestID]
	receipt.Pending = false
	receipt.Result = task.reference()
	if !m.save() {
		return false
	}
	r.agent = agent
	r.signalReady()
	r.queueLocked(task, nil)
	return true
}

func (r *run) signalReady() { r.readyOnce.Do(func() { close(r.ready) }) }

func (r *run) finish(status, output string, issue *ResponseError, threadTouched bool) {
	m := r.manager
	m.mu.Lock()
	defer m.mu.Unlock()
	task := m.state.Tasks[r.request.TaskID]
	id := task.Result.ThreadID
	if id == "" {
		id = r.request.ThreadID
	}
	if thread := m.state.Threads[id]; thread != nil && thread.BusyTask == r.request.TaskID {
		thread.BusyTask = ""
		if threadTouched {
			if terminal(status) && r.turnConfirmed && task.Result.TurnID != "" {
				thread.LastTurn = task.Result.TurnID
			} else {
				thread.Uncertain = true
			}
		}
	}
	delete(m.active, r.request.TaskID)
	summary := map[string]string{"completed": "Codex completed the turn.", "failed": "Codex failed the turn.", "interrupted": "Codex interrupted the turn.", "unknown": "No terminal Codex result could be confirmed."}[status]
	if r.request.Action == "fork" && r.request.Prompt == "" && status == "completed" {
		summary = "Codex created the branch."
	}
	if issue != nil {
		summary = issue.Message
	}
	task.Result.Output = output
	task.appendEvent(status, summary, "", nil)
	receipt := m.state.Requests[r.request.RequestID]
	if receipt.Pending || status == "unknown" {
		receipt.Pending = false
		receipt.Result = nil
		receipt.Error = issue
		if issue == nil {
			receipt.Result = task.reference()
			receipt.Result.Summary = task.Result.Summary
		}
	}
	saved := m.save()
	r.workspaceLease.release(!r.turnDispatched || (saved && r.turnConfirmed))
	if saved {
		r.queueLocked(task, issue)
	}
}

func terminal(status string) bool {
	return status == "completed" || status == "failed" || status == "interrupted"
}
