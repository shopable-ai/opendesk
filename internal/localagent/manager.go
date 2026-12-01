package localagent

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"opendesk/internal/processlock"
)

const callTimeout = 30 * time.Second
const revocationInterval = 500 * time.Millisecond

type Manager struct {
	dir               string
	workspaceLeaseDir string
	authorize         func(Request) (Grant, error)
	proveSource       func(context.Context, Request) bool
	start             func(context.Context, string, string) (Agent, error)
	ctx               context.Context
	cancel            context.CancelFunc
	outbox            chan delivery

	mu        sync.Mutex
	workers   sync.WaitGroup
	closeOnce sync.Once
	lease     *processlock.Lease
	state     *journal
	broken    bool
	active    map[string]*run
}

type binding struct {
	workspace      string
	workspaceInfo  os.FileInfo
	scope          string
	stateKey       string
	mode           string
	allowOneRepair bool
}

type run struct {
	manager        *Manager
	request        Request
	binding        binding
	ctx            context.Context
	cancel         context.CancelFunc
	ready          chan struct{}
	readyOnce      sync.Once
	agent          Agent // published under manager.mu after a durable turn/start receipt
	steering       bool  // protected by manager.mu
	interrupting   bool  // protected by manager.mu, kept after an acknowledged or uncertain interrupt
	workspaceLease *workspaceLease
	turnDispatched bool
	turnConfirmed  bool
}

type delivery struct {
	run      *run
	response Response
	revoked  bool
}

func NewManager(storeDir string, authorize func(Request) (Grant, error), proveSource func(context.Context, Request) bool, send func(Response)) *Manager {
	ctx, cancel := context.WithCancel(context.Background())
	absolute, err := filepath.Abs(storeDir)
	manager := &Manager{dir: absolute, authorize: authorize, proveSource: proveSource, start: startServer, ctx: ctx, cancel: cancel, active: make(map[string]*run), broken: err != nil || storeDir == ""}
	if send != nil {
		manager.outbox = make(chan delivery, 128)
		go manager.deliver(send)
	}
	return manager
}

func (m *Manager) Close() {
	m.closeOnce.Do(func() {
		m.mu.Lock()
		m.cancel()
		m.mu.Unlock()
		m.workers.Wait()
		m.mu.Lock()
		defer m.mu.Unlock()
		_ = m.lease.Close()
	})
}

func (m *Manager) bind(req Request) (binding, bool) {
	if m.authorize == nil {
		return binding{}, false
	}
	grant, err := m.authorize(req)
	if err != nil || grant.Generation == "" || modeRank(grant.MaxReturnMode) < 0 || !filepath.IsAbs(grant.WorkspacePath) {
		return binding{}, false
	}
	if req.Action == "interrupt" && grant.WorkspaceInfo == nil {
		// The Host supplies the canonical path and generation of the current
		// reviewed grant. reserveControl only accepts its already-bound turn.
		key := hashParts(req.WorkspaceID, grant.WorkspacePath, grant.Generation)
		return binding{scope: hashParts(key, req.ConversationID), mode: minMode(req.ReturnMode, grant.MaxReturnMode)}, true
	}
	workspace, err := filepath.EvalSymlinks(grant.WorkspacePath)
	if err != nil {
		return binding{}, false
	}
	info, err := os.Stat(workspace)
	if err != nil || !info.IsDir() || grant.WorkspaceInfo == nil || !os.SameFile(info, grant.WorkspaceInfo) {
		return binding{}, false
	}
	// An agent with workspace write access must not be able to alter its journal or private state.
	store, err := resolvePath(m.dir)
	if err != nil || within(workspace, store) || within(store, workspace) {
		return binding{}, false
	}
	key := hashParts(req.WorkspaceID, workspace, grant.Generation)
	return binding{workspace: workspace, workspaceInfo: info, scope: hashParts(key, req.ConversationID), stateKey: key,
		mode: minMode(req.ReturnMode, grant.MaxReturnMode), allowOneRepair: grant.AllowOneRepair}, true
}

func hashParts(parts ...string) string {
	data, _ := json.Marshal(parts)
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func (m *Manager) Handle(ctx context.Context, req Request) Response {
	if !req.valid() {
		id := ""
		if canonicalUUID.MatchString(req.RequestID) {
			id = req.RequestID
		}
		return response(id, nil, failure("INVALID_REQUEST", "The local agent request is invalid."))
	}
	digest := req.digest()
	bound, ok := m.bind(req)
	if !ok {
		return response(req.RequestID, nil, denied())
	}
	if req.Action != "status" && m.proveSource != nil && !m.proveSource(ctx, req) {
		return response(req.RequestID, nil, sourceChanged())
	}
	m.mu.Lock()
	if m.ctx.Err() != nil || ctx.Err() != nil {
		m.mu.Unlock()
		return response(req.RequestID, nil, failure("UNAVAILABLE", "The request was canceled before dispatch."))
	}
	if req.Kind == inspectionKind {
		defer m.mu.Unlock()
		return m.inspect(req, bound)
	}
	if err := m.load(); err != nil {
		m.mu.Unlock()
		if errors.Is(err, errStoreBusy) {
			return response(req.RequestID, nil, failure("STORE_BUSY", "Another manager owns the task store."))
		}
		return response(req.RequestID, nil, failure("STORE_UNAVAILABLE", "The task store is unavailable."))
	}
	if prior := m.state.Requests[req.RequestID]; prior != nil {
		defer m.mu.Unlock()
		if prior.Scope != bound.scope {
			return response(req.RequestID, nil, denied())
		}
		if prior.Digest != digest {
			return response(req.RequestID, nil, failure("REQUEST_CONFLICT", "The request ID is already bound to a different request."))
		}
		return receiptResponse(req.RequestID, prior, bound.mode)
	}
	if req.Action == "status" {
		defer m.mu.Unlock()
		task := m.state.Tasks[req.TaskID]
		if task == nil || task.Scope != bound.scope {
			return response(req.RequestID, nil, taskNotFound())
		}
		return response(req.RequestID, task.view(bound.mode), nil)
	}
	var original *taskRecord
	if req.PreviousRequestID != "" {
		original = m.repairTarget(req, bound)
		if original == nil {
			m.mu.Unlock()
			return response(req.RequestID, nil, failure("STALE_TURN", "The original task does not have the expected terminal thread and turn."))
		}
		if original.RepairOf != "" || original.RepairUsed || modeRank(req.ReturnMode) > modeRank(original.Mode) {
			m.mu.Unlock()
			return response(req.RequestID, nil, failure("REPAIR_REVIEW_REQUIRED", "Review and authorize this continuation as a new command."))
		}
		if subtle.ConstantTimeCompare([]byte(req.RepairReceipt), []byte(original.repairReceipt)) != 1 {
			m.mu.Unlock()
			return response(req.RequestID, nil, failure("REPAIR_RECEIPT_REQUIRED", "The repair needs the original receipt from this connection or a separately reviewed command."))
		}
	}
	count := len(m.state.Requests)
	if count >= maxRequests || (count >= regularRequestLimit && req.Action != "interrupt") {
		m.mu.Unlock()
		return response(req.RequestID, nil, failure("JOURNAL_FULL", "The request journal has reached capacity."))
	}
	receipt := &receipt{Scope: bound.scope, Digest: digest, Pending: true}
	m.state.Requests[req.RequestID] = receipt
	switch req.Action {
	case "create", "continue", "fork":
		active, issue := m.reserveRun(req, bound)
		if issue != nil {
			return m.rejectLocked(req, receipt, issue)
		}
		if original != nil {
			original.RepairUsed = true
			m.state.Tasks[req.TaskID].RepairOf = req.PreviousRequestID
		}
		if !m.save() {
			active.cancel()
			active.workspaceLease.release(false)
			m.mu.Unlock()
			return response(req.RequestID, nil, storageUnknown())
		}
		m.workers.Add(1)
		go active.execute()
		m.mu.Unlock()
		select {
		case <-active.ready:
		case <-ctx.Done():
		}
		refreshed, ok := m.bind(req)
		if !ok || refreshed.scope != bound.scope {
			return response(req.RequestID, nil, denied())
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.broken {
			return response(req.RequestID, nil, storageUnknown())
		}
		return receiptResponse(req.RequestID, receipt, refreshed.mode)
	case "interrupt", "steer":
		active, issue := m.reserveControl(req, bound)
		if issue != nil {
			if count == regularRequestLimit {
				// The final journal slot belongs to an interrupt of an active turn.
				delete(m.state.Requests, req.RequestID)
				m.mu.Unlock()
				return response(req.RequestID, nil, issue)
			}
			return m.rejectLocked(req, receipt, issue)
		}
		if !m.save() {
			m.mu.Unlock()
			return response(req.RequestID, nil, storageUnknown())
		}
		if req.Action == "interrupt" {
			active.interrupting = true
		} else {
			active.steering = true
		}
		m.workers.Add(1)
		m.mu.Unlock()
		defer m.workers.Done()
		return m.control(ctx, req, bound, active, receipt, count == regularRequestLimit)
	default:
		panic("validated local agent action has no handler")
	}
}

// inspect reads the original one-way run without opening a manager lease,
// recovering the journal, or dispatching a Codex action.
func (m *Manager) inspect(req Request, bound binding) Response {
	if m.broken {
		return response(req.RequestID, nil, storageUnknown())
	}
	state := m.state
	if state == nil {
		var err error
		state, err = readJournal(m.dir)
		if err != nil {
			return response(req.RequestID, nil, storageUnknown())
		}
	}
	task := state.Tasks[req.TaskID]
	original := state.Requests[req.OriginalRequestID]
	if task == nil || original == nil || task.RequestID != req.OriginalRequestID ||
		task.Scope != bound.scope || original.Scope != bound.scope || task.Mode != "none" {
		return response(req.RequestID, nil, taskNotFound())
	}
	result := task.reference()
	if result.Status == "completed" {
		result.Output = task.Result.Output
	}
	return response(req.RequestID, result, nil)
}

func (m *Manager) repairTarget(req Request, bound binding) *taskRecord {
	for _, task := range m.state.Tasks {
		if task.RequestID == req.PreviousRequestID && task.Scope == bound.scope &&
			task.Result.ThreadID == req.ThreadID && task.Result.TurnID == req.ExpectedTurnID && terminal(task.Result.Status) {
			return task
		}
	}
	return nil
}

func (m *Manager) load() error {
	if m.broken {
		return errors.New("local agent store unavailable")
	}
	if m.lease != nil {
		return nil
	}
	lock, state, err := openStore(m.dir)
	if err == nil {
		m.lease, m.state = lock, state
	}
	return err
}

// save is called with m.mu held. A failed checkpoint fences further dispatch.
func (m *Manager) save() bool {
	if m.broken {
		return false
	}
	if err := writeJournal(m.dir, m.state); err != nil {
		m.broken = true
		m.cancel()
		return false
	}
	return true
}

func (m *Manager) rejectLocked(req Request, receipt *receipt, issue *ResponseError) Response {
	defer m.mu.Unlock()
	receipt.Pending, receipt.Error = false, issue
	if !m.save() {
		return response(req.RequestID, nil, storageUnknown())
	}
	return receiptResponse(req.RequestID, receipt, req.ReturnMode)
}

func receiptResponse(id string, receipt *receipt, mode string) Response {
	if receipt.Pending {
		return response(id, nil, unknown("REQUEST_IN_PROGRESS", "The request is awaiting a durable receipt."))
	}
	// Callers own their result and error. They cannot mutate the persisted receipt.
	var result *Result
	var issue *ResponseError
	if receipt.Result != nil {
		copy := *receipt.Result
		if mode == "none" {
			copy.Summary = ""
		}
		result = &copy
	}
	if receipt.Error != nil {
		copy := *receipt.Error
		issue = &copy
	}
	return response(id, result, issue)
}

func (m *Manager) reserveRun(req Request, bound binding) (*run, *ResponseError) {
	if task := m.state.Tasks[req.TaskID]; task != nil {
		if task.Scope != bound.scope {
			return nil, denied()
		}
		return nil, failure("TASK_CONFLICT", "Use a new task ID for each run.")
	}
	if len(m.state.Tasks) >= maxTasks {
		return nil, failure("JOURNAL_FULL", "The task journal has reached capacity.")
	}
	if req.ThreadID != "" {
		thread := m.state.Threads[req.ThreadID]
		if thread == nil || thread.Scope != bound.scope {
			return nil, threadNotFound()
		}
		if thread.BusyTask != "" {
			return nil, failure("THREAD_BUSY", "The thread already has an active run.")
		}
		if thread.Uncertain {
			return nil, unknown("THREAD_OUTCOME_UNKNOWN", "The thread has no confirmed current state.")
		}
		if thread.LastTurn != req.ExpectedTurnID {
			return nil, failure("STALE_TURN", "The expected terminal turn is no longer current.")
		}
	}
	for _, existing := range m.active {
		if os.SameFile(existing.binding.workspaceInfo, bound.workspaceInfo) {
			return nil, failure("WORKSPACE_BUSY", "The workspace already has an active Codex session.")
		}
	}
	var lease *workspaceLease
	if req.Action != "fork" || req.Prompt != "" {
		var issue *ResponseError
		lease, issue = acquireWorkspaceLease(m.workspaceLeaseDir, bound)
		if issue != nil {
			return nil, issue
		}
	}
	if req.ThreadID != "" {
		m.state.Threads[req.ThreadID].BusyTask = req.TaskID
	}
	ctx, cancel := context.WithCancel(m.ctx)
	active := &run{manager: m, request: req, binding: bound, ctx: ctx, cancel: cancel, ready: make(chan struct{}), workspaceLease: lease}
	m.active[req.TaskID] = active
	task := &taskRecord{Scope: bound.scope, RequestID: req.RequestID, Title: req.Title, Mode: bound.mode, Result: Result{TaskID: req.TaskID, Status: "starting"}}
	if req.PreviousRequestID == "" && bound.allowOneRepair && bound.mode != "none" {
		var token [32]byte
		rand.Read(token[:])
		task.repairReceipt = hex.EncodeToString(token[:])
	}
	m.state.Tasks[req.TaskID] = task
	return active, nil
}

func (m *Manager) reserveControl(req Request, bound binding) (*run, *ResponseError) {
	task := m.state.Tasks[req.TaskID]
	if task == nil || task.Scope != bound.scope {
		return nil, taskNotFound()
	}
	if task.Result.ThreadID != req.ThreadID {
		return nil, threadNotFound()
	}
	active := m.active[req.TaskID]
	if active == nil || active.agent == nil || task.Result.Status != "running" {
		return nil, failure("TASK_NOT_ACTIVE", "The task has no controllable active turn.")
	}
	if task.Result.TurnID != req.ExpectedTurnID {
		return nil, failure("STALE_TURN", "The expected turn is no longer active.")
	}
	if active.interrupting || (req.Action == "steer" && active.steering) {
		return nil, failure("CONTROL_BUSY", "Another control request is pending for this turn.")
	}
	return active, nil
}

func (m *Manager) control(ctx context.Context, req Request, bound binding, active *run, receipt *receipt, finalSlot bool) Response {
	callCtx, cancel := context.WithTimeout(active.ctx, callTimeout)
	defer cancel()
	stop := context.AfterFunc(ctx, cancel)
	defer stop()
	stillAuthorized := func() bool {
		current, ok := m.bind(req)
		return ok && current.scope == bound.scope && (bound.workspaceInfo == nil || active.authorized())
	}
	interruptPending := func() bool {
		m.mu.Lock()
		defer m.mu.Unlock()
		return active.interrupting
	}
	var issue *ResponseError
	dispatched := false
	if !stillAuthorized() {
		issue = denied()
	} else if ctx.Err() != nil || callCtx.Err() != nil {
		issue = failure("TASK_NOT_ACTIVE", "The control request ended before dispatch.")
	} else if m.proveSource != nil && !m.proveSource(callCtx, req) {
		issue = sourceChanged()
	} else if !stillAuthorized() {
		issue = denied()
	} else if ctx.Err() != nil || callCtx.Err() != nil {
		issue = failure("TASK_NOT_ACTIVE", "The control request ended before dispatch.")
	} else if req.Action == "steer" && interruptPending() {
		issue = failure("CONTROL_BUSY", "An interrupt is already pending or requested for this turn.")
	} else {
		method := "turn/interrupt"
		params := map[string]any{"threadId": req.ThreadID, "turnId": req.ExpectedTurnID}
		if req.Action == "steer" {
			method = "turn/steer"
			params = map[string]any{"threadId": req.ThreadID, "expectedTurnId": req.ExpectedTurnID, "input": textInput(req.Prompt)}
		}
		dispatched = true
		raw, err := active.agent.Call(callCtx, method, params)
		if err != nil {
			issue = agentFailure(err)
		} else if req.Action == "steer" {
			var reply struct{ TurnID string }
			if json.Unmarshal(raw, &reply) != nil || reply.TurnID != req.ExpectedTurnID {
				issue = invalidAgentReceipt()
			}
		} else {
			var reply map[string]json.RawMessage
			if json.Unmarshal(raw, &reply) != nil || reply == nil {
				issue = invalidAgentReceipt()
			}
		}
		if !stillAuthorized() {
			issue = revoked()
		}
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if req.Action == "steer" {
		active.steering = false
	} else if issue != nil && issue.Outcome != "unknown" {
		active.interrupting = false
	}
	if finalSlot && !dispatched {
		// Preflight refused the interrupt before any RPC. Keep the sole
		// remaining slot available for a later independently reviewed stop.
		delete(m.state.Requests, req.RequestID)
	}
	receipt.Pending, receipt.Error = false, issue
	if issue == nil {
		status := "steered"
		if req.Action == "interrupt" {
			status = "interrupt_requested"
		}
		receipt.Result = &Result{TaskID: req.TaskID, ThreadID: req.ThreadID, TurnID: req.ExpectedTurnID, Status: status}
	}
	if !m.save() {
		return response(req.RequestID, nil, storageUnknown())
	}
	return receiptResponse(req.RequestID, receipt, req.ReturnMode)
}

func sourceChanged() *ResponseError {
	return failure("SOURCE_CHANGED", "The original ChatGPT page could not confirm the reviewed command before dispatch.")
}

func denied() *ResponseError {
	return failure("AUTHORIZATION_DENIED", "The request is outside the authorized scope.")
}
func taskNotFound() *ResponseError { return failure("TASK_NOT_FOUND", "No task exists in this scope.") }
func threadNotFound() *ResponseError {
	return failure("THREAD_NOT_FOUND", "No thread exists in this scope.")
}
func storageUnknown() *ResponseError {
	return unknown("STORE_UNAVAILABLE", "A durable result could not be confirmed.")
}
func invalidAgentReceipt() *ResponseError {
	return unknown("INVALID_AGENT_RECEIPT", "Codex did not confirm the expected operation.")
}

func agentFailure(err error) *ResponseError {
	if errors.Is(err, context.DeadlineExceeded) {
		return unknown("AGENT_TIMEOUT", "Codex did not respond before the deadline.")
	}
	// The transport exposes an error code through error.Error. Only fixed,
	// recognized classifications cross the boundary.
	switch err.Error() {
	case "E_CODEX_LOGIN_REQUIRED":
		return unknown("E_CODEX_LOGIN_REQUIRED", "Codex requires sign-in.")
	case "E_CODEX_MISSING", "E_CODEX_UNSUPPORTED", "E_CODEX_POLICY", "E_CODEX_RPC_SCOPE":
		return unknown("AGENT_UNAVAILABLE", "The restricted Codex session is unavailable.")
	case "E_RATE_LIMITED":
		return unknown("E_RATE_LIMITED", "Codex reported a rate or usage limit.")
	case "E_MODEL_UNAVAILABLE", "E_NETWORK", "E_PROVIDER":
		return unknown("AGENT_RPC_ERROR", "Codex rejected the operation or could not confirm it.")
	default:
		return unknown("AGENT_UNAVAILABLE", "Codex did not confirm the operation.")
	}
}

func (r *run) authorized() bool {
	current, ok := r.manager.bind(r.request)
	return ok && current.scope == r.binding.scope && os.SameFile(current.workspaceInfo, r.binding.workspaceInfo) && modeRank(current.mode) >= modeRank(r.binding.mode)
}

func (m *Manager) deliver(send func(Response)) {
	for {
		select {
		case <-m.ctx.Done():
			return
		case item := <-m.outbox:
			if m.ctx.Err() == nil && (item.revoked || item.run.authorized()) {
				send(item.response)
			}
		}
	}
}
