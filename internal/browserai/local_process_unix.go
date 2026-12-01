//go:build darwin || linux

package browserai

import (
	"os"
	"slices"
	"syscall"
	"time"
)

type processInfo struct {
	pid, parent int
	started     int64
	quiescent   bool // stopped or exiting
}

// Codex commands may call setsid (or setpgid). Signal only descendants of
// this App Server, using ancestry instead of its original process group.
func terminateProcessTree(root *os.Process) error {
	leader := readProcess(root.Pid)
	if leader.started == 0 || root.Signal(syscall.SIGSTOP) != nil {
		return root.Kill()
	}
	defer func() {
		// Preserve cleanup of the launch group if the process table was
		// incomplete. The stopped leader still anchors this private group.
		if readProcess(root.Pid).started == leader.started {
			if group, err := syscall.Getpgid(root.Pid); err == nil && group == root.Pid {
				_ = syscall.Kill(-group, syscall.SIGKILL)
			}
		}
		_ = root.Kill()
	}()

	// Stop parents before killing anything so descendants cannot reparent
	// during discovery. Rescan until the snapshot shows the tree is stopped,
	// including any children forked before the stop signals took effect.
	known := make(map[int]processInfo)
	var children []processInfo
	keep := make(map[int]*os.Process)
	deadline := time.Now().Add(250 * time.Millisecond)
	for {
		table, err := processTable()
		if err != nil {
			break
		}
		currentLeader := table[root.Pid]
		if currentLeader.started != leader.started {
			break
		}
		quiescent := currentLeader.quiescent
		byParent := make(map[int][]processInfo)
		for _, proc := range table {
			byParent[proc.parent] = append(byParent[proc.parent], proc)
		}
		queue := []processInfo{leader}
		for len(queue) > 0 {
			parent := queue[0]
			queue = queue[1:]
			for _, child := range byParent[parent.pid] {
				// Linux samples /proc one row at a time. Check that the edge
				// still refers to this parent before admitting a new child.
				if child.pid == root.Pid || child.started < parent.started {
					continue
				}
				if previous, seen := known[child.pid]; seen && previous.started != child.started {
					continue
				}
				if keep[child.pid] == nil {
					handle, err := os.FindProcess(child.pid)
					if err != nil {
						continue
					}
					current := readProcess(child.pid)
					if current.started != child.started || current.parent != parent.pid || readProcess(parent.pid).started != parent.started {
						_ = handle.Release()
						continue
					}
					known[child.pid] = child
					keep[child.pid] = handle
					children = append(children, child)
					_ = handle.Signal(syscall.SIGSTOP)
				}
				quiescent = quiescent && child.quiescent
				queue = append(queue, child)
			}
		}
		if quiescent || time.Now().After(deadline) {
			break
		}
		time.Sleep(time.Millisecond)
	}

	for _, child := range slices.Backward(children) {
		handle := keep[child.pid]
		// Go uses pidfds where available. Recheck the creation time as well
		// on systems where a process handle is backed by a numeric PID.
		if readProcess(child.pid).started == child.started {
			_ = handle.Kill()
		}
		_ = handle.Release()
	}
	return nil
}
