//go:build (darwin && cgo) || ((darwin || linux) && timereview_fixture)

// timereview-helper is the execution-owned TimeReview business process and its
// short-lived Unix socket client. Command.run starts both directly.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"opendesk/apps/timereview/native/autostart"
	"opendesk/apps/timereview/native/session"
	"opendesk/internal/processlock"
	"opendesk/internal/timereview"
)

const socketName = "bridge.sock"

type config struct {
	root, runtimePath, packageDir string
	captureURLs                   bool
}
type state struct {
	timereview.Status
	Authenticated bool             `json:"authenticated"`
	Restoring     bool             `json:"restoring"`
	LoginPending  bool             `json:"loginPending"`
	Username      string           `json:"username"`
	LanguageMode  string           `json:"languageMode"`
	Locale        string           `json:"locale"`
	MessageKey    string           `json:"messageKey"`
	Generation    uint64           `json:"generation"`
	StartAtLogin  autostart.Status `json:"startAtLogin"`
}

type request struct {
	Action   string `json:"action"`
	FocusPID int    `json:"focusPid,omitempty"`
}
type response struct {
	state
	Error                      string `json:"error,omitempty"`
	StartAtLoginSettingsFailed bool   `json:"startAtLoginSettingsFailed,omitempty"`
}
type service struct {
	activity *activity
	login    *session.Manager
	startup  *autostart.Controller
}

func (s *service) snapshot(startup *autostart.Status) (state, error) {
	if startup == nil {
		current := s.startup.Status()
		startup = &current
	}
	// Session publication and core attachment are serialized by Manager. If a
	// login changed between reads, never pair its predecessor with its queue.
	for {
		auth := s.login.Status()
		core, gen, err := s.activity.status()
		if gen != auth.Generation {
			continue
		}
		return state{
			Status: core, Authenticated: auth.Authenticated, Restoring: auth.Restoring,
			LoginPending: auth.Pending, Username: auth.Username,
			LanguageMode: auth.LanguageMode, Locale: auth.Locale, MessageKey: auth.MessageKey,
			Generation: auth.Generation, StartAtLogin: *startup,
		}, err
	}
}
func (s *service) action(id string) error {
	switch id {
	case "startup", "state", "quit":
		return nil
	case "pause", "resume":
		return s.activity.pause(id == "pause")
	case "dash", "growth", "money", "login", "logout", "languageSystem", "languageChinese", "languageEnglish", "languageReload":
		return s.login.Action(id)
	default:
		return errors.New("unknown TimeReview command")
	}
}

func (s *service) handle(conn net.Conn) bool {
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	var req request
	if json.NewDecoder(io.LimitReader(conn, 1024)).Decode(&req) != nil {
		return false
	}
	var startup *autostart.Status
	var err error
	var settingsFailed bool
	switch req.Action {
	case "autostart":
		current := s.startup.Toggle()
		startup = &current
	case "autostartSettings":
		settingsFailed = s.startup.OpenSettings() != nil
	case "autostartRememberFocus":
		autostart.RememberDialogFocus(req.FocusPID)
	case "autostartRestoreFocus":
		autostart.RestoreDialogFocus(req.FocusPID)
	default:
		err = s.action(req.Action)
	}
	snapshot, statusErr := s.snapshot(startup)
	reply := response{state: snapshot, StartAtLoginSettingsFailed: settingsFailed}
	if errors.Join(err, statusErr) != nil {
		reply.Error = "TimeReview command failed"
	}
	conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
	_ = json.NewEncoder(conn).Encode(reply)
	return req.Action == "quit"
}

func serve(ctx context.Context, cfg config) (endErr error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	lockPath := filepath.Join(cfg.root, "bridge.lock")
	lease, primary, err := processlock.TryAcquire(lockPath)
	if err != nil {
		return err
	}
	if !primary {
		// The old owner closes its listener before joining its workers. A
		// relaunch during that interval should wait for its kernel lease.
		if conn, e := net.DialTimeout("unix", socketName, 250*time.Millisecond); e == nil {
			conn.Close()
			return errors.New("TimeReview profile already has an owner")
		}
		wait, stop := context.WithTimeout(ctx, 6*time.Second)
		lease, err = processlock.Acquire(wait, lockPath, 25*time.Millisecond)
		stop()
		if err != nil {
			return errors.New("TimeReview profile owner is unavailable")
		}
	}
	defer lease.Close()
	if entry, err := os.Lstat(socketName); err == nil {
		if entry.Mode()&os.ModeSocket == 0 {
			return errors.New("TimeReview socket path is occupied")
		}
		if err = os.Remove(socketName); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	source, err := newSampleSource(cfg.root)
	if err != nil {
		return err
	}
	a, err := newActivity(ctx, cfg.root, source)
	if err != nil {
		return err
	}
	options := session.Options{StateDir: cfg.root, OnSession: a.replace}
	if err = configureSession(cfg, &options); err != nil {
		return err
	}
	m, err := session.Open(ctx, options)
	if err != nil {
		return err
	}
	ownerOpts := timereview.Options{Clock: source.now, StateDir: cfg.root, Ignore: a.ignore}
	if !isolated && strings.HasPrefix(m.Backend(), "https://") {
		ownerOpts.ProductBackend = m.Backend()
	}
	a.owner, err = timereview.Open(ctx, ownerOpts)
	if err != nil {
		return errors.Join(err, m.Close())
	}
	a.invalidate = m.Invalidate
	defer func() {
		cancel()
		endErr = errors.Join(endErr, m.Close(), a.replace(nil), a.owner.Close())
		a.workers.Wait()
	}()
	s := service{activity: a, login: m, startup: autostart.New(autostart.Options{RuntimePath: cfg.runtimePath, PackageDir: cfg.packageDir, ProfileDir: cfg.root, Isolated: isolated})}
	if err = m.Start(); err != nil {
		return err
	}
	// The relative socket address also works when the profile's absolute path is
	// longer than sockaddr_un.sun_path. Both serve and ctl chdir before dialing.
	listener, err := net.Listen("unix", socketName)
	if err != nil {
		return err
	}
	defer listener.Close()
	stopListener := context.AfterFunc(ctx, func() { listener.Close() })
	defer stopListener()
	ticksDone := make(chan error, 1)
	go func() {
		ticker := time.NewTicker(samplePeriod)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				ticksDone <- nil
				return
			case <-ticker.C:
				if err := a.tick(); err != nil {
					ticksDone <- err
					cancel()
					return
				}
			}
		}
	}()
	defer func() { cancel(); endErr = errors.Join(endErr, <-ticksDone) }()
	for {
		conn, err := listener.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		if s.handle(conn) {
			return nil
		}
	}
}

func control(action string) error {
	conn, err := net.DialTimeout("unix", socketName, 2*time.Second)
	if err != nil {
		return errors.New("TimeReview owner unavailable")
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(30 * time.Second))
	req := request{Action: action}
	if action == "autostartRememberFocus" || action == "autostartRestoreFocus" {
		// A fresh ctl process reads AppKit's foreground state without relying on
		// the long-lived bridge's cached NSWorkspace notifications.
		req.FocusPID = autostart.DialogFrontmostPID()
	}
	if err = json.NewEncoder(conn).Encode(req); err != nil {
		return err
	}
	var reply response
	if err = json.NewDecoder(io.LimitReader(conn, 32<<10)).Decode(&reply); err != nil {
		return err
	}
	if err = json.NewEncoder(os.Stdout).Encode(reply); err != nil {
		return err
	}
	if reply.Error != "" {
		return errors.New(reply.Error)
	}
	return nil
}

func enterProfile(path string, create bool) (string, error) {
	if !filepath.IsAbs(path) {
		return "", errors.New("--profile must be an absolute private directory")
	}
	if create {
		if err := os.MkdirAll(path, 0700); err != nil {
			return "", err
		}
	}
	info, err := os.Lstat(filepath.Clean(path))
	if err != nil {
		return "", err
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return "", errors.New("TimeReview profile must be a private directory owned by the current user")
	}
	root, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	return root, os.Chdir(root)
}

func run(args []string, ppid int) error {
	if len(args) < 1 || (args[0] != "serve" && args[0] != "ctl") {
		return errors.New("expected serve or ctl")
	}
	serving := args[0] == "serve"
	fs := flag.NewFlagSet(args[0], flag.ContinueOnError)
	cfg := config{}
	fs.StringVar(&cfg.root, "profile", "", "absolute path to the private profile")
	if serving {
		fs.StringVar(&cfg.runtimePath, "runtime", "", "absolute path to OpenDesk executable")
		fs.StringVar(&cfg.packageDir, "package", "", "absolute path to TimeReview App Mode package")
		sourceFlags(fs, &cfg)
	}
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	if serving && (fs.NArg() != 0 || !filepath.IsAbs(cfg.runtimePath) || !filepath.IsAbs(cfg.packageDir)) {
		return errors.New("serve requires --profile, --runtime and --package")
	}
	if !serving && fs.NArg() != 1 {
		return errors.New("ctl requires a single action")
	}
	syscall.Umask(0077)
	root, err := enterProfile(cfg.root, serving)
	if err != nil {
		return err
	}
	cfg.root = root
	if !serving {
		return control(fs.Arg(0))
	}
	if ppid <= 1 || os.Getppid() != ppid {
		return errors.New("TimeReview requires a running parent")
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt, syscall.SIGHUP)
	defer cancel()
	go func() {
		t := time.NewTicker(250 * time.Millisecond)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if os.Getppid() != ppid {
					cancel()
					return
				}
			}
		}
	}()
	return runOwner(ctx, cfg)
}
func main() {
	if err := run(os.Args[1:], os.Getppid()); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
