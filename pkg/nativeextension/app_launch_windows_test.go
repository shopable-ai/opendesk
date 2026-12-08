//go:build windows && amd64

package nativeextension

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

const (
	appLaunchWindowsFixture = "nativeextension-app-launch-fixture.exe"
	appLaunchWindowsImage   = "extension.exe"
	appLaunchWindowsSpawn   = "--nativeextension-app-launch-descendant"
)

type appLaunchWindowsReport struct {
	Image      string
	CWD        string
	PID        int
	SHA256     string
	EnvNames   []string
	SystemRoot string
	WinDir     string
	Path       string
	SpawnError string
}

func init() {
	// CallApp supplies no arguments or test-only environment variables. Match
	// the source name too so tests detect execution that bypasses staging.
	switch strings.ToLower(filepath.Base(os.Args[0])) {
	case appLaunchWindowsFixture, appLaunchWindowsImage:
	default:
		return
	}
	var err error
	switch {
	case len(os.Args) == 3 && os.Args[1] == appLaunchWindowsSpawn:
		err = os.WriteFile(os.Args[2], []byte("descendant ran"), 0o600)
	case len(os.Args) == 1:
		err = runAppLaunchWindowsFixture()
	default:
		return
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(91)
	}
	os.Exit(0)
}

func runAppLaunchWindowsFixture() error {
	var req protocolRequest
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		return err
	}
	if req.Protocol != ProtocolName || req.Version != ProtocolVersion || req.ID == "" {
		return fmt.Errorf("unexpected V1 request envelope")
	}
	var params struct {
		Marker string `json:"marker"`
	}
	if err := json.Unmarshal(req.Params, &params); err != nil {
		return err
	}
	image, err := os.Executable()
	if err != nil {
		return err
	}
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	report := appLaunchWindowsReport{Image: image, CWD: cwd, PID: os.Getpid()}

	switch req.Method {
	case "inspect":
		report.SHA256, err = appLaunchWindowsSHA256(image)
		if err != nil {
			return err
		}
		for _, entry := range os.Environ() {
			name, _, _ := strings.Cut(entry, "=")
			report.EnvNames = append(report.EnvNames, strings.ToUpper(name))
		}
		report.SystemRoot = os.Getenv("SystemRoot")
		report.WinDir = os.Getenv("WINDIR")
		report.Path = os.Getenv("PATH")
	case "mark", "crash", "block":
		marker, err := json.Marshal(report)
		if err != nil {
			return err
		}
		// Publish a complete record before the parent can cancel the child.
		pending := params.Marker + ".pending"
		if err := os.WriteFile(pending, marker, 0o600); err != nil {
			return err
		}
		if err := os.Rename(pending, params.Marker); err != nil {
			return err
		}
		if req.Method == "crash" {
			fmt.Fprintln(os.Stderr, "fixture nonzero exit")
			os.Exit(17)
		}
		if req.Method == "block" {
			time.Sleep(30 * time.Second)
			return fmt.Errorf("fixture was not stopped by the host")
		}
	case "spawn":
		cmd := exec.Command(image, appLaunchWindowsSpawn, params.Marker)
		if err := cmd.Start(); err != nil {
			report.SpawnError = err.Error()
		} else if err := cmd.Wait(); err != nil {
			return err
		}
	default:
		return fmt.Errorf("unknown fixture method %q", req.Method)
	}

	return json.NewEncoder(os.Stdout).Encode(map[string]any{
		"protocol": ProtocolName, "version": ProtocolVersion, "id": req.ID,
		"ok": true, "result": report,
	})
}

func TestWindowsCallAppStagesApprovedImageWithMinimalEnvironment(t *testing.T) {
	source, digest := copyAppLaunchWindowsFixture(t)
	handle := openAppLaunchWindowsFixture(t, source)
	evidencePath := filepath.Join(filepath.Dir(source), "missing-extension.exe")
	t.Setenv("OPENDESK_NATIVEEXT_APP_LAUNCH_SENTINEL", "parent-only")
	t.Setenv("PATH", filepath.Dir(source))
	const requestID = "windows-app-launch-test"
	result, err := NewHost().CallApp(t.Context(), CallOptions{
		Executable: evidencePath, Method: "inspect", RequestID: requestID, Timeout: 15 * time.Second,
	}, handle, digest)
	report := decodeAppLaunchWindowsReport(t, result, err)
	assertAppLaunchWindowsCleanup(t, source, report)
	assertAppLaunchWindowsMissing(t, evidencePath)
	if report.SHA256 != digest {
		t.Errorf("running image digest = %q, want %q", report.SHA256, digest)
	}
	slices.Sort(report.EnvNames)
	if want := []string{"PATH", "SYSTEMROOT", "WINDIR"}; !slices.Equal(report.EnvNames, want) {
		t.Errorf("child environment names = %q, want %q", report.EnvNames, want)
	}
	root, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		t.Fatal(err)
	}
	system, err := windows.GetSystemDirectory()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.EqualFold(report.SystemRoot, root) || !strings.EqualFold(report.WinDir, root) || !strings.EqualFold(report.Path, system) {
		t.Errorf("child SystemRoot = %q, WINDIR = %q, PATH = %q; want %q, %q, %q",
			report.SystemRoot, report.WinDir, report.Path, root, root, system)
	}
	evidence := result.Evidence
	if result.RequestID != requestID || evidence.RequestID != requestID || evidence.Method != "inspect" || evidence.Executable != evidencePath ||
		evidence.Protocol != ProtocolName || evidence.ProtocolVersion != ProtocolVersion ||
		evidence.Status != StatusSucceeded || evidence.ErrorCode != "" || evidence.ExitCode == nil || *evidence.ExitCode != 0 ||
		evidence.StartupDurationMS < 0 || evidence.DurationMS < evidence.StartupDurationMS {
		t.Errorf("unexpected V1 success evidence: %#v", evidence)
	}
	if after, err := appLaunchWindowsSHA256(source); err != nil || after != digest {
		t.Errorf("approved source changed: digest = %q, error = %v", after, err)
	}
	if _, err := handle.Stat(); err != nil {
		t.Errorf("caller-owned executable handle is no longer usable: %v", err)
	}
}

func TestWindowsCallAppRejectsInvalidDigestBeforeExecution(t *testing.T) {
	source, _ := copyAppLaunchWindowsFixture(t)
	for _, tc := range []struct{ name, digest string }{
		{"wrong hash", strings.Repeat("0", sha256.Size*2)},
		{"non-hex hash", strings.Repeat("g", sha256.Size*2)},
		{"short hash", "1234"},
		{"empty hash", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			handle := openAppLaunchWindowsFixture(t, source)
			marker := filepath.Join(t.TempDir(), "unexpected execution")
			result, err := NewHost().CallApp(t.Context(), CallOptions{
				Executable: source, Method: "mark", Params: map[string]string{"marker": marker}, Timeout: 15 * time.Second,
			}, handle, tc.digest)
			assertAppLaunchWindowsMissing(t, marker)
			assertAppLaunchWindowsMissing(t, marker+".pending")
			callErr := requireCallError(t, err, CodeInvalidExecutable)
			assertFailureEvidence(t, result, callErr, CodeInvalidExecutable)
			if result.Evidence.ExitCode != nil {
				t.Errorf("digest rejection includes a child exit code: %#v", result.Evidence)
			}
		})
	}
}

func TestWindowsCallAppRejectsMarkOfTheWebBeforeExecution(t *testing.T) {
	source, digest := copyAppLaunchWindowsFixture(t)
	const zone = "[ZoneTransfer]\r\nZoneId=3\r\n"
	stream := source + ":Zone.Identifier"
	if err := os.WriteFile(stream, []byte(zone), 0o600); err != nil {
		t.Fatalf("write Zone.Identifier on the Windows qualification volume: %v", err)
	}
	handle := openAppLaunchWindowsFixture(t, source)
	marker := filepath.Join(t.TempDir(), "unexpected execution")
	result, err := NewHost().CallApp(t.Context(), CallOptions{
		Executable: source, Method: "mark", Params: map[string]string{"marker": marker}, Timeout: 15 * time.Second,
	}, handle, digest)
	callErr := requireCallError(t, err, CodeInvalidExecutable)
	assertFailureEvidence(t, result, callErr, CodeInvalidExecutable)
	if result.Evidence.ExitCode != nil || callErr.Cause == nil || !strings.Contains(callErr.Cause.Error(), "Zone.Identifier") {
		t.Fatalf("unexpected trust metadata rejection: error = %#v, evidence = %#v", callErr, result.Evidence)
	}
	assertAppLaunchWindowsMissing(t, marker)
	if contents, err := os.ReadFile(stream); err != nil || string(contents) != zone {
		t.Fatalf("Zone.Identifier changed: contents = %q, error = %v", contents, err)
	}
}

func TestWindowsAppSnapshotDenyWriteAndRename(t *testing.T) {
	source, digest := copyAppLaunchWindowsFixture(t)
	handle := openAppLaunchWindowsFixture(t, source)
	approved, err := decodeAppDigest(digest)
	if err != nil {
		t.Fatal(err)
	}
	sd, err := appUserDescriptor()
	if err != nil {
		t.Fatal(err)
	}
	var staged appSnapshot
	t.Cleanup(func() {
		if err := staged.cleanup(); err != nil {
			t.Error(err)
		}
	})
	if err := staged.allocate(sd); err != nil {
		t.Fatal(err)
	}
	if err := staged.copy(t.Context(), handle, approved); err != nil {
		t.Fatal(err)
	}
	path, err := staged.launchPath()
	if err != nil {
		t.Fatal(err)
	}
	for _, attempt := range []struct {
		path, name string
		access     uint32
	}{
		{path, "write executable", windows.GENERIC_WRITE},
		{path, "delete executable", windows.DELETE},
		{staged.dir, "delete work directory", windows.DELETE},
	} {
		p, err := windows.UTF16PtrFromString(attempt.path)
		if err != nil {
			t.Fatal(err)
		}
		other, err := windows.CreateFile(p, attempt.access, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
			nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
		if err == nil {
			_ = windows.CloseHandle(other)
		}
		if !errors.Is(err, windows.ERROR_SHARING_VIOLATION) {
			t.Errorf("%s while snapshot is locked = %v, want a sharing violation", attempt.name, err)
		}
	}
}

func TestWindowsCallAppCleansStageAfterNonzeroExit(t *testing.T) {
	source, digest := copyAppLaunchWindowsFixture(t)
	handle := openAppLaunchWindowsFixture(t, source)
	marker := filepath.Join(t.TempDir(), "child.json")
	result, err := NewHost().CallApp(t.Context(), CallOptions{
		Executable: source, Method: "crash", Params: map[string]string{"marker": marker}, Timeout: 15 * time.Second,
	}, handle, digest)
	callErr := requireCallError(t, err, CodeChildExitNonzero)
	assertFailureEvidence(t, result, callErr, CodeChildExitNonzero)
	if result.Evidence.ExitCode == nil || *result.Evidence.ExitCode != 17 || result.Evidence.StderrSummary != "fixture nonzero exit" {
		t.Errorf("unexpected nonzero-exit evidence: %#v", result.Evidence)
	}
	report, err := readAppLaunchWindowsMarker(marker)
	if err != nil {
		t.Fatal(err)
	}
	assertAppLaunchWindowsCleanup(t, source, report)
}

func TestWindowsCallAppStopsRunningChild(t *testing.T) {
	source, digest := copyAppLaunchWindowsFixture(t)
	for _, tc := range []struct {
		name    string
		timeout time.Duration
		code    ErrorCode
		status  string
	}{
		{"timeout", 6 * time.Second, CodeTimeout, StatusTimedOut},
		{"cancel", 20 * time.Second, CodeCanceled, StatusCanceled},
	} {
		t.Run(tc.name, func(t *testing.T) {
			handle := openAppLaunchWindowsFixture(t, source)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			marker := filepath.Join(t.TempDir(), "child.json")
			done := make(chan struct{})
			var result CallResult
			var callError error
			started := time.Now()
			go func() {
				defer close(done)
				result, callError = NewHost().CallApp(ctx, CallOptions{
					Executable: source, Method: "block", Params: map[string]string{"marker": marker}, Timeout: tc.timeout,
				}, handle, digest)
			}()

			var report appLaunchWindowsReport
			for {
				var err error
				report, err = readAppLaunchWindowsMarker(marker)
				if err == nil {
					break
				}
				if !errors.Is(err, os.ErrNotExist) {
					t.Fatal(err)
				}
				if time.Since(started) >= tc.timeout {
					t.Fatal("child did not publish its ready marker before the deadline")
				}
				select {
				case <-done:
					t.Fatalf("call returned before the child was ready: %v", callError)
				case <-time.After(10 * time.Millisecond):
				}
			}
			if report.PID <= 0 {
				t.Fatalf("invalid fixture PID: %d", report.PID)
			}
			process, err := windows.OpenProcess(windows.SYNCHRONIZE|windows.PROCESS_TERMINATE, false, uint32(report.PID))
			if err != nil {
				t.Fatalf("open running fixture process: %v", err)
			}
			defer func() {
				if event, _ := windows.WaitForSingleObject(process, 0); event != windows.WAIT_OBJECT_0 {
					_ = windows.TerminateProcess(process, 1)
					_, _ = windows.WaitForSingleObject(process, 3000)
				}
				_ = windows.CloseHandle(process)
			}()
			waitBudget := tc.timeout + 3*time.Second - time.Since(started)
			if tc.code == CodeCanceled {
				cancel()
				waitBudget = 3 * time.Second
			}

			select {
			case <-done:
			case <-time.After(waitBudget):
				t.Fatal("CallApp did not return after the child should have stopped")
			}
			callErr := requireCallError(t, callError, tc.code)
			assertFailureEvidence(t, result, callErr, tc.code)
			if result.Evidence.Status != tc.status {
				t.Errorf("status = %q, want %q", result.Evidence.Status, tc.status)
			}
			if event, err := windows.WaitForSingleObject(process, 0); err != nil || event != windows.WAIT_OBJECT_0 {
				t.Errorf("fixture process still running after CallApp: wait result = %d, error = %v", event, err)
			}
			assertAppLaunchWindowsCleanup(t, source, report)
		})
	}
}

func TestWindowsCallAppRejectsDescendantCreation(t *testing.T) {
	source, digest := copyAppLaunchWindowsFixture(t)
	dir := t.TempDir()
	controlMarker := filepath.Join(dir, "outside job")
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	if output, err := exec.CommandContext(ctx, source, appLaunchWindowsSpawn, controlMarker).CombinedOutput(); err != nil {
		t.Fatalf("descendant fixture could not run outside the app job: %v (%s)", err, output)
	}
	if data, err := os.ReadFile(controlMarker); err != nil || string(data) != "descendant ran" {
		t.Fatalf("descendant control marker = %q, error = %v", data, err)
	}

	marker := filepath.Join(dir, "inside job")
	handle := openAppLaunchWindowsFixture(t, source)
	result, err := NewHost().CallApp(t.Context(), CallOptions{
		Executable: source, Method: "spawn", Params: map[string]string{"marker": marker}, Timeout: 15 * time.Second,
	}, handle, digest)
	report := decodeAppLaunchWindowsReport(t, result, err)
	assertAppLaunchWindowsCleanup(t, source, report)
	if report.SpawnError == "" {
		t.Error("staged extension started a descendant")
	}
	assertAppLaunchWindowsMissing(t, marker)
}

func copyAppLaunchWindowsFixture(t *testing.T) (string, string) {
	t.Helper()
	sourceDir := filepath.Join(t.TempDir(), "app source 测试")
	if err := os.Mkdir(sourceDir, 0o700); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	image, err := os.ReadFile(executable)
	if err != nil {
		t.Fatal(err)
	}
	source := filepath.Join(sourceDir, appLaunchWindowsFixture)
	if err := os.WriteFile(source, image, 0o700); err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(image)
	return source, hex.EncodeToString(digest[:])
}

func appLaunchWindowsSHA256(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func openAppLaunchWindowsFixture(t *testing.T, path string) *os.File {
	t.Helper()
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = file.Close() })
	return file
}

func readAppLaunchWindowsMarker(path string) (appLaunchWindowsReport, error) {
	var report appLaunchWindowsReport
	data, err := os.ReadFile(path)
	if err != nil {
		return report, err
	}
	err = json.Unmarshal(data, &report)
	return report, err
}

func decodeAppLaunchWindowsReport(t *testing.T, result CallResult, err error) appLaunchWindowsReport {
	t.Helper()
	if err != nil {
		t.Fatalf("CallApp returned %v; evidence = %#v", err, result.Evidence)
	}
	data, err := json.Marshal(result.Result)
	if err != nil {
		t.Fatal(err)
	}
	var report appLaunchWindowsReport
	if err := json.Unmarshal(data, &report); err != nil {
		t.Fatal(err)
	}
	return report
}

func assertAppLaunchWindowsCleanup(t *testing.T, source string, report appLaunchWindowsReport) {
	t.Helper()
	if !filepath.IsAbs(report.Image) || !filepath.IsAbs(report.CWD) || filepath.Base(report.Image) != appLaunchWindowsImage ||
		!strings.EqualFold(filepath.Dir(report.Image), report.CWD) || strings.EqualFold(filepath.Dir(source), report.CWD) {
		t.Fatalf("unexpected staged image and cwd: image = %q, cwd = %q, source = %q", report.Image, report.CWD, source)
	}
	assertAppLaunchWindowsMissing(t, report.CWD)
}

func assertAppLaunchWindowsMissing(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("expected %q to be absent, stat error = %v", path, err)
	}
}
