//go:build darwin || linux

package localagent

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"opendesk/internal/browserai"
)

func TestActiveRevocationStopsCodexCommand(t *testing.T) {
	for _, separateSession := range []bool{false, true} {
		t.Run(fmt.Sprintf("separateSession=%t", separateSession), func(t *testing.T) {
			workspace := t.TempDir()
			base := allow(workspace)
			var revoked atomic.Bool
			authorize := func(req Request) (Grant, error) {
				if revoked.Load() {
					return Grant{}, errors.New("grant revoked")
				}
				return base(req)
			}
			events := make(chan Response, 8)
			m, _ := testManager(t, authorize, func(event Response) { events <- event })
			exe, err := os.Executable()
			if err != nil {
				t.Fatal(err)
			}
			var launches atomic.Int32
			m.start = func(ctx context.Context, workspace, stateDir string) (Agent, error) {
				launches.Add(1)
				rpc, err := browserai.LaunchLocalAppServerRPC(ctx, exe, workspace, stateDir,
					[]string{"-test.run=^TestRevocationAppServerHelper$", "--", fmt.Sprint(separateSession), "revocation-helper"},
					"thread/start", "thread/name/set", "turn/start")
				if err != nil {
					return nil, err
				}
				return &localServer{Agent: rpc, workspace: workspace, closeAndWait: rpc.CloseAndWait}, nil
			}
			req := sampleRequest()
			if got := handle(t, m, req); got.Error != nil || got.Result.Status != "running" {
				t.Fatalf("start = %s", wire(got))
			}
			if _, err := os.Stat(filepath.Join(workspace, "began.txt")); err != nil {
				t.Fatal(err)
			}
			// The peer is already running during revocation and writes the gate
			// only after Desktop has recorded the revoked task as unknown.
			gateCtx, cancelGate := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancelGate()
			gate := exec.CommandContext(gateCtx, "/bin/sh", "-c", "read -r line && touch gate.txt")
			gate.Dir = workspace
			gateInput, err := gate.StdinPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := gate.Start(); err != nil {
				gateInput.Close()
				t.Fatal(err)
			}
			t.Cleanup(func() {
				_ = gateInput.Close()
				_ = gate.Process.Kill()
				_ = gate.Wait()
			})
			revoked.Store(true)
			checkCode(t, handle(t, m, statusRequest(req)), "AUTHORIZATION_DENIED")
			for event := next(t, events); ; event = next(t, events) {
				if event.Result != nil && event.Result.Status == "unknown" {
					if event.Result.ThreadID != "" || event.Result.TurnID != "" || event.Result.Output != "" {
						t.Fatalf("revocation disclosed task details: %s", wire(event))
					}
					break
				}
			}
			if _, err := fmt.Fprintln(gateInput, "continue"); err != nil {
				t.Fatal(err)
			}
			if err := gate.Wait(); err != nil {
				t.Fatalf("unrelated process did not survive revocation: %v", err)
			}
			time.Sleep(400 * time.Millisecond)
			if _, err := os.Stat(filepath.Join(workspace, "late.txt")); !os.IsNotExist(err) {
				t.Fatalf("revoked command reached its delayed write: stat error = %v", err)
			}
			checkCode(t, handle(t, m, req), "AUTHORIZATION_DENIED")
			if launches.Load() != 1 {
				t.Fatalf("unexpected replays: %d launches", launches.Load())
			}
		})
	}
}

func TestRevocationAppServerHelper(t *testing.T) {
	if os.Args[len(os.Args)-1] != "revocation-helper" {
		return
	}
	input := bufio.NewScanner(os.Stdin)
	for input.Scan() {
		var req struct {
			ID     json.RawMessage
			Method string
		}
		if err := json.Unmarshal(input.Bytes(), &req); err != nil {
			t.Fatal(err)
		}
		result := json.RawMessage(`{}`)
		switch req.Method {
		case "thread/start":
			cwd, err := os.Getwd()
			if err != nil {
				t.Fatal(err)
			}
			roots := []string{cwd}
			result = wire(map[string]any{
				"cwd": cwd, "runtimeWorkspaceRoots": roots, "instructionSources": []string{},
				"modelProvider": "openai", "approvalPolicy": "never", "approvalsReviewer": "user",
				"sandbox": map[string]any{"type": "workspaceWrite", "networkAccess": false, "excludeSlashTmp": true,
					"excludeTmpdirEnvVar": true, "writableRoots": []string{}},
				"activePermissionProfile": map[string]string{"id": permissionProfile, "extends": ":workspace"},
				"thread": map[string]any{"id": "thread-A", "environments": []map[string]any{
					{"environmentId": "local", "cwd": cwd, "runtimeWorkspaceRoots": roots},
				}},
			})
		case "turn/start":
			// The command has its own group or session and forks a shell child.
			// A finite polling loop also cleans up if the regression fails.
			sh := exec.Command("/bin/sh", "-c", `/bin/sh -c '
				: > began.txt
				for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
					if [ -f gate.txt ]; then : > late.txt; exit; fi
					/bin/sleep 0.1
				done' & wait`)
			if os.Args[len(os.Args)-2] == "true" {
				sh.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
			} else {
				sh.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
			}
			if err := sh.Start(); err != nil {
				t.Fatal(err)
			}
			limit := time.Now().Add(time.Second)
			for {
				if _, err := os.Stat("began.txt"); err == nil {
					break
				}
				if time.Now().After(limit) {
					t.Fatal("shell never started")
				}
				time.Sleep(5 * time.Millisecond)
			}
			result = json.RawMessage(`{"turn":{"id":"turn-One","status":"inProgress"}}`)
		}
		fmt.Printf("{\"id\":%s,\"result\":%s}\n", req.ID, result)
	}
	os.Exit(0)
}
