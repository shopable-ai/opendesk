//go:build darwin || linux

package browserbridge

import (
	"bufio"
	"context"
	"errors"
	"net"
	"strings"
	"unicode"
)

const desktopWorkspaceStatusVersion = 1
const desktopWorkspacesList = "desktop.workspaces.list"
const desktopWorkspacesResult = "desktop.workspaces.result"

var errDesktopWorkspaceUnsupported = errors.New("E_WORKSPACE_STATUS_UNSUPPORTED")
var errDesktopWorkspaceUnavailable = errors.New("E_WORKSPACE_STATUS_UNAVAILABLE")

type desktopWorkspaceReply struct {
	V          int                `json:"v"`
	Kind       string             `json:"kind"`
	Workspaces []DesktopWorkspace `json:"workspaces"`
	Code       string             `json:"code,omitempty"`
}

// Workspaces reads the selected Host's current directory grants. An empty
// successful result is distinct from an unsupported or unconfirmed list.
func (c DesktopConnection) Workspaces(ctx context.Context) ([]DesktopWorkspace, error) {
	var rows []DesktopWorkspace
	err := c.withDesktopScope(ctx, func(current DesktopConnection, authorize func() error, socket net.Conn) error {
		if !current.workspaceStatus {
			return errDesktopWorkspaceUnsupported
		}
		stop := context.AfterFunc(ctx, func() { _ = socket.Close() })
		defer stop()
		if err := WriteLine(socket, MustEncode(map[string]any{"v": 1, "kind": desktopWorkspacesList})); err != nil {
			if err := authorize(); err != nil {
				return err
			}
			return errDesktopWorkspaceUnavailable
		}
		raw, err := ReadLine(bufio.NewReaderSize(socket, MaxBytes+2))
		if err := authorize(); err != nil {
			return err
		}
		var reply desktopWorkspaceReply
		if err != nil || decodeFilesObject(raw, &reply) != nil || reply.V != 1 || reply.Kind != desktopWorkspacesResult ||
			reply.Code != "" || reply.Workspaces == nil || len(reply.Workspaces) > maxWorkspaceDevLeaseFences {
			return errDesktopWorkspaceUnavailable
		}
		for _, row := range reply.Workspaces {
			if !row.valid() {
				return errDesktopWorkspaceUnavailable
			}
		}
		rows = reply.Workspaces
		return nil
	})
	return rows, err
}

func (w DesktopWorkspace) valid() bool {
	return w.DisplayName != "" && w.DisplayName != "." && w.DisplayName != ".." && len(w.DisplayName) <= 160 &&
		!strings.ContainsRune(w.DisplayName, '/') && strings.IndexFunc(w.DisplayName, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r)
	}) == -1 && validWorkspaceAccess(w.Access) && (!w.Temporary || w.SessionActive)
}

// serveDesktopWorkspaces runs only after local socket authentication. The Host
// uses the browser's live files service, then discards all grant and lease IDs.
func (h *Host) serveDesktopWorkspaces(c *localClient, raw []byte) {
	var request struct {
		V    int    `json:"v"`
		Kind string `json:"kind"`
	}
	if decodeFilesObject(raw, &request) != nil || request.V != 1 || request.Kind != desktopWorkspacesList {
		return
	}
	h.mu.Lock()
	ready := !h.closed && h.ready && h.localFiles
	h.mu.Unlock()
	if !ready {
		return
	}
	reply := desktopWorkspaceReply{V: 1, Kind: desktopWorkspacesResult, Workspaces: []DesktopWorkspace{}}
	rows, err := h.files.desktopWorkspaces()
	if err != nil {
		reply.Code = errDesktopWorkspaceUnavailable.Error()
	} else {
		reply.Workspaces = rows
	}
	_ = h.sendLocal(c, MustEncode(reply))
}

func (f *nativeFiles) desktopWorkspaces() ([]DesktopWorkspace, error) {
	response := f.Handle(filesRequest{V: 1, Kind: "files.request", Protocol: FilesProtocol,
		RequestID: "desktop-workspace-status", SessionID: f.sessionID, Method: "workspaces.list",
		Params: []byte("{}"), confirmWorkspaceRoots: true})
	if response.Error != nil {
		return nil, response.Error
	}
	result, _ := response.Result.(map[string]any)
	workspaces, ok := result["workspaces"].([]map[string]any)
	if !ok || f.live() != nil {
		return nil, errDesktopWorkspaceUnavailable
	}
	rows := make([]DesktopWorkspace, 0, len(workspaces))
	for _, workspace := range workspaces {
		name, _ := workspace["name"].(string)
		access, _ := workspace["access"].(string)
		temporary, _ := workspace["temporary"].(bool)
		epoch, _ := workspace["leaseEpoch"].(string)
		row := DesktopWorkspace{DisplayName: name, Access: access, Temporary: temporary, SessionActive: RequestIDValid(epoch)}
		if !row.valid() {
			return nil, errDesktopWorkspaceUnavailable
		}
		rows = append(rows, row)
	}
	return rows, nil
}
