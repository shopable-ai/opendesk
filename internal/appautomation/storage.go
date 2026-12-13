package appautomation

import (
	"context"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type paths struct{ runtime, grants string }

func homePaths() (paths, error) {
	if !Supported() {
		return paths{}, failure("UNAVAILABLE", "Script App automation requires macOS")
	}
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return paths{}, fmt.Errorf("absolute HOME is required")
	}
	home, err = filepath.EvalSymlinks(home)
	if err != nil {
		return paths{}, err
	}
	runtime := fmt.Sprintf("/tmp/opendesk-aa-%d-%s", os.Geteuid(), digest([]byte(home))[:16])
	return paths{runtime: runtime, grants: filepath.Join(home, ".opendesk-appautomation-v1")}, nil
}

func privateDir(path string, create bool) error {
	if create {
		if err := os.Mkdir(path, 0700); err != nil && !os.IsExist(err) {
			return err
		}
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode().Perm() != 0700 || !ownedByUser(info) {
		return fmt.Errorf("unsafe automation directory")
	}
	return nil
}

func privateRegular(info os.FileInfo) bool {
	return info.Mode().IsRegular() && info.Mode().Perm() == 0600 && ownedByUser(info)
}

func readPrivate(path string, max int64) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !privateRegular(info) || info.Size() > max {
		return nil, fmt.Errorf("unsafe automation file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	actual, err := f.Stat()
	if err != nil || !os.SameFile(info, actual) {
		return nil, fmt.Errorf("automation file changed during open")
	}
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if err != nil || int64(len(data)) > max {
		return nil, fmt.Errorf("could not read automation file")
	}
	return data, nil
}

func atomicPrivateJSON(path string, value any) error {
	return atomicPrivateJSONWithWriter(path, value, writePrivateFile)
}

func atomicPrivateJSONWithWriter(path string, value any, writeStage func(*os.File, []byte) error) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".new-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := writeStage(f, data); err != nil {
		return err
	}
	return renameIfReady(f.Name(), path, data)
}

func writePrivateFile(f *os.File, data []byte) error {
	if err := writeFully(f, data); err != nil {
		return errors.Join(err, f.Close())
	}
	if err := f.Sync(); err != nil {
		return errors.Join(err, f.Close())
	}
	return f.Close()
}

func renameIfReady(src, dest string, expected []byte) error {
	data, err := readPrivate(src, int64(len(expected)))
	if err != nil || string(data) != string(expected) {
		return fmt.Errorf("incomplete private file")
	}
	return os.Rename(src, dest)
}

type credential struct {
	ClientID string `json:"clientId"`
	Secret   string `json:"secret"`
}

type credentialRecord struct {
	ClientID    string `json:"clientId"`
	Secret      string `json:"secret"`
	PackageID   string `json:"packageId,omitempty"`
	LibraryPath string `json:"libraryPath,omitempty"`
}

type storedGrant struct {
	Grant
	SecretDigest string `json:"secretDigest"`
}

type authority struct {
	root, libraryKey       string
	packageID, libraryPath string
}

func newAuthority(root string, id Identity) authority {
	return authority{
		root:        root,
		libraryKey:  digest([]byte(id.PackageID + "`" + id.LibraryPath)),
		packageID:   id.PackageID,
		libraryPath: id.LibraryPath,
	}
}

func (a authority) withFence(ctx context.Context, run func() error) error {
	lock, err := acquireLock(ctx, filepath.Join(a.root, a.libraryKey+".lock"))
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := ctx.Err(); err != nil {
		return err
	}
	return run()
}

func (a authority) recordPath(client string) string {
	return filepath.Join(a.root, a.libraryKey+"-"+digest([]byte(client))+".json")
}

func (a authority) load(clientID string) (storedGrant, error) {
	var stored storedGrant
	data, err := readPrivate(a.recordPath(clientID), 4096)
	if err != nil {
		return stored, err
	}
	if err := decodeStrict(data, &stored); err != nil {
		return stored, err
	}
	if stored.ClientID != clientID || !refPattern.MatchString(stored.GrantID) || !validScopes(stored.Scopes) {
		return stored, fmt.Errorf("invalid grant")
	}
	return stored, nil
}

func (a authority) check(cred credential, required []Scope) (Grant, error) {
	denied := failure("PERMISSION_DENIED", "the credential lacks a current grant for this operation and library")
	if !namePattern.MatchString(cred.ClientID) || len(cred.Secret) != 64 {
		return Grant{}, denied
	}
	record, err := a.load(cred.ClientID)
	if err != nil || subtle.ConstantTimeCompare([]byte(record.SecretDigest), []byte(digest([]byte(cred.Secret)))) != 1 {
		return Grant{}, denied
	}
	for _, scope := range required {
		if !hasScope(record.Scopes, scope) {
			return Grant{}, denied
		}
	}
	return record.Grant, nil
}

func (a authority) issue(clientID, file string, scopes []Scope) (Grant, error) {
	return a.issueWithGrantWriter(clientID, file, scopes, writePrivateFile)
}

func (a authority) issueWithGrantWriter(clientID, file string, scopes []Scope, writeStage func(*os.File, []byte) error) (Grant, error) {
	if !validScopes(scopes) || !filepath.IsAbs(file) {
		return Grant{}, failure("INVALID_ARGUMENT", "valid scopes and an absolute credential destination are required")
	}
	grant := Grant{ClientID: clientID, GrantID: NewID(), Scopes: scopes}
	if old, err := a.load(clientID); err == nil {
		grant.GrantID = old.GrantID
	} else if !os.IsNotExist(err) {
		return Grant{}, failure("GRANT_FAILED", "existing grant is unreadable")
	}
	secret := hex.EncodeToString(randBytes(32))
	data, err := json.Marshal(credentialRecord{
		ClientID:    clientID,
		Secret:      secret,
		PackageID:   a.packageID,
		LibraryPath: a.libraryPath,
	})
	if err != nil {
		return Grant{}, err
	}
	f, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return Grant{}, failure("GRANT_FAILED", "credential destination must be a new private file")
	}
	if err = writePrivateFile(f, data); err == nil {
		stored := storedGrant{Grant: grant, SecretDigest: digest([]byte(secret))}
		err = atomicPrivateJSONWithWriter(a.recordPath(clientID), stored, writeStage)
	}
	if err != nil {
		_ = os.Remove(file)
		return Grant{}, failure("GRANT_FAILED", "could not persist grant and credential")
	}
	return grant, nil
}

func (a authority) revoke(clientID string) error {
	err := os.Remove(a.recordPath(clientID))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func hasScope(scopes []Scope, scope Scope) bool {
	for _, candidate := range scopes {
		if candidate == scope {
			return true
		}
	}
	return false
}

func readCredentialFileForTarget(credentialFile string, id Identity) (credential, error) {
	denied := failure("PERMISSION_DENIED", "a current private credential file is required")
	if strings.TrimSpace(credentialFile) == "" {
		return credential{}, denied
	}
	credData, err := readPrivate(credentialFile, 4096)
	var rec credentialRecord
	if err != nil || decodeStrict(credData, &rec) != nil || !namePattern.MatchString(rec.ClientID) || len(rec.Secret) != 64 {
		return credential{}, denied
	}
	if rec.PackageID != "" || rec.LibraryPath != "" {
		if rec.PackageID != id.PackageID || rec.LibraryPath != id.LibraryPath {
			return credential{}, failure("PERMISSION_DENIED", "the credential is bound to a different application or library")
		}
	}
	return credential{ClientID: rec.ClientID, Secret: rec.Secret}, nil
}

func resolveCredentialDirForTarget(credentialDir string, id Identity) (credential, error) {
	if strings.TrimSpace(credentialDir) == "" {
		return credential{}, failure("PERMISSION_DENIED", "a private credential directory is required")
	}
	if err := privateDir(credentialDir, false); err != nil {
		return credential{}, failure("PERMISSION_DENIED", "no matching private credential for this application")
	}
	entries, err := os.ReadDir(credentialDir)
	if err != nil {
		return credential{}, failure("PERMISSION_DENIED", "no matching private credential for this application")
	}
	var matches []credential
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		credData, err := readPrivate(filepath.Join(credentialDir, name), 4096)
		if err != nil {
			continue
		}
		var rec credentialRecord
		if decodeStrict(credData, &rec) != nil || !namePattern.MatchString(rec.ClientID) || len(rec.Secret) != 64 {
			continue
		}
		// Directory mode strictly requires explicit (packageId, libraryPath)
		// binding so an unbound credential can never be broadcast across apps.
		if rec.PackageID == "" || rec.LibraryPath == "" {
			continue
		}
		if rec.PackageID == id.PackageID && rec.LibraryPath == id.LibraryPath {
			matches = append(matches, credential{ClientID: rec.ClientID, Secret: rec.Secret})
		}
	}
	if len(matches) == 0 {
		return credential{}, failure("PERMISSION_DENIED", "no matching private credential for this application")
	}
	if len(matches) > 1 {
		return credential{}, failure("PERMISSION_DENIED", "multiple credentials in directory match this application")
	}
	return matches[0], nil
}
