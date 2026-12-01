package browserai

import (
	"os"
	"strconv"
	"strings"
)

func readProcess(pid int) processInfo {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return processInfo{}
	}
	stat := string(raw)
	// The parenthesized comm field can itself contain spaces and parentheses.
	fields := strings.Fields(stat[strings.LastIndexByte(stat, ')')+1:])
	if len(fields) < 20 {
		return processInfo{}
	}
	parent, _ := strconv.Atoi(fields[1])               // field 4, ppid
	started, _ := strconv.ParseInt(fields[19], 10, 64) // field 22, starttime
	state := fields[0]
	return processInfo{pid: pid, parent: parent, started: started, quiescent: state == "T" || state == "t" || state == "Z" || state == "X"}
}

func processTable() (map[int]processInfo, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}
	table := make(map[int]processInfo)
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err == nil && pid > 0 {
			if p := readProcess(pid); p.started != 0 {
				table[pid] = p
			}
		}
	}
	return table, nil
}
