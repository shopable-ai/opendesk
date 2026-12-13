// Package linkapp owns the desktop product's local copies of linked Script Apps.
package linkapp

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"unicode"

	"opendesk/internal/processlock"
	"opendesk/pkg/appshell"
)

const MaxEntries = 32
const indexLimit = 512 << 10

var (
	ErrNoUpdate             = errors.New("no newer version")
	ErrInvalidSource        = errors.New("invalid linked app source")
	ErrMarketplaceMismatch  = errors.New("ZIP does not match the marketplace release")
	ErrAlreadyInstalled     = errors.New("this app is already in the menu; use Check for Update")
	ErrMenuFull             = errors.New("the local app menu is full")
	ErrChanged              = errors.New("the menu entry changed; reopen the menu and try again")
	ErrNativeReviewRequired = errors.New("reinstall the app and review it before opening")
	ErrNativePackageChanged = errors.New("the installed native app no longer matches the reviewed package")
	releaseKey              = regexp.MustCompile("^[A-Z2-7]{26}$")
)

type Release struct {
	Key                 string `json:"key"`
	Name                string `json:"name"`
	Version             string `json:"version"`
	FinalSource         string `json:"finalSource"`
	NativePackageSHA256 string `json:"nativePackageSha256,omitempty"`
}

type Entry struct {
	ID       string  `json:"id"`
	Source   string  `json:"source"`
	Current  Release `json:"current"`
	Previous Release `json:"previous,omitzero"`
}

type index struct {
	Version int     `json:"schemaVersion"`
	Entries []Entry `json:"entries"`
}

type Store struct {
	root   string
	client *http.Client
}

// Open uses a registry independent of the menu layout and app business data.
func Open(ctx context.Context, productRoot string, client *http.Client) (*Store, error) {
	root := filepath.Join(productRoot, "linked-apps")
	if err := os.Mkdir(root, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, err
	}
	if err := realDirectory(root); err != nil {
		return nil, err
	}
	s := &Store{root: root, client: client}
	if _, err := s.List(ctx); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) readEntries() ([]Entry, error) {
	data, err := s.readStoreFile("entries.json", "invalid linked app registry file")
	if err != nil || data == nil {
		return nil, err
	}
	var saved index
	if len(data) > indexLimit || json.Unmarshal(data, &saved) != nil || saved.Version != 1 || len(saved.Entries) > MaxEntries {
		return nil, errors.New("invalid linked app registry")
	}
	ids, keys := map[string]bool{}, map[string]bool{}
	for _, entry := range saved.Entries {
		if !appshell.IsThirdPartyPackageID(entry.ID) || ids[entry.ID] || entry.Current.Key == "" {
			return nil, errors.New("invalid or duplicate linked app identity")
		}
		ids[entry.ID] = true
		if _, _, err := parseAppSource(entry.Source); err != nil {
			return nil, err
		}
		for _, release := range []Release{entry.Current, entry.Previous} {
			if release == (Release{}) {
				continue
			}
			if !releaseKey.MatchString(release.Key) || keys[release.Key] || !displayable(release.Name, 255) || !displayable(release.Version, 128) ||
				(release.NativePackageSHA256 != "" && !nativePackageSHA256.MatchString(release.NativePackageSHA256)) {
				return nil, errors.New("invalid linked app release")
			}
			if _, _, err := parseAppSource(release.FinalSource); err != nil {
				return nil, err
			}
			keys[release.Key] = true
		}
	}
	return saved.Entries, nil
}

func (s *Store) readStoreFile(name, invalidMessage string) ([]byte, error) {
	filename := filepath.Join(s.root, name)
	info, err := os.Lstat(filename)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > indexLimit {
		return nil, errors.New(invalidMessage)
	}
	file, err := os.Open(filename)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, indexLimit+1))
}

func realDirectory(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("linked app storage must be a real directory")
	}
	return nil
}

func displayable(s string, limit int) bool {
	return len(s) > 0 && len(s) <= limit && strings.IndexFunc(s, func(r rune) bool {
		return unicode.IsControl(r) || unicode.In(r, unicode.Bidi_Control, unicode.Zl, unicode.Zp)
	}) == -1
}

// The lock file stays in place across atomic index replacements. All index
// readers take the same lock so an open read handle cannot block a Windows commit.
func (s *Store) withEntries(ctx context.Context, use func([]Entry) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	lease, err := processlock.Acquire(ctx, filepath.Join(s.root, "entries.lock"), 0)
	if err != nil {
		return err
	}
	defer lease.Close()
	if err := ctx.Err(); err != nil {
		return err
	}
	entries, err := s.readEntries()
	if err != nil {
		return err
	}
	return use(entries)
}

func (s *Store) List(ctx context.Context) ([]Entry, error) {
	var entries []Entry
	err := s.withEntries(ctx, func(current []Entry) error {
		entries = current
		return nil
	})
	return entries, err
}

// Candidate is bound to the archive already staged. Confirm never reads the
// original ZIP again. Close discards a candidate on cancellation or failure.
type Candidate struct {
	store           *Store
	staging, root   string
	entry           Entry
	expected        string
	previousVersion string
	replace         bool
	nativeReview    *NativeReview
}

func (c *Candidate) Entry() Entry                { return c.entry }
func (c *Candidate) Close()                      { _ = os.RemoveAll(c.staging) }
func (c *Candidate) ReplacesApp() bool           { return c.replace && c.expected != "" }
func (c *Candidate) NativeReview() *NativeReview { return c.nativeReview }

// PreviousVersion is the installed version bound to this candidate's replacement check.
func (c *Candidate) PreviousVersion() string { return c.previousVersion }

func (s *Store) Prepare(ctx context.Context, source string, update *Entry) (*Candidate, error) {
	return s.prepare(ctx, source, update, false, s.client, nil, nil)
}

// PrepareInstall stages the selected ZIP for installation or explicit replacement.
func (s *Store) PrepareInstall(ctx context.Context, source string) (*Candidate, error) {
	return s.prepare(ctx, source, nil, true, s.client, nil, nil)
}

// PrepareBundledInstall verifies the exact ZIP snapshot against the product build before review.
func (s *Store) PrepareBundledInstall(ctx context.Context, path string, digest [sha256.Size]byte) (*Candidate, error) {
	return s.prepare(ctx, path, nil, true, s.client, nil, &digest)
}

// MarketplaceRelease describes a release from a trusted catalog.
type MarketplaceRelease struct {
	AppID, Version string
	Size           int64
	SHA256         [sha256.Size]byte
}

// PrepareMarketplaceInstall stages a release using the catalog's download client.
func (s *Store) PrepareMarketplaceInstall(ctx context.Context, source string, client *http.Client, release MarketplaceRelease) (*Candidate, error) {
	if _, err := parseSource(source); err != nil || client == nil {
		return nil, ErrInvalidSource
	}
	if release.Size <= 0 || release.Size > archiveMaxDownload {
		return nil, ErrMarketplaceMismatch
	}
	return s.prepare(ctx, source, nil, true, client, &release, nil)
}

func (s *Store) prepare(ctx context.Context, source string, update *Entry, replace bool, client *http.Client, release *MarketplaceRelease, bundledDigest *[sha256.Size]byte) (*Candidate, error) {
	var expected string
	if update != nil {
		source, expected = update.Source, update.Current.Key
	}
	source, _, err := parseAppSource(strings.TrimSpace(source))
	if err != nil {
		return nil, errors.Join(ErrInvalidSource, err)
	}
	staging, err := os.MkdirTemp(s.root, ".pending-")
	if err != nil {
		return nil, err
	}
	c := &Candidate{store: s, staging: staging, expected: expected, replace: replace}
	ok := false
	defer func() {
		if !ok {
			c.Close()
		}
	}()
	finalSource, root, err := stageArchiveWithRelease(ctx, client, source, staging, release, bundledDigest)
	if err != nil {
		return nil, err
	}
	app, err := validate(root)
	if err != nil {
		return nil, err
	}
	m := app.Manifest
	if app.NativeExtensions != nil {
		c.nativeReview, err = reviewNativePackage(ctx, app, nil)
		if err != nil {
			return nil, err
		}
	}
	if release != nil && (m.ID != release.AppID || m.Version != release.Version) {
		return nil, ErrMarketplaceMismatch
	}
	if update != nil {
		if m.ID != update.ID {
			return nil, errors.New("the ZIP contains a different app identity")
		}
		if !appshell.IsNewerPackageVersion(m.Version, update.Current.Version) {
			return nil, ErrNoUpdate
		}
	} else {
		entries, err := s.List(ctx)
		if err != nil {
			return nil, err
		}
		if i := find(entries, m.ID); i >= 0 {
			if bundledDigest != nil && !appshell.IsNewerPackageVersion(m.Version, entries[i].Current.Version) &&
				(m.Version != entries[i].Current.Version || !s.installedPackageNeedsRepair(ctx, entries[i], c.nativeReview)) {
				return nil, ErrAlreadyInstalled
			}
			if !replace || (release != nil && entries[i].Current.Version == m.Version && !s.installedPackageNeedsRepair(ctx, entries[i], c.nativeReview)) {
				return nil, ErrAlreadyInstalled
			}
			c.expected = entries[i].Current.Key
			c.previousVersion = entries[i].Current.Version
		} else if len(entries) >= MaxEntries {
			return nil, ErrMenuFull
		}
	}
	name := m.Name
	if name == "" {
		name = m.ID
	}
	c.entry = Entry{ID: m.ID, Source: source, Current: Release{Key: rand.Text(), Name: name, Version: m.Version, FinalSource: finalSource}}
	c.root = root
	ok = true
	return c, nil
}

// A verified version can be re-reviewed if the local copy is invalid or
// needs native package trust. Ordinary packages may write their own resources.
func (s *Store) installedPackageNeedsRepair(ctx context.Context, entry Entry, candidate *NativeReview) bool {
	dir := s.releasePath(entry.Current)
	if err := realDirectory(dir); err != nil {
		return true
	}
	app, err := validate(dir)
	if err != nil {
		return true
	}
	if app.Manifest.ID != entry.ID || app.Manifest.Version != entry.Current.Version || (candidate != nil && app.NativeExtensions == nil) {
		return true
	}
	_, err = checkNativePackage(ctx, entry.Current, app, nil)
	return err != nil
}

func validate(root string) (*appshell.Package, error) {
	// Linked apps carry their code/resources, not launch environment overrides.
	for _, name := range []string{".env", ".opendesk.env"} {
		if _, err := os.Lstat(filepath.Join(root, name)); !errors.Is(err, os.ErrNotExist) {
			return nil, errors.New("linked apps cannot contain a package-root environment file")
		}
	}
	v, err := appshell.ValidatePackage(root)
	if err != nil {
		return nil, err
	}
	m := v.Package.Manifest
	for _, dependency := range m.NativeExtensions {
		if runtime.GOOS != "darwin" || dependency.Target != runtime.GOOS+"-"+runtime.GOARCH {
			return nil, errors.New("private Native Extensions in menu ZIPs require a macOS package for this Runtime's architecture")
		}
	}
	if m.SchemaVersion != appshell.CurrentManifestSchemaVersion || !appshell.IsThirdPartyPackageID(m.ID) || !displayable(m.Version, 128) || (m.Name != "" && !displayable(m.Name, 128)) {
		return nil, errors.New("linked apps require a versioned manifest with a valid third-party identity and display name")
	}
	return v.Package, nil
}

func find(entries []Entry, id string) int {
	return slices.IndexFunc(entries, func(entry Entry) bool { return entry.ID == id })
}

func (s *Store) Confirm(ctx context.Context, c *Candidate) error {
	_, err := s.confirm(ctx, c, false)
	return err
}

func (s *Store) ConfirmNative(ctx context.Context, c *Candidate) (Entry, error) {
	return s.confirm(ctx, c, true)
}

func (s *Store) confirm(ctx context.Context, c *Candidate, authorizeNative bool) (Entry, error) {
	if c == nil || c.store != s {
		return Entry{}, errors.New("invalid linked app candidate")
	}
	entry := c.entry
	if authorizeNative != (c.nativeReview != nil) {
		return Entry{}, errors.New("the install action does not match the app's native code review")
	}
	if authorizeNative {
		app, err := validate(c.root)
		if err != nil || app.NativeExtensions == nil {
			return Entry{}, errors.Join(ErrNativePackageChanged, err)
		}
		review, err := reviewNativePackage(ctx, app, nil)
		if err != nil || review.SHA256 != c.nativeReview.SHA256 {
			return Entry{}, errors.Join(ErrNativePackageChanged, err)
		}
		entry.Current.NativePackageSHA256 = review.SHA256
	}
	err := s.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, entry.ID)
		if c.expected == "" {
			if i >= 0 {
				return errors.Join(ErrChanged, ErrAlreadyInstalled)
			}
			if len(entries) >= MaxEntries {
				return errors.Join(ErrChanged, ErrMenuFull)
			}
			if err := s.checkpointPins(entries); err != nil {
				return err
			}
			entries = append(entries, entry)
		} else {
			if i < 0 || entries[i].Current.Key != c.expected {
				return ErrChanged
			}
			if !c.replace {
				entry.Previous = entries[i].Current
			}
			entries[i] = entry
		}
		destination := s.releasePath(entry.Current)
		if err := os.Rename(c.root, destination); err != nil {
			return err
		}
		if err := s.save(entries); err != nil {
			// The registry still points at the previous state. Restore the reviewed
			// snapshot so the user can retry without reading the ZIP again.
			if restoreErr := os.Rename(destination, c.root); restoreErr != nil {
				_ = os.RemoveAll(destination)
				return errors.Join(err, restoreErr)
			}
			return err
		}
		return nil
	})
	return entry, err
}

func (s *Store) Rollback(ctx context.Context, entry Entry) error {
	return s.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, entry.ID)
		if i < 0 || entries[i] != entry || entry.Previous.Key == "" {
			return ErrChanged
		}
		if _, err := s.resolve(entry.ID, entry.Previous); err != nil {
			return err
		}
		entries[i].Current, entries[i].Previous = entry.Previous, entry.Current
		return s.save(entries)
	})
}

func (s *Store) Remove(ctx context.Context, entry Entry) error {
	return s.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, entry.ID)
		if i < 0 || entries[i] != entry {
			return ErrChanged
		}
		if err := s.checkpointPins(entries); err != nil {
			return err
		}
		// A running process may still load resources from its exact release later.
		return s.save(slices.Delete(entries, i, i+1))
	})
}

// ResolveLaunch does no network I/O. An obsolete menu cannot launch a new version.
func (s *Store) ResolveLaunch(ctx context.Context, entry Entry) (string, error) {
	entries, err := s.List(ctx)
	if err != nil {
		return "", err
	}
	i := find(entries, entry.ID)
	if i < 0 || entries[i].Current != entry.Current {
		return "", ErrChanged
	}
	return s.resolve(entry.ID, entry.Current)
}

// LeaseLaunch pins the exact release before letting another installer replace it.
// The caller closes the file after starting the child with the file inherited.
func (s *Store) LeaseLaunch(ctx context.Context, entry Entry) (dir string, lease *os.File, err error) {
	err = s.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, entry.ID)
		if i < 0 || entries[i].Current != entry.Current {
			return ErrChanged
		}
		var err error
		dir, err = s.resolve(entry.ID, entry.Current)
		if err != nil {
			return err
		}
		lease, err = leaseRelease(dir)
		return err
	})
	return dir, lease, err
}

// PruneReleases removes unregistered macOS packages once their runtimes exit.
func (s *Store) PruneReleases(ctx context.Context) error {
	return s.withEntries(ctx, func(entries []Entry) error {
		active := make(map[string]bool, len(entries))
		legacyHistory := false
		for i := range entries {
			active[entries[i].Current.Key] = true
			if entries[i].Previous.Key != "" {
				entries[i].Previous = Release{}
				legacyHistory = true
			}
		}
		if legacyHistory {
			if err := s.save(entries); err != nil {
				return err
			}
		}
		dirs, err := os.ReadDir(s.root)
		if err != nil {
			return err
		}
		var pruneErr error
		for _, dir := range dirs {
			key, found := strings.CutPrefix(dir.Name(), "app-")
			if found && dir.IsDir() && releaseKey.MatchString(key) && !active[key] {
				pruneErr = errors.Join(pruneErr, pruneRelease(filepath.Join(s.root, dir.Name())))
			}
		}
		return pruneErr
	})
}

func (s *Store) releasePath(release Release) string { return filepath.Join(s.root, "app-"+release.Key) }

func (s *Store) resolve(id string, release Release) (string, error) {
	dir := s.releasePath(release)
	if err := realDirectory(dir); err != nil {
		return "", err
	}
	app, err := validate(dir)
	if err != nil {
		if release.NativePackageSHA256 != "" {
			return "", errors.Join(ErrNativePackageChanged, err)
		}
		return "", err
	}
	if app.Manifest.ID != id || app.Manifest.Version != release.Version {
		return "", errors.New("the local app no longer matches the saved version")
	}
	return dir, nil
}

func (s *Store) save(entries []Entry) error {
	data, err := json.Marshal(index{Version: 1, Entries: entries})
	if err != nil {
		return err
	}
	if len(data) > indexLimit {
		return errors.New("linked app registry is too large")
	}
	return s.replaceStoreFile("entries.json", ".entries-", data)
}

func (s *Store) replaceStoreFile(name, prefix string, data []byte) error {
	f, err := os.CreateTemp(s.root, prefix)
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	syncErr := f.Sync()
	if err := errors.Join(syncErr, f.Close()); err != nil {
		return err
	}
	return replaceIndex(f.Name(), filepath.Join(s.root, name))
}
