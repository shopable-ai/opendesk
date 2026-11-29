package appshell

type LinkAppInstallAction struct {
	Type string
	// Source is the ZIP source for check and the current release key for row actions.
	Source string
}

type LinkAppInstallState struct {
	Stage           string                `json:"stage"`
	Message         string                `json:"message,omitempty"`
	InvalidSource   bool                  `json:"invalidSource,omitempty"`
	Review          *LinkAppInstallReview `json:"review,omitempty"`
	MenuLabel       string                `json:"menuLabel,omitempty"`
	MenuPending     bool                  `json:"menuPending,omitempty"`
	LaunchRequested bool                  `json:"launchRequested,omitempty"`
	LaunchExit      <-chan error          `json:"-"`
	CanManage       bool                  `json:"canManage,omitempty"`
	// MenuPath contains the menu item labels below the OpenDesk menu bar icon.
	MenuPath []string           `json:"menuPath,omitempty"`
	Apps     []LinkAppManageRow `json:"apps,omitempty"`
	Summary  string             `json:"summary,omitempty"`
	Hint     string             `json:"hint,omitempty"`
}

type LinkAppManageRow struct {
	Key      string `json:"key"`
	AppID    string `json:"appID,omitempty"`
	Name     string `json:"name"`
	Location string `json:"location"`
	Pinned   bool   `json:"pinned"`
}

type LinkAppInstallReview struct {
	Name         string `json:"name"`
	Version      string `json:"version"`
	Source       string `json:"source"`
	FullSource   string `json:"fullSource"`
	Redirect     string `json:"redirect,omitempty"`
	FullRedirect string `json:"fullRedirect,omitempty"`
	AppID        string `json:"appID"`
	Local        bool   `json:"local,omitempty"`
	QueryOmitted bool   `json:"queryOmitted,omitempty"`
	ReplacesApp  bool   `json:"replacesApp,omitempty"`
}
