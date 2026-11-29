//go:build darwin || linux

package browserbridge

import (
	"bufio"
	"context"
	"net"
)

func (c DesktopConnection) withDesktopProjectScope(ctx context.Context, action func(Installation, func() error, net.Conn) error) error {
	if !c.ProjectFiles {
		return errDesktopConnectionGone
	}
	return c.withDesktopScope(ctx, func(current DesktopConnection, authorize func() error, socket net.Conn) error {
		if !current.ProjectFiles {
			return errDesktopConnectionGone
		}
		return action(current.installation, authorize, socket)
	})
}

func (c DesktopConnection) Projects(ctx context.Context) ([]DesktopProject, error) {
	var projects []DesktopProject
	err := c.withDesktopProjectScope(ctx, func(cfg Installation, authorize func() error, _ net.Conn) error {
		var err error
		projects, err = reviewedProjects(cfg, authorize)
		return err
	})
	return projects, err
}

func reviewedProjects(cfg Installation, authorize func() error) ([]DesktopProject, error) {
	state, err := readProjectStore(cfg)
	if err != nil {
		return nil, err
	}
	if err = authorize(); err != nil {
		return nil, err
	}
	projects := make([]DesktopProject, 0, len(state.Projects))
	for _, grant := range state.Projects {
		projects = append(projects, DesktopProject{BindingID: grant.BindingID, Name: grant.Name,
			SiteOrigin: grant.SiteOrigin, RuntimeKind: grant.RuntimeKind, EntryFormat: grant.EntryFormat,
			grantPath: grant.Path, device: grant.Device, inode: grant.Inode, owner: cfg})
	}
	return projects, nil
}

func (c DesktopConnection) RevokeProject(ctx context.Context, project DesktopProject) error {
	return c.withDesktopProjectScope(ctx, func(cfg Installation, authorize func() error, socket net.Conn) error {
		return revokeReviewedProject(cfg, project, authorize, func() bool {
			return announceProjectChanged(socket, bufio.NewReaderSize(socket, MaxBytes+2))
		})
	})
}

func revokeReviewedProject(cfg Installation, project DesktopProject, authorize func() error, notify func() bool) error {
	if !projectBindingRE.MatchString(project.BindingID) || project.grantPath == "" {
		return projectErr("E_SCHEMA")
	}
	if project.owner != cfg {
		return projectErr("E_DEV_CONFLICT")
	}
	expected := ProjectGrant{BindingID: project.BindingID, Name: project.Name, SiteOrigin: project.SiteOrigin,
		RuntimeKind: project.RuntimeKind, EntryFormat: project.EntryFormat, Path: project.grantPath, Device: project.device, Inode: project.inode}
	_, err := projectRevokeFor(cfg, project.BindingID, &expected, authorize, notify)
	return err
}
