//go:build darwin && cgo

package machost

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func intentFrame(scope string, generation int, op string) string {
	return fmt.Sprintf(`{"version":"1.16.0","kind":"request","requestId":"receipt","sessionId":"test","windowId":"manager","operation":%q,"payload":{"showIntent":{"scope":%q,"generation":%d}}}`, op, scope, generation)
}

func captureIntentReceipt(t *testing.T, frame string) string {
	t.Helper()
	var output bytes.Buffer
	hostOutput.Lock()
	hostOutput.writer = &output
	hostOutput.Unlock()
	defer func() { hostOutput.Lock(); hostOutput.writer = nil; hostOutput.Unlock() }()
	receiveShowIntentFrame(frame)
	var result struct {
		Result struct {
			Outcome string `json:"outcome"`
		} `json:"result"`
	}
	if err := json.Unmarshal(output.Bytes(), &result); err != nil {
		t.Fatalf("receipt: %s: %v", output.String(), err)
	}
	return result.Result.Outcome
}

func TestShowIntentIngressRevokesQueuedCommitWithoutMainLoop(t *testing.T) {
	scope := t.Name()
	if got := captureIntentReceipt(t, intentFrame(scope, 1, "revokeShow")); got != "revoked-before-commit" {
		t.Fatal(got)
	}
	effects := 0
	if withShowIntentCommit(intentFrame(scope, 0, "show"), func() { effects++ }) || effects != 0 {
		t.Fatal("revoked Show committed effects")
	}
	// Stale revocation cannot lower the floor.
	captureIntentReceipt(t, intentFrame(scope, 0, "revokeShow"))
	if withShowIntentCommit(intentFrame(scope, 0, "show"), func() { effects++ }) {
		t.Fatal("stale generation was accepted")
	}
	if !withShowIntentCommit(intentFrame(scope, 1, "show"), func() { effects++ }) || effects != 1 {
		t.Fatal("current generation cannot commit")
	}
	if got := captureIntentReceipt(t, intentFrame(scope, 2, "revokeShow")); got != "already-committed" {
		t.Fatal(got)
	}
	// A different window instance's scope remains independent.
	if !withShowIntentCommit(intentFrame(scope+"-new", 0, "show"), func() {}) {
		t.Fatal("scope leaked across window instances")
	}
}

func TestShowIntentReceiptWaitsForCommittedBoundary(t *testing.T) {
	scope := t.Name()
	entered, release, finished := make(chan struct{}), make(chan struct{}), make(chan bool, 1)
	go func() {
		finished <- withShowIntentCommit(intentFrame(scope, 0, "show"), func() { close(entered); <-release })
	}()
	<-entered
	receipt := make(chan string, 1)
	go func() { receipt <- captureIntentReceipt(t, intentFrame(scope, 1, "revokeShow")) }()
	select {
	case <-receipt:
		t.Fatal("acknowledged revocation while native effects still executing")
	case <-time.After(20 * time.Millisecond):
	}
	close(release)
	if !<-finished {
		t.Fatal("commit was rejected after it began")
	}
	select {
	case outcome := <-receipt:
		if outcome != "already-committed" {
			t.Fatal(outcome)
		}
	case <-time.After(time.Second):
		t.Fatal("receipt blocked after commit")
	}
	if withShowIntentCommit(intentFrame(scope, 0, "show"), func() { t.Error("late effects") }) {
		t.Fatal("acknowledged floor not applied")
	}
}

func TestShowIntentDiagnosticPauseUsesRealRevocation(t *testing.T) {
	base := filepath.Join(t.TempDir(), "gate")
	t.Setenv("OPENDESK_UI_DEBUG_MANAGED_SHOW_GATE", base)
	if err := os.WriteFile(base+".arm", nil, 0600); err != nil {
		t.Fatal(err)
	}
	done := make(chan bool, 1)
	go func() {
		done <- withShowIntentCommit(intentFrame(t.Name(), 0, "show"), func() { t.Error("revoked native commit performed effects") })
	}()
	deadline := time.Now().Add(time.Second)
	for {
		if _, err := os.Stat(base + ".waiting"); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("pause not reached")
		}
		time.Sleep(time.Millisecond)
	}
	if got := captureIntentReceipt(t, intentFrame(t.Name(), 1, "revokeShow")); got != "revoked-before-commit" {
		t.Fatal(got)
	}
	if err := os.WriteFile(base+".release", nil, 0600); err != nil {
		t.Fatal(err)
	}
	select {
	case accepted := <-done:
		if accepted {
			t.Fatal("paused Show ignored accepted revoke")
		}
	case <-time.After(time.Second):
		t.Fatal("diagnostic pause not released")
	}
}

func TestManagedShowNativeProtocolCancellationCode(t *testing.T) {
	scope := t.Name()
	captureIntentReceipt(t, intentFrame(scope, 1, "revokeShow"))
	var output bytes.Buffer
	hostOutput.Lock()
	hostOutput.writer = &output
	hostOutput.Unlock()
	defer func() { hostOutput.Lock(); hostOutput.writer = nil; hostOutput.Unlock() }()
	if withShowIntentCommit(intentFrame(scope, 0, "show"), func() { t.Error("revoked Show committed") }) {
		t.Fatal("stale Show accepted")
	}
	var frame struct {
		Version   string `json:"version"`
		Kind      string `json:"kind"`
		RequestID string `json:"requestId"`
		OK        bool   `json:"ok"`
		Error     struct {
			Code      string `json:"code"`
			Operation string `json:"operation"`
			WindowID  string `json:"windowId"`
		} `json:"error"`
	}
	if err := json.Unmarshal(output.Bytes(), &frame); err != nil {
		t.Fatalf("native frame: %s: %v", output.String(), err)
	}
	if frame.Version != "1.16.0" || frame.Kind != "response" || frame.RequestID != "receipt" || frame.OK || frame.Error.Code != "UI_CANCELED" || frame.Error.Operation != "show" || frame.Error.WindowID != "manager" {
		t.Fatalf("wrong native error frame: %s", output.String())
	}
}
