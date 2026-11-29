package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/url"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	opendeskproduct "opendesk/apps/opendesk"
	"opendesk/internal/linkapp"
	"opendesk/pkg/appshell"
	"opendesk/pkg/localization"
)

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
		"advice":            "Installing extracts the app and adds a menu entry. Make sure you trust the source. The app will run with your user permissions when opened.",
		"back":              "Back",
		"install":           "Install App",
		"installing":        "Installing and updating the menu…",
		"retryInstall":      "Retry Installation",
		"installed":         "App Installed",
		"menuPending":       "App Installed, Menu Refresh Pending",
		"refreshHint":       "Quit and reopen OpenDesk. If the app still does not appear, check %s → %s.",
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
	labels["refreshHint"] = fmt.Sprintf(labels["refreshHint"], linkText("configuration", "Local Apps"), linkText("manage", "Manage Local Apps"))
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
		"replaceHelp":   "Review the selected package to replace the installed app. Its data will be kept.",
		"replaced":      "App Replaced",
	} {
		labels[key] = linkText("wizard."+key, fallback)
	}
	labels["title"] = linkText("wizard.managedInstallTitle", "Install App")
	labels["sourceTitle"] = labels["title"]
	labels["install"] = labels["title"]
	labels["manageButton"] = linkText("manageApps", "Manage Apps…")
	labels["refreshHint"] = linkText("wizard.managedRefreshHint", "You can open the app now. Quit and reopen OpenDesk to refresh its menu.")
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
		state.Message = linkText("storageUnavailable", "Local app storage could not be opened.")
		return state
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
	entry, found := c.entry(action.Source)
	if !found {
		return c.managerState(ctx, linkText("wizard.manageChanged", "This entry changed. Select the app again."))
	}
	if action.Type == "open" {
		message := linkText("wizard.launchRequested", "Open request sent.")
		if _, err := c.requestFirstOpen(ctx, entry); err != nil {
			message = c.linkedAppLaunchError()
		}
		return c.managerState(ctx, message)
	}
	message, changed := c.change(ctx, action.Type, entry)
	if changed && c.refreshMenu(ctx) != nil {
		message = linkText("refreshFailed", "The change was saved. Quit and reopen OpenDesk to refresh the menu.")
	} else if changed && action.Type == "remove" {
		message = fmt.Sprintf(linkText("wizard.manageRemoved", "Removed %s."), entry.Current.Name)
	}
	return c.managerState(ctx, message)
}

func (c *productLinkAppController) install(manage bool) {
	wizard := linkAppInstall{controller: c, state: appshell.LinkAppInstallState{Stage: "source"}}
	labels := linkInstallLabels()
	if c.managed() {
		configureLinkAppManagerLabels(labels)
		if manage {
			wizard.state.Stage = "manage"
		}
	}
	defer wizard.discardCandidate()
	if err := appshell.RunLinkAppInstaller(c.ctx, labels, opendeskproduct.LinkAppInstallHTML(), wizard.handle); err != nil && c.ctx.Err() == nil {
		log.Printf("[LINK_APPS] Installer window: %v", err)
		c.notice(linkText("wizard.windowFailed", "Could not open the app installation window."))
	}
}

type linkAppInstall struct {
	controller *productLinkAppController
	state      appshell.LinkAppInstallState
	candidate  *linkapp.Candidate
	installed  linkapp.Entry
}

func (w *linkAppInstall) discardCandidate() {
	if w.candidate != nil {
		w.candidate.Close()
		w.candidate = nil
	}
}

func (w *linkAppInstall) handle(ctx context.Context, action appshell.LinkAppInstallAction) appshell.LinkAppInstallState {
	if ctx.Err() != nil {
		return w.state
	}
	c := w.controller
	switch {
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
	case action.Type == "check" && w.state.Stage == "source":
		w.state.Message, w.state.InvalidSource, w.state.CanManage = "", false, false
		var candidate *linkapp.Candidate
		var err error
		if c.managed() {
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
			w.sourceError(action.Source, err)
			break
		}
		w.candidate = candidate
		w.state = appshell.LinkAppInstallState{Stage: "review", Review: linkInstallReview(candidate.Entry())}
		w.state.Review.ReplacesApp = candidate.ReplacesApp()
	case action.Type == "back" && w.state.Stage == "review":
		w.discardCandidate()
		w.state = appshell.LinkAppInstallState{Stage: "source"}
		if c.managed() {
			w.state = c.sourceState(ctx)
		}
	case action.Type == "install" && w.state.Stage == "review":
		if err := c.store.Confirm(ctx, w.candidate); err != nil {
			w.state.Message = linkText("wizard.retrySave", "Could not save the installation. Check the available disk space and retry.")
			if c.managed() && errors.Is(err, linkapp.ErrChanged) {
				w.discardCandidate()
				w.state = c.sourceState(ctx)
				w.state.Message = linkText("wizard.reviewChanged", "The app registrations changed. Review the package again.")
			} else if errors.Is(err, linkapp.ErrAlreadyInstalled) || errors.Is(err, linkapp.ErrMenuFull) {
				w.sourceError("", err)
			}
			break
		}
		w.installed = w.candidate.Entry()
		w.discardCandidate()
		c.pruneReleases(ctx)
		w.state = appshell.LinkAppInstallState{Stage: "result", Review: w.state.Review, MenuPending: true}
		if c.refreshMenu(ctx) == nil {
			key := w.installed.Current.Key
			if c.managed() {
				w.state.MenuPath = appshell.ProductLinkAppMenuPath(c.published, key)
				w.state.MenuPending = len(w.state.MenuPath) == 0
			} else {
				w.state.MenuLabel = appshell.ProductLinkAppMenuLabels(c.published)[key]
				w.state.MenuPending = w.state.MenuLabel == ""
			}
		}
	case action.Type == "launch" && w.state.Stage == "result" && (c.managed() || !w.state.MenuPending) && !w.state.LaunchRequested:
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
