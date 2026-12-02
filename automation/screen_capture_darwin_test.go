//go:build darwin

package automation

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestBoundedCaptureBufferDropsExcessHelperOutput(t *testing.T) {
	buffer := &boundedCaptureBuffer{limit: 5}
	if n, err := buffer.Write([]byte("1234")); n != 4 || err != nil {
		t.Fatalf("first write=%d err=%v", n, err)
	}
	if n, err := buffer.Write([]byte("56789")); n != 5 || err != nil {
		t.Fatalf("second write=%d err=%v", n, err)
	}
	if string(buffer.data) != "12345" {
		t.Fatalf("bounded data=%q", buffer.data)
	}
}

func TestDarwinCaptureErrorMappingUsesStableCodes(t *testing.T) {
	permission := mapDarwinCaptureError(errors.New("exit status 1"), "start failed", "screen recording not permitted")
	if screenCaptureErrorCode(permission) != ScreenCapturePermissionDenied {
		t.Fatalf("permission error=%v", permission)
	}
	output := mapDarwinCaptureError(errors.New("exit status 1"), "start failed", "could not write output")
	if screenCaptureErrorCode(output) != ScreenCaptureOutputFailed {
		t.Fatalf("output error=%v", output)
	}
	backend := mapDarwinCaptureError(errors.New("process exited"), "start failed", "")
	if screenCaptureErrorCode(backend) != ScreenCaptureBackendFailed {
		t.Fatalf("backend error=%v", backend)
	}
}

func TestScreenCaptureDarwinStopRejectsNonzeroExitWithPartialMovie(t *testing.T) {
	output := filepath.Join(t.TempDir(), "partial.mov")
	header := append([]byte("\x00\x00\x00\x14ftypqt  "), make([]byte, 2048)...)
	if err := os.WriteFile(output, header, 0600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("/bin/sh", "-c", "exit 23")
	waitErr := cmd.Run()
	var exitErr *exec.ExitError
	if !errors.As(waitErr, &exitErr) || exitErr.ExitCode() != 23 {
		t.Fatalf("unexpected helper exit: %v", waitErr)
	}
	done := make(chan error, 1)
	done <- waitErr
	session := darwinScreenRecordingSession{
		options:  ScreenRecordingOptions{Output: output},
		cmd:      cmd,
		done:     done,
		stopDone: make(chan struct{}),
	}
	result, err := session.Stop(context.Background())
	if result.Finalized || screenCaptureErrorCode(err) != ScreenCaptureBackendFailed {
		t.Fatalf("failed helper returned result=%+v error=%v", result, err)
	}
}

func TestMacOSRegionSelectorHelperRoutingIsExactAndRejectsInvalidInput(t *testing.T) {
	if !MacOSRegionSelectorHelperRequested([]string{"before", macOSRegionSelectorHelperFlag, "after"}) {
		t.Fatal("selector helper flag was not detected")
	}
	if MacOSRegionSelectorHelperRequested([]string{"-mac-region-selector-helper-extra"}) {
		t.Fatal("selector helper accepted a prefix match")
	}
	var output, diagnostics bytes.Buffer
	if status := RunMacOSRegionSelectorHelper(bytes.NewBufferString("not-json"), &output, &diagnostics); status != 1 {
		t.Fatalf("invalid helper input status=%d", status)
	}
	if output.Len() != 0 || diagnostics.String() != "region selector helper received invalid options\n" {
		t.Fatalf("output=%q diagnostics=%q", output.String(), diagnostics.String())
	}
}
