package autostart

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// RuntimePath and PackageDir identify the App Mode entry which opened this profile.
// ProfileDir is the app's <OpenDesk data root>/timereview directory.
type Options struct {
	RuntimePath string
	PackageDir  string
	ProfileDir  string
	Isolated    bool
}

type Status struct {
	State     string `json:"state"`
	Checked   bool   `json:"checked"`
	Desired   bool   `json:"desired"`
	ErrorCode string `json:"errorCode,omitempty"`
}

type registration struct {
	authorization    string
	loaded, disabled bool
}

type Controller struct {
	opts Options
	mu   sync.Mutex
	// A failed click must stay visible to the next poll. Retry its target
	// even if it left a registration which would normally toggle the other way.
	retry     *bool
	lastError string
}

func New(opts Options) *Controller { return &Controller{opts: opts} }

// The preference belongs to the data profile. launchd labels must also be
// distinct when two profiles run the same Runtime and package.
type entry struct {
	label, path, preference string
	plist                   []byte
}

func (c *Controller) entry() (entry, error) {
	o := c.opts
	for _, path := range []string{o.RuntimePath, o.PackageDir, o.ProfileDir} {
		if !filepath.IsAbs(path) {
			return entry{}, errors.New("absolute paths required")
		}
	}
	runtime, err := os.Stat(o.RuntimePath)
	if err != nil || !runtime.Mode().IsRegular() || runtime.Mode().Perm()&0111 == 0 {
		return entry{}, errors.New("runtime unavailable")
	}
	if filepath.Base(filepath.Clean(o.ProfileDir)) != "timereview" {
		return entry{}, errors.New("invalid TimeReview profile directory")
	}
	dataRoot, err := filepath.EvalSymlinks(filepath.Dir(filepath.Clean(o.ProfileDir)))
	if err != nil {
		return entry{}, err
	}
	profile, err := filepath.EvalSymlinks(o.ProfileDir)
	if err != nil {
		return entry{}, err
	}
	info, err := os.Stat(profile)
	if err != nil || !info.IsDir() {
		return entry{}, errors.New("profile unavailable")
	}
	manifest, err := os.ReadFile(filepath.Join(o.PackageDir, "opendesk.app.json"))
	if err != nil {
		return entry{}, err
	}
	var app struct{ ID string }
	if json.Unmarshal(manifest, &app) != nil || app.ID != "com.opendesk.timereview.dev" {
		return entry{}, errors.New("wrong app package")
	}
	launcher := filepath.Join(o.PackageDir, "native", "autostart", "launch.sh")
	info, err = os.Stat(launcher)
	if err != nil || !info.Mode().IsRegular() {
		return entry{}, errors.New("app launcher unavailable")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return entry{}, err
	}
	dir := filepath.Join(home, "Library", "LaunchAgents")
	if o.Isolated {
		realHome, err := filepath.EvalSymlinks(home)
		if err != nil {
			return entry{}, err
		}
		dir = filepath.Join(profile, "LaunchAgents")
		realAgents := filepath.Join(realHome, "Library", "LaunchAgents")
		if dir == realAgents || strings.HasPrefix(dir, realAgents+string(os.PathSeparator)) {
			return entry{}, errors.New("isolation directory overlaps login items")
		}
	}
	if info, err := os.Lstat(dir); err == nil && !info.IsDir() {
		return entry{}, errors.New("launch agents path is not a directory")
	} else if err != nil && !os.IsNotExist(err) {
		return entry{}, err
	}
	sum := sha256.Sum256([]byte(profile))
	label := fmt.Sprintf("com.opendesk.timereview.%x", sum[:16])
	e := entry{label: label, path: filepath.Join(dir, label+".plist"), preference: filepath.Join(profile, "start-at-login.json")}
	e.plist = launchAgent(label, launcher, o, dataRoot)
	return e, nil
}

func plistString(value string) string {
	var b strings.Builder
	b.WriteString("<string>")
	_ = xml.EscapeText(&b, []byte(value))
	b.WriteString("</string>")
	return b.String()
}

func launchAgent(label, launcher string, o Options, dataRoot string) []byte {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key>`)
	b.WriteString(plistString(label))
	b.WriteString("<key>ProgramArguments</key><array>")
	for _, arg := range []string{"/bin/sh", launcher, o.RuntimePath, o.PackageDir, dataRoot} {
		b.WriteString(plistString(arg))
	}
	b.WriteString("</array><key>RunAtLoad</key><true/><key>ProcessType</key><string>Interactive</string>")
	// Attribute the item to the hosting Runtime bundle, including its catalog helper.
	contents := filepath.Dir(filepath.Dir(o.RuntimePath))
	if filepath.Base(contents) == "Contents" && strings.HasSuffix(filepath.Dir(contents), ".app") {
		if data, err := os.ReadFile(filepath.Join(contents, "Info.plist")); err == nil {
			if id := plistFields(data)["CFBundleIdentifier"]; id.XMLName.Local == "string" && id.Text != "" {
				b.WriteString("<key>AssociatedBundleIdentifiers</key><array>" + plistString(id.Text) + "</array>")
			}
		}
	}
	b.WriteString("</dict></plist>\n")
	return []byte(b.String())
}

type field struct {
	XMLName xml.Name
	Text    string `xml:",chardata"`
}

func plistFields(data []byte) map[string]field {
	var plist struct {
		Dict struct {
			Values []field `xml:",any"`
		} `xml:"dict"`
	}
	if xml.Unmarshal(data, &plist) != nil {
		return nil
	}
	fields := map[string]field{}
	pairs := plist.Dict.Values
	if len(pairs)%2 != 0 {
		return nil
	}
	for i := 0; i < len(pairs); i += 2 {
		if pairs[i].XMLName.Local != "key" {
			return nil
		}
		fields[pairs[i].Text] = pairs[i+1]
	}
	return fields
}

// An absent file is normal on first launch; unsafe or unreadable files are not.
func readPrivate(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 128*1024 {
		return nil, errors.New("invalid private file")
	}
	return os.ReadFile(path)
}

func writePrivate(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".timereview-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if _, err = f.Write(data); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return err
	}
	return syncDirectory(dir)
}

func syncDirectory(dir string) error {
	f, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

func failed(code string, desired bool) Status {
	return Status{State: "failed", ErrorCode: code, Desired: desired}
}

type snapshot struct {
	Status
	entry        entry
	registration registration
	installed    bool
}

func (c *Controller) snapshot() snapshot {
	if !c.opts.Isolated && !systemSupported() {
		return snapshot{Status: Status{State: "unsupported", ErrorCode: "unsupported"}}
	}
	e, err := c.entry()
	if err != nil {
		return snapshot{Status: failed("entry_unavailable", false)}
	}
	s := snapshot{entry: e}
	file, err := readPrivate(e.path)
	if err != nil {
		s.Status = failed("registration_unreadable", false)
		return s
	}
	s.installed = file != nil
	if c.opts.Isolated {
		s.registration, err = observeIsolated(e.preference)
	} else {
		s.registration, err = observeSystem(e.path, e.label)
	}
	if err != nil {
		s.Status = failed("system_unavailable", false)
		return s
	}
	fields := plistFields(file)
	systemOff := s.registration.disabled || fields["Disabled"].XMLName.Local == "true" || fields["RunAtLoad"].XMLName.Local == "false"
	currentEntry := bytes.Equal(file, e.plist)
	s.Checked = s.installed && !systemOff && currentEntry && s.registration.authorization == "enabled"
	desired := s.installed && !systemOff
	data, err := readPrivate(e.preference)
	if err != nil {
		s.State, s.ErrorCode = "failed", "settings_unavailable"
		return s
	}
	if data != nil {
		var saved *bool
		if json.Unmarshal(data, &saved) != nil || saved == nil {
			s.State, s.ErrorCode = "failed", "settings_unavailable"
			return s
		}
		desired = *saved
	}
	s.Desired = desired
	switch {
	case !s.installed && desired:
		s.State = "notEnabled"
	case !s.installed:
		s.State = "disabled"
	case data != nil && !desired:
		s.State = "disableIncomplete"
	case systemOff:
		s.State = "systemDisabled"
	case !currentEntry:
		s.Status = failed("registration_stale", desired)
	case s.registration.authorization == "requires-approval":
		s.State = "approval"
	case s.registration.authorization == "not-found" && !s.registration.loaded:
		s.Status = failed("registration_missing", desired)
	case s.registration.authorization != "enabled":
		s.State = "configured"
	default:
		s.State = "enabled"
	}
	return s
}

// Status and construction are read-only. In particular, startup never repairs
// an item which the user disabled or removed in System Settings.
func (c *Controller) Status() Status {
	c.mu.Lock()
	defer c.mu.Unlock()
	s := c.snapshot()
	if c.retry != nil && s.ErrorCode == "" {
		desired := *c.retry
		recovered := s.State == "disabled"
		if desired {
			recovered = s.State == "approval" ||
				(s.State == "enabled" || s.State == "configured") && (c.opts.Isolated || s.registration.loaded)
		}
		if s.Desired == desired && recovered {
			c.retry = nil
		} else {
			s.State, s.ErrorCode = "failed", c.lastError
		}
	}
	return s.Status
}

// Toggle persists intent before changing the registration. A later click may
// retry the same intent if either the file or launchd update failed.
func (c *Controller) Toggle() Status {
	c.mu.Lock()
	defer c.mu.Unlock()
	s := c.snapshot()
	var desired bool
	switch s.State {
	case "disabled", "notEnabled":
		desired = true
	case "enabled", "configured", "approval", "disableIncomplete":
		desired = false
	case "systemDisabled":
		desired = !s.Desired
	case "failed":
		if s.ErrorCode != "registration_missing" && s.ErrorCode != "registration_stale" {
			return s.Status
		}
		desired = s.Desired
	default:
		return s.Status
	}
	if c.retry != nil {
		desired = *c.retry
	}
	failedClick := func(code string) Status {
		c.retry, c.lastError = &desired, code
		current := c.snapshot().Status
		current.State, current.ErrorCode = "failed", code
		return current
	}
	intent, _ := json.Marshal(desired)
	if err := writePrivate(s.entry.preference, append(intent, '\n')); err != nil {
		return failedClick("settings_save_failed")
	}
	if desired {
		if err := writePrivate(s.entry.path, s.entry.plist); err != nil {
			return failedClick("registration_failed")
		}
		if !c.opts.Isolated {
			if err := enableSystem(s.entry.path, s.entry.label, s.registration); err != nil {
				return failedClick("registration_failed")
			}
		}
	} else {
		if !c.opts.Isolated {
			if err := disableSystem(s.entry.label); err != nil {
				return failedClick("registration_failed")
			}
		}
		if err := os.Remove(s.entry.path); err != nil && !os.IsNotExist(err) {
			return failedClick("registration_failed")
		}
		if s.installed {
			if err := syncDirectory(filepath.Dir(s.entry.path)); err != nil {
				return failedClick("registration_failed")
			}
		}
	}
	c.retry = nil
	return c.snapshot().Status
}

func (c *Controller) OpenSettings() error {
	if c.opts.Isolated {
		e, err := c.entry()
		if err != nil {
			return err
		}
		return openIsolatedSettings(e.preference)
	}
	return openSystemSettings()
}
