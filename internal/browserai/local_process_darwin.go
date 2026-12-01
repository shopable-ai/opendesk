package browserai

import "golang.org/x/sys/unix"

func darwinProcess(info unix.KinfoProc) processInfo {
	p := info.Proc
	// XNU proc.h: SSTOP=4, SZOMB=5.
	return processInfo{pid: int(p.P_pid), parent: int(info.Eproc.Ppid), started: p.P_starttime.Nano(), quiescent: p.P_stat == 4 || p.P_stat == 5}
}

func readProcess(pid int) processInfo {
	info, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	if err != nil {
		return processInfo{}
	}
	return darwinProcess(*info)
}

func processTable() (map[int]processInfo, error) {
	infos, err := unix.SysctlKinfoProcSlice("kern.proc.all")
	if err != nil {
		return nil, err
	}
	table := make(map[int]processInfo, len(infos))
	for _, info := range infos {
		p := darwinProcess(info)
		if p.pid > 0 && p.started != 0 {
			table[p.pid] = p
		}
	}
	return table, nil
}
