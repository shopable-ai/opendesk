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
	directory := t.TempDir()
	output := filepath.Join(directory, "recording.mov")
	staging, err := os.MkdirTemp(directory, ".opendesk-recording-")
	if err != nil {
		t.Fatal(err)
	}
	partial := filepath.Join(staging, "capture.mov")
	header := append([]byte("\x00\x00\x00\x14ftypqt  "), make([]byte, 2048)...)
	if err := os.WriteFile(partial, header, 0600); err != nil {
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
		options:      ScreenRecordingOptions{Output: output},
		stagedOutput: partial,
		cmd:          cmd,
		done:         done,
		stopDone:     make(chan struct{}),
	}
	result, err := session.Stop(context.Background())
	if result.Finalized || screenCaptureErrorCode(err) != ScreenCaptureBackendFailed {
		t.Fatalf("failed helper returned result=%+v error=%v", result, err)
	}
	var failure *ScreenCaptureError
	if !errors.As(err, &failure) || !failure.CaptureEnded {
		t.Fatalf("confirmed exit must be reflected in the error: %v", err)
	}
	for _, path := range []string{output, staging} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("failed recording left %s: %v", path, err)
		}
	}
}

func TestQuickTimeStructureRejectsMissingOrTruncatedMovieData(t *testing.T) {
	fileType := []byte("\x00\x00\x00\x10ftypqt  \x00\x00\x00\x00")
	metadata := []byte("\x00\x00\x00\x10moov\x00\x00\x00\x08free")
	media := []byte("\x00\x00\x00\x09mdatx")
	for _, tc := range []struct {
		name  string
		data  []byte
		valid bool
	}{
		{"header only", fileType, false},
		{"truncated media", bytes.Join([][]byte{fileType, metadata, media[:8]}, nil), false},
		{"complete structure", bytes.Join([][]byte{fileType, metadata, media}, nil), true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if validQuickTimeRecording(bytes.NewReader(tc.data), int64(len(tc.data))) != tc.valid {
				t.Fatalf("unexpected structure validation for %s", tc.name)
			}
		})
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
