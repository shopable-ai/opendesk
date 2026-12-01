//go:build darwin || linux

package browsercli

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opendesk/internal/browserbridge"
)

func TestLocalAgentStatusCLIWithoutNativePort(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("OPENDESK_NATIVE_INSTANCE", "")
	if err := os.Unsetenv("OPENDESK_NATIVE_INSTANCE"); err != nil {
		t.Fatal(err)
	}
	t.Setenv(browserbridge.ConnectionEnvironment, strings.Repeat("c", 32))
	id := strings.Repeat("a", 64)
	const task = "00000000-0000-4000-8000-000000000002"
	dir := filepath.Join(home, ".opendesk-browser", "native-agent-r1", "local-agent.v1", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	journal := `{"Version":1,"Requests":{"req":{"Scope":"scope","Pending":true}},"Tasks":{"` + task + `":{"Scope":"scope","RequestID":"req","Title":"secret title","Mode":"full","Result":{"taskId":"` + task + `","status":"running","eventSeq":4,"threadId":"secret thread","summary":"secret summary","output":"secret output"}}},"Threads":{}}`
	if err := os.WriteFile(filepath.Join(dir, "journal.json"), []byte(journal), 0o600); err != nil {
		t.Fatal(err)
	}
	var out, diagnostics bytes.Buffer
	args := []string{"browser", "workspace", "local-agent-status", "--journal-id", id, "--task-id", task}
	if code := Execute(args, &out, &diagnostics); code != 0 || diagnostics.Len() != 0 {
		t.Fatalf("lookup returned %d: %s", code, diagnostics.String())
	}
	var record map[string]any
	if err := json.Unmarshal(out.Bytes(), &record); err != nil || len(record) != 3 ||
		record["taskId"] != task || record["recordedStatus"] != "running" || record["eventSeq"] != float64(4) {
		t.Fatalf("unexpected lookup: %s (%v)", out.String(), err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || entries[0].Name() != "journal.json" {
		t.Fatalf("lookup created store files: %v %v", entries, err)
	}
	for _, invalid := range [][]string{
		args[:3],
		append(append([]string{}, args...), "--return-mode", "full"),
		append([]string{"browser", "--connection", strings.Repeat("c", 32)}, args[1:]...),
	} {
		out.Reset()
		diagnostics.Reset()
		if code := Execute(invalid, &out, &diagnostics); code == 0 || out.Len() != 0 || !strings.Contains(diagnostics.String(), "E_SCHEMA") {
			t.Fatalf("unexpected rejection %d: %s (%s)", code, out.String(), diagnostics.String())
		}
	}
}
