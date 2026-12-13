//go:build darwin && (arm64 || amd64)

package nativeextension

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

var appDarwinLaunchWorkers = make(chan struct{}, 1)

func runAppExtension(ctx context.Context, app appExecutable, request []byte, stdout, stderr *limitedBuffer) appProcessResult {
	const maxAppRequestBytes = 1 << 20
	if len(request) > maxAppRequestBytes {
		return appDarwinFailure(CodeInvalidRequest, "App-private extension request exceeds the stdin limit", nil)
	}
	if !digestPattern.MatchString(app.digest) || app.source == nil {
		return appDarwinFailure(CodeInvalidExecutable, "App-private executable source and SHA-256 digest are required", nil)
	}
	select {
	case appDarwinLaunchWorkers <- struct{}{}:
	case <-ctx.Done():
		return appDarwinContextFailure(ctx.Err())
	}
	source, err := duplicateDarwinAppSource(app.source)
	if err != nil {
		<-appDarwinLaunchWorkers
		return appDarwinFailure(CodeInvalidExecutable, "duplicate approved executable handle", err)
	}
	done := make(chan appProcessResult, 1)
	go func() {
		defer func() { <-appDarwinLaunchWorkers }()
		defer source.Close()
		done <- runPreparedDarwinAppExtension(ctx, source, app.digest, request, stdout, stderr)
	}()
	select {
	case result := <-done:
		return result
	case <-ctx.Done():
		// Retain normal exit evidence without making a stalled disk operation
		// or OS process wait part of the calling execution's deadline.
		timer := time.NewTimer(3 * processWaitAfterKill)
		defer timer.Stop()
		select {
		case result := <-done:
			return result
		case <-timer.C:
			return appDarwinContextFailure(ctx.Err())
		}
	}
}

func appDarwinFailure(code ErrorCode, message string, err error) appProcessResult {
	return appProcessResult{code: code, status: StatusFailed, message: message, err: err}
}

func appDarwinContextFailure(err error) appProcessResult {
	if errors.Is(err, context.DeadlineExceeded) {
		return appProcessResult{code: CodeTimeout, status: StatusTimedOut, message: "extension call timed out", err: err}
	}
	return appProcessResult{code: CodeCanceled, status: StatusCanceled, message: "extension call was canceled", err: err}
}

func duplicateDarwinAppSource(source *os.File) (*os.File, error) {
	conn, err := source.SyscallConn()
	if err != nil {
		return nil, err
	}
	var fd int
	var dupErr error
	if err := conn.Control(func(handle uintptr) {
		fd, dupErr = unix.FcntlInt(handle, unix.F_DUPFD_CLOEXEC, 0)
	}); err != nil {
		return nil, err
	}
	if dupErr != nil {
		return nil, dupErr
	}
	return os.NewFile(uintptr(fd), source.Name()), nil
}

func runPreparedDarwinAppExtension(ctx context.Context, source *os.File, approved string, request []byte, stdout, stderr *limitedBuffer) (result appProcessResult) {
	startedAt := time.Now()
	defer func() {
		if result.startup == 0 {
			result.startup = time.Since(startedAt)
		}
	}()
	if err := ctx.Err(); err != nil {
		return appDarwinContextFailure(err)
	}
	if err := validateDarwinAppSource(source); err != nil {
		return appDarwinFailure(CodeInvalidExecutable, "inspect approved App-private executable", err)
	}
	quarantine, err := readDarwinAppQuarantine(source)
	if err != nil {
		return appDarwinFailure(CodeInvalidExecutable, "inspect approved App-private executable quarantine", err)
	}
	var snapshot darwinAppSnapshot
	defer func() {
		if err := snapshot.cleanup(); err != nil {
			if result.code == "" {
				result.code, result.status = CodeProcessFailed, StatusFailed
				result.message = "remove App-private extension work directory"
			} else {
				result.message += ". App-private extension work directory cleanup failed"
			}
			result.err = errors.Join(result.err, err)
		}
	}()
	if err := snapshot.allocate(); err != nil {
		return appDarwinFailure(CodeStartFailed, "allocate a protected App-private extension work directory", err)
	}
	if err := snapshot.copy(ctx, source, approved, quarantine); err != nil {
		if ctx.Err() != nil {
			return appDarwinContextFailure(ctx.Err())
		}
		return appDarwinFailure(CodeInvalidExecutable, "verify App-private executable snapshot", err)
	}
	kq, err := newDarwinAppExitQueue()
	if err != nil {
		return appDarwinFailure(CodeStartFailed, "create App-private extension exit monitor", err)
	}
	defer unix.Close(kq)
	if err := validateDarwinAppSource(source); err != nil {
		return appDarwinFailure(CodeInvalidExecutable, "inspect approved App-private executable before launch", err)
	}
	if err := checkDarwinAppQuarantine(source, quarantine); err != nil {
		return appDarwinFailure(CodeInvalidExecutable, "revalidate approved App-private executable quarantine", err)
	}
	application, err := snapshot.launchPath(quarantine)
	if err != nil {
		return appDarwinFailure(CodeInvalidExecutable, "resolve verified App-private image at its launch path", err)
	}
	cmd := exec.Command(application)
	configureCommand(cmd)
	cmd.Dir = snapshot.path
	cmd.Env = []string{"PATH=/usr/bin:/bin:/usr/sbin:/sbin"}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = bytes.NewReader(request), stdout, stderr
	cmd.WaitDelay = processWaitAfterKill
	if err := ctx.Err(); err != nil {
		return appDarwinContextFailure(err)
	}
	if err := cmd.Start(); err != nil {
		return appDarwinFailure(classifyStartError(err), "start App-private extension process", err)
	}
	startup := time.Since(startedAt)
	result = waitDarwinAppExtension(ctx, kq, cmd)
	result.startup, result.exitCode = startup, processExitCode(cmd)
	return result
}

func newDarwinAppExitQueue() (int, error) {
	// kqueue has no O_CLOEXEC parameter. Exclude concurrent Go process creation
	// until the descriptor has its close-on-exec flag.
	syscall.ForkLock.RLock()
	defer syscall.ForkLock.RUnlock()
	kq, err := unix.Kqueue()
	if err != nil {
		return -1, err
	}
	if _, err := unix.FcntlInt(uintptr(kq), unix.F_SETFD, unix.FD_CLOEXEC); err != nil {
		unix.Close(kq)
		return -1, err
	}
	return kq, nil
}

func waitDarwinAppExtension(ctx context.Context, kq int, cmd *exec.Cmd) appProcessResult {
	pid := cmd.Process.Pid
	exitErr := observeDarwinAppExit(ctx, kq, pid)
	// Keep the leader unreaped through group cleanup so the kernel cannot
	// recycle this PID before the group signal. Clean up inherited pipes too.
	groupErr := unix.Kill(-pid, unix.SIGKILL)
	// Darwin also reports EPERM when every member is already a zombie. The
	// exit event establishes that the group leader has exited in this case.
	if errors.Is(groupErr, unix.ESRCH) || (exitErr == nil && errors.Is(groupErr, unix.EPERM)) {
		groupErr = nil
	}
	if exitErr != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if errors.Is(exitErr, context.Canceled) || errors.Is(exitErr, context.DeadlineExceeded) {
		result := appDarwinContextFailure(exitErr)
		result.err = errors.Join(result.err, groupErr)
		return result
	}
	if err := errors.Join(exitErr, groupErr); err != nil {
		return appDarwinFailure(CodeProcessFailed, "monitor or stop App-private extension process group", err)
	}
	if waitErr != nil {
		var exit *exec.ExitError
		if errors.As(waitErr, &exit) {
			return appDarwinFailure(CodeChildExitNonzero, fmt.Sprintf("extension exited with code %d", exit.ExitCode()), waitErr)
		}
		return appDarwinFailure(CodeProcessFailed, "wait for App-private extension process", waitErr)
	}
	return appProcessResult{}
}

func observeDarwinAppExit(ctx context.Context, kq, pid int) error {
	var event unix.Kevent_t
	unix.SetKevent(&event, pid, unix.EVFILT_PROC, unix.EV_ADD|unix.EV_ONESHOT)
	event.Fflags = unix.NOTE_EXIT
	for {
		_, err := unix.Kevent(kq, []unix.Kevent_t{event}, nil, nil)
		if errors.Is(err, unix.ESRCH) {
			return nil // The known child exited before registering its event.
		}
		if !errors.Is(err, unix.EINTR) {
			if err != nil {
				return err
			}
			break
		}
	}
	var events [1]unix.Kevent_t
	for ctx.Err() == nil {
		timeout := unix.NsecToTimespec((20 * time.Millisecond).Nanoseconds())
		n, err := unix.Kevent(kq, nil, events[:], &timeout)
		if err != nil && !errors.Is(err, unix.EINTR) {
			return err
		}
		if n > 0 {
			if events[0].Flags&unix.EV_ERROR != 0 && events[0].Data != 0 {
				return syscall.Errno(events[0].Data)
			}
			return nil
		}
	}
	return ctx.Err()
}
