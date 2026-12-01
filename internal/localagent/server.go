package localagent

import (
	"bufio"
	"context"
	"debug/elf"
	"debug/macho"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"opendesk/internal/browserai"
)

const (
	permissionProfile   = "opendesk-local-agent"
	serverCodexVersion  = "0.164.0"
	serverSystemPath    = "/usr/bin:/bin:/usr/sbin:/sbin"
	serverEnvExecutable = "/usr/bin/env"
)

// The App Server owns inference and authentication. Its tools use this separate
// profile, including deny-by-default file reads outside the authorized workspace.
const localConfig = `approval_policy = "never"
default_permissions = "opendesk-local-agent"
web_search = "disabled"
project_doc_max_bytes = 0
include_environment_context = false
allow_login_shell = false
notify = []

[shell_environment_policy]
inherit = "none"

[shell_environment_policy.set]
PATH = "/usr/bin:/bin:/usr/sbin:/sbin"

[permissions.opendesk-local-agent]
extends = ":workspace"

[permissions.opendesk-local-agent.filesystem]
":root" = "deny"
":minimal" = "read"
":tmpdir" = "deny"
":slash_tmp" = "deny"

[permissions.opendesk-local-agent.filesystem.":workspace_roots"]
".codex" = "deny"
".aws" = "deny"
".ssh" = "deny"
"**/.env" = "deny"
"**/.env.*" = "deny"

[permissions.opendesk-local-agent.network]
enabled = false

[features]
apps = false
hooks = false
plugins = false
remote_plugin = false
multi_agent = false
multi_agent_v2 = false
browser_use = false
browser_use_external = false
browser_use_full_cdp_access = false
computer_use = false
in_app_browser = false
in_app_local_automation = false
code_mode = false
code_mode_host = false
image_generation = false
goals = false
request_permissions_tool = false
skip_host_skill_discovery = true
skill_mcp_dependency_install = false
shell_snapshot = false

[cloud.skills]
enabled = false

[skills]
include_instructions = false

[skills.bundled]
enabled = false

[analytics]
enabled = false

[feedback]
enabled = false
`

const executionInstructions = "Complete the authorized coding task in this workspace. Use only the workspace and local sandboxed tools. If a dedicated edit tool is unavailable, use the sandboxed shell to edit only the necessary workspace files. Read back those files and run the relevant tests. Never request elevated access, network access, credentials, or information outside the task. Do not deploy, push, or perform irreversible operations. Report actual file changes and tests, clearly indicating failures or skipped checks."

var (
	errServerPolicy  = errors.New("E_CODEX_POLICY")
	errServerMissing = errors.New("E_CODEX_MISSING")
	errServerVersion = errors.New("E_CODEX_UNSUPPORTED")
	errServerRPC     = errors.New("E_CODEX_RPC_SCOPE")
	modelName        = regexp.MustCompile(`^[A-Za-z0-9_./-]{1,128}$`)
	routeScalar      = regexp.MustCompile(`^"([A-Za-z0-9_:/.-]+)"[ \t]*(?:#.*)?$`)
)

type Message = browserai.Message

type Agent interface {
	Call(context.Context, string, any) (json.RawMessage, error)
	Answer(json.RawMessage, any) error
	Reject(json.RawMessage) error
	Messages() <-chan Message
	Done() <-chan struct{}
	Close()
}

type localServer struct {
	Agent
	workspace    string
	closeAndWait func()
}

func (s *localServer) Close() { s.closeAndWait() }

func startServer(ctx context.Context, workspace, stateDir string) (Agent, error) {
	if !filepath.IsAbs(workspace) || !filepath.IsAbs(stateDir) || filepath.Clean(workspace) != workspace || pathsOverlap(workspace, stateDir) {
		return nil, errServerPolicy
	}
	if resolved, err := filepath.EvalSymlinks(workspace); err != nil || resolved != workspace {
		return nil, errServerPolicy
	}
	resolvedState, err := resolvePath(stateDir)
	if err != nil || pathsOverlap(workspace, resolvedState) {
		return nil, errServerPolicy
	}
	binary, err := discoverServerExecutable(workspace, resolvedState)
	if err != nil {
		return nil, err
	}
	startup, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	// The installed CLI protocol and named permission behavior are pinned.
	// A newer CLI must pass the profile probe before it is enabled here.
	if !serverVersionMatches(startup, binary) {
		return nil, errServerVersion
	}
	if err := prepareLocalCodexHome(workspace, stateDir); err != nil {
		return nil, err
	}
	// The shared transport preserves Workflow AI's launcher environment. The
	// fixed system env executable replaces PATH before exec of the absolute
	// native binary, without a shell, npm launcher, or interpreter lookup.
	rpc, err := browserai.LaunchLocalAppServerRPC(ctx, serverEnvExecutable, stateDir, stateDir, []string{
		"PATH=" + serverSystemPath, binary,
		"app-server", "--listen", "stdio://", "--strict-config",
	}, "initialize", "config/read", "thread/start", "thread/resume", "thread/fork", "thread/turns/list", "thread/name/set",
		"turn/start", "turn/steer", "turn/interrupt")
	if err != nil {
		return nil, err
	}
	failed := true
	defer func() {
		if failed {
			rpc.CloseAndWait()
		}
	}()
	if _, err := rpc.Call(startup, "initialize", map[string]any{
		"clientInfo": map[string]string{"name": "opendesk_local_agent", "title": "OpenDesk Local Agent", "version": "1.1.0"},
		"capabilities": map[string]any{"experimentalApi": true,
			"optOutNotificationMethods": []string{"item/agentMessage/delta", "item/commandExecution/outputDelta", "item/fileChange/outputDelta"}},
	}); err != nil {
		return nil, err
	}
	if err := rpc.NotifyInitialized(); err != nil {
		return nil, err
	}
	var effective struct {
		Config struct {
			MCPServers         map[string]json.RawMessage `json:"mcp_servers"`
			DefaultPermissions string                     `json:"default_permissions"`
			WebSearch          string                     `json:"web_search"`
			ModelProvider      string                     `json:"model_provider"`
		} `json:"config"`
	}
	raw, err := rpc.Call(startup, "config/read", map[string]any{"cwd": workspace, "includeLayers": false})
	if err != nil {
		return nil, err
	}
	if json.Unmarshal(raw, &effective) != nil || len(effective.Config.MCPServers) != 0 ||
		effective.Config.DefaultPermissions != permissionProfile || effective.Config.WebSearch != "disabled" || effective.Config.ModelProvider != "openai" {
		return nil, errServerPolicy
	}
	failed = false
	return &localServer{Agent: rpc, workspace: workspace, closeAndWait: rpc.CloseAndWait}, nil
}

func discoverServerExecutable(workspace, stateDir string) (string, error) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		return "", errServerVersion
	}
	uid := os.Geteuid()
	var home string
	if account, err := user.LookupId(strconv.Itoa(uid)); err == nil && filepath.IsAbs(account.HomeDir) {
		home = account.HomeDir
	}
	return selectServerExecutable(serverExecutableSlots(home), workspace, stateDir, uid)
}

func serverExecutableSlots(home string) []string {
	var slots []string
	if home != "" {
		scope := filepath.Join(home, ".local", "opt", "codex-"+serverCodexVersion, "node_modules", "@openai")
		addVendor := func(platform, arch, target string) {
			slots = append(slots, filepath.Join(scope, "codex-"+platform+"-"+arch, "vendor", target, "bin", "codex"))
		}
		switch runtime.GOOS {
		case "darwin":
			// An amd64 OpenDesk process can also run under Rosetta.
			addVendor("darwin", "arm64", "aarch64-apple-darwin")
			addVendor("darwin", "x64", "x86_64-apple-darwin")
		case "linux":
			switch runtime.GOARCH {
			case "amd64":
				addVendor("linux", "x64", "x86_64-unknown-linux-musl")
			case "arm64":
				addVendor("linux", "arm64", "aarch64-unknown-linux-musl")
			}
		}
		slots = append(slots, filepath.Join(home, ".local", "bin", "codex"))
	}
	return append(slots, "/usr/local/bin/codex", "/usr/bin/codex")
}

func selectServerExecutable(slots []string, workspace, stateDir string, uid int) (string, error) {
	blockedRoots := []string{workspace, stateDir}
	var blockedDirs []os.FileInfo
	for _, root := range blockedRoots {
		if info, err := os.Stat(root); err == nil && info.IsDir() {
			blockedDirs = append(blockedDirs, info)
		}
	}
	for _, path := range slots {
		if !filepath.IsAbs(path) || filepath.Clean(path) != path || within(workspace, path) || within(stateDir, path) {
			continue
		}
		if trustedServerPath(path, uid, blockedDirs) && nativeServerExecutable(path) {
			return path, nil
		}
	}
	return "", errServerMissing
}

func trustedServerPath(path string, uid int, blockedDirs []os.FileInfo) bool {
	for component := path; ; component = filepath.Dir(component) {
		info, err := os.Lstat(component)
		if err != nil || info.Mode().Perm()&0o022 != 0 {
			return false
		}
		// FileInfo.Sys is the Unix stat struct on the supported launch hosts.
		// Inspect its portable fields without requiring Unix types on other builds.
		stat := reflect.Indirect(reflect.ValueOf(info.Sys()))
		if stat.Kind() != reflect.Struct {
			return false
		}
		owner := stat.FieldByName("Uid")
		if !owner.CanUint() || (owner.Uint() != 0 && owner.Uint() != uint64(uid)) {
			return false
		}
		if component == path {
			links := stat.FieldByName("Nlink")
			if !info.Mode().IsRegular() || info.Mode().Perm()&0o111 == 0 ||
				info.Mode()&(os.ModeSetuid|os.ModeSetgid) != 0 || !links.CanUint() || links.Uint() != 1 {
				return false
			}
		} else {
			if !info.IsDir() {
				return false
			}
			for _, blocked := range blockedDirs {
				if os.SameFile(info, blocked) {
					return false
				}
			}
		}
		if component == filepath.Dir(component) {
			return true
		}
	}
}

func nativeServerExecutable(path string) bool {
	switch runtime.GOOS {
	case "darwin":
		if binary, err := macho.Open(path); err == nil {
			defer binary.Close()
			return binary.Type == macho.TypeExec && (binary.Cpu == macho.CpuArm64 || binary.Cpu == macho.CpuAmd64)
		}
		if binary, err := macho.OpenFat(path); err == nil {
			defer binary.Close()
			for _, arch := range binary.Arches {
				if arch.Type == macho.TypeExec && (arch.Cpu == macho.CpuArm64 || arch.Cpu == macho.CpuAmd64) {
					return true
				}
			}
		}
	case "linux":
		if binary, err := elf.Open(path); err == nil {
			defer binary.Close()
			return binary.Type == elf.ET_EXEC || binary.Type == elf.ET_DYN
		}
	}
	return false
}

type serverVersionOutput []byte

func (output *serverVersionOutput) Write(p []byte) (int, error) {
	if len(*output)+len(p) > 256 {
		return 0, errServerVersion
	}
	*output = append(*output, p...)
	return len(p), nil
}

func serverVersionMatches(ctx context.Context, binary string) bool {
	var output serverVersionOutput
	cmd := exec.CommandContext(ctx, binary, "--version")
	cmd.Dir = "/"
	cmd.Env = []string{"PATH=" + serverSystemPath}
	cmd.Stdout = &output
	cmd.WaitDelay = time.Second
	return cmd.Run() == nil && strings.TrimSpace(string(output)) == "codex-cli "+serverCodexVersion
}

func pathsOverlap(a, b string) bool {
	isWithin := func(parent, child string) bool {
		rel, err := filepath.Rel(parent, child)
		return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
	}
	return isWithin(a, b) || isWithin(b, a)
}

func prepareLocalCodexHome(workspace, home string) error {
	if err := privateDir(home); err != nil {
		return errServerPolicy
	}
	root := os.Getenv("CODEX_HOME")
	if root == "" {
		userHome, err := os.UserHomeDir()
		if err != nil {
			return errServerPolicy
		}
		root = filepath.Join(userHome, ".codex")
	}
	root, err := filepath.EvalSymlinks(root)
	if err != nil || !filepath.IsAbs(root) || pathsOverlap(root, workspace) || pathsOverlap(root, home) {
		return errServerPolicy
	}
	config, err := localModelRoute(filepath.Join(root, "config.toml"))
	if err != nil {
		return err
	}
	// Codex opens its normal file-auth reference itself. The bridge never opens
	// the credential file, asks for token data over RPC, or sends it to Chrome.
	if err := linkFileAuth(home, root); err != nil {
		return err
	}
	if _, err := os.Lstat(filepath.Join(home, "environments.toml")); !os.IsNotExist(err) {
		return errServerPolicy
	}
	// Explicitly untrust each path that could be resolved as a project root.
	// Only this generated config enters the isolated home. Existing global
	// MCP servers, instructions, hooks, skills and profiles are not inherited.
	var projects strings.Builder
	for dir := workspace; ; dir = filepath.Dir(dir) {
		projects.WriteString("\n[projects." + strconv.Quote(dir) + "]\ntrust_level = \"untrusted\"\n")
		if dir == filepath.Dir(dir) {
			break
		}
	}
	f, err := os.CreateTemp(home, ".config-*")
	if err != nil {
		return errServerPolicy
	}
	defer os.Remove(f.Name())
	_, writeErr := io.WriteString(f, config+localConfig+projects.String())
	closeErr := f.Close()
	if writeErr != nil || closeErr != nil || os.Rename(f.Name(), filepath.Join(home, "config.toml")) != nil {
		return errServerPolicy
	}
	return nil
}

func linkFileAuth(home, root string) error {
	path, source := filepath.Join(home, "auth.json"), filepath.Join(root, "auth.json")
	if info, err := os.Stat(source); err == nil {
		if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
			return errServerPolicy
		}
		if err := os.Symlink(source, path); err != nil {
			target, linkErr := os.Readlink(path)
			if linkErr != nil || target != source {
				return errServerPolicy
			}
		}
		return nil
	} else if !os.IsNotExist(err) {
		return errServerPolicy
	}
	if target, err := os.Readlink(path); err == nil && target == source {
		if os.Remove(path) != nil {
			return errServerPolicy
		}
	} else if !os.IsNotExist(err) {
		return errServerPolicy
	}
	return nil
}

// Only simple root-level, noncredential settings are selected. This avoids
// copying a user config with executable plugin/MCP settings or auth headers.
func localModelRoute(path string) (string, error) {
	const fixed = "model_provider = \"openai\"\n"
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return fixed, nil
	}
	if err != nil {
		return "", errServerPolicy
	}
	defer f.Close()
	var config strings.Builder
	config.WriteString(fixed)
	seen := map[string]bool{}
	scanner := bufio.NewScanner(io.LimitReader(f, 128<<10))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if strings.HasPrefix(line, "[") {
			break
		}
		key, raw, ok := strings.Cut(line, "=")
		key = strings.TrimSpace(key)
		if !ok || (key != "model" && key != "model_provider" && key != "openai_base_url" && key != "cli_auth_credentials_store") {
			continue
		}
		found := routeScalar.FindStringSubmatch(strings.TrimSpace(raw))
		if len(found) != 2 || seen[key] {
			return "", errServerPolicy
		}
		seen[key] = true
		value := found[1]
		switch key {
		case "model":
			if !modelName.MatchString(value) {
				return "", errServerPolicy
			}
		case "model_provider":
			if value != "openai" {
				return "", errServerPolicy
			}
			continue
		case "openai_base_url":
			endpoint, err := url.Parse(value)
			if err != nil || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.Fragment != "" ||
				(value != "https://api.openai.com/v1" && value != "https://api.openai.com/v1/" &&
					value != "http://127.0.0.1:10100/v1" && value != "http://127.0.0.1:10100/v1/") {
				return "", errServerPolicy
			}
		case "cli_auth_credentials_store":
			if value != "file" && value != "keyring" && value != "auto" {
				return "", errServerPolicy
			}
		}
		config.WriteString(key + " = " + strconv.Quote(value) + "\n")
	}
	if scanner.Err() != nil {
		return "", errServerPolicy
	}
	return config.String(), nil
}

func (s *localServer) Call(ctx context.Context, method string, value any) (json.RawMessage, error) {
	input, ok := value.(map[string]any)
	if !ok {
		return nil, errServerRPC
	}
	params := make(map[string]any)
	var fields []string
	switch method {
	case "thread/start":
		params["ephemeral"] = false
		params["environments"] = []map[string]any{{"environmentId": "local", "cwd": s.workspace, "runtimeWorkspaceRoots": []string{s.workspace}}}
		params["selectedCapabilityRoots"] = []any{}
		params["dynamicTools"] = []any{}
	case "thread/resume":
		fields = []string{"threadId"}
		params["excludeTurns"] = true
	case "thread/fork":
		fields = []string{"threadId", "lastTurnId"}
		params["excludeTurns"] = true
		params["ephemeral"] = false
		params["deferGoalContinuation"] = true
	case "thread/turns/list":
		fields = []string{"threadId"}
		params["limit"] = 1
		params["sortDirection"] = "desc"
		params["itemsView"] = "notLoaded"
	case "thread/name/set":
		fields = []string{"threadId", "name"}
	case "turn/start":
		fields = []string{"threadId", "input"}
		params["environments"] = []map[string]any{{"environmentId": "local", "cwd": s.workspace, "runtimeWorkspaceRoots": []string{s.workspace}}}
	case "turn/steer":
		fields = []string{"threadId", "expectedTurnId", "input"}
	case "turn/interrupt":
		fields = []string{"threadId", "turnId"}
	default:
		return nil, errServerRPC
	}
	if len(input) != len(fields) {
		return nil, errServerRPC
	}
	for _, field := range fields {
		if _, ok := input[field]; !ok {
			return nil, errServerRPC
		}
		params[field] = input[field]
	}
	thread := method == "thread/start" || method == "thread/resume" || method == "thread/fork"
	if thread || method == "turn/start" {
		params["cwd"] = s.workspace
		params["runtimeWorkspaceRoots"] = []string{s.workspace}
		params["permissions"] = permissionProfile
		params["approvalPolicy"] = "never"
		params["approvalsReviewer"] = "user"
	}
	if thread {
		params["modelProvider"] = "openai"
		params["developerInstructions"] = executionInstructions
	}
	raw, err := s.Agent.Call(ctx, method, params)
	if err != nil {
		return nil, err
	}
	if thread && !s.validThreadPolicy(raw) {
		s.Close()
		return nil, errServerPolicy
	}
	return raw, nil
}

func (s *localServer) validThreadPolicy(raw json.RawMessage) bool {
	var response struct {
		Cwd                   string
		RuntimeWorkspaceRoots *[]string
		InstructionSources    *[]string
		ModelProvider         string
		ApprovalPolicy        string
		ApprovalsReviewer     string
		Sandbox               struct {
			Type                string
			NetworkAccess       *bool
			ExcludeSlashTmp     *bool
			ExcludeTmpdirEnvVar *bool
			WritableRoots       *[]string
		}
		ActivePermissionProfile struct {
			ID      string
			Extends string
		}
		Thread struct {
			Environments *[]struct {
				EnvironmentID         string
				Cwd                   string
				RuntimeWorkspaceRoots []string
			}
		}
	}
	if json.Unmarshal(raw, &response) != nil || response.Cwd != s.workspace || response.RuntimeWorkspaceRoots == nil ||
		response.InstructionSources == nil || len(*response.InstructionSources) != 0 || response.ModelProvider != "openai" ||
		response.ApprovalPolicy != "never" || response.ApprovalsReviewer != "user" || response.Sandbox.Type != "workspaceWrite" ||
		response.Sandbox.NetworkAccess == nil || *response.Sandbox.NetworkAccess || response.Sandbox.ExcludeSlashTmp == nil || !*response.Sandbox.ExcludeSlashTmp ||
		response.Sandbox.ExcludeTmpdirEnvVar == nil || !*response.Sandbox.ExcludeTmpdirEnvVar || response.Sandbox.WritableRoots == nil || len(*response.Sandbox.WritableRoots) != 0 ||
		response.ActivePermissionProfile.ID != permissionProfile ||
		response.ActivePermissionProfile.Extends != ":workspace" || response.Thread.Environments == nil || len(*response.Thread.Environments) != 1 {
		return false
	}
	roots := *response.RuntimeWorkspaceRoots
	local := (*response.Thread.Environments)[0]
	return len(roots) == 1 && roots[0] == s.workspace && local.EnvironmentID == "local" && local.Cwd == s.workspace &&
		len(local.RuntimeWorkspaceRoots) == 1 && local.RuntimeWorkspaceRoots[0] == s.workspace
}
