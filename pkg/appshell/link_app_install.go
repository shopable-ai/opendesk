package appshell

type LinkAppInstallAction struct {
	Type string
	// Source carries a ZIP source, review key, or Marketplace app ID according to Type.
	Source    string
	ReleaseID string
}

type LinkAppInstallState struct {
	Stage            string                `json:"stage"`
	Message          string                `json:"message,omitempty"`
	InvalidSource    bool                  `json:"invalidSource,omitempty"`
	Review           *LinkAppInstallReview `json:"review,omitempty"`
	MenuLabel        string                `json:"menuLabel,omitempty"`
	MenuPending      bool                  `json:"menuPending,omitempty"`
	LaunchRequested  bool                  `json:"launchRequested,omitempty"`
	LaunchExit       <-chan error          `json:"-"`
	CanManage        bool                  `json:"canManage,omitempty"`
	CheckMarketplace bool                  `json:"checkMarketplace,omitempty"`
	RetryMarketplace bool                  `json:"retryMarketplace,omitempty"`
	ReviewToken      string                `json:"reviewToken,omitempty"`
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
	TrustDetails    string `json:"trustDetails,omitempty"`
	Name            string `json:"name"`
	Version         string `json:"version"`
	Source          string `json:"source"`
	FullSource      string `json:"fullSource"`
	Redirect        string `json:"redirect,omitempty"`
	FullRedirect    string `json:"fullRedirect,omitempty"`
	AppID           string `json:"appID"`
	Local           bool   `json:"local,omitempty"`
	QueryOmitted    bool   `json:"queryOmitted,omitempty"`
	ReplacesApp     bool   `json:"replacesApp,omitempty"`
	PreviousVersion string `json:"previousVersion,omitempty"`
}
