package browserbridge

import (
	"context"
	"errors"
	"os"
	"regexp"
	"sort"
	"strings"
)

// DesktopConnection carries the evidence for one authenticated Host. The
// private fields bind management actions to this exact scope and socket.
type DesktopConnection struct {
	ID, ExtensionID, Browser, ExtensionVersion string
	ProtocolVersion                            int
	ProjectFiles                               bool
	workspaceStatus                            bool
	installation                               Installation
	socket                                     os.FileInfo
}

type DesktopStatus struct {
	State, Code, RegisteredExtensionID, Browser string
	Connections                                 []DesktopConnection
	Unconfirmed                                 int
}

// DesktopWorkspace describes a workspace verified by its live Host.
type DesktopWorkspace struct {
	DisplayName   string `json:"displayName"`
	Access        string `json:"access"`
	Temporary     bool   `json:"temporary"`
	SessionActive bool   `json:"sessionActive"`
}

// DesktopProject exposes only the metadata necessary to choose a grant.
// Keep the complete reviewed grant privately for comparison on revoke.
type DesktopProject struct {
	BindingID, Name, SiteOrigin, RuntimeKind, EntryFormat string
	grantPath                                             string
	device, inode                                         uint64
	owner                                                 Installation
}

func finishDesktopStatus(status DesktopStatus) DesktopStatus {
	sort.Slice(status.Connections, func(i, j int) bool { return status.Connections[i].ID < status.Connections[j].ID })
	if status.Unconfirmed > 0 && status.Code == "" {
		status.Code = "E_CONNECTION_NOT_READY"
	}
	if len(status.Connections) > 0 {
		status.State = "connected"
	} else if status.Code != "" {
		status.State = "unconfirmed"
	}
	return status
}

// DesktopErrorCode drops local paths and other implementation details.
func DesktopErrorCode(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "E_CONNECTION_TIMEOUT"
	}
	code := strings.FieldsFunc(err.Error(), func(r rune) bool { return r == ':' || r == ' ' })
	if len(code) > 0 && desktopCode.MatchString(code[0]) {
		return code[0]
	}
	return "E_STATUS_READ"
}

var desktopCode = regexp.MustCompile(`^E_[A-Z0-9_]{1,64}$`)
