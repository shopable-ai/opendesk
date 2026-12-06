// Seed the TimeReview acceptance catalog by installing a ZIP through linkapp.Store.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"opendesk/internal/linkapp"
)

func install(root, archive string) error {
	if !filepath.IsAbs(root) || !filepath.IsAbs(archive) {
		return errors.New("expected absolute fixture root and ZIP paths")
	}
	if _, err := os.Lstat(filepath.Join(root, "linked-apps")); !os.IsNotExist(err) {
		return errors.New("expected a fresh fixture catalog")
	}
	ctx := context.Background()
	store, err := linkapp.Open(ctx, root, nil)
	if err != nil {
		return err
	}
	candidate, err := store.PrepareInstall(ctx, archive)
	if err != nil {
		return err
	}
	defer candidate.Close()
	entry := candidate.Entry()
	if entry.ID != "com.opendesk.timereview.dev" || entry.Current.Name != "TimeReview" {
		return errors.New("expected the TimeReview package")
	}
	if err := store.Confirm(ctx, candidate); err != nil {
		return err
	}
	if err := store.SetPinned(ctx, entry, true); err != nil {
		return err
	}
	root, err = store.ResolveLaunch(ctx, entry)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(struct {
		Entry linkapp.Entry `json:"entry"`
		Root  string        `json:"root"`
	}{entry, root})
}

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: catalogfixture ABS_FIXTURE_ROOT ABS_TIMEREVIEW_ZIP")
		os.Exit(2)
	}
	if err := install(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
