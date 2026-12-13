//go:build darwin && cgo

package nativeextension

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

type darwinAppLaunchReport struct {
	PID      int      `json:"pid"`
	ChildPID int      `json:"childPid,omitempty"`
	Path     string   `json:"path"`
	WorkDir  string   `json:"workDir"`
	Mode     uint32   `json:"mode"`
	Env      []string `json:"env"`
}

func init() {
	// The verified snapshot invokes a copy of this test binary as its direct
	// executable. A separate process handles every fixture request.
	if filepath.Base(os.Args[0]) == darwinAppImageName && strings.HasPrefix(filepath.Base(filepath.Dir(os.Args[0])), darwinAppWorkPrefix) {
		if err := runDarwinAppFixture(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(2)
		}
		os.Exit(0)
	}
}

func runDarwinAppFixture() error {
	var req protocolRequest
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		return err
	}
	var params struct {
		Marker string `json:"marker"`
	}
	if err := json.Unmarshal(req.Params, &params); err != nil {
		return err
	}
	path, err := os.Executable()
	if err != nil {
		return err
	}
	dir, err := os.Getwd()
	if err != nil {
		return err
	}
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	report := darwinAppLaunchReport{PID: os.Getpid(), Path: path, WorkDir: dir, Mode: uint32(info.Mode().Perm()), Env: os.Environ()}
	if req.Method == "descendant" || req.Method == "wait" {
		child := exec.Command("/bin/sleep", "30")
		child.Stdout, child.Stderr = os.Stdout, os.Stderr
		if err := child.Start(); err != nil {
			return err
		}
		report.ChildPID = child.Process.Pid
	}
	if params.Marker != "" {
		encoded, err := json.Marshal(report)
		if err != nil {
			return err
		}
		if err := os.WriteFile(params.Marker+".tmp", encoded, 0o600); err != nil {
			return err
		}
		if err := os.Rename(params.Marker+".tmp", params.Marker); err != nil {
			return err
		}
	}
	if req.Method == "wait" {
		time.Sleep(30 * time.Second)
	}
	if req.Method == "crash" {
		os.Exit(7)
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]any{
		"protocol": req.Protocol, "version": req.Version, "id": req.ID, "ok": true, "result": report,
	})
}

func TestDarwinCallAppStagesAndCleansOneShotProcesses(t *testing.T) {
	source, digest := openDarwinAppFixture(t)
	t.Setenv("OPENDESK_TEST_SECRET", "private")
	host := NewHost()
	var previous darwinAppLaunchReport
	for _, method := range []string{"hello", "descendant"} {
		result, err := host.CallApp(context.Background(), CallOptions{Executable: filepath.Join(t.TempDir(), "unopened"), Method: method}, source, digest)
		mustAppTest(t, err)
		output, err := json.Marshal(result.Result)
		mustAppTest(t, err)
		var report darwinAppLaunchReport
		mustAppTest(t, json.Unmarshal(output, &report))
		if report.PID == previous.PID || report.WorkDir == previous.WorkDir || report.PID == 0 {
			t.Fatalf("calls did not use distinct processes and private directories: %+v, %+v", previous, report)
		}
		if report.Path != filepath.Join(report.WorkDir, darwinAppImageName) || report.Path == source.Name() || report.Mode != 0o500 {
			t.Fatalf("unexpected loaded image: %+v", report)
		}
		if len(report.Env) != 1 || report.Env[0] != "PATH=/usr/bin:/bin:/usr/sbin:/sbin" {
			t.Fatalf("unexpected child environment: %v", report.Env)
		}
		assertDarwinAppCleanup(t, report)
		if method == "descendant" && report.ChildPID == 0 {
			t.Fatal("fixture did not create its process-group descendant")
		}
		previous = report
	}
}

func TestDarwinCallAppRejectsAnUnapprovedDigest(t *testing.T) {
	source, _ := openDarwinAppFixture(t)
	marker := filepath.Join(t.TempDir(), "invoked")
	opts := CallOptions{Executable: source.Name(), Method: "hello", Params: map[string]any{"marker": marker}}
	wrongDigest := strings.Repeat("0", 64)
	_, err := NewHost().CallApp(context.Background(), opts, source, wrongDigest)
	assertDarwinAppCode(t, err, CodeInvalidExecutable)
	if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("an unapproved extension ran: %v", err)
	}
}

func TestDarwinAppSnapshotPreservesAndRevalidatesQuarantine(t *testing.T) {
	source, digest := openDarwinAppFixture(t)
	attribute := []byte("0081;00000000;OpenDesk;")
	mustAppTest(t, unix.Setxattr(source.Name(), darwinAppQuarantine, attribute, 0))
	quarantine, err := readDarwinAppQuarantine(source)
	mustAppTest(t, err)
	if string(quarantine) != string(attribute) {
		t.Fatalf("read quarantine %q, want %q", quarantine, attribute)
	}
	var snapshot darwinAppSnapshot
	t.Cleanup(func() { mustAppTest(t, snapshot.cleanup()) })
	mustAppTest(t, snapshot.allocate())
	mustAppTest(t, snapshot.copy(context.Background(), source, digest, quarantine))
	application, err := snapshot.launchPath(quarantine)
	mustAppTest(t, err)
	mustAppTest(t, unix.Removexattr(source.Name(), darwinAppQuarantine))
	if err := checkDarwinAppQuarantine(source, quarantine); err == nil {
		t.Fatal("source quarantine removal went undetected")
	}
	mustAppTest(t, os.Chmod(application, 0o700))
	mustAppTest(t, unix.Removexattr(application, darwinAppQuarantine))
	mustAppTest(t, os.Chmod(application, 0o500))
	if _, err := snapshot.launchPath(quarantine); err == nil {
		t.Fatal("snapshot quarantine removal went undetected")
	}
}

func TestDarwinAppSnapshotRejectsAReplacedLaunchImage(t *testing.T) {
	source, digest := openDarwinAppFixture(t)
	var snapshot darwinAppSnapshot
	t.Cleanup(func() { mustAppTest(t, snapshot.cleanup()) })
	mustAppTest(t, snapshot.allocate())
	mustAppTest(t, snapshot.copy(context.Background(), source, digest, nil))
	application, err := snapshot.launchPath(nil)
	mustAppTest(t, err)
	mustAppTest(t, os.Rename(application, application+".old"))
	mustAppTest(t, os.WriteFile(application, []byte("replaced"), 0o500))
	if _, err := snapshot.launchPath(nil); err == nil {
		t.Fatal("replacement at the launch path went undetected")
	}
}

func TestDarwinCallAppStopsAndCleansAfterFailures(t *testing.T) {
	source, digest := openDarwinAppFixture(t)
	for _, test := range []struct {
		name   string
		method string
		code   ErrorCode
	}{
		{"nonzero exit", "crash", CodeChildExitNonzero},
		{"timeout", "wait", CodeTimeout},
		{"cancellation", "wait", CodeCanceled},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			marker := filepath.Join(t.TempDir(), "invoked")
			opts := CallOptions{Executable: source.Name(), Method: test.method, Params: map[string]any{"marker": marker}}
			if test.code == CodeTimeout {
				opts.Timeout = 2500 * time.Millisecond
			}
			type outcome struct {
				result CallResult
				err    error
			}
			done := make(chan outcome, 1)
			go func() {
				result, err := NewHost().CallApp(ctx, opts, source, digest)
				done <- outcome{result, err}
			}()
			deadline := time.Now().Add(4 * time.Second)
			var output []byte
			for time.Now().Before(deadline) {
				var err error
				output, err = os.ReadFile(marker)
				if err == nil {
					break
				}
				if !errors.Is(err, os.ErrNotExist) {
					t.Fatal(err)
				}
				time.Sleep(10 * time.Millisecond)
			}
			if test.code == CodeCanceled {
				cancel()
			}
			completed := <-done
			assertDarwinAppCode(t, completed.err, test.code)
			if completed.result.Evidence.ExitCode == nil || (test.code == CodeChildExitNonzero && *completed.result.Evidence.ExitCode != 7) {
				t.Fatalf("missing or unexpected process exit evidence: %+v", completed.result.Evidence)
			}
			var report darwinAppLaunchReport
			mustAppTest(t, json.Unmarshal(output, &report))
			assertDarwinAppCleanup(t, report)
		})
	}
}

func openDarwinAppFixture(t *testing.T) (*os.File, string) {
	t.Helper()
	self, err := os.Executable()
	mustAppTest(t, err)
	image, err := os.ReadFile(self)
	mustAppTest(t, err)
	path := filepath.Join(t.TempDir(), "approved-extension")
	mustAppTest(t, os.WriteFile(path, image, 0o700))
	file, err := os.Open(path)
	mustAppTest(t, err)
	t.Cleanup(func() { file.Close() })
	return file, fmt.Sprintf("%x", sha256.Sum256(image))
}

func assertDarwinAppCode(t *testing.T, err error, code ErrorCode) {
	t.Helper()
	var callErr *CallError
	if !errors.As(err, &callErr) || callErr.Code != code {
		t.Fatalf("expected %s, got %v", code, err)
	}
}

func assertDarwinAppCleanup(t *testing.T, report darwinAppLaunchReport) {
	t.Helper()
	if _, err := os.Stat(report.WorkDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("private work directory was not removed: %v", err)
	}
	for _, pid := range []int{report.PID, report.ChildPID} {
		if pid == 0 {
			continue
		}
		deadline := time.Now().Add(time.Second)
		for {
			if err := unix.Kill(pid, 0); errors.Is(err, unix.ESRCH) {
				break
			}
			if time.Now().After(deadline) {
				state, _ := exec.Command("/bin/ps", "-o", "stat=", "-p", strconv.Itoa(pid)).Output()
				t.Fatalf("process %d remains after cleanup: %s", pid, state)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}
