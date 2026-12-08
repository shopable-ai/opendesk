//go:build windows && amd64

package nativeextension

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"time"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	appThreadAttributeJobList     = 0x0002000D // PROC_THREAD_ATTRIBUTE_JOB_LIST
	appThreadAttributeChildPolicy = 0x0002000E // PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY
	appChildProcessRestricted     = uint32(1)  // PROCESS_CREATION_CHILD_PROCESS_RESTRICTED
	appImageNoRemote              = uint64(1) << 52
	appImageNoLowIntegrity        = uint64(1) << 56
	appImagePreferSystem32        = uint64(1) << 60
	maxAppRequestBytes            = 1 << 20
)

func appFailure(code ErrorCode, message string, err error) appProcessResult {
	return appProcessResult{code: code, status: StatusFailed, message: message, err: err}
}

func appContextFailure(err error) appProcessResult {
	if errors.Is(err, context.DeadlineExceeded) {
		return appProcessResult{code: CodeTimeout, status: StatusTimedOut, message: "extension call timed out", err: err}
	}
	return appProcessResult{code: CodeCanceled, status: StatusCanceled, message: "extension call was canceled", err: err}
}

var appLaunchWorkers = make(chan struct{}, 1)

func runAppExtension(ctx context.Context, app appExecutable, request []byte, stdout, stderr *limitedBuffer) appProcessResult {
	select {
	case appLaunchWorkers <- struct{}{}:
	case <-ctx.Done():
		return appContextFailure(ctx.Err())
	}
	duplicate, err := duplicateAppSource(app.source)
	if err != nil {
		<-appLaunchWorkers
		return appFailure(CodeInvalidExecutable, "duplicate approved executable handle", err)
	}
	app.source = duplicate
	done := make(chan appProcessResult, 1)
	go func() {
		defer func() { <-appLaunchWorkers }()
		defer app.source.Close()
		done <- runPreparedAppExtension(ctx, app, request, stdout, stderr)
	}()
	select {
	case result := <-done:
		return result
	case <-ctx.Done():
		// Keep exit and cleanup evidence on ordinary cancellation. A stalled
		// filesystem syscall cannot indefinitely extend the wait.
		timer := time.NewTimer(3 * processWaitAfterKill)
		defer timer.Stop()
		select {
		case result := <-done:
			return result
		case <-timer.C:
			return appContextFailure(ctx.Err())
		}
	}
}

func duplicateAppSource(source *os.File) (*os.File, error) {
	if source == nil {
		return nil, fmt.Errorf("App-private executable source handle is required")
	}
	connection, err := source.SyscallConn()
	if err != nil {
		return nil, err
	}
	var duplicate windows.Handle
	var duplicateErr error
	if err := connection.Control(func(fd uintptr) {
		self := windows.CurrentProcess()
		duplicateErr = windows.DuplicateHandle(self, windows.Handle(fd), self, &duplicate, 0, false, windows.DUPLICATE_SAME_ACCESS)
	}); err != nil {
		return nil, err
	}
	if duplicateErr != nil {
		return nil, duplicateErr
	}
	return os.NewFile(uintptr(duplicate), source.Name()), nil
}

func runPreparedAppExtension(ctx context.Context, app appExecutable, request []byte, stdout, stderr *limitedBuffer) (result appProcessResult) {
	startedAt := time.Now()
	if err := ctx.Err(); err != nil {
		return appContextFailure(err)
	}
	launched := false
	defer func() {
		if !launched {
			result.startup = time.Since(startedAt)
		}
	}()
	approved, err := decodeAppDigest(app.digest)
	if err != nil {
		return appFailure(CodeInvalidExecutable, "invalid App-private executable digest", err)
	}
	if err := validateAppSource(app.source); err != nil {
		return appFailure(CodeInvalidExecutable, err.Error(), err)
	}
	if err := checkAppSourceStreams(app.source); err != nil {
		return appFailure(CodeInvalidExecutable, "verify App-private executable trust metadata", err)
	}
	if len(request) > maxAppRequestBytes {
		return appFailure(CodeInvalidRequest, "App-private extension request exceeds the stdin limit", nil)
	}
	sd, err := appUserDescriptor()
	if err != nil {
		return appFailure(CodeStartFailed, "build App-private launch security descriptor", err)
	}
	snapshot := appSnapshot{}
	defer func() {
		if err := snapshot.cleanup(); err != nil {
			if result.code == "" {
				result.code = CodeProcessFailed
				result.status = StatusFailed
				result.message = "remove App-private extension work directory"
			} else {
				result.message += ". App-private extension work directory cleanup failed"
			}
			result.err = errors.Join(result.err, err)
		}
	}()
	if err := snapshot.allocate(sd); err != nil {
		return appFailure(CodeStartFailed, "allocate a protected App-private extension work directory", err)
	}
	if err := snapshot.copy(ctx, app.source, approved); err != nil {
		if ctx.Err() != nil {
			return appContextFailure(ctx.Err())
		}
		return appFailure(CodeInvalidExecutable, "verify App-private executable snapshot", err)
	}

	var pipes [3]appLaunchPipe
	defer func() {
		for i := range pipes {
			pipes[i].close()
		}
	}()
	for i := range pipes {
		pipes[i], err = newAppLaunchPipe(sd, i == 0)
		if err != nil {
			return appFailure(CodeStartFailed, "create App-private extension stdio pipes", err)
		}
	}
	job, err := newAppLaunchJob()
	if err != nil {
		return appFailure(CodeStartFailed, "create App-private extension process job", err)
	}
	defer windows.CloseHandle(job)
	if err := ctx.Err(); err != nil {
		return appContextFailure(err)
	}
	application, err := snapshot.launchPath()
	if err != nil {
		return appFailure(CodeInvalidExecutable, "resolve verified App-private image at its launch path", err)
	}
	if err := checkAppSourceStreams(app.source); err != nil {
		return appFailure(CodeInvalidExecutable, "verify App-private executable trust metadata", err)
	}
	if err := ctx.Err(); err != nil {
		return appContextFailure(err)
	}
	process, err := createAppProcess(application, job, &pipes)
	if err != nil {
		return appFailure(classifyStartError(err), "start App-private extension in its process job", err)
	}
	defer windows.CloseHandle(process.Process)
	defer windows.CloseHandle(process.Thread)
	for i := range pipes {
		pipes[i].closeChild()
	}
	// Arm the Job at process creation, then check cancellation again before any
	// code in the extension can run, including the Windows user-mode loader.
	if err := ctx.Err(); err != nil {
		failure := appContextFailure(err)
		failure.err = errors.Join(failure.err, stopAppProcess(job, process.Process))
		return failure
	}
	if _, err := windows.ResumeThread(process.Thread); err != nil {
		return appFailure(CodeStartFailed, "resume App-private extension", errors.Join(err, stopAppProcess(job, process.Process)))
	}
	startup := time.Since(startedAt)
	launched = true
	result = waitAppExtension(ctx, job, process.Process, &pipes, request, stdout, stderr)
	result.startup = startup
	return result
}

func newAppLaunchJob() (windows.Handle, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | windows.JOB_OBJECT_LIMIT_ACTIVE_PROCESS
	limits.BasicLimitInformation.ActiveProcessLimit = 1
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		_ = windows.CloseHandle(job)
		return 0, err
	}
	return job, nil
}

func createAppProcess(application string, job windows.Handle, pipes *[3]appLaunchPipe) (windows.ProcessInformation, error) {
	var process windows.ProcessInformation
	appName, err := windows.UTF16PtrFromString(application)
	if err != nil {
		return process, err
	}
	commandLine, err := windows.UTF16PtrFromString(windows.ComposeCommandLine([]string{application}))
	if err != nil {
		return process, err
	}
	workDir, err := windows.UTF16PtrFromString(filepath.Dir(application))
	if err != nil {
		return process, err
	}
	systemRoot, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return process, err
	}
	systemDir, err := windows.GetSystemDirectory()
	if err != nil {
		return process, err
	}
	// The private CWD and image directory contain only the image. Limit the
	// default DLL search inputs to these and the OS loader's own locations.
	// This protects initial lookup from the caller's environment and package
	// DLLs. It relies on the system's established DLL and activation configuration.
	// Explicit imports and loads by authorized code run with current-user access.
	environment := utf16.Encode([]rune("Path=" + systemDir + "\x00SystemRoot=" + systemRoot + "\x00WINDIR=" + systemRoot + "\x00\x00"))
	attributes, err := windows.NewProcThreadAttributeList(4)
	if err != nil {
		return process, err
	}
	defer attributes.Delete()
	inherited := [3]windows.Handle{pipes[0].child, pipes[1].child, pipes[2].child}
	if err := attributes.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&inherited[0]), unsafe.Sizeof(inherited)); err != nil {
		return process, fmt.Errorf("restrict inherited handles: %w", err)
	}
	jobs := [1]windows.Handle{job}
	if err := attributes.Update(appThreadAttributeJobList, unsafe.Pointer(&jobs[0]), unsafe.Sizeof(jobs)); err != nil {
		return process, fmt.Errorf("attach process job at creation: %w", err)
	}
	// Prefer System32 and reject remote and low-integrity images, including DLLs.
	mitigation := appImageNoRemote | appImageNoLowIntegrity | appImagePreferSystem32
	if err := attributes.Update(windows.PROC_THREAD_ATTRIBUTE_MITIGATION_POLICY, unsafe.Pointer(&mitigation), unsafe.Sizeof(mitigation)); err != nil {
		return process, fmt.Errorf("set image load mitigations: %w", err)
	}
	childPolicy := appChildProcessRestricted
	if err := attributes.Update(appThreadAttributeChildPolicy, unsafe.Pointer(&childPolicy), unsafe.Sizeof(childPolicy)); err != nil {
		return process, fmt.Errorf("restrict child process creation: %w", err)
	}
	startup := windows.StartupInfoEx{}
	startup.Cb = uint32(unsafe.Sizeof(startup))
	startup.Flags = windows.STARTF_USESTDHANDLES
	startup.StdInput, startup.StdOutput, startup.StdErr = inherited[0], inherited[1], inherited[2]
	startup.ProcThreadAttributeList = attributes.List()
	const flags = windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_SUSPENDED | windows.CREATE_NO_WINDOW
	err = windows.CreateProcess(appName, commandLine, nil, nil, true, flags, &environment[0], workDir, &startup.StartupInfo, &process)
	runtime.KeepAlive(inherited)
	runtime.KeepAlive(jobs)
	runtime.KeepAlive(mitigation)
	runtime.KeepAlive(childPolicy)
	return process, err
}

func waitAppExtension(ctx context.Context, job, process windows.Handle, pipes *[3]appLaunchPipe, request []byte, stdout, stderr *limitedBuffer) appProcessResult {
	pumps := make(chan error, len(pipes))
	go func() {
		defer pipes[0].parent.Close()
		_, err := pipes[0].parent.Write(request)
		if errors.Is(err, windows.ERROR_BROKEN_PIPE) || errors.Is(err, windows.ERROR_NO_DATA) {
			err = nil
		}
		pumps <- err
	}()
	go func() { _, err := io.Copy(stdout, pipes[1].parent); pumps <- err }()
	go func() { _, err := io.Copy(stderr, pipes[2].parent); pumps <- err }()

	waitErr := pollAppExit(ctx, process)
	// Even after the primary process exits, give pipe IO a finite drain period.
	// The parent uses overlapped handles and checks deadline support at setup.
	deadline := time.Now().Add(processWaitAfterKill)
	for i := range pipes {
		_ = pipes[i].parent.SetDeadline(deadline)
	}
	if waitErr != nil {
		stopErr := stopAppProcess(job, process)
		if errors.Is(waitErr, context.Canceled) || errors.Is(waitErr, context.DeadlineExceeded) {
			failure := appContextFailure(waitErr)
			failure.err = errors.Join(failure.err, stopErr)
			return failure
		}
		return appFailure(CodeProcessFailed, "wait for App-private extension process", errors.Join(waitErr, stopErr))
	}
	var pipeErr error
	for range pipes {
		pipeErr = errors.Join(pipeErr, <-pumps)
	}
	var rawExit uint32
	if err := windows.GetExitCodeProcess(process, &rawExit); err != nil {
		return appFailure(CodeProcessFailed, "read App-private extension exit code", err)
	}
	exit := int(rawExit)
	result := appProcessResult{}
	if exit != 0 {
		result = appFailure(CodeChildExitNonzero, fmt.Sprintf("extension exited with code %d", exit), pipeErr)
	} else if pipeErr != nil {
		result = appFailure(CodeProcessFailed, "drain App-private extension stdio", pipeErr)
	}
	result.exitCode = &exit
	return result
}

func pollAppExit(ctx context.Context, process windows.Handle) error {
	for {
		status, err := windows.WaitForSingleObject(process, 10)
		if err != nil {
			return err
		}
		switch status {
		case windows.WAIT_OBJECT_0:
			return nil
		case uint32(windows.WAIT_TIMEOUT):
			if err := ctx.Err(); err != nil {
				return err
			}
		default:
			return fmt.Errorf("unexpected process wait status 0x%x", status)
		}
	}
}

func stopAppProcess(job, process windows.Handle) error {
	killErr := windows.TerminateJobObject(job, 1)
	status, err := windows.WaitForSingleObject(process, uint32(processWaitAfterKill.Milliseconds()))
	if err != nil {
		return errors.Join(killErr, err)
	}
	if status != windows.WAIT_OBJECT_0 {
		return errors.Join(killErr, fmt.Errorf("App-private extension did not exit after job termination (wait 0x%x)", status))
	}
	return nil
}
