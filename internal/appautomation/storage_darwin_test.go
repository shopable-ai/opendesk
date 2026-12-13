package appautomation

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestGrantRotationPreservesPreviousGrantWhenStagingFails(t *testing.T) {
	dir := t.TempDir()
	a := newAuthority(dir, Identity{PackageID: "test.rotation", LibraryPath: dir})
	const clientID = "test-client"
	originalPath := filepath.Join(dir, "original.cred")
	replacementPath := filepath.Join(dir, "replacement.cred")
	originalScopes := []Scope{ScopeMetadataRead}
	replacementScopes := []Scope{ScopeConfigWrite}
	readCredential := func(path string) credential {
		t.Helper()
		data, err := readPrivate(path, 4096)
		if err != nil {
			t.Fatal(err)
		}
		var rec credentialRecord
		if err := decodeStrict(data, &rec); err != nil {
			t.Fatal(err)
		}
		return credential{ClientID: rec.ClientID, Secret: rec.Secret}
	}

	original, err := a.issue(clientID, originalPath, originalScopes)
	if err != nil {
		t.Fatal(err)
	}
	originalCredential := readCredential(originalPath)
	_, err = a.issueWithGrantWriter(clientID, replacementPath, replacementScopes, func(stage *os.File, data []byte) error {
		if err := writePrivateFile(stage, data); err != nil {
			t.Fatalf("prepare complete staged grant: %v", err)
		}
		// A sync or close error can leave the complete bytes readable.
		return errors.New("staged grant close failed")
	})
	expectCode(t, err, "GRANT_FAILED")
	if _, err := os.Lstat(replacementPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("failed rotation must remove the replacement credential, got %v", err)
	}
	retained, err := a.check(originalCredential, originalScopes)
	if err != nil || retained.GrantID != original.GrantID {
		t.Fatalf("failed rotation must preserve the previous grant, got %v", err)
	}

	rotated, err := a.issue(clientID, replacementPath, replacementScopes)
	if err != nil {
		t.Fatal(err)
	}
	if rotated.GrantID != original.GrantID {
		t.Fatal("rotation changed the stable grant ID")
	}
	if _, err := a.check(readCredential(replacementPath), replacementScopes); err != nil {
		t.Fatalf("rotated credential must authorize the replacement scopes: %v", err)
	}
	_, err = a.check(originalCredential, originalScopes)
	expectCode(t, err, "PERMISSION_DENIED")
}
