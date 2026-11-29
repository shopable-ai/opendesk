//go:build darwin || linux

package browserbridge

import (
	"context"
	"os"
)

// ReviewDesktopOfflineProjects explicitly selects the saved legacy store.
// It requires an inactive registration and never consults client selection.
func ReviewDesktopOfflineProjects(ctx context.Context) ([]DesktopProject, func(context.Context, DesktopProject) error, error) {
	cfg, err := Load()
	if err != nil {
		return nil, nil, err
	}
	var projects []DesktopProject
	err = withOfflineLegacyScope(ctx, cfg, func(authorize func() error) error {
		var err error
		projects, err = reviewedProjects(cfg, authorize)
		return err
	})
	return projects, func(ctx context.Context, project DesktopProject) error {
		return withOfflineLegacyScope(ctx, cfg, func(authorize func() error) error {
			return revokeReviewedProject(cfg, project, authorize, func() bool { return false })
		})
	}, err
}

func withOfflineLegacyScope(ctx context.Context, cfg Installation, run func(func() error) error) error {
	_, err := withInstallLock(ctx, false, func() (map[string]any, error) {
		parent, err := loadInstallation()
		if err != nil || cfg != parent {
			return nil, errDesktopConnectionGone
		}
		// Prevent the legacy Host from opening or replacing its socket while
		// an explicitly reviewed offline grant is being removed.
		release, err := lockSocketLifecycle(cfg.InstallRoot)
		if err != nil {
			return nil, errDesktopConnectionGone
		}
		defer release()
		authorize := func() error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if _, err := os.Lstat(cfg.SocketPath); !os.IsNotExist(err) {
				return errDesktopConnectionGone
			}
			candidates, unknown, err := desktopCandidates(cfg)
			if err != nil || len(candidates) > 0 || unknown > 0 {
				return errDesktopConnectionGone
			}
			return nil
		}
		if err := authorize(); err != nil {
			return nil, err
		}
		return nil, run(authorize)
	})
	return err
}
