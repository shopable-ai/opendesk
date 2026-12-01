//go:build darwin || linux

package browserbridge

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"

	"opendesk/internal/localagent"
)

const maxLocalAgentApprovals = 32
const maxLocalAgentIntents = 16

var (
	localAgentUUID             = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
	localAgentDigest           = regexp.MustCompile(`^[a-f0-9]{64}$`)
	errLocalAgentAuthorization = errors.New("E_LOCAL_AGENT_AUTHORIZATION")
)

type localAgentApproval struct {
	WorkspaceID       string   `json:"workspaceId"`
	ConversationID    string   `json:"conversationId"`
	Generation        string   `json:"generation"`
	MaxReturnMode     string   `json:"maxReturnMode"`
	Device            uint64   `json:"device"`
	Inode             uint64   `json:"inode"`
	CommandDigests    []string `json:"commandDigests,omitempty"`
	AutoRepairDigests []string `json:"autoRepairDigests,omitempty"`
	InterruptDigest   string   `json:"interruptDigest,omitempty"`
}

func (approval localAgentApproval) sameScope(other localAgentApproval) bool {
	return approval.WorkspaceID == other.WorkspaceID && approval.ConversationID == other.ConversationID &&
		approval.Generation == other.Generation && approval.Device == other.Device && approval.Inode == other.Inode &&
		approval.MaxReturnMode == other.MaxReturnMode
}

func (approval localAgentApproval) permits(request localagent.Request) bool {
	// The manager verifies the receipt against its durable, same-scope task
	// and its own live receipt before reserving any new run.
	if request.Action == "status" || request.RepairReceipt != "" {
		return true
	}
	digest := request.Fingerprint()
	return (request.Action == "interrupt" && approval.InterruptDigest == digest) || slices.Contains(approval.CommandDigests, digest)
}

func localAgentReturnRank(mode string) int {
	switch mode {
	case "none":
		return 0
	case "summary":
		return 1
	case "full":
		return 2
	default:
		return -1
	}
}

func validLocalAgentApprovals(state workspaceStore) bool {
	if len(state.LocalAgentGrants) > maxLocalAgentApprovals {
		return false
	}
	seen := make(map[[2]string]bool, len(state.LocalAgentGrants))
	for _, grant := range state.LocalAgentGrants {
		key := [2]string{grant.WorkspaceID, grant.ConversationID}
		if seen[key] || !workspaceIDPattern.MatchString(grant.WorkspaceID) || !localAgentUUID.MatchString(grant.ConversationID) ||
			!localAgentUUID.MatchString(grant.Generation) || localAgentReturnRank(grant.MaxReturnMode) < 0 || grant.Device == 0 || grant.Inode == 0 ||
			len(grant.CommandDigests) > maxLocalAgentIntents || len(grant.AutoRepairDigests) > len(grant.CommandDigests) ||
			(grant.InterruptDigest != "" && !localAgentDigest.MatchString(grant.InterruptDigest)) {
			return false
		}
		for _, digest := range grant.CommandDigests {
			if !localAgentDigest.MatchString(digest) {
				return false
			}
		}
		for _, digest := range grant.AutoRepairDigests {
			if !slices.Contains(grant.CommandDigests, digest) {
				return false
			}
		}
		seen[key] = true
	}
	return true
}

func (state *workspaceStore) revokeLocalAgentApprovals(workspaceID, conversationID string) bool {
	count := len(state.LocalAgentGrants)
	state.LocalAgentGrants = slices.DeleteFunc(state.LocalAgentGrants, func(grant localAgentApproval) bool {
		return grant.WorkspaceID == workspaceID && (conversationID == "" || grant.ConversationID == conversationID)
	})
	return len(state.LocalAgentGrants) != count
}

func (state workspaceStore) localAgentWorkspaceRecord(workspaceID string) (workspaceGrant, error) {
	for _, workspace := range state.Workspaces {
		if workspace.WorkspaceID == workspaceID && workspace.Access == "read-write" {
			return workspace, nil
		}
	}
	return workspaceGrant{}, errLocalAgentAuthorization
}

func (state workspaceStore) localAgentWorkspace(workspaceID string) (workspaceGrant, error) {
	workspace, err := state.localAgentWorkspaceRecord(workspaceID)
	if err != nil {
		return workspaceGrant{}, err
	}
	if _, err := localAgentWorkspaceIdentity(workspace); err != nil {
		return workspaceGrant{}, errLocalAgentAuthorization
	}
	return workspace, nil
}

func localAgentWorkspaceIdentity(workspace workspaceGrant) (os.FileInfo, error) {
	root, err := openWorkspaceRoot(workspace)
	if err != nil {
		return nil, errLocalAgentAuthorization
	}
	defer root.Close()
	return root.Stat(".")
}

func (state workspaceStore) localAgentApprovalRecord(workspaceID, conversationID, mode string) (workspaceGrant, localAgentApproval, error) {
	for _, grant := range state.LocalAgentGrants {
		if grant.WorkspaceID != workspaceID || grant.ConversationID != conversationID {
			continue
		}
		rank := localAgentReturnRank(mode)
		if rank < 0 || rank > localAgentReturnRank(grant.MaxReturnMode) {
			break
		}
		workspace, err := state.localAgentWorkspaceRecord(workspaceID)
		if err == nil && workspace.Device == grant.Device && workspace.Inode == grant.Inode {
			return workspace, grant, nil
		}
		break
	}
	return workspaceGrant{}, localAgentApproval{}, errLocalAgentAuthorization
}

// These mutations are only reached from the trusted local CLI. The Chrome
// frame and Unix socket dispatchers expose no grant mutation method.
func LocalAgentAuthorize(connectionID, workspaceID, conversationID, maxReturnMode string, command []byte, allowOneRepair bool) (map[string]any, error) {
	if localAgentReturnRank(maxReturnMode) < 0 {
		return nil, ErrSchema
	}
	var intent localagent.Request
	if command != nil {
		var err error
		intent, err = localagent.DecodeCommand(command, conversationID)
		if err != nil || intent.WorkspaceID != workspaceID || intent.Action == "status" ||
			localAgentReturnRank(intent.ReturnMode) > localAgentReturnRank(maxReturnMode) {
			return nil, ErrSchema
		}
	}
	if allowOneRepair && (intent.ReturnMode == "none" || intent.Prompt == "" ||
		(intent.Action != "create" && intent.Action != "continue" && intent.Action != "fork")) {
		return nil, ErrSchema
	}
	return changeLocalAgentApproval(connectionID, workspaceID, conversationID, maxReturnMode, intent, allowOneRepair)
}

func LocalAgentRevoke(connectionID, workspaceID, conversationID string) (map[string]any, error) {
	return changeLocalAgentApproval(connectionID, workspaceID, conversationID, "", localagent.Request{}, false)
}

func changeLocalAgentApproval(connectionID, workspaceID, conversationID, maxReturnMode string, intent localagent.Request, allowOneRepair bool) (map[string]any, error) {
	if !workspaceIDPattern.MatchString(workspaceID) || !localAgentUUID.MatchString(conversationID) {
		return nil, ErrSchema
	}
	selectConnection := LoadClient
	if connectionID != "" {
		selectConnection = func() (Installation, error) { return LoadConnection(connectionID) }
	}
	cfg, err := selectConnection()
	if err != nil {
		return nil, err
	}
	return changeLocalAgentApprovalAt(cfg, workspaceID, conversationID, maxReturnMode, intent, allowOneRepair)
}

func changeLocalAgentApprovalAt(cfg Installation, workspaceID, conversationID, maxReturnMode string, intent localagent.Request, allowOneRepair bool) (map[string]any, error) {
	if cfg.ConnectionID == "" || verifyClientInstallation(cfg) != nil {
		return nil, errLocalAgentAuthorization
	}
	stopping := intent.RequestID != "" && intent.Action == "interrupt"
	var checkedWorkspace workspaceGrant
	if maxReturnMode != "" {
		// Older retained Hosts strictly decode the workspace store. Do not
		// add a grant unless this exact live Port recognizes the format.
		conn, auth, err := dialConnectionWithAuth(cfg)
		if err != nil {
			return nil, errLocalAgentAuthorization
		}
		_ = conn.Close()
		if Int(auth, "localAgentVersion") != localAgentVersion {
			return nil, errLocalAgentAuthorization
		}
		state, err := readWorkspaceStore(cfg)
		if err != nil {
			return nil, err
		}
		if stopping {
			// Stopping an already bound turn must remain available while an
			// OS workspace access prompt or an unavailable volume blocks opens.
			checkedWorkspace, err = state.localAgentWorkspaceRecord(workspaceID)
		} else {
			checkedWorkspace, err = state.localAgentWorkspace(workspaceID)
		}
		if err != nil {
			return nil, err
		}
	}
	release, err := lockWorkspaceStore(cfg)
	if err != nil {
		return nil, err
	}
	defer release()
	state, err := readWorkspaceStore(cfg)
	if err != nil {
		return nil, err
	}
	result := map[string]any{"connectionId": cfg.ConnectionID, "workspaceId": workspaceID, "conversationId": conversationID}
	if maxReturnMode == "" {
		result["revoked"] = true
		if !state.revokeLocalAgentApprovals(workspaceID, conversationID) {
			return result, nil
		}
	} else {
		result["authorized"] = true
		result["maxReturnMode"] = maxReturnMode
		workspace, err := state.localAgentWorkspaceRecord(workspaceID)
		if err != nil || workspace != checkedWorkspace {
			return nil, errLocalAgentAuthorization
		}
		index := slices.IndexFunc(state.LocalAgentGrants, func(grant localAgentApproval) bool {
			return grant.WorkspaceID == workspaceID && grant.ConversationID == conversationID
		})
		if index < 0 && len(state.LocalAgentGrants) >= maxLocalAgentApprovals {
			return nil, ErrLimit
		}
		grant := localAgentApproval{WorkspaceID: workspaceID, ConversationID: conversationID,
			MaxReturnMode: maxReturnMode, Device: workspace.Device, Inode: workspace.Inode}
		if index >= 0 {
			old := state.LocalAgentGrants[index]
			grant.Generation = old.Generation
			if grant.sameScope(old) {
				grant.CommandDigests = old.CommandDigests
				grant.AutoRepairDigests = old.AutoRepairDigests
				grant.InterruptDigest = old.InterruptDigest
			} else {
				grant.Generation = ""
			}
		}
		if stopping && grant.Generation == "" {
			// A stop may add only the exact interrupt digest. A new grant or
			// a disclosure-scope change still requires normal workspace review.
			return nil, errLocalAgentAuthorization
		}
		if intent.RequestID != "" {
			digest := intent.Fingerprint()
			result["requestId"], result["commandSha256"] = intent.RequestID, digest
			if intent.Action == "interrupt" {
				// This exact approval has its own slot even when the command list is full.
				grant.InterruptDigest = digest
			} else if !slices.Contains(grant.CommandDigests, digest) {
				if len(grant.CommandDigests) >= maxLocalAgentIntents {
					return nil, ErrLimit
				}
				grant.CommandDigests = append(grant.CommandDigests, digest)
			}
			if allowOneRepair && !slices.Contains(grant.AutoRepairDigests, digest) {
				grant.AutoRepairDigests = append(grant.AutoRepairDigests, digest)
			}
			result["allowOneRepair"] = slices.Contains(grant.AutoRepairDigests, digest)
		}
		if grant.Generation == "" {
			grant.Generation, err = NewID()
			if err != nil {
				return nil, err
			}
		}
		if index >= 0 {
			state.LocalAgentGrants[index] = grant
		} else {
			state.LocalAgentGrants = append(state.LocalAgentGrants, grant)
		}
	}
	if err := writeWorkspaceStore(cfg, state); err != nil {
		return nil, err
	}
	return result, nil
}

// The parent install directory outlives the ephemeral workspace grant root.
// The profile metadata is installation-wide, so only the independently minted
// Port identity can distinguish two Chrome ports of the same extension/profile.
func localAgentStoreDir(cfg Installation, approval localAgentApproval) (string, error) {
	if cfg.ConnectionID == "" || requireDir(cfg.ParentRoot) != nil {
		return "", errLocalAgentAuthorization
	}
	binding, err := json.Marshal([]string{cfg.ExtensionID, cfg.Browser, cfg.UserDataDir,
		cfg.ParentCredentialDigest, cfg.ConnectionID, digestCredential(cfg.ClientCredential), approval.WorkspaceID, approval.ConversationID})
	if err != nil {
		return "", err
	}
	key := sha256.Sum256(binding)
	base := filepath.Join(cfg.ParentRoot, "local-agent.v1")
	if err := ensureDir(base); err != nil {
		return "", err
	}
	dir := filepath.Join(base, hex.EncodeToString(key[:]))
	return dir, ensureDir(dir)
}
