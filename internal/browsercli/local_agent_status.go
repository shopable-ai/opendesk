package browsercli

import (
	"encoding/json"
	"io"

	"opendesk/internal/localagent"
)

const localAgentStatusUsage = "opendesk browser workspace local-agent-status --journal-id <retained-scope-id> --task-id <uuid>"

func runLocalAgentStatus(args []string, stdout, stderr io.Writer) int {
	if len(args) == 1 && (args[0] == "help" || args[0] == "--help") {
		writeJSON(stdout, map[string]string{
			"command": localAgentStatusUsage,
			"note":    "Use the exact 64-character directory name of the original scope under the installation's local-agent.v1 directory. The recorded status is a saved checkpoint. OPENDESK_NATIVE_INSTANCE selects a named installation.",
		})
		return 0
	}
	opts, err := parseOptions(args, map[string]bool{"--journal-id": true, "--task-id": true})
	if err != nil {
		return exitError(stderr, err)
	}
	snapshot, err := localagent.ReadTaskSnapshot(opts["--journal-id"], opts["--task-id"])
	if err != nil {
		return exitError(stderr, err)
	}
	encoder := json.NewEncoder(stdout)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(snapshot); err != nil {
		return exitError(stderr, err)
	}
	return 0
}
