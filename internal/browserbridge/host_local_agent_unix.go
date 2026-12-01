//go:build darwin || linux

package browserbridge

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"time"

	"opendesk/internal/localagent"
)

const (
	localAgentVersion             = 7 // Recognizes the dedicated interrupt approval in the per-Port workspace store.
	localAgentRequestLimit        = 4
	localAgentStatusLimit         = 2
	localAgentInterruptLimit      = 1
	localAgentEventLimit          = 16
	localAgentBrowserPacketLimit  = 48 * 1024
	localAgentIntentTimeout       = 2 * time.Minute
	localAgentWorkspaceProbeLimit = 8
	localAgentWorkspaceTimeout    = 12 * time.Second
	localAgentSourceTimeout       = 5 * time.Second
)

var errLocalAgentWorkspaceUnavailable = errors.New("E_LOCAL_AGENT_WORKSPACE_UNAVAILABLE")

type localAgentRuntime struct {
	manager  *localagent.Manager
	approval localAgentApproval
	ctx      context.Context
	cancel   context.CancelFunc
}

type localAgentPush struct {
	runtime *localAgentRuntime
	source  *localAgentSourceCheck
	epoch   uint64 // Rejections have no runtime or source context to fence them.
	frame   []byte
}

type localAgentSourceCheck struct {
	requestID string
	ctx       context.Context
	answer    chan bool
}

func (h *Host) proveLocalAgentSource(parent context.Context, request localagent.Request) bool {
	nonce, err := NewID()
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(parent, localAgentSourceTimeout)
	defer cancel()
	check := &localAgentSourceCheck{requestID: request.RequestID, ctx: ctx, answer: make(chan bool, 1)}
	h.mu.Lock()
	if h.closed || !h.localAgentEnabled || h.localAgentRevoked.Load() || ctx.Err() != nil {
		h.mu.Unlock()
		return false
	}
	h.localAgentSourceChecks[nonce] = check
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.localAgentSourceChecks, nonce)
		h.mu.Unlock()
	}()
	frame := MustEncode(map[string]any{"v": 1, "kind": "local-agent.source-check", "protocol": localagent.Protocol,
		"requestId": request.RequestID, "nonce": nonce})
	queue := h.localAgentEvents
	if request.Action == "interrupt" {
		queue = h.localAgentStopChecks
	}
	select {
	case queue <- localAgentPush{source: check, frame: frame}:
	default:
		return false
	}
	select {
	case allowed := <-check.answer:
		return allowed && ctx.Err() == nil && !h.localAgentRevoked.Load()
	case <-ctx.Done():
	case <-h.done:
	}
	return false
}

func (h *Host) handleLocalAgentSourceProof(raw []byte) error {
	var fields Fields
	if decodeFilesObject(raw, &fields) != nil || len(fields) != 6 || Int(fields, "v") != 1 ||
		String(fields, "kind") != "local-agent.source-proof" || String(fields, "protocol") != localagent.Protocol {
		return ErrSchema
	}
	requestID, nonce := String(fields, "requestId"), String(fields, "nonce")
	answer := string(fields["allowed"])
	if !localAgentUUID.MatchString(requestID) || !localAgentUUID.MatchString(nonce) || (answer != "true" && answer != "false") {
		return ErrSchema
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.localAgentEnabled || h.closed {
		return ErrSchema
	}
	if check := h.localAgentSourceChecks[nonce]; check != nil && check.requestID == requestID && check.ctx.Err() == nil {
		delete(h.localAgentSourceChecks, nonce)
		check.answer <- answer == "true"
	}
	return nil
}

func (h *Host) localAgentState() (workspaceStore, error) {
	if h.cfg.ConnectionID == "" || h.verifyInstallation() != nil {
		return workspaceStore{}, errLocalAgentAuthorization
	}
	state, err := readWorkspaceStore(h.cfg)
	if err != nil {
		return workspaceStore{}, errLocalAgentAuthorization
	}
	return state, nil
}

func (h *Host) localAgentGrant(approval localAgentApproval, request localagent.Request) (localagent.Grant, error) {
	workspace, grant, err := h.localAgentGrantRecord(approval, request)
	if err != nil {
		return localagent.Grant{}, errLocalAgentAuthorization
	}
	if request.Action == "interrupt" {
		// Only the manager's existing bound turn can be stopped. A busy or
		// inaccessible workspace must not delay a request to end its writes.
		return localagent.Grant{WorkspacePath: workspace.Path, Generation: grant.Generation, MaxReturnMode: grant.MaxReturnMode}, nil
	}
	info, err := h.checkLocalAgentWorkspace(localAgentWorkspaceTimeout, func() (os.FileInfo, error) {
		return localAgentWorkspaceIdentity(workspace)
	})
	if err != nil {
		return localagent.Grant{}, err
	}
	current, grant, err := h.localAgentGrantRecord(approval, request)
	if err != nil || current != workspace {
		return localagent.Grant{}, errLocalAgentAuthorization
	}
	return localagent.Grant{WorkspacePath: workspace.Path, WorkspaceInfo: info, Generation: grant.Generation, MaxReturnMode: grant.MaxReturnMode,
		AllowOneRepair: slices.Contains(grant.AutoRepairDigests, request.Fingerprint())}, nil
}

func (h *Host) checkLocalAgentWorkspace(timeout time.Duration, open func() (os.FileInfo, error)) (os.FileInfo, error) {
	select {
	case h.localAgentWorkspaceProbes <- struct{}{}:
	default:
		return nil, errLocalAgentWorkspaceUnavailable
	}
	type probeResult struct {
		info os.FileInfo
		err  error
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	result := make(chan probeResult, 1)
	go func() {
		// A blocked macOS open is not cancelable. It retains its slot until it
		// returns and cannot publish a grant or dispatch a command on its own.
		defer func() { <-h.localAgentWorkspaceProbes }()
		info, err := open()
		result <- probeResult{info, err}
	}()
	select {
	case <-h.done:
		return nil, ErrClosed
	case <-ctx.Done():
		return nil, errLocalAgentWorkspaceUnavailable
	case probe := <-result:
		if ctx.Err() != nil {
			return nil, errLocalAgentWorkspaceUnavailable
		}
		return probe.info, probe.err
	}
}

func (h *Host) localAgentGrantRecord(approval localAgentApproval, request localagent.Request) (workspaceGrant, localAgentApproval, error) {
	if h.localAgentRevoked.Load() {
		return workspaceGrant{}, localAgentApproval{}, errLocalAgentAuthorization
	}
	state, err := h.localAgentState()
	if err != nil {
		return workspaceGrant{}, localAgentApproval{}, errLocalAgentAuthorization
	}
	workspace, grant, err := state.localAgentApprovalRecord(request.WorkspaceID, request.ConversationID, request.ReturnMode)
	if err != nil || !grant.sameScope(approval) || !grant.permits(request) || h.localAgentRevoked.Load() {
		return workspaceGrant{}, localAgentApproval{}, errLocalAgentAuthorization
	}
	return workspace, grant, nil
}

func localAgentError(requestID, code, message, outcome string) localagent.Response {
	return localagent.Response{V: 1, Kind: "local-agent.response", Protocol: localagent.Protocol, RequestID: requestID,
		Error: &localagent.ResponseError{Code: code, Message: message, Outcome: outcome}}
}

func (h *Host) sendLocalAgentResponse(response localagent.Response) error {
	return h.sendChrome(localAgentResponseFrame(response))
}

func (h *Host) queueLocalAgentRejection(epoch uint64, response localagent.Response) error {
	// The Native reader must continue to receive revocations if stdout is
	// backed up. Only payload-free rejections enter the queue without a grant.
	select {
	case h.localAgentEvents <- localAgentPush{epoch: epoch, frame: localAgentResponseFrame(response)}:
	default: // An overloaded Browser receives no receipt and retains uncertainty.
	}
	return nil
}

func localAgentResponseFrame(response localagent.Response) []byte {
	if frame := localAgentPacket(response); frame != nil {
		return frame
	}
	// Status may include a full progress history. Keep the authoritative
	// outcome and return-mode payload available even when the timeline is large.
	if response.Result != nil && len(response.Result.Events) != 0 {
		result := *response.Result
		result.Events = nil
		response.Result = &result
		if frame := localAgentPacket(response); frame != nil {
			return frame
		}
	}
	return MustEncode(localAgentError(response.RequestID, "E_LOCAL_AGENT_RESULT_LIMIT", "Local agent result exceeds the Browser packet budget.", "OUTCOME_UNKNOWN"))
}

func localAgentPacket(response localagent.Response) []byte {
	if response.Error != nil {
		issue := *response.Error
		switch issue.Code {
		case "AUTHORIZATION_DENIED", "AUTHORIZATION_REVOKED":
			issue.Code = errLocalAgentAuthorization.Error()
		default:
			if !strings.HasPrefix(issue.Code, "E_") {
				issue.Code = "E_LOCAL_AGENT_" + issue.Code
			}
		}
		if issue.Outcome == "unknown" {
			issue.Outcome = "OUTCOME_UNKNOWN"
		}
		response.Error = &issue
	}
	if response.Result != nil {
		result := *response.Result
		switch result.Status {
		case "starting":
			result.Status = "admitted"
		case "unknown":
			result.Status = "outcome_unknown"
		}
		response.Result = &result
	}
	frame, err := Encode(response)
	if err != nil || len(frame) >= localAgentBrowserPacketLimit {
		return nil
	}
	return frame
}

func (h *Host) handleLocalAgentRevocation(raw []byte) error {
	var fields Fields
	if decodeFilesObject(raw, &fields) != nil || len(fields) != 3 || Int(fields, "v") != 1 ||
		String(fields, "kind") != "local-agent.revoke" || String(fields, "protocol") != localagent.Protocol {
		return ErrSchema
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.ready || !h.localAgentEnabled || h.closed {
		return ErrSchema
	}
	h.localAgentRegrantID = ""
	// Latch before touching runtime or stdout locks. Manager shutdown can
	// wait for workers, so let the shared Native reader continue independently.
	if h.localAgentRevoked.CompareAndSwap(false, true) {
		h.localAgentRevocationDrained = false
		go func() {
			h.closeLocalAgent()
			h.localAgentWorkers.Wait()
			h.mu.Lock()
			defer h.mu.Unlock()
			h.localAgentRevocationDrained = true
			h.wakeLocalAgentRegrantLocked()
		}()
	}
	return nil
}

func (h *Host) handleLocalAgentRegrant(raw []byte) error {
	var fields Fields
	if decodeFilesObject(raw, &fields) != nil || len(fields) != 4 || Int(fields, "v") != 1 ||
		String(fields, "kind") != "local-agent.regrant" || String(fields, "protocol") != localagent.Protocol {
		return ErrSchema
	}
	id := String(fields, "requestId")
	if !localAgentUUID.MatchString(id) {
		return ErrSchema
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.ready || !h.localAgentEnabled || h.closed {
		return ErrSchema
	}
	if h.localAgentRevoked.Load() {
		h.localAgentRegrantID = id
		h.wakeLocalAgentRegrantLocked()
	}
	return nil
}

func (h *Host) wakeLocalAgentRegrantLocked() {
	if h.localAgentRegrantID == "" || !h.localAgentRevocationDrained || h.closed {
		return
	}
	select {
	case h.localAgentRegrantWake <- struct{}{}:
	default:
	}
}

func (h *Host) acknowledgeLocalAgentRegrant() {
	_ = h.sendChromeChecked(func() []byte {
		h.mu.Lock()
		defer h.mu.Unlock()
		if !h.localAgentRevoked.Load() || !h.localAgentRevocationDrained || h.localAgentRegrantID == "" || h.closed {
			return nil
		}
		id := h.localAgentRegrantID
		h.localAgentRegrantID = ""
		// Old rejections may still be queued. Runtime events and source
		// checks have already been canceled. The shared writer orders this
		// acknowledgement after any earlier write already in progress.
		h.localAgentEpoch.Add(1)
		h.localAgentRevoked.Store(false)
		return MustEncode(map[string]any{"v": 1, "kind": "local-agent.regranted", "protocol": localagent.Protocol, "requestId": id})
	})
}

func (h *Host) handleLocalAgent(raw []byte, fields Fields) error {
	h.mu.Lock()
	negotiated := h.localAgentEnabled && !h.closed
	epoch := h.localAgentEpoch.Load()
	h.mu.Unlock()
	if !negotiated {
		return ErrSchema
	}
	request, err := localagent.DecodeRequest(raw)
	if err != nil {
		id := String(fields, "requestId")
		if !localAgentUUID.MatchString(id) {
			return ErrSchema
		}
		return h.queueLocalAgentRejection(epoch, localAgentError(id, "E_SCHEMA", "Invalid local agent request.", ""))
	}
	if h.localAgentRevoked.Load() {
		return h.queueLocalAgentRejection(epoch, localAgentDenied(request.RequestID))
	}
	// Bind to the metadata observed at admission. Opening the workspace can
	// trigger a macOS privacy prompt, so leave that to the bounded worker.
	state, err := h.localAgentState()
	if err != nil {
		return h.queueLocalAgentRejection(epoch, localAgentDenied(request.RequestID))
	}
	workspace, approval, err := state.localAgentApprovalRecord(request.WorkspaceID, request.ConversationID, request.ReturnMode)
	if err != nil {
		// The first send can establish its ChatGPT conversation after the
		// writable workspace was granted. Allow the same bounded local review
		// to prepare this conversation and approve its exact one-way command.
		if request.Action != "create" || request.ReturnMode != "none" {
			return h.queueLocalAgentRejection(epoch, localAgentDenied(request.RequestID))
		}
		workspace, err = state.localAgentWorkspaceRecord(request.WorkspaceID)
		if err != nil {
			return h.queueLocalAgentRejection(epoch, localAgentDenied(request.RequestID))
		}
	}
	h.mu.Lock()
	pending, limit := &h.localAgentPending, localAgentRequestLimit
	// Keep status and interrupt review independent of ordinary requests.
	// A request still awaiting local review cannot occupy the approved slot.
	switch request.Action {
	case "status":
		pending, limit = &h.localAgentStatusPending, localAgentStatusLimit
	case "interrupt":
		if approval.permits(request) {
			pending, limit = &h.localAgentInterruptPending, localAgentInterruptLimit
		} else {
			pending, limit = &h.localAgentInterruptReviewPending, localAgentInterruptLimit
		}
	}
	if h.closed {
		h.mu.Unlock()
		return ErrClosed
	}
	if h.localAgentRevoked.Load() || epoch != h.localAgentEpoch.Load() {
		h.mu.Unlock()
		return h.queueLocalAgentRejection(epoch, localAgentDenied(request.RequestID))
	}
	if *pending >= limit {
		h.mu.Unlock()
		return h.queueLocalAgentRejection(epoch, localAgentError(request.RequestID, "E_LIMIT", "Too many pending local agent requests.", "NOT_DISPATCHED"))
	}
	*pending++
	h.localAgentWorkers.Add(1)
	h.mu.Unlock()
	go func() {
		defer h.localAgentWorkers.Done()
		defer func() {
			h.mu.Lock()
			*pending--
			h.mu.Unlock()
		}()
		h.runLocalAgent(request, workspace, approval, epoch)
	}()
	return nil
}

func localAgentDenied(requestID string) localagent.Response {
	return localAgentError(requestID, errLocalAgentAuthorization.Error(), "Local execution requires a current approval for this workspace and conversation.", "")
}

func (h *Host) runLocalAgent(request localagent.Request, workspace workspaceGrant, approval localAgentApproval, epoch uint64) {
	denied := localAgentDenied(request.RequestID)
	if !approval.permits(request) {
		var err error
		approval, err = h.awaitLocalAgentIntent(request, workspace, approval, epoch, localAgentIntentTimeout)
		if err != nil {
			code, message := errLocalAgentAuthorization.Error(), denied.Error.Message
			if err == context.DeadlineExceeded {
				code, message = "E_LOCAL_AGENT_INTENT_REQUIRED", "Review and authorize the exact command in the local workspace CLI."
			}
			_ = h.queueLocalAgentRejection(epoch, localAgentError(request.RequestID, code, message, ""))
			return
		}
	}
	if h.localAgentRevoked.Load() || h.localAgentEpoch.Load() != epoch {
		return
	}
	runtime, err := h.localAgentFor(request, approval)
	if err != nil {
		switch err {
		case errLocalAgentAuthorization, ErrClosed:
			_ = h.sendLocalAgentResponse(denied)
		case errLocalAgentWorkspaceUnavailable:
			_ = h.sendLocalAgentResponse(localAgentError(request.RequestID, err.Error(), "The Native Host could not verify workspace access within its admission budget.", ""))
		default:
			_ = h.sendLocalAgentResponse(localAgentError(request.RequestID, "E_LOCAL_AGENT_UNAVAILABLE", "Local agent state is unavailable.", ""))
		}
		return
	}
	response := runtime.manager.Handle(runtime.ctx, request)
	response.V, response.Kind, response.Protocol, response.RequestID = 1, "local-agent.response", localagent.Protocol, request.RequestID
	frame := localAgentResponseFrame(response)
	_, workspaceErr := h.localAgentGrant(runtime.approval, request)
	_ = h.sendChromeChecked(func() []byte {
		// Workspace access was checked before acquiring the shared writer.
		// A local revoke can still retire the grant while the packet waits.
		if _, _, err := h.localAgentGrantRecord(runtime.approval, request); workspaceErr != nil || err != nil || runtime.ctx.Err() != nil {
			denied.Error.Outcome = "OUTCOME_UNKNOWN"
			return localAgentResponseFrame(denied)
		}
		return frame
	})
}

func (h *Host) awaitLocalAgentIntent(request localagent.Request, workspace workspaceGrant, approval localAgentApproval, epoch uint64, timeout time.Duration) (localAgentApproval, error) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		if h.localAgentRevoked.Load() || h.localAgentEpoch.Load() != epoch {
			return localAgentApproval{}, errLocalAgentAuthorization
		}
		state, err := h.localAgentState()
		if err != nil {
			return localAgentApproval{}, errLocalAgentAuthorization
		}
		currentWorkspace, err := state.localAgentWorkspaceRecord(request.WorkspaceID)
		if err != nil || currentWorkspace != workspace {
			return localAgentApproval{}, errLocalAgentAuthorization
		}
		_, current, err := state.localAgentApprovalRecord(request.WorkspaceID, request.ConversationID, request.ReturnMode)
		if approval.Generation != "" && (err != nil || !current.sameScope(approval)) {
			return localAgentApproval{}, errLocalAgentAuthorization
		}
		if err == nil {
			approval = current
			if current.permits(request) {
				return current, nil
			}
		}
		select {
		case <-h.done:
			return localAgentApproval{}, ErrClosed
		case <-timer.C:
			return localAgentApproval{}, context.DeadlineExceeded
		case <-ticker.C:
		}
	}
}

func (h *Host) localAgentApprovalFor(request localagent.Request) (localAgentApproval, error) {
	state, err := h.localAgentState()
	if err != nil {
		return localAgentApproval{}, err
	}
	_, approval, err := state.localAgentApprovalRecord(request.WorkspaceID, request.ConversationID, request.ReturnMode)
	return approval, err
}

func (h *Host) localAgentFor(request localagent.Request, approval localAgentApproval) (*localAgentRuntime, error) {
	// Opening a workspace can wait for macOS privacy consent. Do not hold
	// the runtime registry while the OS is waiting. The manager validates
	// the workspace and the grant again before it can start a run.
	if _, err := h.localAgentGrant(approval, request); err != nil {
		return nil, err
	}
	h.localAgentMu.Lock()
	defer h.localAgentMu.Unlock()
	select {
	case <-h.done:
		return nil, ErrClosed
	default:
	}
	if h.localAgentRevoked.Load() {
		return nil, errLocalAgentAuthorization
	}
	key := [2]string{request.WorkspaceID, request.ConversationID}
	if runtime := h.localAgent[key]; runtime != nil && runtime.approval.sameScope(approval) {
		return runtime, nil
	}
	h.retireLocalAgentLocked(key)
	if len(h.localAgent) >= maxLocalAgentApprovals {
		return nil, ErrLimit
	}
	dir, err := localAgentStoreDir(h.cfg, approval)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	runtime := &localAgentRuntime{approval: approval, ctx: ctx, cancel: cancel}
	runtime.manager = localagent.NewManager(dir, func(req localagent.Request) (localagent.Grant, error) {
		if ctx.Err() != nil {
			return localagent.Grant{}, errLocalAgentAuthorization
		}
		return h.localAgentGrant(approval, req)
	}, func(ctx context.Context, req localagent.Request) bool {
		if !h.proveLocalAgentSource(ctx, req) {
			return false
		}
		_, _, err := h.localAgentGrantRecord(approval, req)
		return err == nil && ctx.Err() == nil
	}, func(response localagent.Response) {
		h.enqueueLocalAgentEvent(runtime, response)
	})
	h.localAgent[key] = runtime
	return runtime, nil
}

func (h *Host) enqueueLocalAgentEvent(runtime *localAgentRuntime, response localagent.Response) {
	// Keep provider callbacks independent of Native stdout backpressure.
	// Delivery checks the exact grant again after waiting for the writer.
	if h.localAgentRevoked.Load() || runtime.ctx.Err() != nil || response.Kind != "local-agent.event" || !localAgentUUID.MatchString(response.RequestID) ||
		response.Result == nil {
		return
	}
	// The Browser accepts terminal event status in result. The manager may
	// attach its internal error as well, but the wire envelope is exclusive.
	response.Error = nil
	response.V, response.Protocol = 1, localagent.Protocol
	frame := localAgentPacket(response)
	if frame == nil {
		return
	}
	select {
	case h.localAgentEvents <- localAgentPush{runtime: runtime, frame: frame}:
	default: // Task status is authoritative when the advisory push queue is full.
	}
}

func (h *Host) retireLocalAgentLocked(key [2]string) {
	if runtime := h.localAgent[key]; runtime != nil {
		runtime.cancel()
		delete(h.localAgent, key)
		h.localAgentDraining.Go(runtime.manager.Close)
	}
}

func (h *Host) closeLocalAgent() {
	h.localAgentMu.Lock()
	for key := range h.localAgent {
		h.retireLocalAgentLocked(key)
	}
	h.localAgentMu.Unlock()
	// Both callers block admission before clearing the registry. Join managers
	// previously retired by a grant change or by the other caller as well.
	h.localAgentDraining.Wait()
}

func (runtime *localAgentRuntime) authorized(state workspaceStore) bool {
	approval := runtime.approval
	_, current, err := state.localAgentApprovalRecord(approval.WorkspaceID, approval.ConversationID, "none")
	return runtime.ctx.Err() == nil && err == nil && approval.sameScope(current)
}

func (h *Host) watchLocalAgent() {
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-h.done:
			return
		case <-ticker.C:
			h.localAgentMu.Lock()
			if len(h.localAgent) != 0 {
				state, err := h.localAgentState()
				for key, runtime := range h.localAgent {
					if err != nil || !runtime.authorized(state) {
						h.retireLocalAgentLocked(key)
					}
				}
			}
			h.localAgentMu.Unlock()
		}
	}
}

func (h *Host) forwardLocalAgentEvents() {
	for {
		// Run the stop proof before ordinary progress even when both queues
		// are full. Native stdout remains shared and must still be writable.
		select {
		case <-h.done:
			return
		case event := <-h.localAgentStopChecks:
			h.forwardLocalAgentEvent(event)
			continue
		case <-h.localAgentRegrantWake:
			h.acknowledgeLocalAgentRegrant()
			continue
		default:
		}
		select {
		case <-h.done:
			return
		case event := <-h.localAgentStopChecks:
			h.forwardLocalAgentEvent(event)
		case event := <-h.localAgentEvents:
			h.forwardLocalAgentEvent(event)
		case <-h.localAgentRegrantWake:
			h.acknowledgeLocalAgentRegrant()
		}
	}
}

func (h *Host) forwardLocalAgentEvent(event localAgentPush) {
	_ = h.sendChromeChecked(func() []byte {
		if event.source != nil && (event.source.ctx.Err() != nil || h.localAgentRevoked.Load()) {
			return nil
		}
		if event.runtime == nil {
			if event.source == nil && event.epoch != h.localAgentEpoch.Load() {
				return nil
			}
			return event.frame
		}
		if h.localAgentRevoked.Load() {
			return nil
		}
		state, err := h.localAgentState()
		if err == nil && event.runtime.authorized(state) && !h.localAgentRevoked.Load() {
			return event.frame
		}
		return nil
	})
}
