package localagent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const (
	testRequest      = "00000000-0000-4000-8000-000000000001"
	testTask         = "00000000-0000-4000-8000-000000000002"
	testWorkspace    = "workspace-00000000-0000-4000-8000-000000000003"
	testConversation = "00000000-0000-4000-8000-000000000004"
)

func sampleRequest() Request {
	return Request{V: 1, Kind: requestKind, Protocol: Protocol, RequestID: testRequest, TaskID: testTask, Agent: "codex", Action: "create", WorkspaceID: testWorkspace, ConversationID: testConversation, Title: "A title", Prompt: "private prompt", ReturnMode: "summary"}
}

func testID(last byte) string { return testRequest[:len(testRequest)-1] + string(last) }

func TestDecodeRequest(t *testing.T) {
	req := sampleRequest()
	data, _ := json.Marshal(req)
	decoded, err := DecodeRequest(data)
	if err != nil || decoded != req {
		t.Fatalf("decoded = %#v (%v)", decoded, err)
	}
	invalid := []string{
		string(data) + " {}",
		strings.Replace(string(data), `"v":1`, `"v":1,"v":1`, 1),
		strings.Replace(string(data), `"v":1`, `"V":1`, 1),
		strings.Replace(string(data), `"v":1`, `"v":1,"threadId":""`, 1),
		strings.Replace(string(data), `"v":1`, `"v":1,"extra":null`, 1),
		strings.Replace(string(data), `"private prompt"`, `null`, 1),
		strings.Replace(string(data), testRequest, "different", 1),
		strings.Replace(string(data), `"create"`, `"status"`, 1),
	}
	for _, input := range invalid {
		if _, err := DecodeRequest([]byte(input)); err == nil {
			t.Errorf("accepted %s", input)
		}
	}
	for _, action := range []string{"continue", "fork", "steer", "interrupt", "status"} {
		candidate := req
		candidate.Action, candidate.Title = action, ""
		candidate.ThreadID, candidate.ExpectedTurnID = "thread-A", "turn-A"
		if action == "interrupt" || action == "status" || action == "fork" {
			candidate.Prompt = ""
		}
		if action == "status" {
			candidate.ThreadID, candidate.ExpectedTurnID = "", ""
		}
		wire, _ := json.Marshal(candidate)
		if _, err := DecodeRequest(wire); err != nil {
			t.Errorf("rejected %s: %v", action, err)
		}
	}
}

type fakeCall struct {
	method string
	params any
}

type fakeAgent struct {
	messages chan Message
	done     chan struct{}
	calls    chan fakeCall
	answers  chan any
	close    sync.Once
	reply    func(context.Context, string, any) (json.RawMessage, error)
}

func newFake(thread, turn string) *fakeAgent {
	a := &fakeAgent{messages: make(chan Message, 64), done: make(chan struct{}), calls: make(chan fakeCall, 32), answers: make(chan any, 8)}
	a.reply = func(_ context.Context, method string, _ any) (json.RawMessage, error) {
		switch method {
		case "thread/start", "thread/resume", "thread/fork":
			return wire(map[string]any{"thread": map[string]any{"id": thread}}), nil
		case "turn/start":
			return wire(map[string]any{"turn": map[string]any{"id": turn, "status": "inProgress"}}), nil
		case "turn/steer":
			return wire(map[string]any{"turnId": turn}), nil
		default:
			return json.RawMessage("{}"), nil
		}
	}
	return a
}

func (a *fakeAgent) Call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	a.calls <- fakeCall{method, params}
	return a.reply(ctx, method, params)
}
func (a *fakeAgent) Answer(_ json.RawMessage, answer any) error { a.answers <- answer; return nil }
func (a *fakeAgent) Reject(json.RawMessage) error               { return nil }
func (a *fakeAgent) Messages() <-chan Message                   { return a.messages }
func (a *fakeAgent) Done() <-chan struct{}                      { return a.done }
func (a *fakeAgent) Close()                                     { a.close.Do(func() { close(a.done) }) }
func (a *fakeAgent) item(thread, turn string, item map[string]any) {
	a.messages <- Message{Method: "item/completed", Params: wire(map[string]any{"threadId": thread, "turnId": turn, "item": item})}
}
func (a *fakeAgent) complete(thread, turn, status string, items ...map[string]any) {
	a.messages <- Message{Method: "turn/completed", Params: wire(map[string]any{"threadId": thread, "turn": map[string]any{"id": turn, "status": status, "items": items}})}
}

func wire(value any) json.RawMessage { data, _ := json.Marshal(value); return data }

func testManager(t *testing.T, authorize func(Request) (Grant, error), send func(Response), agents ...*fakeAgent) (*Manager, *atomic.Int32) {
	t.Helper()
	return testManagerAt(t, t.TempDir(), authorize, send, agents...)
}

func testManagerAt(t *testing.T, dir string, authorize func(Request) (Grant, error), send func(Response), agents ...*fakeAgent) (*Manager, *atomic.Int32) {
	t.Helper()
	if err := os.Chmod(dir, 0o700); err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	m := NewManager(dir, authorize, nil, send)
	m.workspaceLeaseDir = filepath.Join(t.TempDir(), "leases")
	t.Cleanup(m.Close)
	count := new(atomic.Int32)
	m.start = func(_ context.Context, workspace, stateDir string) (Agent, error) {
		index := int(count.Add(1)) - 1
		if within(workspace, stateDir) || !within(dir, stateDir) {
			t.Error("unsafe state path")
		}
		if index >= len(agents) {
			return nil, errors.New("unexpected launch")
		}
		return agents[index], nil
	}
	return m, count
}

func allow(workspace string) func(Request) (Grant, error) {
	info, err := os.Stat(workspace)
	return func(Request) (Grant, error) {
		return Grant{WorkspacePath: workspace, WorkspaceInfo: info, Generation: "generation-1", MaxReturnMode: "full", AllowOneRepair: true}, err
	}
}

func handle(t *testing.T, m *Manager, req Request) Response {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return m.Handle(ctx, req)
}

func next[T any](t *testing.T, source <-chan T) T {
	t.Helper()
	select {
	case result := <-source:
		return result
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for the expected result")
	}
	var zero T
	return zero
}

func checkCode(t *testing.T, result Response, code string) {
	t.Helper()
	if result.Error == nil || result.Error.Code != code {
		t.Fatalf("expected error %s, got %s", code, wire(result))
	}
}

func statusRequest(req Request) Request {
	req.Action, req.RequestID, req.Title, req.Prompt, req.ThreadID, req.ExpectedTurnID = "status", testID('e'), "", "", "", ""
	req.PreviousRequestID, req.RepairReceipt = "", ""
	return req
}

func waitStatus(t *testing.T, m *Manager, req Request, want string) *Result {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		result := handle(t, m, statusRequest(req))
		if result.Error != nil {
			t.Fatalf("status error: %s", wire(result))
		}
		if result.Result.Status == want {
			return result.Result
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("task never reached %s", want)
	return nil
}

func TestRunControlsForkAndScope(t *testing.T) {
	workspace, store := t.TempDir(), t.TempDir()
	first, continued, forked := newFake("thread-A", "turn-One"), newFake("thread-A", "turn-Two"), newFake("thread-B", "turn-Three")
	resumeReply := continued.reply
	continued.reply = func(ctx context.Context, method string, params any) (json.RawMessage, error) {
		if method == "thread/turns/list" {
			return wire(map[string]any{"data": []turnReceipt{{ID: "turn-One", Status: "interrupted"}}}), nil
		}
		return resumeReply(ctx, method, params)
	}
	events := make(chan Response, 32)
	m, launches := testManagerAt(t, store, allow(workspace), func(event Response) { events <- event }, first, continued, forked)
	create := sampleRequest()
	start := handle(t, m, create)
	if start.Error != nil || start.Result.ThreadID != "thread-A" || start.Result.TurnID != "turn-One" || start.Result.Status != "running" {
		t.Fatalf("start = %s", wire(start))
	}
	for _, method := range []string{"thread/start", "thread/name/set", "turn/start"} {
		call := next(t, first.calls)
		if call.method != method {
			t.Fatalf("unexpected call %s", call.method)
		}
	}
	if retry := handle(t, m, create); string(wire(retry)) != string(wire(start)) || launches.Load() != 1 {
		t.Fatalf("duplicate = %s", wire(retry))
	}
	changed := create
	changed.Prompt += " changed"
	checkCode(t, handle(t, m, changed), "REQUEST_CONFLICT")
	changed = create
	changed.ConversationID = testID('b')
	checkCode(t, handle(t, m, changed), "AUTHORIZATION_DENIED")
	checkCode(t, handle(t, m, statusRequest(changed)), "TASK_NOT_FOUND")

	control := create
	control.Action, control.Title, control.RequestID, control.ThreadID, control.ExpectedTurnID = "steer", "", testID('5'), "thread-A", "turn-Old"
	checkCode(t, handle(t, m, control), "STALE_TURN")
	cont := control
	cont.Action, cont.TaskID, cont.RequestID, cont.ExpectedTurnID = "continue", testID('b'), testID('6'), "turn-One"
	checkCode(t, handle(t, m, cont), "THREAD_BUSY")
	control.RequestID, control.ExpectedTurnID = testID('7'), "turn-One"
	if result := handle(t, m, control); result.Error != nil || result.Result.Status != "steered" {
		t.Fatalf("steer = %s", wire(result))
	}
	steer := next(t, first.calls)
	if steer.method != "turn/steer" || steer.params.(map[string]any)["expectedTurnId"] != "turn-One" {
		t.Fatalf("steer call = %#v", steer)
	}
	control.Action, control.Prompt, control.RequestID = "interrupt", "", testID('8')
	if result := handle(t, m, control); result.Error != nil || result.Result.Status != "interrupt_requested" {
		t.Fatalf("interrupt = %s", wire(result))
	}
	interrupt := next(t, first.calls)
	if interrupt.method != "turn/interrupt" || interrupt.params.(map[string]any)["turnId"] != "turn-One" {
		t.Fatalf("interrupt call = %#v", interrupt)
	}
	first.complete("thread-A", "turn-One", "interrupted")
	original := waitStatus(t, m, create, "interrupted")
	if !receiptToken.MatchString(original.RepairReceipt) {
		t.Fatal("same-manager terminal status did not carry a repair receipt")
	}
	cont.RequestID, cont.ExpectedTurnID = testID('9'), "turn-Stale"
	checkCode(t, handle(t, m, cont), "STALE_TURN")
	cont.RequestID, cont.ExpectedTurnID = testID('a'), "turn-One"
	cont.PreviousRequestID = testID('c')
	checkCode(t, handle(t, m, cont), "INVALID_REQUEST")
	cont.RepairReceipt = original.RepairReceipt
	checkCode(t, handle(t, m, cont), "STALE_TURN")
	cont.PreviousRequestID = create.RequestID
	forged := cont
	forged.RepairReceipt = strings.Repeat("0", 64)
	checkCode(t, handle(t, m, forged), "REPAIR_RECEIPT_REQUIRED")
	escalated := cont
	escalated.ReturnMode = "full"
	checkCode(t, handle(t, m, escalated), "REPAIR_REVIEW_REQUIRED")
	if result := handle(t, m, cont); result.Error != nil || result.Result.TurnID != "turn-Two" {
		t.Fatalf("continue = %s", wire(result))
	}
	if call := next(t, continued.calls); call.method != "thread/resume" {
		t.Fatalf("resume call = %#v", call)
	}
	if call := next(t, continued.calls); call.method != "thread/turns/list" || call.params.(map[string]any)["threadId"] != "thread-A" {
		t.Fatalf("latest turn call = %#v", call)
	}
	continued.complete("thread-A", "turn-Two", "completed")
	waitStatus(t, m, cont, "completed")
	additional := cont
	additional.RequestID, additional.TaskID = testID('c'), testID('d')
	checkCode(t, handle(t, m, additional), "REPAIR_REVIEW_REQUIRED")
	additional.PreviousRequestID, additional.ExpectedTurnID = cont.RequestID, "turn-Two"
	checkCode(t, handle(t, m, additional), "REPAIR_REVIEW_REQUIRED")
	fork := cont
	fork.Action, fork.RequestID, fork.TaskID, fork.ExpectedTurnID, fork.Prompt = "fork", testID('c'), testID('d'), "turn-Two", ""
	fork.PreviousRequestID, fork.RepairReceipt = "", ""
	if result := handle(t, m, fork); result.Error != nil || result.Result.ThreadID != "thread-B" || result.Result.Status != "completed" {
		t.Fatalf("fork = %s", wire(result))
	}
	call := next(t, forked.calls)
	if call.method != "thread/fork" || call.params.(map[string]any)["lastTurnId"] != "turn-Two" {
		t.Fatalf("fork call = %#v", call)
	}
	for {
		event := next(t, events)
		if event.RequestID == fork.RequestID {
			if event.Kind != eventKind || event.Result.Status != "completed" || event.Result.EventSeq == 0 {
				t.Fatalf("fork event = %s", wire(event))
			}
			break
		}
	}
	if len(forked.calls) != 0 {
		t.Fatal("fork without prompt started a turn")
	}
	m.Close()
	reopened, replayLaunches := testManagerAt(t, store, allow(workspace), nil)
	if retry := handle(t, reopened, create); string(wire(retry)) != string(wire(start)) || replayLaunches.Load() != 0 {
		t.Fatalf("persisted retry = %s", wire(retry))
	}
	waitStatus(t, reopened, fork, "completed")
}

func TestInterruptCanUseLastJournalSlotWhileSteerIsInFlight(t *testing.T) {
	agent := newFake("thread-A", "turn-One")
	reply := agent.reply
	agent.reply = func(ctx context.Context, method string, params any) (json.RawMessage, error) {
		if method == "turn/steer" {
			<-ctx.Done()
			return nil, ctx.Err()
		}
		return reply(ctx, method, params)
	}
	workspace, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	authorize := allow(workspace)
	var denyWorkspaceProbes atomic.Bool
	m, _ := testManager(t, func(req Request) (Grant, error) {
		grant, err := authorize(req)
		if req.Action == "interrupt" {
			grant.WorkspaceInfo = nil
		} else if denyWorkspaceProbes.Load() {
			return Grant{}, errors.New("workspace probe capacity exhausted")
		}
		return grant, err
	}, nil, agent)
	var sourceProofs atomic.Int32
	changedSourceID := testID('a')
	m.proveSource = func(_ context.Context, req Request) bool {
		return req.RequestID != changedSourceID || sourceProofs.Add(1) == 1
	}
	create := sampleRequest()
	if got := handle(t, m, create); got.Error != nil || got.Result.Status != "running" {
		t.Fatalf("start: %s", wire(got))
	}
	for _, method := range []string{"thread/start", "thread/name/set", "turn/start"} {
		if call := next(t, agent.calls); call.method != method {
			t.Fatalf("expected %s, got %s", method, call.method)
		}
	}
	steer := create
	steer.Action, steer.Title, steer.RequestID = "steer", "", testID('5')
	steer.ThreadID, steer.ExpectedTurnID = "thread-A", "turn-One"
	steerCtx, cancelSteer := context.WithCancel(context.Background())
	defer cancelSteer()
	steered := make(chan Response, 1)
	go func() { steered <- m.Handle(steerCtx, steer) }()
	if call := next(t, agent.calls); call.method != "turn/steer" {
		t.Fatalf("steer request: %s", call.method)
	}
	m.mu.Lock()
	for len(m.state.Requests) < regularRequestLimit {
		id := fmt.Sprintf("00000000-0000-4000-8000-%012x", 100+len(m.state.Requests))
		m.state.Requests[id] = &receipt{Scope: m.state.Requests[create.RequestID].Scope}
	}
	m.mu.Unlock()
	newRun := create
	newRun.RequestID, newRun.TaskID = testID('6'), testID('7')
	checkCode(t, handle(t, m, newRun), "JOURNAL_FULL")
	interrupt := steer
	interrupt.Action, interrupt.Prompt, interrupt.RequestID = "interrupt", "", testID('8')
	denyWorkspaceProbes.Store(true)
	stale := interrupt
	stale.RequestID, stale.ExpectedTurnID = testID('9'), "turn-Stale"
	checkCode(t, handle(t, m, stale), "STALE_TURN")
	changedSource := interrupt
	changedSource.RequestID = changedSourceID
	checkCode(t, handle(t, m, changedSource), "SOURCE_CHANGED")
	if len(agent.calls) != 0 {
		t.Fatal("an interrupt with a changed source reached Codex")
	}
	got := handle(t, m, interrupt)
	if got.Error != nil || got.Result.Status != "interrupt_requested" || got.Result.TurnID != "turn-One" {
		t.Fatalf("interrupt: %s", wire(got))
	}
	if call := next(t, agent.calls); call.method != "turn/interrupt" {
		t.Fatalf("interrupt request: %s", call.method)
	}
	if duplicate := handle(t, m, interrupt); string(wire(duplicate)) != string(wire(got)) || len(agent.calls) != 0 {
		t.Fatalf("interrupt retry did not use its durable receipt: %s", wire(duplicate))
	}
	denyWorkspaceProbes.Store(false)
	cancelSteer()
	next(t, steered)
	agent.complete("thread-A", "turn-One", "interrupted")
	waitStatus(t, m, create, "interrupted")
}

func TestContinueRejectsDivergentProviderHistoryBeforeStartingTurn(t *testing.T) {
	first, resumed := newFake("thread-A", "turn-One"), newFake("thread-A", "turn-Two")
	resumeReply := resumed.reply
	resumed.reply = func(ctx context.Context, method string, params any) (json.RawMessage, error) {
		if method == "thread/turns/list" {
			return wire(map[string]any{"data": []turnReceipt{{ID: "turn-Other", Status: "completed"}}}), nil
		}
		return resumeReply(ctx, method, params)
	}
	m, _ := testManager(t, allow(t.TempDir()), nil, first, resumed)
	create := sampleRequest()
	if reply := handle(t, m, create); reply.Error != nil {
		t.Fatalf("initial turn: %s", wire(reply))
	}
	first.complete("thread-A", "turn-One", "completed")
	waitStatus(t, m, create, "completed")
	cont := create
	cont.Action, cont.TaskID, cont.RequestID, cont.ThreadID, cont.ExpectedTurnID = "continue", testID('b'), testID('c'), "thread-A", "turn-One"
	cont.Title = ""
	checkCode(t, handle(t, m, cont), "STALE_TURN")
	for _, method := range []string{"thread/resume", "thread/turns/list"} {
		if call := next(t, resumed.calls); call.method != method {
			t.Fatalf("expected %s, got %s", method, call.method)
		}
	}
	if len(resumed.calls) != 0 {
		t.Fatal("a stale continuation called a mutation")
	}
}

func TestContinueStopsBeforeTurnWhenSourceChanges(t *testing.T) {
	first := newFake("thread-A", "turn-One")
	blocked := newFake("thread-A", "turn-NeverStarted")
	retry := newFake("thread-A", "turn-Two")
	for _, agent := range []*fakeAgent{blocked, retry} {
		reply := agent.reply
		agent.reply = func(ctx context.Context, method string, params any) (json.RawMessage, error) {
			if method == "thread/turns/list" {
				return wire(map[string]any{"data": []turnReceipt{{ID: "turn-One", Status: "completed"}}}), nil
			}
			return reply(ctx, method, params)
		}
	}
	m, _ := testManager(t, allow(t.TempDir()), nil, first, blocked, retry)
	blockedID := testID('c')
	var proofs atomic.Int32
	m.proveSource = func(_ context.Context, req Request) bool {
		return req.RequestID != blockedID || proofs.Add(1) < 3
	}
	create := sampleRequest()
	if reply := handle(t, m, create); reply.Error != nil {
		t.Fatalf("initial turn: %s", wire(reply))
	}
	first.complete("thread-A", "turn-One", "completed")
	waitStatus(t, m, create, "completed")
	cont := create
	cont.Action, cont.TaskID, cont.RequestID = "continue", testID('b'), blockedID
	cont.ThreadID, cont.ExpectedTurnID, cont.Title = "thread-A", "turn-One", ""
	checkCode(t, handle(t, m, cont), "SOURCE_CHANGED")
	for _, method := range []string{"thread/resume", "thread/turns/list"} {
		if call := next(t, blocked.calls); call.method != method {
			t.Fatalf("expected %s, got %s", method, call.method)
		}
	}
	if len(blocked.calls) != 0 {
		t.Fatal("Codex received turn/start after the source changed")
	}
	cont.TaskID, cont.RequestID = testID('d'), testID('f')
	if reply := handle(t, m, cont); reply.Error != nil || reply.Result.TurnID != "turn-Two" {
		t.Fatalf("newly reviewed continuation: %s", wire(reply))
	}
	retry.complete("thread-A", "turn-Two", "completed")
	waitStatus(t, m, cont, "completed")
}

func TestContinuePreservesLastTurnWhenWorkspaceIntentCannotBeSaved(t *testing.T) {
	first := newFake("thread-A", "turn-One")
	blocked := newFake("thread-A", "turn-NeverStarted")
	retry := newFake("thread-A", "turn-Two")
	m, _ := testManager(t, allow(t.TempDir()), nil, first, blocked, retry)
	leaseDir := m.workspaceLeaseDir
	for _, agent := range []*fakeAgent{blocked, retry} {
		reply := agent.reply
		agent.reply = func(ctx context.Context, method string, params any) (json.RawMessage, error) {
			if method != "thread/turns/list" {
				return reply(ctx, method, params)
			}
			if agent == blocked {
				if err := os.Rename(leaseDir, leaseDir+".moved"); err != nil {
					t.Error(err)
					return nil, err
				}
			}
			return wire(map[string]any{"data": []turnReceipt{{ID: "turn-One", Status: "completed"}}}), nil
		}
	}
	create := sampleRequest()
	if reply := handle(t, m, create); reply.Error != nil {
		t.Fatalf("initial turn: %s", wire(reply))
	}
	first.complete("thread-A", "turn-One", "completed")
	waitStatus(t, m, create, "completed")
	cont := create
	cont.Action, cont.TaskID, cont.RequestID, cont.ThreadID, cont.ExpectedTurnID = "continue", testID('b'), testID('c'), "thread-A", "turn-One"
	cont.Title = ""
	checkCode(t, handle(t, m, cont), "WORKSPACE_LEASE_UNAVAILABLE")
	for _, method := range []string{"thread/resume", "thread/turns/list"} {
		if call := next(t, blocked.calls); call.method != method {
			t.Fatalf("expected %s, got %s", method, call.method)
		}
	}
	if len(blocked.calls) != 0 {
		t.Fatal("Codex received turn/start before durable workspace intent")
	}
	if err := os.Rename(leaseDir+".moved", leaseDir); err != nil {
		t.Fatal(err)
	}
	cont.TaskID, cont.RequestID = testID('d'), testID('f')
	if reply := handle(t, m, cont); reply.Error != nil || reply.Result.TurnID != "turn-Two" {
		t.Fatalf("continuation after lease recovery: %s", wire(reply))
	}
	retry.complete("thread-A", "turn-Two", "completed")
	waitStatus(t, m, cont, "completed")
}

func TestManagerRejectsReplacementOfAuthorizedWorkspace(t *testing.T) {
	parent := t.TempDir()
	workspace := filepath.Join(parent, "workspace")
	if err := os.Mkdir(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	authorize := allow(workspace)
	if err := os.Rename(workspace, filepath.Join(parent, "original")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	m, launches := testManager(t, authorize, nil)
	checkCode(t, handle(t, m, sampleRequest()), "AUTHORIZATION_DENIED")
	if launches.Load() != 0 {
		t.Fatal("Codex launched against a replacement workspace")
	}
}

func TestProgressDisclosureAndReturnPolicy(t *testing.T) {
	for _, granted := range []string{"none", "summary", "full"} {
		t.Run(granted, func(t *testing.T) {
			workspace := t.TempDir()
			outside := t.TempDir()
			if err := os.Symlink(outside, filepath.Join(workspace, "escape")); err != nil {
				t.Fatal(err)
			}
			a := newFake("thread-A", "turn-One")
			base := allow(workspace)
			authorize := func(req Request) (Grant, error) {
				grant, err := base(req)
				grant.MaxReturnMode = granted
				return grant, err
			}
			m, _ := testManager(t, authorize, nil, a)
			req := sampleRequest()
			req.ReturnMode = "full"
			if got := handle(t, m, req); got.Error != nil {
				t.Fatalf("start = %s", wire(got))
			}
			a.item("thread-Other", "turn-One", map[string]any{"type": "commandExecution", "status": "completed", "exitCode": 99})
			a.item("thread-A", "turn-Old", map[string]any{"type": "commandExecution", "status": "completed", "exitCode": 99})
			a.item("thread-A", "turn-One", map[string]any{"type": "commandExecution", "status": "failed", "exitCode": 1})
			a.item("thread-A", "turn-One", map[string]any{"type": "commandExecution", "status": "completed", "exitCode": 0, "command": "SECRET COMMAND", "aggregatedOutput": "SECRET LOG", "cwd": outside})
			a.item("thread-A", "turn-One", map[string]any{"type": "fileChange", "status": "completed", "changes": []map[string]any{{"path": "src/../readme.md", "diff": "SECRET DIFF"}, {"path": filepath.Join(outside, "secret.txt")}, {"path": "escape/secret.txt"}, {"path": "../secret.txt"}}})
			a.item("thread-A", "turn-One", map[string]any{"type": "agentMessage", "phase": "commentary", "text": "SECRET COMMENTARY"})
			final := strings.Repeat("界", maxFinalBytes)
			a.complete("thread-A", "turn-One", "completed", map[string]any{"type": "agentMessage", "phase": "final_answer", "text": final})
			got := waitStatus(t, m, req, "completed")
			serialized := string(wire(got))
			for _, forbidden := range []string{"SECRET", "secret.txt", outside} {
				if strings.Contains(serialized, forbidden) {
					t.Errorf("leaked %q in result", forbidden)
				}
			}
			if granted == "none" {
				if got.Summary != "" || got.Output != "" || len(got.Events) != 0 || len(got.ObservedCommandExitCodes) != 0 {
					t.Fatal("none mode returned progress")
				}
				return
			}
			if len(got.Events) != 5 || got.Events[2].CommandStatus != "completed" || got.Events[2].ExitCode == nil || *got.Events[2].ExitCode != 0 || got.Events[3].Path != "readme.md" || !slices.Equal(got.ObservedCommandExitCodes, []int{1, 0}) {
				t.Fatalf("progress = %s", serialized)
			}
			if granted == "full" {
				if len(got.Output) != maxFinalBytes-(maxFinalBytes%len("界")) || !strings.HasPrefix(final, got.Output) {
					t.Fatal("final output was not bounded on a rune boundary")
				}
				restricted := statusRequest(req)
				restricted.ReturnMode = "summary"
				if result := handle(t, m, restricted); result.Error != nil || result.Result.Output != "" {
					t.Fatal("summary status disclosed full output")
				}
			} else if got.Output != "" {
				t.Fatal("summary mode returned model output")
			}
		})
	}
}

func TestInspectOneWayOriginalRequest(t *testing.T) {
	agent := newFake("thread-Local", "turn-Local")
	m, launches := testManager(t, allow(t.TempDir()), nil, agent)
	req := sampleRequest()
	req.ReturnMode = "none"
	if got := handle(t, m, req); got.Error != nil {
		t.Fatalf("start = %s", wire(got))
	}
	agent.complete("thread-Local", "turn-Local", "completed", map[string]any{
		"type": "agentMessage", "phase": "final_answer", "text": "WEBFLOW_ONEWAY_OK",
	})
	if got := waitStatus(t, m, req, "completed"); got.Output != "" {
		t.Fatal("the ordinary status request disclosed the local output")
	}
	probe := statusRequest(req)
	probe.Kind = inspectionKind
	probe.OriginalRequestID = req.RequestID
	got := handle(t, m, probe)
	if got.Error != nil || got.Result.ThreadID != "thread-Local" || got.Result.Output != "WEBFLOW_ONEWAY_OK" {
		t.Fatalf("inspection = %s", wire(got))
	}
	probe.OriginalRequestID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	checkCode(t, handle(t, m, probe), "TASK_NOT_FOUND")
	if launches.Load() != 1 {
		t.Fatal("inspection changed the number of launches")
	}
}

func TestRevocationAndApprovals(t *testing.T) {
	a := newFake("thread-A", "turn-One")
	workspace := t.TempDir()
	var generation atomic.Int32
	generation.Store(1)
	base := allow(workspace)
	authorize := func(req Request) (Grant, error) {
		grant, err := base(req)
		grant.Generation = string(rune('0' + generation.Load()))
		return grant, err
	}
	events := make(chan Response, 8)
	m, _ := testManager(t, authorize, func(value Response) { events <- value }, a)
	req := sampleRequest()
	if got := handle(t, m, req); got.Error != nil {
		t.Fatalf("start = %s", wire(got))
	}
	a.messages <- Message{ID: json.RawMessage("1"), Method: "item/commandExecution/requestApproval"}
	if got := string(wire(next(t, a.answers))); got != `{"decision":"cancel"}` {
		t.Fatalf("answer = %s", got)
	}
	a.messages <- Message{ID: json.RawMessage("2"), Method: "item/permissions/requestApproval"}
	if got := string(wire(next(t, a.answers))); got != `{"permissions":{},"scope":"turn"}` {
		t.Fatalf("answer = %s", got)
	}
	generation.Store(2)
	next(t, a.done)
	for {
		event := next(t, events)
		if event.Result.Status == "unknown" {
			if event.Result.Status != "unknown" || event.Result.ThreadID != "" || event.Result.TurnID != "" || len(event.Result.Events) != 0 {
				t.Fatalf("revocation = %s", wire(event))
			}
			break
		}
	}
	checkCode(t, handle(t, m, statusRequest(req)), "TASK_NOT_FOUND")
	checkCode(t, handle(t, m, req), "AUTHORIZATION_DENIED")
}

func TestUnexpectedProviderRequest(t *testing.T) {
	a := newFake("thread-A", "turn-One")
	events := make(chan Response, 8)
	m, _ := testManager(t, allow(t.TempDir()), func(value Response) { events <- value }, a)
	req := sampleRequest()
	if got := handle(t, m, req); got.Error != nil {
		t.Fatalf("start = %s", wire(got))
	}
	a.messages <- Message{ID: json.RawMessage("56"), Method: "item/tool/call", Params: json.RawMessage(`{"token":"SECRET"}`)}
	next(t, a.done)
	waitStatus(t, m, req, "unknown")
	for {
		event := next(t, events)
		if event.Result.Status == "unknown" {
			if strings.Contains(string(wire(event)), "SECRET") || !strings.Contains(event.Result.Summary, "unsupported request") {
				t.Fatalf("event = %s", wire(event))
			}
			break
		}
	}
	if len(a.answers) != 0 {
		t.Fatal("answered an unknown provider request")
	}
}

func TestStoreRecoveryAndExclusion(t *testing.T) {
	workspace, store := t.TempDir(), t.TempDir()
	m, _ := testManagerAt(t, store, allow(workspace), nil)
	req := sampleRequest()
	bound, ok := m.bind(req)
	if !ok {
		t.Fatal("expected grant")
	}
	seed := &journal{Version: 1,
		Requests: map[string]*receipt{req.RequestID: {Digest: req.digest(), Scope: bound.scope, Pending: true}},
		Tasks:    map[string]*taskRecord{req.TaskID: {Scope: bound.scope, RequestID: req.RequestID, Mode: "summary", Result: Result{TaskID: req.TaskID, ThreadID: "thread-A", TurnID: "turn-One", Status: "running"}}},
		Threads:  map[string]*threadRecord{"thread-A": {Scope: bound.scope, BusyTask: req.TaskID}},
	}
	if err := writeJournal(store, seed); err != nil {
		t.Fatal(err)
	}
	checkCode(t, handle(t, m, req), "OUTCOME_UNKNOWN")
	waitStatus(t, m, req, "unknown")
	competing, launches := testManagerAt(t, store, allow(workspace), nil)
	checkCode(t, handle(t, competing, statusRequest(req)), "STORE_BUSY")
	m.Close()
	checkCode(t, handle(t, competing, req), "OUTCOME_UNKNOWN")
	if launches.Load() != 0 {
		t.Fatal("the recovered request was replayed")
	}
	cont := req
	cont.Action, cont.RequestID, cont.TaskID, cont.Title, cont.ThreadID, cont.ExpectedTurnID = "continue", testID('5'), testID('6'), "", "thread-A", "turn-One"
	checkCode(t, handle(t, competing, cont), "THREAD_OUTCOME_UNKNOWN")
}

func TestRepairReceiptExpiresWithManager(t *testing.T) {
	workspace, store := t.TempDir(), t.TempDir()
	first := newFake("thread-A", "turn-One")
	m, _ := testManagerAt(t, store, allow(workspace), nil, first)
	req := sampleRequest()
	if result := handle(t, m, req); result.Error != nil {
		t.Fatalf("create = %s", wire(result))
	}
	first.complete("thread-A", "turn-One", "failed")
	terminal := waitStatus(t, m, req, "failed")
	if !receiptToken.MatchString(terminal.RepairReceipt) {
		t.Fatal("missing live receipt")
	}
	m.Close()

	reopened, launches := testManagerAt(t, store, allow(workspace), nil)
	if result := waitStatus(t, reopened, req, "failed"); result.RepairReceipt != "" {
		t.Fatal("a replacement manager reissued a live receipt for a prior run")
	}
	cont := req
	cont.Action, cont.RequestID, cont.TaskID, cont.Title = "continue", testID('5'), testID('6'), ""
	cont.ThreadID, cont.ExpectedTurnID = terminal.ThreadID, terminal.TurnID
	cont.PreviousRequestID, cont.RepairReceipt = req.RequestID, terminal.RepairReceipt
	checkCode(t, handle(t, reopened, cont), "REPAIR_RECEIPT_REQUIRED")
	if launches.Load() != 0 {
		t.Fatal("a repair receipt from a closed manager launched a new run")
	}
}

func TestStoreRefusesWorkspaceOrSymlinkState(t *testing.T) {
	workspace, store, outside := t.TempDir(), t.TempDir(), t.TempDir()
	inside, launches := testManagerAt(t, filepath.Join(workspace, "state"), allow(workspace), nil)
	req := sampleRequest()
	checkCode(t, handle(t, inside, req), "AUTHORIZATION_DENIED")
	if launches.Load() != 0 {
		t.Fatal("launched with state in workspace")
	}
	if err := os.Symlink(outside, filepath.Join(store, "codex")); err != nil {
		t.Fatal(err)
	}
	escaped, launches := testManagerAt(t, store, allow(workspace), nil)
	checkCode(t, handle(t, escaped, req), "STORE_UNAVAILABLE")
	if launches.Load() != 0 {
		t.Fatal("launched with symlinked state")
	}
}

func TestUnconfirmedMutationStaysUnknown(t *testing.T) {
	a := newFake("thread-A", "turn-One")
	original := a.reply
	a.reply = func(ctx context.Context, method string, params any) (json.RawMessage, error) {
		if method == "turn/start" {
			return nil, errors.New("raw provider error with SECRET")
		}
		return original(ctx, method, params)
	}
	workspace := t.TempDir()
	m, launches := testManager(t, allow(workspace), nil, a)
	req := sampleRequest()
	first := handle(t, m, req)
	checkCode(t, first, "AGENT_UNAVAILABLE")
	if first.Error.Outcome != "unknown" || strings.Contains(string(wire(first)), "SECRET") {
		t.Fatalf("response = %s", wire(first))
	}
	if retry := handle(t, m, req); string(wire(retry)) != string(wire(first)) || launches.Load() != 1 {
		t.Fatalf("retry = %s", wire(retry))
	}
	waitStatus(t, m, req, "unknown")
	m.Close()
	competing, competingLaunches := testManager(t, allow(workspace), nil)
	competing.workspaceLeaseDir = m.workspaceLeaseDir
	newRun := req
	newRun.RequestID, newRun.TaskID, newRun.ConversationID = testID('5'), testID('6'), testID('7')
	blocked := handle(t, competing, newRun)
	checkCode(t, blocked, "WORKSPACE_OUTCOME_UNKNOWN")
	if blocked.Error.Outcome != "unknown" || competingLaunches.Load() != 0 {
		t.Fatalf("cross-store recovery = %s, launches = %d", wire(blocked), competingLaunches.Load())
	}
	m, launches = testManagerAt(t, m.dir, allow(workspace), nil)
	checkCode(t, handle(t, m, req), "AGENT_UNAVAILABLE")
	if launches.Load() != 0 {
		t.Fatal("replayed a request with an uncertain outcome")
	}
	req.Action, req.RequestID, req.TaskID, req.Title, req.ThreadID, req.ExpectedTurnID = "continue", testID('5'), testID('6'), "", "thread-A", "turn-One"
	checkCode(t, handle(t, m, req), "THREAD_OUTCOME_UNKNOWN")
}

func TestWorkspaceLeaseAcrossStores(t *testing.T) {
	workspace := t.TempDir()
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(workspace, alias); err != nil {
		t.Fatal(err)
	}
	first, second := newFake("thread-A", "turn-One"), newFake("thread-B", "turn-Two")
	m, _ := testManager(t, allow(workspace), nil, first)
	competing, launches := testManager(t, allow(alias), nil, second)
	competing.workspaceLeaseDir = m.workspaceLeaseDir
	req := sampleRequest()
	writer := handle(t, m, req)
	if writer.Result == nil || writer.Result.Status != "running" {
		t.Fatalf("first writer = %s", wire(writer))
	}
	other := req
	other.RequestID, other.TaskID, other.ConversationID = testID('5'), testID('6'), testID('7')
	other.WorkspaceID = "workspace-" + testID('8')
	checkCode(t, handle(t, competing, other), "WORKSPACE_BUSY")
	if launches.Load() != 0 {
		t.Fatal("competing store launched a second writer")
	}
	first.complete("thread-A", "turn-One", "completed")
	waitStatus(t, m, req, "completed")
	checkCode(t, handle(t, competing, other), "WORKSPACE_BUSY")
	other.RequestID = testID('9')
	writer = handle(t, competing, other)
	if writer.Result == nil || writer.Result.Status != "running" || launches.Load() != 1 {
		t.Fatalf("next writer = %s, launches = %d", wire(writer), launches.Load())
	}
	second.complete("thread-B", "turn-Two", "completed")
	waitStatus(t, competing, other, "completed")
}

func TestAcknowledgedTurnTimeoutRetainsWorkspaceFence(t *testing.T) {
	workspace := t.TempDir()
	a := newFake("thread-A", "turn-One") // Acknowledges turn/start and then stalls.
	m, launches := testManager(t, allow(workspace), nil, a)
	req := sampleRequest()

	// Reserve the same durable state as Handle, then run with a short deadline.
	m.mu.Lock()
	if err := m.load(); err != nil {
		m.mu.Unlock()
		t.Fatal(err)
	}
	bound, ok := m.bind(req)
	if !ok {
		m.mu.Unlock()
		t.Fatal("could not bind test workspace")
	}
	m.state.Requests[req.RequestID] = &receipt{Scope: bound.scope, Digest: req.digest(), Pending: true}
	active, issue := m.reserveRun(req, bound)
	if issue != nil {
		m.mu.Unlock()
		t.Fatal(issue)
	}
	if !m.save() {
		active.cancel()
		active.workspaceLease.release(true)
		m.mu.Unlock()
		t.Fatal("could not checkpoint test request")
	}
	m.workers.Add(1)
	m.mu.Unlock()
	go active.executeWithTurnTimeout(100 * time.Millisecond)

	next(t, a.done)
	result := waitStatus(t, m, req, "unknown")
	if result.ThreadID != "thread-A" || result.TurnID != "turn-One" || result.Output != "" ||
		len(result.Events) != 2 || result.Events[0].Status != "running" || result.Events[1].Status != "unknown" {
		t.Fatalf("timed-out task = %s", wire(result))
	}
	if launches.Load() != 1 {
		t.Fatalf("launches = %d", launches.Load())
	}
	m.Close()

	reopened, reopenedLaunches := testManagerAt(t, m.dir, allow(workspace), nil)
	retry := handle(t, reopened, req)
	checkCode(t, retry, "AGENT_TIMEOUT")
	if retry.Error.Outcome != "unknown" || waitStatus(t, reopened, req, "unknown").EventSeq != result.EventSeq {
		t.Fatalf("persisted timeout = %s", wire(retry))
	}
	continued := req
	continued.Action, continued.RequestID, continued.TaskID, continued.Title = "continue", testID('5'), testID('6'), ""
	continued.ThreadID, continued.ExpectedTurnID = result.ThreadID, result.TurnID
	checkCode(t, handle(t, reopened, continued), "THREAD_OUTCOME_UNKNOWN")
	if reopenedLaunches.Load() != 0 {
		t.Fatal("reopened store launched an uncertain turn")
	}

	competing, competingLaunches := testManager(t, allow(workspace), nil)
	competing.workspaceLeaseDir = m.workspaceLeaseDir
	newRun := req
	newRun.RequestID, newRun.TaskID, newRun.ConversationID = testID('7'), testID('8'), testID('9')
	checkCode(t, handle(t, competing, newRun), "WORKSPACE_OUTCOME_UNKNOWN")
	if competingLaunches.Load() != 0 {
		t.Fatal("competing store launched a writer after the timeout")
	}
}

func TestTerminalCheckpointFailureRetainsWorkspaceFence(t *testing.T) {
	workspace := t.TempDir()
	agent := newFake("thread-A", "turn-One")
	m, _ := testManager(t, allow(workspace), nil, agent)
	req := sampleRequest()
	started := handle(t, m, req)
	if started.Result == nil || started.Result.Status != "running" {
		t.Fatalf("task did not start: %s", wire(started))
	}
	staging := filepath.Join(m.dir, ".journal-next")
	if err := os.Mkdir(staging, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staging, "checkpoint-unavailable"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	agent.complete("thread-A", "turn-One", "completed")
	next(t, agent.done)
	m.Close()
	m.mu.Lock()
	broken := m.broken
	m.mu.Unlock()
	if !broken {
		t.Fatal("terminal checkpoint did not fail")
	}
	competing, launches := testManager(t, allow(workspace), nil)
	competing.workspaceLeaseDir = m.workspaceLeaseDir
	req.RequestID, req.TaskID, req.ConversationID = testID('7'), testID('8'), testID('9')
	checkCode(t, handle(t, competing, req), "WORKSPACE_OUTCOME_UNKNOWN")
	if launches.Load() != 0 {
		t.Fatal("a second writer launched after the terminal checkpoint failed")
	}
}
