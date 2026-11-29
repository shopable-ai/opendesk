//go:build darwin || linux

package browserbridge

import (
	"bufio"
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"syscall"
	"time"
)

var desktopVersion = regexp.MustCompile(`^[0-9]+(\.[0-9]+){0,3}$`)

var errDesktopConnectionGone = errors.New("E_CONNECTION_GONE")

// DetectDesktopStatus only reads registration and discovery metadata and
// performs local authentication. It never admits a Chrome request.
func DetectDesktopStatus(ctx context.Context) DesktopStatus {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	root, err := installRootChecked()
	if err != nil {
		return DesktopStatus{State: "unconfirmed", Code: DesktopErrorCode(err)}
	}
	if _, err = os.Lstat(filepath.Join(root, "install.json")); os.IsNotExist(err) {
		// A manifest or an interrupted installation can outlive install.json.
		dir, err := installTransactionDir()
		if err != nil {
			return DesktopStatus{State: "unconfirmed", Code: DesktopErrorCode(err)}
		}
		if _, err = os.Lstat(filepath.Join(dir, "journal.json")); !os.IsNotExist(err) {
			return DesktopStatus{State: "unconfirmed", Code: "E_INSTALL_RECOVERY_REQUIRED"}
		}
		for _, browser := range []string{"chrome", "cft"} {
			manifest, err := ManifestFor(browser, "")
			if err != nil {
				return DesktopStatus{State: "unconfirmed", Code: DesktopErrorCode(err)}
			}
			if _, err = os.Lstat(manifest); err == nil {
				return DesktopStatus{State: "unconfirmed", Code: "E_MANIFEST_CONFLICT"}
			} else if !os.IsNotExist(err) {
				return DesktopStatus{State: "unconfirmed", Code: DesktopErrorCode(err)}
			}
		}
		return DesktopStatus{State: "not-configured"}
	} else if err != nil {
		return DesktopStatus{State: "unconfirmed", Code: DesktopErrorCode(err)}
	}
	parent, err := Load()
	if err != nil {
		return DesktopStatus{State: "unconfirmed", Code: DesktopErrorCode(err)}
	}
	status := DesktopStatus{State: "inactive", RegisteredExtensionID: parent.ExtensionID, Browser: parent.Browser}
	configs, unknown, err := desktopCandidates(parent)
	status.Unconfirmed = unknown
	if err != nil {
		status.Code = DesktopErrorCode(err)
	}
	if _, err := os.Lstat(parent.SocketPath); err == nil {
		configs = append(configs, parent)
	} else if !os.IsNotExist(err) {
		status.Unconfirmed++
	}
	type probeResult struct {
		connection DesktopConnection
		err        error
	}
	results := make(chan probeResult, len(configs))
	for _, cfg := range configs {
		go func() {
			connection, socket, err := authenticateDesktop(ctx, cfg)
			if socket != nil {
				_ = socket.Close()
			}
			results <- probeResult{connection, err}
		}()
	}
	for i := range configs {
		select {
		case result := <-results:
			if result.err == nil {
				status.Connections = append(status.Connections, result.connection)
			} else {
				status.Unconfirmed++
			}
		case <-ctx.Done():
			status.Code = "E_CONNECTION_TIMEOUT"
			status.Unconfirmed += len(configs) - i
			return finishDesktopStatus(status)
		}
	}
	return finishDesktopStatus(status)
}

func desktopCandidates(parent Installation) ([]Installation, int, error) {
	base, err := connectionDirectory()
	if err != nil {
		return nil, 0, err
	}
	if err = requireDir(base); os.IsNotExist(err) {
		return nil, 0, nil
	} else if err != nil {
		return nil, 0, err
	}
	entries, err := os.ReadDir(base)
	if err != nil {
		return nil, 0, err
	}
	var configs []Installation
	unknown := 0
	for _, entry := range entries {
		id := entry.Name()
		if !connectionIDPattern.MatchString(id) {
			continue
		}
		// Take a non-creating, read-only lifetime lock to distinguish a
		// retired record from a live Host. Leave retirement to its owner.
		live, err := desktopLifetime(filepath.Join(base, id))
		if os.IsNotExist(err) || (err == nil && !live) {
			continue
		}
		cfg, readErr := readConnection(parent, id)
		if readErr != nil {
			_, revoked := requireRegular(filepath.Join(base, id, "revoked"), 0600)
			if (readErr.Error() == "E_CONNECTION_REVOKED" && revoked == nil) || connectionBelongsToOtherInstallation(id, parent) {
				continue
			}
		}
		if err != nil || readErr != nil || len(configs) >= MaxClients {
			unknown++
			continue
		}
		configs = append(configs, cfg)
	}
	return configs, unknown, nil
}

func desktopLifetime(root string) (bool, error) {
	if err := requireDir(root); err != nil {
		return false, err
	}
	path := filepath.Join(root, connectionLockName)
	info, err := requireRegular(path, 0600)
	if err != nil {
		return false, err
	}
	fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_CLOEXEC|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return false, err
	}
	f := os.NewFile(uintptr(fd), path)
	defer f.Close()
	if opened, err := f.Stat(); err != nil || !os.SameFile(info, opened) {
		return false, errors.New("E_CONNECTION_INVALID")
	}
	err = syscall.Flock(fd, syscall.LOCK_SH|syscall.LOCK_NB)
	if errors.Is(err, syscall.EWOULDBLOCK) {
		return true, nil
	}
	return false, err
}

func authenticateDesktop(ctx context.Context, cfg Installation) (DesktopConnection, net.Conn, error) {
	socket, err := requireSocket(cfg.SocketPath)
	if err != nil {
		return DesktopConnection{}, nil, err
	}
	dialer := net.Dialer{Timeout: 250 * time.Millisecond}
	conn, err := dialer.DialContext(ctx, "unix", cfg.SocketPath)
	if err != nil {
		return DesktopConnection{}, nil, err
	}
	fail := func(err error) (DesktopConnection, net.Conn, error) {
		_ = conn.Close()
		return DesktopConnection{}, nil, err
	}
	deadline := time.Now().Add(time.Second)
	if end, ok := ctx.Deadline(); ok && end.Before(deadline) {
		deadline = end
	}
	if err = conn.SetDeadline(deadline); err != nil {
		return fail(err)
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	if err = WriteLine(conn, MustEncode(map[string]any{"v": 1, "kind": "auth", "credential": cfg.ClientCredential})); err != nil {
		return fail(err)
	}
	data, err := ReadLine(bufio.NewReaderSize(conn, MaxBytes+2))
	if err != nil {
		return fail(err)
	}
	f, err := Decode(data)
	if err != nil || Int(f, "v") != 1 || String(f, "kind") != "authenticated" || !Bool(f, "browserReady") ||
		String(f, "connectionId") != cfg.ConnectionID || String(f, "extensionId") != cfg.ExtensionID ||
		!sameDesktopSocket(cfg.SocketPath, socket) {
		return fail(errors.New("E_CONNECTION_IDENTITY"))
	}
	id := cfg.ConnectionID
	if id == "" {
		id = "legacy"
	}
	version := String(f, "extensionVersion")
	if len(version) > 32 || !desktopVersion.MatchString(version) {
		version = ""
	}
	return DesktopConnection{ID: id, ExtensionID: cfg.ExtensionID, Browser: cfg.Browser,
		ExtensionVersion: version, ProtocolVersion: 1, ProjectFiles: Int(f, "localDevVersion") == 1,
		workspaceStatus: Int(f, "desktopWorkspaceStatusVersion") == desktopWorkspaceStatusVersion && Int(f, "localFilesVersion") == FilesVersion,
		installation:    cfg, socket: socket}, conn, nil
}

// withDesktopScope reauthenticates exactly the reviewed installation and socket
// while the shared installation lock prevents a registration change.
func (c DesktopConnection) withDesktopScope(ctx context.Context, action func(DesktopConnection, func() error, net.Conn) error) error {
	if c.socket == nil {
		return errDesktopConnectionGone
	}
	_, err := withInstallLock(ctx, false, func() (map[string]any, error) {
		parent, err := loadInstallation()
		if err != nil {
			return nil, errDesktopConnectionGone
		}
		cfg := c.installation
		authorize := func() error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if (cfg.ConnectionID == "" && parent != cfg) || verifyConnectionParent(cfg, parent) != nil || !sameDesktopSocket(cfg.SocketPath, c.socket) {
				return errDesktopConnectionGone
			}
			return nil
		}
		if err := authorize(); err != nil {
			return nil, err
		}
		current, socket, err := authenticateDesktop(ctx, cfg)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, errDesktopConnectionGone
		}
		defer socket.Close()
		if err := authorize(); err != nil {
			return nil, err
		}
		return nil, action(current, authorize, socket)
	})
	return err
}

func sameDesktopSocket(path string, expected os.FileInfo) bool {
	current, err := requireSocket(path)
	return err == nil && expected != nil && os.SameFile(expected, current) && expected.ModTime().Equal(current.ModTime())
}
