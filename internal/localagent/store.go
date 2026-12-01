package localagent

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"

	"opendesk/internal/processlock"
)

const (
	maxTasks            = 256
	maxRequests         = 2048
	regularRequestLimit = maxRequests - 1
	maxStoreBytes       = 16 << 20
	maxEvents           = 24
)

var errStoreBusy = errors.New("local agent store is in use")

type journal struct {
	Version  int
	Requests map[string]*receipt
	Tasks    map[string]*taskRecord
	Threads  map[string]*threadRecord
}

type receipt struct {
	Digest  [32]byte
	Scope   string
	Pending bool
	Result  *Result        `json:",omitempty"`
	Error   *ResponseError `json:",omitempty"`
}

type taskRecord struct {
	Scope         string
	RequestID     string
	Title         string
	Mode          string
	Result        Result
	RepairOf      string `json:",omitempty"`
	RepairUsed    bool   `json:",omitempty"`
	repairReceipt string // Issued by this live manager only and never journaled.
}

type threadRecord struct {
	Scope     string
	LastTurn  string
	BusyTask  string
	Uncertain bool
}

func openStore(dir string) (*processlock.Lease, *journal, error) {
	if err := privateDir(dir); err != nil {
		return nil, nil, err
	}
	if err := safeStoreFile(filepath.Join(dir, "manager.lock")); err != nil {
		return nil, nil, err
	}
	lock, ok, err := processlock.TryAcquire(filepath.Join(dir, "manager.lock"))
	if err != nil {
		return nil, nil, err
	}
	if !ok {
		return nil, nil, errStoreBusy
	}
	state, err := readJournal(dir)
	if err == nil && state.recover() {
		err = writeJournal(dir, state)
	}
	if err != nil {
		_ = lock.Close()
		return nil, nil, err
	}
	return lock, state, nil
}

func readJournal(dir string) (*journal, error) {
	name := filepath.Join(dir, "journal.json")
	if err := safeStoreFile(name); err != nil {
		return nil, err
	}
	file, err := os.Open(name)
	if errors.Is(err, os.ErrNotExist) {
		return &journal{Version: 1, Requests: make(map[string]*receipt), Tasks: make(map[string]*taskRecord), Threads: make(map[string]*threadRecord)}, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return decodeJournal(file)
}

func decodeJournal(reader io.Reader) (*journal, error) {
	data, err := io.ReadAll(io.LimitReader(reader, maxStoreBytes+1))
	if err != nil {
		return nil, err
	}
	var state journal
	if len(data) > maxStoreBytes || json.Unmarshal(data, &state) != nil || state.Version != 1 ||
		state.Requests == nil || state.Tasks == nil || state.Threads == nil ||
		len(state.Requests) > maxRequests || len(state.Tasks) > maxTasks || len(state.Threads) > maxTasks {
		return nil, errors.New("invalid local agent journal")
	}
	for _, request := range state.Requests {
		if request == nil {
			return nil, errors.New("invalid local agent receipt")
		}
	}
	for _, task := range state.Tasks {
		if task == nil || state.Requests[task.RequestID] == nil || len(task.Result.Events) > maxEvents {
			return nil, errors.New("invalid local agent task")
		}
	}
	for _, thread := range state.Threads {
		if thread == nil {
			return nil, errors.New("invalid local agent thread")
		}
	}
	return &state, nil
}

func (s *journal) recover() bool {
	changed := false
	for _, item := range s.Requests {
		if item.Pending {
			item.Pending = false
			item.Error = unknown("OUTCOME_UNKNOWN", "The previous request ended without a durable result.")
			changed = true
		}
	}
	for _, item := range s.Tasks {
		if item.Result.Status == "starting" || item.Result.Status == "running" {
			item.appendEvent("unknown", "The previous run ended without a confirmed terminal result.", "", nil)
			receipt := s.Requests[item.RequestID]
			receipt.Result = nil
			receipt.Error = unknown("OUTCOME_UNKNOWN", "The previous run ended without a confirmed terminal result.")
			changed = true
		}
	}
	for _, thread := range s.Threads {
		if thread.BusyTask != "" {
			thread.BusyTask = ""
			thread.Uncertain = true
			changed = true
		}
	}
	return changed
}

func privateDir(dir string) error {
	if err := mkdirDurable(dir); err != nil {
		return err
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !info.IsDir() || (runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0) {
		return fmt.Errorf("local agent directory must be private: %s", dir)
	}
	return nil
}

// Sync each newly created directory entry before it can hold an intent.
func mkdirDurable(dir string) error {
	err := os.Mkdir(dir, 0o700)
	if errors.Is(err, os.ErrNotExist) {
		parent := filepath.Dir(dir)
		if parent == dir {
			return err
		}
		if err := mkdirDurable(parent); err != nil {
			return err
		}
		err = os.Mkdir(dir, 0o700)
	}
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return syncDirectory(filepath.Dir(dir))
}

func safeStoreFile(name string) error {
	info, err := os.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || (runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0) {
		return fmt.Errorf("local agent file must be private and regular: %s", name)
	}
	return nil
}

func writeJournal(dir string, state *journal) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if len(data) > maxStoreBytes {
		return errors.New("local agent journal byte limit reached")
	}
	// The store lease serializes writers. Reuse a single staging name so a
	// crash during a checkpoint cannot accumulate orphaned snapshots.
	staging := filepath.Join(dir, ".journal-next")
	if err := os.Remove(staging); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	file, err := os.OpenFile(staging, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(data)
	syncErr := file.Sync()
	if err := errors.Join(writeErr, syncErr, file.Close()); err != nil {
		return err
	}
	return replaceJournal(file.Name(), filepath.Join(dir, "journal.json"))
}
