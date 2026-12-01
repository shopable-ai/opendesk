//go:build darwin || linux

package browserbridge

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opendesk/internal/localagent"
)

const (
	localAgentTestConversation  = "00000000-0000-4000-8000-000000000001"
	localAgentOtherConversation = "00000000-0000-4000-8000-000000000002"
)

func localAgentStatusRequest(workspaceID, conversationID, mode string) localagent.Request {
	return localagent.Request{V: 1, Kind: "local-agent.request", Protocol: localagent.Protocol,
		RequestID: "00000000-0000-4000-8000-000000000003", TaskID: "00000000-0000-4000-8000-000000000004",
		Agent: "codex", Action: "status", WorkspaceID: workspaceID, ConversationID: conversationID, ReturnMode: mode}
}

func localAgentRoundTrip(t *testing.T, w io.Writer, r io.Reader, request localagent.Request, want string) {
	t.Helper()
	if err := WriteFrame(w, MustEncode(request)); err != nil {
		t.Fatal(err)
	}
	frames := make(chan error, 1)
	var raw []byte
	go func() {
		var err error
		raw, err = ReadFrame(r)
		frames <- err
	}()
	select {
	case err := <-frames:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("local-agent response timeout")
	}
	var response localagent.Response
	if err := json.Unmarshal(raw, &response); err != nil || response.V != 1 || response.Kind != "local-agent.response" ||
		response.Protocol != localagent.Protocol || response.RequestID != request.RequestID || response.Result != nil ||
		response.Error == nil || response.Error.Code != want {
		t.Fatalf("want %s, got %s (%v)", want, raw, err)
	}
}

func TestLocalAgentNativeRetainsStatusWhenProgressExceedsPacketBudget(t *testing.T) {
	result := &localagent.Result{TaskID: localAgentTestConversation, ThreadID: "thread", TurnID: "turn",
		Status: "completed", Summary: "Codex completed the turn.", Output: "Tests passed.", EventSeq: 24}
	for i := range 24 {
		result.Events = append(result.Events, localagent.Event{EventSeq: uint64(i + 1), Path: strings.Repeat("<", 500)})
	}
	envelope := localagent.Response{V: 1, Kind: "local-agent.response", Protocol: localagent.Protocol,
		RequestID: localAgentOtherConversation, Result: result}
	frame := localAgentResponseFrame(envelope)
	var received localagent.Response
	if err := json.Unmarshal(frame, &received); err != nil || received.Result == nil || received.Error != nil {
		t.Fatalf("expected the authoritative result, received %s (%v)", frame, err)
	}
	if got := received.Result; got.Status != result.Status || got.ThreadID != result.ThreadID ||
		got.TurnID != result.TurnID || got.EventSeq != result.EventSeq || got.Output != result.Output || len(got.Events) != 0 {
		t.Fatalf("unexpected status projection: %+v", got)
	}
	if len(result.Events) != 24 {
		t.Fatal("response projection changed the original history")
	}
}

func negotiateLocalAgent(t *testing.T, cfg Installation, version int) (*Host, *io.PipeWriter, *io.PipeReader) {
	t.Helper()
	h, w, r, _ := securityStartHost(t, cfg, true)
	if err := WriteFrame(w, MustEncode(map[string]any{"v": 1, "kind": "welcome", "extensionId": cfg.ExtensionID,
		"extensionVersion": "1", "localAgentVersion": version, "localFilesVersion": FilesVersion})); err != nil {
		t.Fatal(err)
	}
	// Synchronize with the Native reader before the CLI checks readiness.
	if raw, err := ReadFrame(r); err != nil {
		t.Fatal(err)
	} else if fields, err := Decode(raw); err != nil || String(fields, "kind") != "files.state" {
		t.Fatalf("missing welcome receipt: %s (%v)", raw, err)
	}
	return h, w, r
}

func TestLocalAgentNativeRequiresNegotiation(t *testing.T) {
	cfg := connectionInstallation(t)
	var output bytes.Buffer
	host, err := NewConnectionHost(cfg, "chrome-extension://"+cfg.ExtensionID+"/", bytes.NewReader(nil), &output)
	if err != nil {
		t.Fatal(err)
	}
	if err := host.Run(); err != nil {
		t.Fatal(err)
	}
	frame, err := ReadFrame(&output)
	if err != nil {
		t.Fatal(err)
	}
	hello, err := Decode(frame)
	if err != nil || String(hello, "kind") != "hello" || Int(hello, "localAgentVersion") != localAgentVersion {
		t.Fatalf("missing local-agent hello: %s (%v)", frame, err)
	}
	for _, stage := range []string{"before-welcome", "unsupported-version", "wrong-extension"} {
		t.Run(stage, func(t *testing.T) {
			h, w, r, _ := securityStartHost(t, cfg, true)
			if stage != "before-welcome" {
				extensionID, version := cfg.ExtensionID, 1
				if stage == "wrong-extension" {
					extensionID, version = "wrong-extension", localAgentVersion
				}
				if err := WriteFrame(w, MustEncode(map[string]any{"v": 1, "kind": "welcome", "extensionId": extensionID,
					"extensionVersion": "1", "localAgentVersion": version})); err != nil {
					t.Fatal(err)
				}
			}
			if stage != "wrong-extension" {
				request := localAgentStatusRequest("workspace-00000000-0000-4000-8000-000000000005", localAgentTestConversation, "none")
				if err := WriteFrame(w, MustEncode(request)); err != nil {
					t.Fatal(err)
				}
			}
			done := make(chan error, 1)
			go func() { _, err := ReadFrame(r); done <- err }()
			select {
			case err := <-done:
				if err == nil {
					t.Fatal("expected the Port to fail closed")
				}
			case <-time.After(3 * time.Second):
				t.Fatal("unnegotiated Port did not close")
			}
			if h.localAgentEnabled {
				t.Fatal("unexpected grant negotiation")
			}
		})
	}
}

func TestLocalAgentNativeRevocationIsExactAndPortScoped(t *testing.T) {
	cfg := connectionInstallation(t)
	h, w, r := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, h.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	row, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	request := localAgentStatusRequest(row["workspaceId"].(string), localAgentTestConversation, "full")
	if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, request.WorkspaceID, request.ConversationID, "full", nil, false); err != nil {
		t.Fatal(err)
	}
	const noTask = "E_LOCAL_AGENT_TASK_NOT_FOUND"
	denied := errLocalAgentAuthorization.Error()
	localAgentRoundTrip(t, w, r, request, noTask)

	const revoke = `{"v":1,"kind":"local-agent.revoke","protocol":"opendesk.local-agent.command.v1"}`
	if err := (&Host{}).handleLocalAgentRevocation([]byte(revoke)); err != ErrSchema {
		t.Fatalf("revocation accepted outside a negotiated Port: %v", err)
	}
	for _, invalid := range []string{
		strings.Replace(revoke, "command.v1", "command.v2", 1),
		strings.Replace(revoke, `"v":1`, `"v":"1"`, 1),
		strings.Replace(revoke, `"v":1`, `"v":1,"v":1`, 1),
		strings.Replace(revoke, `"protocol"`, `"Protocol"`, 1),
		strings.TrimSuffix(revoke, "}") + `,"payload":{}}`,
	} {
		if err := h.handleLocalAgentRevocation([]byte(invalid)); err != ErrSchema || h.localAgentRevoked.Load() {
			t.Fatalf("invalid revocation changed the Port: %s (%v)", invalid, err)
		}
	}
	approval, err := h.localAgentApprovalFor(request)
	if err != nil {
		t.Fatal(err)
	}
	runtime, err := h.localAgentFor(request, approval)
	if err != nil {
		t.Fatal(err)
	}
	rejected := request
	rejected.RequestID = "00000000-0000-4000-8000-000000000007"
	rejected.ConversationID = localAgentOtherConversation
	func() {
		h.writeMu.Lock()
		defer h.writeMu.Unlock()
		h.localAgentMu.Lock()
		defer h.localAgentMu.Unlock()
		h.enqueueLocalAgentEvent(runtime, localagent.Response{Kind: "local-agent.event", RequestID: request.RequestID,
			Result: &localagent.Result{TaskID: request.TaskID, Status: "completed", Output: "private output"}})
		frames := make(chan error, 1)
		go func() {
			if err := WriteFrame(w, MustEncode(rejected)); err != nil {
				frames <- err
				return
			}
			if err := WriteFrame(w, []byte(revoke)); err != nil {
				frames <- err
				return
			}
			// Reading the second frame proves the first one finished handling.
			frames <- WriteFrame(w, []byte(revoke))
		}()
		select {
		case err := <-frames:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("revocation blocked the Native reader")
		}
		if _, err := h.localAgentGrant(approval, request); err != errLocalAgentAuthorization {
			t.Fatalf("grant survived the latch before runtime cleanup: %v", err)
		}
	}()
	select {
	case <-runtime.ctx.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("runtime was not canceled")
	}
	if _, err := h.localAgentFor(request, approval); err != errLocalAgentAuthorization {
		t.Fatalf("queued admission survived revocation: %v", err)
	}
	if frame := readAIFrame(t, r); String(frame, "requestId") != rejected.RequestID || frame["result"] != nil {
		t.Fatalf("expected a payload-free rejection from the queue: %v", frame)
	}
	// A read of a missing Workflow AI session exercises the shared channel
	// without probing or launching a local Codex process.
	if err := WriteFrame(w, aiNativeRequest("ai.events.read")); err != nil {
		t.Fatal(err)
	}
	if frame := readAIFrame(t, r); String(frame, "kind") != "ai.response" || String(frame, "requestId") != "ai-test-1" {
		t.Fatalf("queued Local Agent output escaped or Workflow AI failed: %v", frame)
	}
	localAgentRoundTrip(t, w, r, request, denied)

	fresh, fw, fr := negotiateLocalAgent(t, cfg, localAgentVersion)
	localAgentRoundTrip(t, fw, fr, request, denied)
	t.Setenv(ConnectionEnvironment, fresh.cfg.ConnectionID)
	freshWorkspace, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	freshRequest := localAgentStatusRequest(freshWorkspace["workspaceId"].(string), request.ConversationID, "full")
	localAgentRoundTrip(t, fw, fr, freshRequest, denied)
	if _, err := LocalAgentAuthorize(fresh.cfg.ConnectionID, freshRequest.WorkspaceID, freshRequest.ConversationID, "full", nil, false); err != nil {
		t.Fatal(err)
	}
	localAgentRoundTrip(t, fw, fr, freshRequest, noTask)
	localAgentRoundTrip(t, w, r, request, denied)
}

func TestLocalAgentNativeRegrantDrainsOldAdmissionOnTheSamePort(t *testing.T) {
	h, w, r := negotiateLocalAgent(t, connectionInstallation(t), localAgentVersion)
	t.Setenv(ConnectionEnvironment, h.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	grant, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	request := localAgentStatusRequest(grant["workspaceId"].(string), localAgentTestConversation, "summary")
	if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, request.WorkspaceID, request.ConversationID, "summary", nil, false); err != nil {
		t.Fatal(err)
	}
	localAgentRoundTrip(t, w, r, request, "E_LOCAL_AGENT_TASK_NOT_FOUND")
	request.RequestID = "00000000-0000-4000-8000-000000000008"

	revoke := MustEncode(map[string]any{"v": 1, "kind": "local-agent.revoke", "protocol": localagent.Protocol})
	regrant := func(id string) []byte {
		return MustEncode(map[string]any{"v": 1, "kind": "local-agent.regrant", "protocol": localagent.Protocol, "requestId": id})
	}
	write := func(raw []byte) {
		t.Helper()
		if err := WriteFrame(w, raw); err != nil {
			t.Fatal(err)
		}
	}
	const canceled = "00000000-0000-4000-8000-000000000009"
	const current = "00000000-0000-4000-8000-000000000010"
	if err := h.handleLocalAgentRegrant(regrant("invalid")); err != ErrSchema {
		t.Fatalf("malformed regrant was accepted: %v", err)
	}
	h.localAgentWorkers.Add(1)
	released := false
	defer func() {
		if !released {
			h.localAgentWorkers.Done()
		}
	}()
	write(revoke)
	write(regrant(canceled))
	localAgentRoundTrip(t, w, r, request, errLocalAgentAuthorization.Error())
	write(aiNativeRequest("ai.events.read"))
	if frame := readAIFrame(t, r); String(frame, "kind") != "ai.response" {
		t.Fatalf("unsettled Local Agent blocked Workflow AI or acknowledged early: %v", frame)
	}
	write(revoke)
	write(regrant(current))
	write(aiNativeRequest("ai.events.read"))
	if frame := readAIFrame(t, r); String(frame, "kind") != "ai.response" {
		t.Fatalf("unexpected frame before Local Agent drain: %v", frame)
	}
	h.localAgentWorkers.Done()
	released = true
	if frame := readAIFrame(t, r); String(frame, "kind") != "local-agent.regranted" || String(frame, "requestId") != current {
		t.Fatalf("missing current regrant or accepted canceled request: %v", frame)
	}
	request.RequestID = "00000000-0000-4000-8000-000000000011"
	localAgentRoundTrip(t, w, r, request, "E_LOCAL_AGENT_TASK_NOT_FOUND")
	request.ConversationID = localAgentOtherConversation
	localAgentRoundTrip(t, w, r, request, errLocalAgentAuthorization.Error())
}

func TestLocalAgentHostCloseWaitsForPreviouslyRetiredManagers(t *testing.T) {
	h, _, _ := negotiateLocalAgent(t, connectionInstallation(t), localAgentVersion)
	// Model an already detached Manager still waiting for its run to settle.
	h.localAgentMu.Lock()
	h.localAgentDraining.Add(1)
	h.localAgentMu.Unlock()
	defer h.localAgentDraining.Done()
	closed := make(chan struct{})
	go func() {
		h.Close()
		close(closed)
	}()
	select {
	case <-h.done:
	case <-time.After(3 * time.Second):
		t.Fatal("host did not begin shutdown")
	}
	select {
	case <-closed:
		t.Fatal("host exited while a retired Manager was still settling")
	case <-time.After(50 * time.Millisecond):
	}
}

func TestLocalAgentAdmissionDefersWorkspaceOpen(t *testing.T) {
	cfg := connectionInstallation(t)
	h, w, r := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, h.cfg.ConnectionID)
	parent, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	workspace := filepath.Join(parent, "workspace")
	if err := os.Mkdir(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	grant, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	request := localAgentStatusRequest(grant["workspaceId"].(string), localAgentTestConversation, "summary")
	if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, request.WorkspaceID, request.ConversationID, "summary", nil, false); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(workspace, filepath.Join(parent, "original")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := h.localAgentApprovalFor(request); err != nil {
		t.Fatalf("frame admission should read the approval record without opening the workspace: %v", err)
	}
	localAgentRoundTrip(t, w, r, request, errLocalAgentAuthorization.Error())
	h.localAgentMu.Lock()
	defer h.localAgentMu.Unlock()
	if len(h.localAgent) != 0 {
		t.Fatal("workspace replacement created a Local Agent runtime")
	}
}

func TestLocalAgentWorkspaceProbeTimeoutPreservesCapacityAccounting(t *testing.T) {
	h := &Host{done: make(chan struct{}), localAgentWorkspaceProbes: make(chan struct{}, 1)}
	info, err := os.Stat(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	entered := make(chan struct{})
	unblock := make(chan struct{})
	t.Cleanup(func() { close(unblock) })
	answer := make(chan error, 1)
	go func() {
		got, err := h.checkLocalAgentWorkspace(10*time.Millisecond, func() (os.FileInfo, error) {
			close(entered)
			<-unblock
			return info, nil
		})
		if got != nil {
			answer <- ErrSchema
			return
		}
		answer <- err
	}()
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("workspace check did not start")
	}
	select {
	case err := <-answer:
		if err != errLocalAgentWorkspaceUnavailable {
			t.Fatalf("blocked workspace should time out without returning an identity: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("workspace check waited for the blocked system call")
	}
	if got, err := h.checkLocalAgentWorkspace(time.Second, func() (os.FileInfo, error) { return info, nil }); got != nil || err != errLocalAgentWorkspaceUnavailable {
		t.Fatalf("timed out system call released its slot before returning: %v, %v", got, err)
	}
}

func TestLocalAgentInterruptAdmissionIndependentOfStatusAndPendingReview(t *testing.T) {
	cfg := connectionInstallation(t)
	h, _, r := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, h.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	row, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	status := localAgentStatusRequest(row["workspaceId"].(string), localAgentTestConversation, "summary")
	interrupt := status
	interrupt.RequestID, interrupt.Action = "00000000-0000-4000-8000-000000000005", "interrupt"
	interrupt.ThreadID, interrupt.ExpectedTurnID = "thread-1", "turn-1"
	authorize := func(command []byte) {
		t.Helper()
		if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, status.WorkspaceID, status.ConversationID, status.ReturnMode, command, false); err != nil {
			t.Fatal(err)
		}
	}
	authorize(nil)
	approval, err := h.localAgentApprovalFor(interrupt)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.localAgentGrant(approval, interrupt); err != errLocalAgentAuthorization {
		t.Fatalf("workspace approval must not authorize an unreviewed interrupt: %v", err)
	}
	for i := range localAgentRequestLimit {
		ordinary := status
		ordinary.RequestID = fmt.Sprintf("00000000-0000-4000-8000-%012x", 200+i)
		ordinary.Action, ordinary.Title, ordinary.Prompt = "create", "Pending review", "Edit the review fixture."
		if err := h.handleChrome(MustEncode(ordinary)); err != nil {
			t.Fatal(err)
		}
	}
	unreviewed := interrupt
	unreviewed.RequestID = "00000000-0000-4000-8000-000000000007"
	if err := h.handleChrome(MustEncode(unreviewed)); err != nil {
		t.Fatal(err)
	}
	h.mu.Lock()
	waitingOrdinary, waitingReview, waitingInterrupt := h.localAgentPending, h.localAgentInterruptReviewPending, h.localAgentInterruptPending
	h.mu.Unlock()
	if waitingOrdinary != localAgentRequestLimit || waitingReview != 1 || waitingInterrupt != 0 {
		t.Fatalf("interrupt review needs an independent slot: ordinary=%d review=%d approved=%d", waitingOrdinary, waitingReview, waitingInterrupt)
	}
	command := func(index int) []byte {
		return MustEncode(map[string]any{"protocol": status.Protocol, "agent": status.Agent, "taskId": status.TaskID,
			"action": "create", "workspaceId": status.WorkspaceID, "title": "Fill normal approval capacity",
			"prompt": "Edit the review fixture.", "returnMode": status.ReturnMode,
			"requestId": fmt.Sprintf("00000000-0000-4000-8000-%012x", 100+index)})
	}
	for i := range maxLocalAgentIntents {
		authorize(command(i))
	}
	if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, status.WorkspaceID, status.ConversationID, status.ReturnMode,
		command(maxLocalAgentIntents), false); err != ErrLimit {
		t.Fatalf("ordinary approvals should stay bounded independently of interrupt: %v", err)
	}
	authorizeInterrupt := func(request localagent.Request) {
		authorize(MustEncode(map[string]any{"protocol": request.Protocol, "requestId": request.RequestID,
			"taskId": request.TaskID, "action": request.Action, "agent": request.Agent, "workspaceId": request.WorkspaceID,
			"threadId": request.ThreadID, "expectedTurnId": request.ExpectedTurnID, "returnMode": request.ReturnMode}))
	}
	// Review a stop while the original root cannot be opened. An existing
	// grant remains necessary, including its exact disclosure scope.
	retiredPath := workspace + "-temporarily-unavailable"
	if err := os.Rename(workspace, retiredPath); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Rename(retiredPath, workspace) })
	authorizeInterrupt(interrupt)
	if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, status.WorkspaceID, status.ConversationID, status.ReturnMode,
		command(0), false); err != errLocalAgentAuthorization {
		t.Fatalf("ordinary review must still open the workspace: %v", err)
	}
	if err := os.Rename(retiredPath, workspace); err != nil {
		t.Fatal(err)
	}
	changed := interrupt
	changed.ExpectedTurnID = "turn-2"
	if _, err := h.localAgentGrant(approval, changed); err != errLocalAgentAuthorization {
		t.Fatalf("interrupt approval must not carry over to a different turn: %v", err)
	}
	for range cap(h.localAgentWorkspaceProbes) {
		h.localAgentWorkspaceProbes <- struct{}{}
	}
	if grant, err := h.localAgentGrant(approval, interrupt); err != nil || grant.WorkspaceInfo != nil || grant.WorkspacePath != workspace {
		t.Fatalf("approved interrupt must not reopen the workspace: %+v (%v)", grant, err)
	}
	if _, err := h.localAgentGrant(approval, status); err != errLocalAgentWorkspaceUnavailable {
		t.Fatalf("status must still check the workspace: %v", err)
	}
	for range cap(h.localAgentWorkspaceProbes) {
		<-h.localAgentWorkspaceProbes
	}

	// Keep stdout unread until dispatch returns so status workers hold their slots.
	overflow := status
	overflow.RequestID = "00000000-0000-4000-8000-000000000006"
	overflowReview := unreviewed
	overflowReview.RequestID = "00000000-0000-4000-8000-000000000008"
	requests := []localagent.Request{status, status, overflow, interrupt, interrupt, overflowReview}
	for _, request := range requests {
		if err := h.handleChrome(MustEncode(request)); err != nil {
			t.Fatal(err)
		}
	}
	const noTask = "E_LOCAL_AGENT_TASK_NOT_FOUND"
	want := map[[2]string]int{
		{status.RequestID, noTask}:            2,
		{overflow.RequestID, "E_LIMIT"}:       1,
		{interrupt.RequestID, noTask}:         1,
		{interrupt.RequestID, "E_LIMIT"}:      1,
		{overflowReview.RequestID, "E_LIMIT"}: 1,
	}
	type receipt struct {
		response localagent.Response
		err      error
	}
	receipts := make(chan receipt, len(requests)+1)
	go func() {
		for count := 0; count < len(requests)+1; {
			var got receipt
			raw, err := ReadFrame(r)
			got.err = err
			if err == nil {
				fields, decodeErr := Decode(raw)
				if decodeErr == nil && String(fields, "kind") == "local-agent.source-check" {
					if err := h.handleChrome(sourceProof(fields, true)); err == nil {
						continue
					} else {
						got.err = err
					}
				} else {
					got.err = json.Unmarshal(raw, &got.response)
				}
			}
			receipts <- got
			count++
		}
	}()
	timeout := time.After(3 * time.Second)
	for range requests {
		select {
		case got := <-receipts:
			if got.err != nil || got.response.Error == nil {
				t.Fatalf("expected a Native error receipt, got %+v (%v)", got.response, got.err)
			}
			key := [2]string{got.response.RequestID, got.response.Error.Code}
			if want[key] == 0 {
				t.Fatalf("unexpected receipt %q", key)
			}
			want[key]--
		case <-timeout:
			t.Fatalf("timed out waiting for Native receipts: %v", want)
		}
	}
	// The exact approval advances the original waiting request without posting it again.
	authorizeInterrupt(unreviewed)
	select {
	case got := <-receipts:
		if got.err != nil || got.response.RequestID != unreviewed.RequestID || got.response.Error == nil || got.response.Error.Code != noTask {
			t.Fatalf("approved interrupt review did not reach the manager: %+v (%v)", got.response, got.err)
		}
	case <-timeout:
		t.Fatal("timed out waiting for the approved interrupt")
	}
}

func TestLocalAgentInterruptSourceProofHasReservedCapacity(t *testing.T) {
	h := &Host{
		localAgentEnabled: true, localAgentEvents: make(chan localAgentPush, 1),
		localAgentStopChecks:   make(chan localAgentPush, localAgentInterruptLimit),
		localAgentSourceChecks: make(map[string]*localAgentSourceCheck), done: make(chan struct{}),
	}
	h.localAgentEvents <- localAgentPush{}
	request := localAgentStatusRequest("workspace-test", localAgentTestConversation, "none")
	request.Action = "interrupt"
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	checked := make(chan bool, 1)
	go func() { checked <- h.proveLocalAgentSource(ctx, request) }()
	select {
	case event := <-h.localAgentStopChecks:
		event.source.answer <- true
	case <-ctx.Done():
		t.Fatal("stop proof could not enter the reserved queue")
	}
	if !<-checked || len(h.localAgentEvents) != 1 {
		t.Fatal("stop proof must complete without using the occupied event queue")
	}
}

func sourceProof(challenge Fields, allowed bool) []byte {
	return MustEncode(map[string]any{"v": 1, "kind": "local-agent.source-proof", "protocol": localagent.Protocol,
		"requestId": String(challenge, "requestId"), "nonce": String(challenge, "nonce"), "allowed": allowed})
}

func TestLocalAgentSourceProofRejectsApprovedRequestBeforeJournal(t *testing.T) {
	cfg := connectionInstallation(t)
	h, w, r := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, h.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	grant, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	request := localAgentStatusRequest(grant["workspaceId"].(string), localAgentTestConversation, "summary")
	request.Action, request.Title, request.Prompt = "create", "Fixture", "Change the authorized fixture."
	command := MustEncode(map[string]any{"protocol": request.Protocol, "requestId": request.RequestID, "taskId": request.TaskID,
		"action": request.Action, "agent": request.Agent, "workspaceId": request.WorkspaceID, "title": request.Title,
		"prompt": request.Prompt, "returnMode": request.ReturnMode})
	if _, err := LocalAgentAuthorize(h.cfg.ConnectionID, request.WorkspaceID, request.ConversationID, request.ReturnMode, command, false); err != nil {
		t.Fatal(err)
	}
	if err := WriteFrame(w, MustEncode(request)); err != nil {
		t.Fatal(err)
	}
	raw, err := ReadFrame(r)
	if err != nil {
		t.Fatal(err)
	}
	check, err := Decode(raw)
	if err != nil || String(check, "kind") != "local-agent.source-check" || String(check, "requestId") != request.RequestID ||
		!localAgentUUID.MatchString(String(check, "nonce")) {
		t.Fatalf("missing exact request challenge: %s (%v)", raw, err)
	}
	wrong := Fields{"nonce": check["nonce"], "requestId": json.RawMessage(MustEncode(localAgentOtherConversation))}
	for _, proof := range [][]byte{sourceProof(wrong, true), sourceProof(check, false), sourceProof(check, true)} {
		if err := WriteFrame(w, proof); err != nil {
			t.Fatal(err)
		}
	}
	raw, err = ReadFrame(r)
	if err != nil {
		t.Fatal(err)
	}
	var rejected localagent.Response
	if err := json.Unmarshal(raw, &rejected); err != nil || rejected.RequestID != request.RequestID || rejected.Error == nil ||
		rejected.Error.Code != "E_LOCAL_AGENT_SOURCE_CHANGED" || rejected.Error.Outcome != "" {
		t.Fatalf("expected a confirmed source rejection: %s (%v)", raw, err)
	}
	approval, err := h.localAgentApprovalFor(request)
	if err != nil {
		t.Fatal(err)
	}
	dir, err := localAgentStoreDir(h.cfg, approval)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "journal.json")); !os.IsNotExist(err) {
		t.Fatalf("source rejection loaded the task journal: %v", err)
	}
}

func TestLocalAgentNativeAuthority(t *testing.T) {
	cfg := connectionInstallation(t)
	a, aw, ar := negotiateLocalAgent(t, cfg, localAgentVersion)
	_, bw, br := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, a.cfg.ConnectionID)
	path, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	workspace := filepath.Join(path, "workspace")
	if err := os.Mkdir(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	row, err := WorkspaceAdd(workspace, "read-only")
	if err != nil {
		t.Fatal(err)
	}
	workspaceID := row["workspaceId"].(string)
	request := localAgentStatusRequest(workspaceID, localAgentTestConversation, "summary")
	denied := errLocalAgentAuthorization.Error()
	if _, err := LocalAgentAuthorize(a.cfg.ConnectionID, workspaceID, request.ConversationID, "summary", nil, false); err != errLocalAgentAuthorization {
		t.Fatalf("read-only execute grant: %v", err)
	}
	if _, err := WorkspaceAdd(workspace, "read-write"); err != nil {
		t.Fatal(err)
	}
	localAgentRoundTrip(t, aw, ar, request, denied)
	if _, err := LocalAgentAuthorize(a.cfg.ConnectionID, workspaceID, request.ConversationID, "summary", nil, false); err != nil {
		t.Fatal(err)
	}
	const noTask = "E_LOCAL_AGENT_TASK_NOT_FOUND"
	localAgentRoundTrip(t, aw, ar, request, noTask)
	localAgentRoundTrip(t, bw, br, request, denied)
	localAgentRoundTrip(t, aw, ar, localAgentStatusRequest(workspaceID, request.ConversationID, "full"), denied)
	other := localAgentStatusRequest(workspaceID, localAgentOtherConversation, "summary")
	localAgentRoundTrip(t, aw, ar, other, denied)
	if _, err := LocalAgentAuthorize("", workspaceID, other.ConversationID, "summary", nil, false); err != nil {
		t.Fatal(err)
	}
	localAgentRoundTrip(t, aw, ar, other, noTask)
	firstApproval, err := a.localAgentApprovalFor(request)
	if err != nil {
		t.Fatal(err)
	}
	first, err := a.localAgentFor(request, firstApproval)
	if err != nil {
		t.Fatal(err)
	}
	secondApproval, err := a.localAgentApprovalFor(other)
	if err != nil {
		t.Fatal(err)
	}
	second, err := a.localAgentFor(other, secondApproval)
	if err != nil {
		t.Fatal(err)
	}
	// Queue both scopes while holding stdout. Revocation must fence the first
	// even when the event was accepted before the CLI completed the mutation.
	event := localagent.Response{Kind: "local-agent.event", RequestID: request.RequestID,
		Result: &localagent.Result{TaskID: request.TaskID, Status: "completed", Output: "revoked payload"}}
	a.writeMu.Lock()
	a.enqueueLocalAgentEvent(first, event)
	event.Result = &localagent.Result{TaskID: other.TaskID, Status: "unknown", Summary: "still authorized"}
	event.Error = &localagent.ResponseError{Code: "AGENT_TIMEOUT", Outcome: "unknown"}
	a.enqueueLocalAgentEvent(second, event)
	_, revokeErr := LocalAgentRevoke(a.cfg.ConnectionID, workspaceID, request.ConversationID)
	a.writeMu.Unlock()
	if revokeErr != nil {
		t.Fatal(revokeErr)
	}
	frame, err := ReadFrame(ar)
	if err != nil {
		t.Fatal(err)
	}
	var push localagent.Response
	if err := json.Unmarshal(frame, &push); err != nil || push.V != 1 || push.Protocol != localagent.Protocol ||
		push.Kind != "local-agent.event" || push.Error != nil || push.Result == nil ||
		push.Result.Summary != "still authorized" || push.Result.Output != "" || push.Result.Status != "outcome_unknown" {
		t.Fatalf("unexpected push: %s (%v)", frame, err)
	}
	localAgentRoundTrip(t, aw, ar, request, denied)
	if _, err := LocalAgentAuthorize("", workspaceID, request.ConversationID, "summary", nil, false); err != nil {
		t.Fatal(err)
	}
	if _, err := a.localAgentGrant(first.approval, request); err != errLocalAgentAuthorization {
		t.Fatalf("regrant revived previous generation: %v", err)
	}
	if _, err := a.localAgentFor(request, firstApproval); err != errLocalAgentAuthorization {
		t.Fatalf("queued request used the new approval: %v", err)
	}
	localAgentRoundTrip(t, aw, ar, request, noTask)
	if first.ctx.Err() == nil || second.ctx.Err() != nil {
		t.Fatal("regrant did not cancel only the replaced scope")
	}
	if err := os.Rename(workspace, workspace+"-previous"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	localAgentRoundTrip(t, aw, ar, request, denied)
	if err := os.Remove(workspace); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(workspace+"-previous", workspace); err != nil {
		t.Fatal(err)
	}
	for _, access := range []string{"read-only", "read-write"} {
		if _, err := WorkspaceAdd(workspace, access); err != nil {
			t.Fatal(err)
		}
	}
	localAgentRoundTrip(t, aw, ar, request, denied)
	localAgentRoundTrip(t, aw, ar, other, denied)
}

func TestLocalAgentApprovalLeavesOlderPortWorkspaceStoreReadable(t *testing.T) {
	cfg := connectionInstallation(t)
	host, _, _ := negotiateLocalAgent(t, cfg, localAgentVersion-1)
	t.Setenv(ConnectionEnvironment, host.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	row, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	store := workspaceStorePath(host.cfg)
	before, err := os.ReadFile(store)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := LocalAgentAuthorize(host.cfg.ConnectionID, row["workspaceId"].(string), localAgentTestConversation, "summary", nil, false); err != errLocalAgentAuthorization {
		t.Fatalf("unsupported Port could change its workspace store: %v", err)
	}
	after, err := os.ReadFile(store)
	if err != nil || !bytes.Equal(before, after) || bytes.Contains(after, []byte("localAgentGrants")) {
		t.Fatalf("authorization changed the older Port's workspace store: %v", err)
	}
}

func TestLocalAgentRequiresExactTrustedIntent(t *testing.T) {
	cfg := connectionInstallation(t)
	host, _, _ := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, host.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	row, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	workspaceID := row["workspaceId"].(string)
	request := localAgentStatusRequest(workspaceID, localAgentTestConversation, "summary")
	request.Action, request.Title, request.Prompt = "create", "Review this command", "Edit the reviewed fixture."
	if _, err := LocalAgentAuthorize("", workspaceID, request.ConversationID, "summary", nil, false); err != nil {
		t.Fatal(err)
	}
	approval, err := host.localAgentApprovalFor(request)
	if err != nil {
		t.Fatal(err)
	}
	state, err := host.localAgentState()
	if err != nil {
		t.Fatal(err)
	}
	workspaceGrant, err := state.localAgentWorkspaceRecord(workspaceID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := host.awaitLocalAgentIntent(request, workspaceGrant, approval, host.localAgentEpoch.Load(), 10*time.Millisecond); err != context.DeadlineExceeded {
		t.Fatalf("standing authorization admitted an unreviewed command: %v", err)
	}
	body := MustEncode(map[string]any{"protocol": request.Protocol, "requestId": request.RequestID,
		"taskId": request.TaskID, "action": request.Action, "agent": request.Agent, "workspaceId": workspaceID,
		"title": request.Title, "prompt": request.Prompt, "returnMode": request.ReturnMode})
	if _, err := LocalAgentAuthorize("", workspaceID, request.ConversationID, "summary", body, false); err != nil {
		t.Fatal(err)
	}
	if grant, err := host.localAgentGrant(approval, request); err != nil || grant.AllowOneRepair {
		t.Fatalf("exact command changed the approved scope or did not match: %v", err)
	}
	if _, err := LocalAgentAuthorize("", workspaceID, request.ConversationID, "summary", nil, true); err != ErrSchema {
		t.Fatalf("standing consent without an exact command: %v", err)
	}
	if _, err := LocalAgentAuthorize("", workspaceID, request.ConversationID, "summary", body, true); err != nil {
		t.Fatal(err)
	}
	if grant, err := host.localAgentGrant(approval, request); err != nil || !grant.AllowOneRepair {
		t.Fatalf("consent for the reviewed command was not applied: %+v %v", grant, err)
	}
	request.Prompt += " Changed after review."
	if _, err := host.localAgentGrant(approval, request); err != errLocalAgentAuthorization {
		t.Fatalf("modified page prompt kept the prior approval: %v", err)
	}
}

func TestLocalAgentOneWayCreateWaitsForExactReviewOfNewConversation(t *testing.T) {
	cfg := connectionInstallation(t)
	h, w, r := negotiateLocalAgent(t, cfg, localAgentVersion)
	t.Setenv(ConnectionEnvironment, h.cfg.ConnectionID)
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	grant, err := WorkspaceAdd(workspace, "read-write")
	if err != nil {
		t.Fatal(err)
	}
	request := localAgentStatusRequest(grant["workspaceId"].(string), localAgentTestConversation, "none")
	request.Action, request.Title, request.Prompt = "create", "Fixture", "Reply with a marker."
	if err := WriteFrame(w, MustEncode(request)); err != nil {
		t.Fatal(err)
	}
	type frameRead struct {
		fields Fields
		err    error
	}
	frames := make(chan frameRead, 1)
	go func() {
		raw, err := ReadFrame(r)
		if err != nil {
			frames <- frameRead{err: err}
			return
		}
		fields, err := Decode(raw)
		frames <- frameRead{fields: fields, err: err}
	}()
	select {
	case got := <-frames:
		t.Fatalf("request left local review before a conversation was authorized: %+v", got)
	case <-time.After(30 * time.Millisecond):
	}
	if _, err := LocalAgentAuthorize("", request.WorkspaceID, request.ConversationID, "none", nil, false); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-frames:
		t.Fatalf("conversation authorization alone admitted the command: %+v", got)
	case <-time.After(300 * time.Millisecond):
	}
	body := MustEncode(map[string]any{"protocol": request.Protocol, "requestId": request.RequestID, "taskId": request.TaskID,
		"action": request.Action, "agent": request.Agent, "workspaceId": request.WorkspaceID, "title": request.Title,
		"prompt": request.Prompt, "returnMode": request.ReturnMode})
	if _, err := LocalAgentAuthorize("", request.WorkspaceID, request.ConversationID, "none", body, false); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-frames:
		if got.err != nil || String(got.fields, "kind") != "local-agent.source-check" || String(got.fields, "requestId") != request.RequestID {
			t.Fatalf("expected source proof only after exact approval: %+v", got)
		}
		if err := WriteFrame(w, sourceProof(got.fields, false)); err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no source challenge after exact local review")
	}
}
