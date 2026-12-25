//go:build windows

package automation

import "context"

func applicationBundleIdentifierPlatform(string) string { return "" }

func applicationNativeIdentityAvailable() bool { return false }

func terminateApplicationPlatform(ctx context.Context, pid int64, force bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	// On Windows gopsutil's Terminate and Kill both call TerminateProcess.
	// Only an explicit force request may bypass an application's close policy.
	if force {
		return terminateApplicationProcess(ctx, pid, true)
	}
	if pid <= 0 || pid > 1<<31-1 {
		return appOperationError("", AppInvalidArgument, "pid must be a positive 32-bit integer", nil)
	}
	hwnd, err := findWindowByPID(uint32(pid))
	if err != nil {
		return appOperationError("", AppNotSupported, "graceful exit requires a titled top-level window", err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, owner, err := getWindowThreadProcessID(hwnd); err != nil || int64(owner) != pid {
		return appOperationError("", AppTerminateFailed, "window ownership changed before close", err)
	}
	// A save prompt may outlive the deadline. The caller observes process exit
	// with the original context for both App.terminate and App.restart.
	if ok, _, err := procPostMessageW.Call(hwnd, WM_CLOSE, 0, 0); ok == 0 {
		return appOperationError("", AppTerminateFailed, "could not post WM_CLOSE", err)
	}
	return nil
}
