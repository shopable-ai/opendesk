package appshell

import "context"

// BrowserStatusView contains presentation data only. The controller retains
// the authenticated scope and reviewed grants for subsequent actions.
type BrowserStatusView struct {
	State                 string               `json:"state"`
	Code                  string               `json:"code,omitempty"`
	RegisteredExtensionID string               `json:"registeredExtensionId,omitempty"`
	Browser               string               `json:"browser,omitempty"`
	Partial               bool                 `json:"partial,omitempty"`
	Connections           []BrowserStatusScope `json:"connections"`
	OfflineLegacy         *BrowserStatusScope  `json:"offlineLegacy,omitempty"`
	OfflineCode           string               `json:"offlineCode,omitempty"`
	Feedback              string               `json:"feedback,omitempty"`
	ActionCode            string               `json:"actionCode,omitempty"`
}

type BrowserStatusScope struct {
	ID               string                   `json:"id"`
	ExtensionID      string                   `json:"extensionId"`
	ExtensionVersion string                   `json:"extensionVersion,omitempty"`
	ProtocolVersion  int                      `json:"protocolVersion"`
	ProjectFiles     bool                     `json:"projectFiles"`
	ListCode         string                   `json:"listCode,omitempty"`
	Projects         []BrowserStatusGrant     `json:"projects"`
	Workspaces       []BrowserStatusWorkspace `json:"workspaces"`
	WorkspaceCode    string                   `json:"workspaceCode,omitempty"`
}

type BrowserStatusWorkspace struct {
	DisplayName   string `json:"displayName"`
	Access        string `json:"access"`
	Temporary     bool   `json:"temporary"`
	SessionActive bool   `json:"sessionActive"`
}

type BrowserStatusGrant struct {
	BindingID   string `json:"bindingId"`
	Name        string `json:"name"`
	SiteOrigin  string `json:"siteOrigin"`
	RuntimeKind string `json:"runtimeKind"`
	EntryFormat string `json:"entryFormat"`
}

type BrowserStatusEvent struct {
	Kind         string `json:"kind"`
	ConnectionID string `json:"connectionId,omitempty"`
	Approved     bool   `json:"approved"`
	BindingID    string `json:"bindingId,omitempty"`
}

type BrowserStatusOptions struct {
	English           bool   `json:"english"`
	Section           string `json:"section,omitempty"`
	ExtensionStoreURL string `json:"extensionStoreUrl,omitempty"`
}

// ShowBrowserStatus queues the modeless macOS window or focuses its existing
// instance. The native window first displays detection in progress. Calls to
// handle are serialized for each window and use a context canceled on close.
func ShowBrowserStatus(ctx context.Context, options BrowserStatusOptions, handle func(context.Context, BrowserStatusEvent) BrowserStatusView) bool {
	return showBrowserStatus(ctx, options, handle)
}
