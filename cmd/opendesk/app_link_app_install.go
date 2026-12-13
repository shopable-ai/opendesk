package main

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/url"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	opendeskproduct "opendesk/apps/opendesk"
	"opendesk/internal/linkapp"
	"opendesk/pkg/appshell"
	"opendesk/pkg/localization"
)

// Set by the official macOS builder, before signing seals the ZIP resource.
var bundledNativeProbeSHA256 string

func (c *productLinkAppController) configureBundledNativeProbe(productPackageRoot string) {
	if len(bundledNativeProbeSHA256) != 2*len(c.bundledProbeSHA) {
		return
	}
	if _, err := hex.Decode(c.bundledProbeSHA[:], []byte(bundledNativeProbeSHA256)); err != nil {
		return
	}
	path := filepath.Join(filepath.Dir(productPackageRoot), "Native-Probe.zip")
	if err := verifyFixedBundledEntry(path); err != nil {
		log.Printf("[LINK_APPS] Bundled Native Probe unavailable: %v", err)
		return
	}
	c.bundledProbePath = path
}

func linkInstallLabels() map[string]string {
	labels := map[string]string{
		"title":             "Add App",
		"stepSource":        "Add Source",
		"stepReview":        "Review App",
		"stepResult":        "Installation Result",
		"sourceTitle":       "Install an App",
		"sourceHelp":        "Enter an HTTPS download link or a local file path.",
		"sourceLabel":       "Source",
		"pick":              "Choose a local ZIP file",
		"drop":              "Drop a ZIP package here",
		"cancel":            "Cancel",
		"continue":          "Continue",
		"stop":              "Stop Checking",
		"checking":          "Reading the app package…",
		"reviewHelp":        "Confirm the app name, version, and source before installing.",
		"name":              "App name",
		"version":           "Version",
		"redirect":          "Downloaded from",
		"fullSource":        "Source domain and path",
		"fullLocal":         "File path",
		"fullRedirect":      "Actual download address",
		"appID":             "App ID",
		"omitted":           "Query parameters are omitted from the displayed addresses.",
		"details":           "Show source details and app ID",
		"hideDetails":       "Hide source details",
		"advice":            "When opened, the app runs with your user permissions.",
		"back":              "Back",
		"install":           "Install App",
		"installing":        "Installing and updating the menu…",
		"retryInstall":      "Retry Installation",
		"installed":         "App Installed",
		"refreshHint":       "The menu could not update. Retry the refresh or open the app here.",
		"retryMenu":         "Retry Menu Refresh",
		"refreshingMenu":    "Refreshing the menu…",
		"menuPath":          "Open from the menu next time",
		"menuOriginMac":     "OpenDesk icon in the menu bar",
		"menuOriginWindows": "OpenDesk icon in the system tray",
		"trayHint":          "If the icon is hidden, select the Show hidden icons arrow on the taskbar.",
		"done":              "Done",
		"launch":            "Open App",
		"launching":         "Requesting to open the app…",
		"launchRequested":   "Open request sent.",
		"retryLaunch":       "Retry Opening",
		"invalidDrop":       "Choose or drop one ZIP file at a time.",
	}
	for key, fallback := range labels {
		labels[key] = linkText("wizard."+key, fallback)
	}
	labels["menuOrigin"] = labels["menuOriginMac"]
	if runtime.GOOS == "windows" {
		labels["menuOrigin"] = labels["menuOriginWindows"]
		labels["trayIcon"] = filepath.Join(bundledAppModePath(), "assets", "tray.ico")
	} else {
		delete(labels, "trayHint")
	}
	delete(labels, "menuOriginMac")
	delete(labels, "menuOriginWindows")
	labels["locale"] = localization.GetResolvedLocale()
	return labels
}

func configureLinkAppManagerLabels(labels map[string]string) {
	for key, fallback := range map[string]string{
		"manageTitle":   "Manage Apps",
		"manageInstall": "Install App…",
		"manageEmpty":   "No apps installed",
		"manageOpen":    "Open",
		"managePin":     "Pin to Menu",
		"manageUnpin":   "Unpin",
		"manageRemove":  "Remove…",
		"manageClose":   "Close",
		"replace":       "Replace App",
		"replaceHelp":   "Replacing the app keeps its data.",
		"replaced":      "App Replaced",
		"reopenApp":     "If the previous version is still running, close that app before opening the new version.",
		"marketTitle":   "Check Marketplace App",
		"marketRetry":   "Check Again",
		"marketBack":    "Review paused. Check again or return to the Marketplace.",
		"marketCurrent": "Installed version",
		"marketNew":     "Selected version",
		"trustAdvice":   "When opened, this app runs with your macOS account permissions.",
		"trustInstall":  "Trust and Install",
		"trustReplace":  "Trust and Replace",
		"trustDetails":  "Package fingerprints",
		"moreDetails":   "Show package details",
	} {
		labels[key] = linkText("wizard."+key, fallback)
	}
	labels["title"] = linkText("wizard.managedInstallTitle", "Install App")
	labels["sourceTitle"] = labels["title"]
	labels["install"] = labels["title"]
	labels["manageButton"] = linkText("wizard.manageButton", "Manage Apps…")
}

func (c *productLinkAppController) sourceState(ctx context.Context) appshell.LinkAppInstallState {
	state := appshell.LinkAppInstallState{Stage: "source"}
	entries, err := c.store.List(ctx)
	if err != nil {
		state.Message = linkText("storageUnavailable", "Local app storage could not be opened.")
	} else if len(entries) >= linkapp.MaxEntries {
		state.CanManage = true
		state.Message = fmt.Sprintf(linkText("wizard.manageFull", "All %d app registrations are in use. You can replace an installed app. Remove one to add a different app."), linkapp.MaxEntries)
	}
	return state
}

func (c *productLinkAppController) managerState(ctx context.Context, message string) appshell.LinkAppInstallState {
	state := appshell.LinkAppInstallState{Stage: "manage", Message: message}
	entries, items, err := c.readEntries(ctx)
	if err != nil {
		state.MenuPending = true
		state.Message = linkText("storageUnavailable", "Local app storage could not be opened.")
		return state
	}
	state.MenuPending = !slices.Equal(items, c.published)
	if state.MenuPending && state.Message == "" {
		state.Message = linkText("refreshFailed", "The menu could not update.")
	}
	labels := appshell.ProductLinkAppMenuLabels(items)
	positions := make(map[string]int, len(c.published))
	for _, row := range c.published {
		positions[row.Key] = row.PinPosition
	}
	pinCount := 0
	for i, item := range items {
		pinned := item.PinPosition > 0
		if pinned {
			pinCount++
		}
		location := linkText("wizard.manageUnpinned", "Not pinned")
		if position, published := positions[item.Key]; !published || (position > 0) != pinned {
			location = linkText("wizard.managePending", "Saved · menu refresh pending")
		} else if pinned {
			location = linkText("wizard.manageTopLevel", "Top-level menu")
		}
		state.Apps = append(state.Apps, appshell.LinkAppManageRow{
			Key: item.Key, AppID: entries[i].ID, Name: labels[item.Key], Location: location, Pinned: pinned,
		})
	}
	if len(items) > 0 {
		state.Summary = fmt.Sprintf(linkText("wizard.manageSummary", "Installed %d · Pinned %d / %d"), len(items), pinCount, linkapp.MaxPinnedApps)
	}
	if pinCount == linkapp.MaxPinnedApps {
		state.Hint = linkText("wizard.managePinsFull", "All menu slots are in use. You can still open any app from this list. Unpin an app to free a slot.")
	} else {
		state.Hint = fmt.Sprintf(linkText("wizard.manageHint", "Pin up to %d apps to the top-level menu. Open any installed app from this list."), linkapp.MaxPinnedApps)
	}
	return state
}

func (c *productLinkAppController) handleManagerAction(ctx context.Context, action appshell.LinkAppInstallAction) appshell.LinkAppInstallState {
	if action.Type == "retryMenu" {
		message := ""
		if c.refreshMenu(ctx) != nil {
			message = linkText("refreshFailed", "The menu could not update.")
		}
		state := c.managerState(ctx, message)
		state.MenuPending = state.MenuPending || message != ""
		return state
	}
	entry, found := c.entry(action.Source)
	if !found {
		return c.managerState(ctx, linkText("wizard.manageChanged", "This entry changed. Select the app again."))
	}
	if action.Type == "open" {
		message := linkText("wizard.launchRequested", "Open request sent.")
		if _, err := c.requestFirstOpen(ctx, entry); err != nil {
			message = c.linkedAppLaunchError(err)
		}
		return c.managerState(ctx, message)
	}
	message, changed := c.change(ctx, action.Type, entry)
	refreshFailed := changed && c.refreshMenu(ctx) != nil
	if refreshFailed {
		message = linkText("refreshFailed", "The menu could not update.")
	} else if changed && action.Type == "remove" {
		message = fmt.Sprintf(linkText("wizard.manageRemoved", "Removed %s."), entry.Current.Name)
	}
	state := c.managerState(ctx, message)
	state.MenuPending = state.MenuPending || refreshFailed
	return state
}

func (c *productLinkAppController) requestMiniInstall(intent miniAppIntent) {
	if c.ctx.Err() != nil {
		return
	}
	log.Printf("[MINI_APP_MARKETPLACE] requested appId=%s releaseId=%s", intent.AppID, intent.ReleaseID)
	if c.store == nil {
		go c.notice(linkText("storageUnavailable", "Local app storage could not be opened."))
		return
	}
	c.openInstaller(false, intent)
}

func (c *productLinkAppController) openInstaller(manage bool, intent miniAppIntent) {
	c.installerMu.Lock()
	defer c.installerMu.Unlock()
	if c.installerRequests != nil {
		if intent.AppID == "" {
			return
		}
		if intent != c.latestIntent {
			// Only the latest distinct selection needs review.
			select {
			case <-c.installerRequests:
			default:
			}
			c.installerRequests <- appshell.LinkAppInstallAction{Type: "marketplace", Source: intent.AppID, ReleaseID: intent.ReleaseID}
			c.latestIntent = intent
		} else {
			select {
			case c.installerRequests <- appshell.LinkAppInstallAction{Type: "marketplace-focus"}:
			default:
			}
		}
		return
	}
	if !c.dialog.TryLock() {
		return
	}
	requests := make(chan appshell.LinkAppInstallAction, 1)
	c.installerRequests, c.latestIntent = requests, intent
	go func() {
		defer func() {
			c.installerMu.Lock()
			defer c.installerMu.Unlock()
			c.installerRequests, c.latestIntent = nil, miniAppIntent{}
			c.dialog.Unlock()
		}()
		c.install(manage, intent, requests)
	}()
}

func (c *productLinkAppController) install(manage bool, intent miniAppIntent, requests <-chan appshell.LinkAppInstallAction) {
	wizard := linkAppInstall{controller: c, intent: intent, state: appshell.LinkAppInstallState{Stage: "source"}}
	labels := linkInstallLabels()
	if c.managed() {
		configureLinkAppManagerLabels(labels)
		if c.bundledProbePath != "" {
			labels["bundledNativeProbe"] = linkText("wizard.bundledNativeProbe", "Install Bundled Native Probe")
		}
		if manage {
			wizard.state.Stage = "manage"
		}
	}
	defer wizard.discardCandidate()
	if err := appshell.RunLinkAppInstaller(c.ctx, labels, opendeskproduct.LinkAppInstallHTML(), requests, wizard.handle); err != nil && c.ctx.Err() == nil {
		log.Printf("[LINK_APPS] Installer window: %v", err)
		c.notice(linkText("wizard.windowFailed", "Could not open the app installation window."))
	}
}

type linkAppInstall struct {
	controller *productLinkAppController
	state      appshell.LinkAppInstallState
	intent     miniAppIntent
	candidate  *linkapp.Candidate
	installed  linkapp.Entry
}

func (w *linkAppInstall) discardCandidate() {
	if w.candidate != nil {
		w.candidate.Close()
		w.candidate = nil
	}
}

func (w *linkAppInstall) refreshResultMenu(ctx context.Context) {
	c := w.controller
	if c.refreshMenu(ctx) != nil {
		return
	}
	key := w.installed.Current.Key
	if c.managed() {
		w.state.MenuPath = appshell.ProductLinkAppMenuPath(c.published, key)
		w.state.MenuPending = len(w.state.MenuPath) == 0
	} else {
		w.state.MenuLabel = appshell.ProductLinkAppTopLevelLabels(c.published)[key]
		w.state.MenuPending = w.state.MenuLabel == ""
	}
}

func (w *linkAppInstall) handle(ctx context.Context, action appshell.LinkAppInstallAction) appshell.LinkAppInstallState {
	if ctx.Err() != nil {
		return w.state
	}
	c := w.controller
	switch {
	case action.Type == "marketplace" || (action.Type == "ready" && w.intent.AppID != ""):
		w.discardCandidate()
		if action.Type == "marketplace" {
			w.intent = miniAppIntent{AppID: action.Source, ReleaseID: action.ReleaseID}
		}
		w.state = appshell.LinkAppInstallState{Stage: "marketplace", CheckMarketplace: true}
	case action.Type == "check" && w.state.Stage == "marketplace":
		w.prepareMarketplace(ctx)
	case action.Type == "manage" && w.state.Stage == "marketplace" && w.state.CanManage:
		w.intent = miniAppIntent{}
		w.state = c.managerState(ctx, "")
	case c.managed() && action.Type == "ready":
		if w.state.Stage == "manage" {
			w.state = c.managerState(ctx, "")
		} else {
			w.state = c.sourceState(ctx)
		}
	case c.managed() && action.Type == "manage" && w.state.Stage == "source" && w.state.CanManage:
		w.state = c.managerState(ctx, "")
	case c.managed() && action.Type == "source" && w.state.Stage == "manage":
		w.state = c.sourceState(ctx)
	case c.managed() && w.state.Stage == "manage":
		w.state = c.handleManagerAction(ctx, action)
	case (action.Type == "check" || action.Type == "checkProbe") && w.state.Stage == "source":
		w.state.Message, w.state.InvalidSource, w.state.CanManage = "", false, false
		var candidate *linkapp.Candidate
		var err error
		bundled := action.Type == "checkProbe"
		if bundled {
			if c.bundledProbePath == "" {
				break
			}
			candidate, err = c.store.PrepareBundledInstall(ctx, c.bundledProbePath, c.bundledProbeSHA)
		} else if c.managed() {
			candidate, err = c.store.PrepareInstall(ctx, action.Source)
		} else {
			candidate, err = c.store.Prepare(ctx, action.Source, nil)
		}
		if ctx.Err() != nil {
			if candidate != nil {
				candidate.Close()
			}
			break
		}
		if err != nil {
			switch {
			case bundled && errors.Is(err, linkapp.ErrAlreadyInstalled):
				w.state.CanManage = true
				w.state.Message = linkText("wizard.bundledProbeInstalled", "Native Probe is already installed. Open it from Manage Apps.")
			case bundled && !errors.Is(err, linkapp.ErrMenuFull):
				log.Printf("[LINK_APPS] Bundled Native Probe review failed: %v", err)
				w.state.Message = linkText("wizard.bundledProbeUnavailable", "The bundled Native Probe could not be verified. Reinstall OpenDesk and try again.")
			default:
				w.sourceError(action.Source, err)
			}
			break
		}
		w.setReview(candidate)
		if bundled {
			w.state.Review.Source = linkText("wizard.bundledWithOpenDesk", "Bundled with OpenDesk")
		}
	case action.Type == "back" && w.state.Stage == "review":
		w.discardCandidate()
		if w.intent.AppID != "" {
			w.state = appshell.LinkAppInstallState{Stage: "marketplace", RetryMarketplace: true,
				Message: linkText("wizard.marketBack", "Review paused. Check again or return to the Marketplace.")}
			break
		}
		w.state = appshell.LinkAppInstallState{Stage: "source"}
		if c.managed() {
			w.state = c.sourceState(ctx)
		}
	case (action.Type == "install" || action.Type == "trustInstall") && w.state.Stage == "review":
		native := w.candidate.NativeReview() != nil
		if c.managed() != (action.Type == "trustInstall") || ((c.managed() || w.intent.AppID != "") && action.Source != w.candidate.Entry().Current.Key) {
			break // An install click for a superseded review must not commit a different ZIP.
		}
		entry := w.candidate.Entry()
		var err error
		if native {
			entry, err = c.store.ConfirmNative(ctx, w.candidate)
		} else {
			err = c.store.Confirm(ctx, w.candidate)
		}
		if err != nil {
			w.state.Message = linkText("wizard.retrySave", "Could not save the installation. Check the available disk space and retry.")
			if c.managed() && (errors.Is(err, linkapp.ErrChanged) || errors.Is(err, linkapp.ErrNativePackageChanged)) {
				w.discardCandidate()
				if w.intent.AppID != "" {
					w.state = appshell.LinkAppInstallState{Stage: "marketplace", RetryMarketplace: true}
				} else {
					w.state = c.sourceState(ctx)
				}
				w.state.Message = linkText("wizard.reviewChanged", "The app registrations changed. Review the package again.")
				if errors.Is(err, linkapp.ErrNativePackageChanged) {
					w.state.Message = linkText("wizard.packageChanged", "The package changed. Select the ZIP and review it again.")
				}
			} else if errors.Is(err, linkapp.ErrAlreadyInstalled) || errors.Is(err, linkapp.ErrMenuFull) {
				w.sourceError("", err)
			}
			break
		}
		w.installed = entry
		w.discardCandidate()
		c.pruneReleases(ctx)
		w.state = appshell.LinkAppInstallState{Stage: "result", Review: w.state.Review, MenuPending: true}
		w.refreshResultMenu(ctx)
		if w.intent.AppID != "" {
			log.Printf("[MINI_APP_MARKETPLACE] installed appId=%s releaseId=%s version=%s menuPending=%t", w.intent.AppID, w.intent.ReleaseID, w.installed.Current.Version, w.state.MenuPending)
		}
	case action.Type == "retryMenu" && w.state.Stage == "result" && w.state.MenuPending:
		w.refreshResultMenu(ctx)
	case action.Type == "launch" && w.state.Stage == "result" && (!w.state.LaunchRequested || c.managed()):
		w.state.Message = ""
		exit, err := c.requestFirstOpen(ctx, w.installed)
		w.state.LaunchExit, w.state.LaunchRequested = exit, err == nil
		if err != nil {
			w.openFailed()
		}
	case action.Type == "launchFailed" && w.state.Stage == "result" && w.state.LaunchRequested:
		w.openFailed()
	}
	return w.state
}

func (w *linkAppInstall) prepareMarketplace(ctx context.Context) {
	w.state = appshell.LinkAppInstallState{Stage: "marketplace"}
	candidate, err := w.controller.miniCatalog.prepare(ctx, w.controller.store, w.intent)
	if ctx.Err() != nil {
		if candidate != nil {
			candidate.Close()
		}
		w.state.RetryMarketplace = true
		w.state.Message = linkText("wizard.marketBack", "Review paused. Check again or return to the Marketplace.")
		return
	}
	if err != nil {
		code := "download"
		switch {
		case errors.Is(err, linkapp.ErrAlreadyInstalled):
			code = "already-installed"
			w.state.CanManage = true
			w.state.Message = linkText("wizard.marketAlready", "This version is already installed. Open it from Manage Apps.")
		case errors.Is(err, linkapp.ErrMarketplaceMismatch):
			code = "package-mismatch"
			w.state.Message = linkText("wizard.marketMismatch", "The ZIP did not match the selected release. Return to the Marketplace and choose the release again.")
		case errors.Is(err, errMiniReleaseUnavailable):
			code = "unavailable"
			w.state.Message = linkText("wizard.marketUnavailable", "This release is unavailable in OpenDesk. Return to the Marketplace and choose another release.")
		case errors.Is(err, linkapp.ErrMenuFull):
			code = "storage-full"
			w.state.CanManage = true
			w.state.Message = linkText("wizard.newAppFull", "Remove an app from Manage Apps to make room for this app.")
		default:
			w.state.RetryMarketplace = true
			w.state.Message = linkText("wizard.marketDownload", "OpenDesk could not download or read the ZIP. Check the connection and try again.")
		}
		log.Printf("[MINI_APP_MARKETPLACE] %s appId=%s releaseId=%s", code, w.intent.AppID, w.intent.ReleaseID)
		return
	}
	w.setReview(candidate)
	entry := candidate.Entry()
	log.Printf("[MINI_APP_MARKETPLACE] review appId=%s releaseId=%s version=%s replaces=%t", w.intent.AppID, w.intent.ReleaseID, entry.Current.Version, w.state.Review.ReplacesApp)
}

func (w *linkAppInstall) setReview(candidate *linkapp.Candidate) {
	w.candidate = candidate
	entry := candidate.Entry()
	review := linkInstallReview(entry)
	review.ReplacesApp = candidate.ReplacesApp()
	if w.intent.AppID != "" {
		review.PreviousVersion = candidate.PreviousVersion()
	}
	if native := candidate.NativeReview(); native != nil {
		review.TrustDetails = linkedNativeFingerprints(native)
	}
	w.state = appshell.LinkAppInstallState{Stage: "review", Review: review, ReviewToken: entry.Current.Key}
}

func (w *linkAppInstall) sourceError(source string, err error) {
	if w.controller.managed() && errors.Is(err, linkapp.ErrMenuFull) {
		w.state.CanManage = true
		w.state.Message = linkText("wizard.newAppFull", "Remove an app from Manage Apps to make room for this app.")
		return
	}
	w.state.Message, w.state.InvalidSource = linkInstallSourceError(source, err)
}

func (w *linkAppInstall) openFailed() {
	w.state.LaunchExit, w.state.LaunchRequested = nil, false
	w.state.Message = linkText("wizard.retryOpen", "The app could not open. Retry here or open it later from the OpenDesk menu.")
}

func linkInstallSourceError(raw string, err error) (string, bool) {
	switch {
	case errors.Is(err, linkapp.ErrAlreadyInstalled):
		return fmt.Sprintf(linkText("wizard.duplicate", "This app is already installed. To check for updates, go to %s → %s."),
			linkText("configuration", "Local Apps"), linkText("manage", "Manage Local Apps")), false
	case errors.Is(err, linkapp.ErrMenuFull):
		return linkText("wizard.menuFull", "The local app menu is full. Remove an entry from Manage Local Apps and retry."), false
	case !errors.Is(err, linkapp.ErrInvalidSource):
		return linkText("wizard.unreadable", "Could not read this ZIP. Check the link or choose another source."), false
	}
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "//") || strings.HasPrefix(raw, "\\\\") {
		return linkText("wizard.sharedPath", "Save the ZIP on this computer first, then select it. Network shares and device paths are unsupported."), true
	}
	if strings.HasPrefix(strings.ToLower(raw), "http://") {
		return linkText("wizard.httpsRequired", "Use an HTTPS download link or choose a local ZIP package."), true
	}
	return linkText("invalidSource", "Enter the full path to a local ZIP or an HTTPS link without credentials or a fragment."), true
}

func linkInstallReview(entry linkapp.Entry) *appshell.LinkAppInstallReview {
	review := &appshell.LinkAppInstallReview{Name: entry.Current.Name, Version: entry.Current.Version, AppID: entry.ID}
	if filepath.IsAbs(entry.Source) {
		review.Local, review.FullSource = true, entry.Source
		review.Source = linkText("wizard.localZIP", "Local ZIP") + " · " + filepath.Base(entry.Source)
		return review
	}
	review.Source, review.FullSource, review.QueryOmitted = linkInstallURL(entry.Source)
	if entry.Current.FinalSource != entry.Source {
		var omitted bool
		review.Redirect, review.FullRedirect, omitted = linkInstallURL(entry.Current.FinalSource)
		review.QueryOmitted = review.QueryOmitted || omitted
	}
	return review
}

func linkInstallURL(raw string) (origin, full string, omitted bool) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", "", false
	}
	origin = u.Scheme + "://" + u.Host
	return origin, origin + u.EscapedPath(), u.RawQuery != "" || u.ForceQuery
}

func (c *productLinkAppController) requestFirstOpen(ctx context.Context, entry linkapp.Entry) (<-chan error, error) {
	exit, err := c.startLinkedApp(ctx, entry)
	if err != nil {
		return nil, err
	}
	// Surface immediate launcher failures, then acknowledge the request while a
	// resident Script App continues independently of the installer window.
	settle := time.NewTimer(time.Second)
	defer settle.Stop()
	select {
	case err := <-exit:
		return nil, err
	case <-settle.C:
		return exit, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
