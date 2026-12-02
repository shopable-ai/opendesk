//go:build !darwin && !linux

package browserbridge

import "context"

func DetectDesktopStatus(context.Context) DesktopStatus {
	return DesktopStatus{State: "unsupported", Code: "E_PLATFORM"}
}

func (DesktopConnection) Projects(context.Context) ([]DesktopProject, error) {
	return nil, errPlatform
}

func (DesktopConnection) Workspaces(context.Context) ([]DesktopWorkspace, error) {
	return nil, errPlatform
}

func (DesktopConnection) RevokeProject(context.Context, DesktopProject) error { return errPlatform }

func ReviewDesktopOfflineProjects(context.Context) ([]DesktopProject, func(context.Context, DesktopProject) error, error) {
	return nil, nil, errPlatform
}
