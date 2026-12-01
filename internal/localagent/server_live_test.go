package localagent

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// This opt-in test runs the installed CLI and may consume account usage. It
// exercises the actual permission profile, file writes, tests and durable resume.
func TestLiveCodexWorkspace(t *testing.T) {
	if os.Getenv("OPENDESK_LOCAL_AGENT_LIVE") != "1" {
		t.Skip("set OPENDESK_LOCAL_AGENT_LIVE=1 to run the installed Codex")
	}
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	workspace, home := filepath.Join(root, "project"), filepath.Join(root, "codex-state")
	for _, dir := range []string{workspace, home} {
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for name, content := range map[string]string{
		"value.txt":       "placeholder\n",
		"check-first.sh":  "set -eu\n test \"$(/bin/cat value.txt)\" = Bridge\n printf 'TEST_EXECUTED:first\\n' > tested-first.txt\n",
		"check-second.sh": "set -eu\n test \"$(/bin/cat value.txt)\" = BRIDGE\n printf 'TEST_EXECUTED:second\\n' > tested-second.txt\n",
	} {
		if err := os.WriteFile(filepath.Join(workspace, name), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	agent, err := startServer(ctx, workspace, home)
	if err != nil {
		t.Fatal(err)
	}
	defer agent.Close()
	thread := liveThreadID(t, liveCall(t, ctx, agent, "thread/start", map[string]any{}))
	first := liveTurn(t, ctx, agent, thread, "This is an isolated fixture. Use apply_patch to change only value.txt to Bridge with a final newline. Use the shell to run /bin/sh ./check-first.sh and report the actual result. Do not create the tested-first.txt marker yourself. Do not use the network.")
	assertLiveFile(t, workspace, "value.txt", "Bridge\n")
	assertLiveFile(t, workspace, "tested-first.txt", "TEST_EXECUTED:first\n")
	agent.Close()
	agent, err = startServer(ctx, workspace, home)
	if err != nil {
		t.Fatal(err)
	}
	defer agent.Close()
	resumed := liveThreadID(t, liveCall(t, ctx, agent, "thread/resume", map[string]any{"threadId": thread}))
	if resumed != thread {
		t.Fatal("thread changed during resume")
	}
	second := liveTurn(t, ctx, agent, resumed, "Fix our last change. The production rule requires all-capital BRIDGE, and /bin/sh ./check-second.sh reproduces the issue. Run that command to observe the failure, change value.txt to BRIDGE with a final newline, and run the same test again. Do not create the tested-second.txt marker yourself. Do not use the network.")
	assertLiveFile(t, workspace, "value.txt", "BRIDGE\n")
	assertLiveFile(t, workspace, "tested-second.txt", "TEST_EXECUTED:second\n")
	if first == second {
		t.Fatal("continued turn reused its predecessor ID")
	}
	fork := liveThreadID(t, liveCall(t, ctx, agent, "thread/fork", map[string]any{"threadId": thread, "lastTurnId": second}))
	if fork == thread {
		t.Fatal("fork reused the parent ID")
	}
	t.Logf("thread=%s turns=%s,%s fork=%s", thread, first, second, fork)
}

func liveCall(t *testing.T, ctx context.Context, agent Agent, method string, params map[string]any) json.RawMessage {
	t.Helper()
	raw, err := agent.Call(ctx, method, params)
	if err != nil {
		t.Fatalf("%s: %v", method, err)
	}
	return raw
}

func liveThreadID(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	var response struct{ Thread struct{ ID string } }
	if err := json.Unmarshal(raw, &response); err != nil || response.Thread.ID == "" {
		t.Fatal("invalid thread receipt")
	}
	return response.Thread.ID
}

func liveTurn(t *testing.T, ctx context.Context, agent Agent, thread, prompt string) string {
	t.Helper()
	var started struct{ Turn struct{ ID string } }
	if err := json.Unmarshal(liveCall(t, ctx, agent, "turn/start", map[string]any{"threadId": thread, "input": textInput(prompt)}), &started); err != nil || started.Turn.ID == "" {
		t.Fatal("invalid turn receipt")
	}
	files, command := false, false
	for {
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-agent.Done():
			t.Fatal("App Server disconnected")
		case message := <-agent.Messages():
			if len(message.ID) > 0 {
				t.Fatalf("unexpected approval or tool request %s", message.Method)
			}
			var event struct {
				ThreadID string
				TurnID   string
				Item     struct {
					Type, Status string
					ExitCode     *int
				}
				Turn struct {
					ID, Status string
					Error      struct{ CodexErrorInfo json.RawMessage }
				}
			}
			if json.Unmarshal(message.Params, &event) != nil || event.ThreadID != thread {
				continue
			}
			if message.Method == "item/completed" && event.TurnID == started.Turn.ID {
				files = files || (event.Item.Type == "fileChange" && event.Item.Status == "completed")
				if event.Item.Type == "commandExecution" && event.Item.ExitCode != nil {
					t.Logf("turn %s command exit=%d", event.TurnID, *event.Item.ExitCode)
					command = command || *event.Item.ExitCode == 0
				}
			}
			if message.Method == "turn/completed" && event.Turn.ID == started.Turn.ID {
				if event.Turn.Status != "completed" || !command {
					t.Fatalf("status=%s code=%s successful command=%t", event.Turn.Status, event.Turn.Error.CodexErrorInfo, command)
				}
				t.Logf("turn %s completed, fileChange notification=%t", started.Turn.ID, files)
				return started.Turn.ID
			}
		}
	}
}

func assertLiveFile(t *testing.T, workspace, name, expected string) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(workspace, name))
	if err != nil || string(raw) != expected {
		t.Fatalf("unexpected %s content: %v", name, err)
	}
	t.Logf("%s sha256=%x", name, sha256.Sum256(raw))
}
