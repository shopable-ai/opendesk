//go:build windows

package automation

import (
	"os"
	"os/exec"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const windowsCreateNoWindow = 0x08000000

func configureCommand(cmd *exec.Cmd, hideWindow bool) {
	if hideWindow {
		cmd.SysProcAttr = &syscall.SysProcAttr{
			HideWindow:    true,
			CreationFlags: windowsCreateNoWindow,
		}
	}
}

// Each command owns a separate Job. Killing only cmd.Process leaves descendants
// running and can block Cmd.Wait indefinitely on their inherited output pipes.
type commandGroup struct {
	mu  sync.Mutex
	job windows.Handle
}

// os/exec closes the initial thread handle in Start. Resume via the process
// handle so no thread enumeration or PID-based descendant cleanup is needed.
var resumeCommandProcess = windows.NewLazySystemDLL("ntdll.dll").NewProc("NtResumeProcess")

func (g *commandGroup) start(cmd *exec.Cmd) error {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	// The child must not execute, even briefly, before assignment to its Job.
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
	if err := cmd.Start(); err != nil {
		return err
	}
	if err := g.assignAndResume(cmd.Process.Pid); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		g.close()
		return err
	}
	return nil
}

func (g *commandGroup) assignAndResume(pid int) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if err := resumeCommandProcess.Find(); err != nil {
		return err
	}
	process, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE|windows.PROCESS_SUSPEND_RESUME, false, uint32(pid))
	if err != nil {
		return err
	}
	defer windows.CloseHandle(process)
	g.job, err = windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(g.job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return err
	}
	if err := windows.AssignProcessToJobObject(g.job, process); err != nil {
		return err
	}
	status, _, _ := resumeCommandProcess.Call(uintptr(process))
	if int32(status) < 0 {
		return windows.NTStatus(status)
	}
	return nil
}

func (g *commandGroup) terminate(_ *exec.Cmd, _ bool) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.job == 0 {
		return os.ErrProcessDone
	}
	return windows.TerminateJobObject(g.job, 1)
}

func (g *commandGroup) close() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.job != 0 {
		_ = windows.CloseHandle(g.job)
		g.job = 0
	}
}
