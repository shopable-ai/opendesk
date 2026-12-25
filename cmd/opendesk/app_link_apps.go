package main

import (
	"context"
	"errors"
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"

	"opendesk/internal/linkapp"
	"opendesk/internal/macosbundle"
	"opendesk/pkg/appdata"
	"opendesk/pkg/appshell"
	"opendesk/pkg/localization"
)

// The Windows distribution builder sets this on the official GUI entry only.
var bundledWindowsLinkMenuBuild string

func trustedWindowsLinkMenu(app *appshell.Package, bundledRoot string) bool {
	if runtime.GOOS != "windows" || bundledWindowsLinkMenuBuild != "1" || bundledRoot == "" ||
		!appshell.IsOpenDeskProduct(app.Manifest) || !samePath(app.Root, bundledRoot) {
		return false
	}
	executable, err := os.Executable()
	if err != nil || !strings.EqualFold(filepath.Base(executable), "opendesk-desktop.exe") ||
		!samePath(bundledRoot, filepath.Join(filepath.Dir(executable), "app-mode")) {
		return false
	}
	resolved, err := filepath.EvalSymlinks(bundledRoot)
	if err != nil || !samePath(resolved, bundledRoot) {
		return false
	}
	_, err = os.Lstat(filepath.Join(filepath.Dir(bundledRoot), "app-build-provenance.json"))
	return errors.Is(err, os.ErrNotExist)
}

type productLinkAppController struct {
	ctx               context.Context
	store             *linkapp.Store
	productRoot       string
	shell             *appshell.Shell
	miniCatalog       *miniMarketplaceCatalog
	miniRunRoot       string
	executable        string
	dialog            sync.Mutex
	installerMu       sync.Mutex
	installerRequests chan appshell.LinkAppInstallAction
	latestIntent      miniAppIntent
	published         []appshell.ProductLinkApp // Owned by the dialog, initialized before menu dispatch.
}

func newProductLinkAppController(ctx context.Context, environment map[string]string) *productLinkAppController {
	c := &productLinkAppController{ctx: ctx}
	executable, err := os.Executable()
	if err == nil {
		executable, err = filepath.EvalSymlinks(executable)
	}
	if err == nil && filepath.IsAbs(executable) {
		c.executable = executable
		var root string
		root, err = appModeDataRoot(appshell.OpenDeskProductPackageID, environment)
		if err == nil {
			c.store, err = linkapp.Open(ctx, root, nil)
			c.productRoot = root
		}
	}
	if c.store == nil {
		log.Print("[LINK_APPS] Linked app storage unavailable")
	}
	return c
}

func (c *productLinkAppController) menu() []appshell.ProductLinkApp {
	c.pruneReleases(c.ctx)
	_, items, err := c.readEntries(c.ctx)
	if err != nil {
		log.Print("[LINK_APPS] Could not read the linked app menu")
	}
	c.published = items
	return items
}

func (c *productLinkAppController) managed() bool { return runtime.GOOS == "darwin" }

func (c *productLinkAppController) pruneReleases(ctx context.Context) {
	if c.managed() && c.store != nil && ctx.Err() == nil {
		if err := c.store.PruneReleases(ctx); err != nil {
			log.Printf("[LINK_APPS] Could not remove unused packages: %v", err)
		}
	}
}

func (c *productLinkAppController) readEntries(ctx context.Context) ([]linkapp.Entry, []appshell.ProductLinkApp, error) {
	if c.store == nil {
		return nil, nil, errors.New("linked app storage unavailable")
	}
	var entries []linkapp.Entry
	var pins []string
	var err error
	if c.managed() {
		entries, pins, err = c.store.ListWithPins(ctx)
	} else {
		entries, err = c.store.List(ctx)
	}
	if err != nil {
		return nil, nil, err
	}
	items := make([]appshell.ProductLinkApp, 0, len(entries))
	for _, entry := range entries {
		items = append(items, appshell.ProductLinkApp{
			Key: entry.Current.Key, Label: entry.Current.Name, HasPrevious: entry.Previous.Key != "",
			PinPosition: slices.Index(pins, entry.ID) + 1,
		})
	}
	return entries, items, nil
}

func (c *productLinkAppController) refreshMenu(ctx context.Context) error {
	_, items, err := c.readEntries(ctx)
	if err == nil {
		err = c.shell.RefreshProductLinkApps(ctx, items)
	}
	if err != nil {
		if ctx.Err() == nil {
			log.Printf("[LINK_APPS] Menu refresh failed: %v", err)
		}
		return err
	}
	c.published = items
	return nil
}

func (c *productLinkAppController) dispatch(event appshell.ProductLinkAppEvent) {
	if c.ctx.Err() != nil {
		return
	}
	if event.Action == "launch" {
		go c.launch(event.Key)
		return
	}
	if c.store != nil && (event.Action == "add" || (event.Action == "manage" && c.managed())) {
		c.openInstaller(event.Action == "manage", miniAppIntent{})
		return
	}
	if !c.dialog.TryLock() {
		return
	}
	go func() {
		defer c.dialog.Unlock()
		c.manage(event)
	}()
}

func (c *productLinkAppController) entry(key string) (linkapp.Entry, bool) {
	if c.store != nil {
		entries, err := c.store.List(c.ctx)
		if err != nil {
			log.Print("[LINK_APPS] Could not read the linked app entry")
			return linkapp.Entry{}, false
		}
		for _, entry := range entries {
			if entry.Current.Key == key {
				return entry, true
			}
		}
	}
	return linkapp.Entry{}, false
}

func (c *productLinkAppController) manage(event appshell.ProductLinkAppEvent) {
	if c.store == nil {
		c.notice(linkText("storageUnavailable", "Local app storage could not be opened."))
		return
	}
	entry, found := c.entry(event.Key)
	if !found {
		return
	}
	message, changed := c.change(c.ctx, event.Action, entry)
	if changed {
		for c.refreshMenu(c.ctx) != nil && c.ctx.Err() == nil {
			if !c.confirm(c.ctx, linkText("notice", "Local Apps"),
				linkText("refreshFailed", "The menu could not update."), linkText("wizard.retryMenu", "Retry Menu Refresh")) {
				return
			}
		}
	}
	if message != "" && c.ctx.Err() == nil {
		c.notice(message)
	}
}

func (c *productLinkAppController) change(ctx context.Context, action string, entry linkapp.Entry) (message string, changed bool) {
	var err error
	switch action {
	case "update":
		if c.managed() {
			return "", false
		}
		candidate, prepareErr := c.store.Prepare(ctx, "", &entry)
		switch {
		case ctx.Err() != nil:
			if candidate != nil {
				candidate.Close()
			}
			return "", false
		case errors.Is(prepareErr, linkapp.ErrNoUpdate):
			return linkText("noUpdate", "The source does not have a newer version."), false
		case errors.Is(prepareErr, linkapp.ErrInvalidSource):
			return linkText("invalidSource", "Enter the full path to a local ZIP or an HTTPS link without credentials or a fragment."), false
		case prepareErr != nil:
			return linkText("prepareFailed", "The ZIP could not be opened, downloaded, or validated. Installed apps are unchanged."), false
		}
		defer candidate.Close()
		preview := candidate.Entry()
		body := linkReleaseInfo(preview, preview.Current) + "\n" + linkText("currentVersion", "Current version:") + " " + entry.Current.Version
		warning := linkText("launchWarning", "Installation does not run the app. To run it after installing, open the OpenDesk tray menu and click the app name. Install only apps you trust; they run with your user permissions.")
		if !c.confirm(ctx, linkText("updateTitle", "Replace with the New Version?"), body+"\n\n"+warning, linkText("installUpdate", "Replace")) {
			return "", false
		}
		err = c.store.Confirm(ctx, candidate)
	case "rollback":
		if c.managed() || entry.Previous.Key == "" || !c.confirm(ctx, linkText("rollbackTitle", "Restore the Previous Version?"),
			linkReleaseInfo(entry, entry.Previous)+"\n"+linkText("currentVersion", "Current version:")+" "+entry.Current.Version,
			linkText("restore", "Restore")) {
			return "", false
		}
		err = c.store.Rollback(ctx, entry)
	case "remove":
		title := linkText("removeTitle", "Remove This Menu Entry?")
		body, accept := linkReleaseInfo(entry, entry.Current), linkText("remove", "Remove")
		if c.managed() {
			title = linkText("managedRemoveTitle", "Remove This App?")
			body, accept = entry.Current.Name, linkText("wizard.confirmRemove", "Remove")
		}
		if !c.confirm(ctx, title, body+"\n\n"+linkText("keepData", "The app's data will stay on this computer."), accept) {
			return "", false
		}
		err = c.store.Remove(ctx, entry)
		if err == nil {
			c.pruneReleases(ctx)
		}
	case "pin", "unpin":
		err = c.store.SetPinned(ctx, entry, action == "pin")
	default:
		return "", false
	}
	if ctx.Err() != nil {
		return "", false
	}
	if err != nil {
		return linkText("saveFailed", "The menu change could not be saved. Saved apps are unchanged."), false
	}
	return "", true
}

func (c *productLinkAppController) launch(key string) {
	entry, found := c.entry(key)
	if !found || c.ctx.Err() != nil {
		return
	}
	exit, err := c.startLinkedApp(c.ctx, entry)
	if err == nil {
		err = <-exit
	}
	if err != nil && !linkedAppNativeDeclined(err) && c.dialog.TryLock() {
		defer c.dialog.Unlock()
		c.notice(c.linkedAppLaunchError(err))
	}
}

func (c *productLinkAppController) linkedAppLaunchError(err error) string {
	if c.managed() {
		var exit *exec.ExitError
		if linkedAppNativeDeclined(err) {
			return linkText("nativePermissionDeclined", "Native code permission was canceled. Open the app again from the OpenDesk menu to retry.")
		}
		if errors.Is(err, linkapp.ErrNativePackageChanged) || (errors.As(err, &exit) && exit.ExitCode() == linkedAppNativeChangedExitCode) {
			return linkText("nativePackageChanged", "The installed package has changed. Replace it with a ZIP from a source you trust.")
		}
		if exit != nil && exit.ExitCode() == linkedAppNativeReviewExitCode {
			return linkText("nativeReviewRequired", "Reinstall and review this app from a source you trust. Then you can open it directly from the menu.")
		}
		return linkText("wizard.managedOpenFailed", "The app could not open or exited with an error. Check the app's requirements.")
	}
	return linkText("launchFailed", "The saved app could not open or exited with an error. Check the app's requirements, or restore the previous version if available.")
}

func linkedAppNativeDeclined(err error) bool {
	var exit *exec.ExitError
	return errors.As(err, &exit) && exit.ExitCode() == linkedAppNativeDeclinedExitCode
}

func (c *productLinkAppController) startLinkedApp(ctx context.Context, entry linkapp.Entry) (<-chan error, error) {
	return c.startLinkedAppWindow(ctx, entry, false)
}

func (c *productLinkAppController) restoreWindows() {
	if c.store == nil {
		return
	}
	entries, err := c.store.WindowRestoreEntries(c.ctx)
	if err != nil {
		if c.ctx.Err() == nil {
			log.Printf("[LINK_APPS] Could not read windows to restore: %v", err)
		}
		return
	}
	for _, entry := range entries {
		if c.ctx.Err() != nil {
			return
		}
		if productOwnsLinkedAppLifetime(entry.ID) {
			continue
		}
		exit, err := c.startLinkedAppWindow(c.ctx, entry, true)
		if err != nil {
			log.Printf("[LINK_APPS] Could not restore %s: %v", entry.ID, err)
			continue
		}
		go func() {
			if err := <-exit; err != nil {
				log.Printf("[LINK_APPS] Restored app %s exited: %v", entry.ID, err)
			}
		}()
	}
}

// The prompt toolbar is an accessory to the product menu. Only an explicit
// open should start it, even if an older build left a window-restore marker.
func productOwnsLinkedAppLifetime(id string) bool {
	return runtime.GOOS == "darwin" && id == macosbundle.PromptShortcutsPackageID
}

func (c *productLinkAppController) startLinkedAppWindow(ctx context.Context, entry linkapp.Entry, restore bool) (<-chan error, error) {
	var root string
	var lease *os.File
	var err error
	if c.managed() {
		root, lease, err = c.store.LeaseLaunch(ctx, entry)
	} else {
		root, err = c.store.ResolveLaunch(ctx, entry)
	}
	if err != nil {
		return nil, err
	}
	if lease != nil {
		defer lease.Close()
	}
	cmd, err := c.linkedAppProcess(root, entry.ID)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	owned := productOwnsLinkedAppLifetime(entry.ID)
	if c.productRoot != "" && !owned {
		cmd.Env = append(cmd.Env, linkedWindowRootEnv+"="+c.productRoot)
	}
	if restore {
		cmd.Env = append(cmd.Env, linkedWindowRestoreEnv+"=1")
	}
	if lease != nil {
		cmd.ExtraFiles = []*os.File{lease}
		cmd.Env = append(cmd.Env, linkedReleaseEnv+"="+entry.Current.Key)
		if diagnostic := linkedPromptShowDiagnostic(entry.ID, os.Getenv("OPENDESK_UI_DEBUG_MANAGED_SHOW_GATE")); diagnostic != "" {
			cmd.Env = append(cmd.Env, diagnostic)
		}
	}
	var owner *os.File
	stopOwnerWatch := func() bool { return false }
	if owned {
		reader, writer, err := os.Pipe()
		if err != nil {
			return nil, err
		}
		defer reader.Close()
		cmd.Stdin = reader
		cmd.Env = append(cmd.Env, linkedOwnerPipeEnv+"=1")
		owner = writer
		// Use the product lifetime even when an installer view initiated open.
		stopOwnerWatch = context.AfterFunc(c.ctx, func() { _ = writer.Close() })
	}
	if err := cmd.Start(); err != nil {
		stopOwnerWatch()
		if owner != nil {
			_ = owner.Close()
		}
		return nil, err
	}
	if lease != nil {
		// The child owns the directory now. Close the parent's copy before Wait.
		_ = lease.Close()
	}
	exit := make(chan error, 1)
	go func() {
		err := cmd.Wait()
		stopOwnerWatch()
		if owner != nil {
			_ = owner.Close()
		}
		exit <- err
		c.pruneReleases(c.ctx)
	}()
	return exit, nil
}

func (c *productLinkAppController) linkedAppProcess(root, appID string) (*exec.Cmd, error) {
	executable, err := linkedAppExecutable(c.executable, runtime.GOOS, appID)
	if err != nil {
		return nil, err
	}
	cmd := linkedAppCommand(executable, root)
	cmd.Dir = filepath.Dir(c.executable)
	if c.miniRunRoot != "" {
		// Only the trusted demo sidecar loader supplies miniRunRoot. Isolate
		// scripts using HOME as well as Runtime-owned application data.
		home := filepath.Join(c.miniRunRoot, "fixture-home", appID)
		if err := os.MkdirAll(home, 0700); err != nil {
			return nil, err
		}
		cmd.Env = append(cmd.Env, "HOME="+home,
			appdata.RootEnvironment+"="+filepath.Join(c.miniRunRoot, "fixture-app-data", appID))
	}
	return cmd, nil
}

func linkedAppExecutable(owner, platform, appID string) (string, error) {
	if platform != "darwin" {
		return owner, nil
	}
	helper := filepath.Join(filepath.Dir(filepath.Dir(owner)), "Helpers", macosbundle.LinkedAppExecutable)
	if appID == macosbundle.PromptShortcutsPackageID {
		helper = macosbundle.PromptShortcutsLinkedExecutablePath(owner)
	}
	if macosbundle.MainExecutableForLinkedApp(helper) != owner {
		return "", errors.New("linked app launcher requires the OpenDesk bundle")
	}
	if err := verifyFixedBundledEntry(helper); err != nil {
		return "", err
	}
	return helper, nil
}

// This single, opt-in scheduling diagnostic is admitted only after the managed
// launcher has acquired its release lease. It grants no launch authorization.
func linkedPromptShowDiagnostic(id, gate string) string {
	if runtime.GOOS != "darwin" || id != macosbundle.PromptShortcutsPackageID || !filepath.IsAbs(gate) {
		return ""
	}
	return "OPENDESK_UI_DEBUG_MANAGED_SHOW_GATE=" + gate
}

func linkedAppCommand(executable, root string) *exec.Cmd {
	// The explicit App Mode flag bypasses bundled product startup. Use the
	// trusted installation directory as cwd, including for Windows DLL search.
	cmd := exec.Command(executable, "-app", root, "-console-mode", "script")
	cmd.Dir = filepath.Dir(executable)
	cmd.Env = make([]string, 0)
	for _, pair := range os.Environ() {
		key, _, _ := strings.Cut(pair, "=")
		key = strings.ToUpper(key)
		if !strings.HasPrefix(key, "OPENDESK_") {
			cmd.Env = append(cmd.Env, pair)
		}
	}
	return cmd
}

func (c *productLinkAppController) notice(body string) {
	appshell.PromptLinkApp(c.ctx, appshell.LinkAppPrompt{Title: linkText("notice", "Local Apps"), Body: body, Accept: linkText("close", "Close")})
}

func (c *productLinkAppController) confirm(ctx context.Context, title, body, accept string) bool {
	_, ok := appshell.PromptLinkApp(ctx, appshell.LinkAppPrompt{Title: title, Body: body, Accept: accept, Cancel: linkText("cancel", "Cancel")})
	return ok
}

func linkText(key, fallback string) string {
	return localization.TranslateWithFallback("menu.linkApps."+key, fallback)
}

func linkReleaseInfo(entry linkapp.Entry, release linkapp.Release) string {
	body := linkText("appName", "App:") + " " + release.Name + "\n" +
		linkText("appID", "App ID:") + " " + entry.ID + "\n" +
		linkText("version", "Version:") + " " + release.Version + "\n" +
		linkText("source", "Source:") + " " + displayLinkSource(entry.Source)
	if release.FinalSource != entry.Source {
		body += "\n" + linkText("finalSource", "Downloaded from:") + " " + displayLinkSource(release.FinalSource)
	}
	return body
}

func displayLinkSource(raw string) string {
	if filepath.IsAbs(raw) {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	escaped := u.EscapedPath()
	if len(escaped) > 240 {
		escaped = escaped[:240] + "…"
	}
	// Keep the complete authority and omit signed query parameters.
	return strings.Trim(strconv.QuoteToASCII("https://"+u.Host+escaped), "\"")
}
