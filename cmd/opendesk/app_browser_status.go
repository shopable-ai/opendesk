package main

import (
	"context"
	"errors"
	"sync"
	"time"

	"opendesk/internal/browserbridge"
	"opendesk/pkg/appshell"
)

type appBrowserStatus struct {
	connections map[string]browserbridge.DesktopConnection
	projects    map[string]map[string]browserbridge.DesktopProject
	offline     func(context.Context, browserbridge.DesktopProject) error
	dialogs     *sync.Mutex
}

const offlineBrowserScope = "legacy-offline"

func (s *appBrowserStatus) handle(ctx context.Context, event appshell.BrowserStatusEvent) appshell.BrowserStatusView {
	var feedback, code string
	if event.Kind == "revoke" {
		if !s.dialogs.TryLock() {
			code = "E_DEV_BUSY"
		} else {
			err := s.revoke(ctx, event)
			s.dialogs.Unlock()
			code = browserbridge.DesktopErrorCode(err)
			if err == nil {
				feedback = event.Kind
			}
		}
	}
	detected := browserbridge.DetectDesktopStatus(ctx)
	view := appshell.BrowserStatusView{
		State: detected.State, Code: detected.Code, RegisteredExtensionID: detected.RegisteredExtensionID,
		Browser: detected.Browser, Partial: detected.Unconfirmed > 0 || detected.Code != "", Feedback: feedback, ActionCode: code,
	}
	s.connections = make(map[string]browserbridge.DesktopConnection, len(detected.Connections))
	s.projects = make(map[string]map[string]browserbridge.DesktopProject, len(detected.Connections))
	s.offline = nil
	// Listing is bounded separately from detection. Drop a scope if its
	// authenticated Host disappears during either list.
	listCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	for _, connection := range detected.Connections {
		scope := appshell.BrowserStatusScope{ID: connection.ID, ExtensionID: connection.ExtensionID,
			ExtensionVersion: connection.ExtensionVersion, ProtocolVersion: connection.ProtocolVersion, ProjectFiles: connection.ProjectFiles}
		workspaces, err := connection.Workspaces(listCtx)
		scope.WorkspaceCode = browserbridge.DesktopErrorCode(err)
		if scope.WorkspaceCode == "E_CONNECTION_GONE" {
			view.Partial = true
			view.Code = scope.WorkspaceCode
			continue
		}
		if err == nil {
			scope.Workspaces = make([]appshell.BrowserStatusWorkspace, 0, len(workspaces))
			for _, workspace := range workspaces {
				scope.Workspaces = append(scope.Workspaces, appshell.BrowserStatusWorkspace(workspace))
			}
		}
		if connection.ProjectFiles {
			rows, err := connection.Projects(listCtx)
			scope.ListCode = browserbridge.DesktopErrorCode(err)
			if scope.ListCode == "E_CONNECTION_GONE" {
				view.Partial = true
				view.Code = scope.ListCode
				continue
			}
			if err == nil {
				s.connections[connection.ID] = connection
				scope.Projects = s.reviewProjects(connection.ID, rows)
			}
		}
		view.Connections = append(view.Connections, scope)
	}
	if view.State == "connected" && len(view.Connections) == 0 {
		view.State = "unconfirmed"
	}
	if view.State == "inactive" {
		rows, revoke, err := browserbridge.ReviewDesktopOfflineProjects(listCtx)
		view.OfflineCode = browserbridge.DesktopErrorCode(err)
		if err == nil && len(rows) > 0 {
			s.offline = revoke
			view.OfflineLegacy = &appshell.BrowserStatusScope{ID: offlineBrowserScope, ProjectFiles: true,
				Projects: s.reviewProjects(offlineBrowserScope, rows)}
		}
	}
	return view
}

func (s *appBrowserStatus) reviewProjects(owner string, projects []browserbridge.DesktopProject) []appshell.BrowserStatusGrant {
	grants := make(map[string]browserbridge.DesktopProject, len(projects))
	rows := make([]appshell.BrowserStatusGrant, 0, len(projects))
	for _, project := range projects {
		grants[project.BindingID] = project
		rows = append(rows, appshell.BrowserStatusGrant{BindingID: project.BindingID, Name: project.Name,
			SiteOrigin: project.SiteOrigin, RuntimeKind: project.RuntimeKind, EntryFormat: project.EntryFormat})
	}
	s.projects[owner] = grants
	return rows
}

func (s *appBrowserStatus) revoke(ctx context.Context, event appshell.BrowserStatusEvent) error {
	if !event.Approved {
		return errors.New("E_CONNECTION_GONE")
	}
	if event.ConnectionID == offlineBrowserScope {
		project, ok := s.projects[offlineBrowserScope][event.BindingID]
		if !ok || s.offline == nil {
			return errors.New("E_DEV_DETACHED")
		}
		return s.offline(ctx, project)
	}
	connection, ok := s.connections[event.ConnectionID]
	if !ok {
		return errors.New("E_CONNECTION_GONE")
	}
	project, ok := s.projects[event.ConnectionID][event.BindingID]
	if !ok {
		return errors.New("E_DEV_DETACHED")
	}
	return connection.RevokeProject(ctx, project)
}
