//go:build darwin || linux

package browserbridge

import "bufio"

const workspaceChanged = "workspace.changed"

// Just like the project notification, a catalog hint is optional. The grant
// has already been revoked, including when the selected Host is unavailable.
func notifyWorkspaceChanged(cfg Installation) bool {
	conn, err := dialConnection(cfg)
	if err != nil {
		return false
	}
	defer conn.Close()
	if err := WriteLine(conn, MustEncode(map[string]any{"v": 1, "kind": workspaceChanged})); err != nil {
		return false
	}
	reply, err := ReadLine(bufio.NewReaderSize(conn, MaxBytes+2))
	if err != nil {
		return false
	}
	ack, err := Decode(reply)
	return err == nil && Int(ack, "v") == 1 && String(ack, "kind") == workspaceChanged && Bool(ack, "ok")
}

func (h *Host) serveWorkspaceChanged(c *localClient, raw []byte) {
	var request struct {
		V    int    `json:"v"`
		Kind string `json:"kind"`
	}
	if decodeFilesObject(raw, &request) != nil || request.V != 1 || request.Kind != workspaceChanged {
		return
	}
	h.mu.Lock()
	ready := !h.closed && h.ready && h.localFiles
	h.mu.Unlock()
	if !ready {
		return
	}
	// Resend the existing session state so Chrome re-reads its own catalog.
	if err := h.sendChrome(MustEncode(h.files.state())); err == nil {
		_ = h.sendLocal(c, MustEncode(map[string]any{"v": 1, "kind": workspaceChanged, "ok": true}))
	}
}

// Only the authenticated Chrome port reaches this dispatcher. Local socket
// clients retain the original ten Browser RPCs and cannot grant workspaces or
// call these methods. The extension keeps this port behind its trusted UI.
func (h *Host) handleFiles(raw []byte) error {
	request, err := decodeFilesRequest(raw)
	if err != nil {
		return ErrSchema
	}
	h.mu.Lock()
	if !h.ready || !h.localFiles || h.closed {
		h.mu.Unlock()
		return ErrClosed
	}
	if h.filesPending >= 4 {
		h.mu.Unlock()
		response := newFilesResponse(request)
		response.Error = filesFailure("E_FILES_BUSY")
		return h.sendChrome(MustEncode(response))
	}
	h.filesPending++
	manager := h.files
	h.mu.Unlock()
	go func() {
		response := manager.Handle(request)
		h.mu.Lock()
		h.filesPending--
		live := !h.closed && h.ready && h.localFiles
		h.mu.Unlock()
		if live {
			_ = h.sendChrome(MustEncode(response))
		}
	}()
	return nil
}
