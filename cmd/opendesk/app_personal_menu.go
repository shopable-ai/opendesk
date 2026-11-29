package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"opendesk/pkg/appshell"
	"opendesk/pkg/localization"
)

// Set by the official macOS bundle builder only. A manifest ID supplied via
// -app cannot opt an unrelated Script App into this first-party entry point.
var bundledProductMenuBuild string

func trustedProductMenu(app *appshell.Package, bundledRoot string) bool {
	if bundledProductMenuBuild != "1" || runtime.GOOS != "darwin" || bundledRoot == "" || !appshell.IsOpenDeskProduct(app.Manifest) || !samePath(app.Root, bundledRoot) {
		return false
	}
	root, err := filepath.EvalSymlinks(bundledRoot)
	if err != nil || !samePath(root, bundledRoot) {
		return false
	}
	// App Builder copies the precompiled official binary, including its linker
	// marker, then replaces AppMode. Its receipt identifies the derived bundle.
	_, err = os.Lstat(filepath.Join(filepath.Dir(root), "OpenDeskAppBuilder", "build-provenance.json"))
	return errors.Is(err, os.ErrNotExist)
}

// The signed bundle owns this fixed resource. Check its availability without
// accepting symlinks or choosing an entry point from user configuration.
func verifyFixedBundledEntry(path string) error {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return err
	}
	if !samePath(path, resolved) {
		return fmt.Errorf("bundled entry %q must not use symlinks", path)
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("bundled entry %q must be a regular file", path)
	}
	return nil
}

func menuConfigText(key, fallback string) string {
	return localization.TranslateWithFallback("menu.configPanel."+key, fallback)
}

func personalMenuNotice(title, body string) {
	appshell.ShowPersonalMenuPanel(appshell.PersonalMenuPanel{
		Title: title, Body: body, Buttons: []string{menuConfigText("close", "Close")},
	}, nil)
}

func warnPersonalMenu(loadErr error) {
	if loadErr == nil {
		return
	}
	log.Printf("[PERSONAL_MENU] startup: %v", loadErr)
	personalMenuNotice(menuConfigText("warningTitle", "Personal Menu Notice"), appshell.ProductMenuConfigDiagnostic(loadErr)+"\n"+menuConfigText("fallback", "OpenDesk is using the default menu. Fix or move menu.json in the OpenDesk data folder, then quit and reopen OpenDesk."))
}

func personalMenuEditor(ctx context.Context, policy *appshell.ProductMenuPolicy, shell *appshell.Shell) (appshell.PersonalMenuEditor, func(appshell.PersonalMenuEditorEvent) appshell.PersonalMenuEditorResult) {
	edit := policy.EditLayout(shell.Manifest())
	_, _, finderErr := policy.ConfigFinderTarget()
	editorErr := policy.CheckEditorFile()
	issue := edit.Issue()
	repair := issue != nil && edit.CanSave()
	status := menuConfigText("noChanges", "No unsaved changes.")
	if issue != nil {
		status = appshell.ProductMenuConfigDiagnostic(issue)
		if repair {
			status += " " + menuConfigText("repair", "Save to replace the invalid layout with these settings. OpenDesk keeps a backup.")
		} else if finderErr == nil {
			status += " " + menuConfigText("recoverFinder", "Use Config File to locate menu.json in Finder, then reopen this window after fixing it.")
		}
	}
	labels := map[string]string{
		"title":       "Menu Configuration",
		"hint":        "Choose which items appear. Use ↑ or ↓ to move them within a group. Save to update the menu immediately.",
		"connections": "Installation", "tools": "Tools", "scheduling": "Scheduling", "diagnostics": "Permissions", "resources": "Developer › Reference",
		"developerRuntime": "Developer › Runtime",
		"developer":        "Developer", "browser": "Settings", "support": "Help and support", "about": "About",
		"moveUp": "Move up", "moveDown": "Move down", "save": "Save", "reset": "Restore Defaults", "close": "Close",
		"fileActions": "Config File…", "edit": "Open in Text Editor", "finder": "Show in Finder",
		"noChanges": "No unsaved changes.", "unsaved": "Unsaved changes.", "saving": "Saving…",
		"defaultSelected": "Default layout selected. Save to keep it.", "alreadyDefault": "The layout is already at its defaults.",
		"discardTitle": "Discard unsaved menu changes?", "discardBody": "The last saved layout will stay in place.",
		"keepEditing": "Keep Editing", "discard": "Discard Changes",
	}
	for key, fallback := range labels {
		labels[key] = menuConfigText(key, fallback)
	}
	return appshell.PersonalMenuEditor{
			Labels: labels, Status: status, Groups: edit.Groups(), Defaults: edit.DefaultGroups(),
			HasUnavailablePreferences: edit.HasUnavailablePreferences(),
			CanSave:                   edit.CanSave(), Repair: repair, Finder: finderErr == nil,
			Editor: editorErr == nil || errors.Is(editorErr, os.ErrNotExist),
		}, func(event appshell.PersonalMenuEditorEvent) appshell.PersonalMenuEditorResult {
			if ctx.Err() != nil {
				return appshell.PersonalMenuEditorResult{}
			}
			var err error
			var message string
			var saved bool
			switch event.Action {
			case "save":
				saved, err = shell.SaveProductMenu(ctx, edit, event.Hidden, event.Order)
				switch {
				case err == nil:
					message = menuConfigText("saved", "Layout saved and applied.")
				case saved:
					message = menuConfigText("refreshFailed", "Layout saved, but the menu could not update. Quit and reopen OpenDesk to apply it.")
				default:
					message = menuConfigText("notSaved", "Layout not saved.") + " " + appshell.ProductMenuConfigDiagnostic(err)
				}
			case "editor":
				var path string
				path, err = edit.EnsureConfigFile()
				if err == nil {
					err = policy.CheckEditorFile()
				}
				if err == nil {
					err = openPersonalMenuTarget(ctx, path, "-t")
				}
				if err == nil {
					message = menuConfigText("editorOpened", "After editing the file, reopen this window to load its settings. Quit and reopen OpenDesk to apply the file.")
				}
			case "finder":
				var path string
				var reveal bool
				path, reveal, err = policy.ConfigFinderTarget()
				if err == nil {
					flag := ""
					if reveal {
						flag = "-R"
					}
					err = openPersonalMenuTarget(ctx, path, flag)
				}
				if err == nil {
					message = menuConfigText("finderOpened", "After moving or editing the file, reopen this window to load the layout.")
				}
			}
			if err != nil {
				log.Printf("[PERSONAL_MENU] configuration %s: %v", event.Action, err)
				if message == "" {
					message = appshell.ProductMenuConfigDiagnostic(err)
				}
			}
			return appshell.PersonalMenuEditorResult{Message: message, Success: err == nil, Saved: saved}
		}
}

func openPersonalMenuTarget(ctx context.Context, path, flag string) error {
	if runtime.GOOS != "darwin" || !filepath.IsAbs(path) {
		return errors.New("cannot open the personal menu configuration")
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	// The path is a single absolute argument. -t selects the default text
	// editor even when .json is associated with a non-editor application.
	args := []string{path}
	if flag != "" {
		args = []string{flag, path}
	}
	return exec.CommandContext(ctx, "/usr/bin/open", args...).Run()
}
