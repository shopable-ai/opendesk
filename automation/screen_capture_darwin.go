//go:build darwin

package automation

import (
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const captureStartupProbe = 500 * time.Millisecond

var captureRecordingSequence atomic.Uint64

type darwinScreenCaptureBackend struct{}

func newDefaultScreenCaptureBackend() ScreenCaptureBackend { return &darwinScreenCaptureBackend{} }

func (b *darwinScreenCaptureBackend) Name() string { return "darwin-screencapture-video" }

func (b *darwinScreenCaptureBackend) Capabilities() map[string]interface{} {
	return map[string]interface{}{
		"selector": map[string]interface{}{
			"supported": true, "backend": "appkit-overlay-helper", "movable": true,
			"resizable": true, "resizeHandles": 8, "multiDisplay": true,
		},
		"recording": map[string]interface{}{
			"supported": true, "backend": "darwin-screencapture-video",
			"targets": map[string]bool{"display": true, "region": true, "window": false},
			"fps":     []int{captureDefaultFPS}, "containers": []string{"video/quicktime"},
			"codecs": []string{"H.264"}, "showCursor": true, "pauseResume": false,
			"executionTeardownFinalizes": true,
		},
	}
}

func (b *darwinScreenCaptureBackend) SelectRegion(ctx context.Context, options RegionSelectorOptions) (SelectedRegion, error) {
	return runMacOSRegionSelector(ctx, options)
}

func (b *darwinScreenCaptureBackend) StartRecording(ctx context.Context, options ScreenRecordingOptions) (ScreenRecordingBackendSession, error) {
	stagingDir, err := os.MkdirTemp(filepath.Dir(options.Output), ".opendesk-recording-")
	if err != nil {
		return nil, captureOperationError("", ScreenCaptureOutputFailed, "recording staging directory could not be created", err)
	}
	stagedOutput := filepath.Join(stagingDir, "capture.mov")
	args := []string{"-x", "-v", "-D" + strconv.Itoa(options.Target.DisplayIndex)}
	if options.ShowCursor {
		args = append(args, "-C")
	}
	if options.Target.Type == "region" {
		args = append(args, fmt.Sprintf("-R%d,%d,%d,%d", options.Target.X, options.Target.Y, options.Target.Width, options.Target.Height))
	}
	args = append(args, stagedOutput)
	cmd := exec.Command("/usr/sbin/screencapture", args...)
	output := &boundedCaptureBuffer{limit: 4096}
	cmd.Stdout, cmd.Stderr = output, output
	if err := cmd.Start(); err != nil {
		removeStagedRecording(stagedOutput)
		return nil, mapDarwinCaptureError(err, "recording process could not start", "")
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	timer := time.NewTimer(captureStartupProbe)
	defer timer.Stop()
	select {
	case waitErr := <-done:
		removeStagedRecording(stagedOutput)
		return nil, mapDarwinCaptureError(waitErr, "recording process exited during startup", output.snapshot())
	case <-ctx.Done():
		_ = cmd.Process.Kill()
		<-done
		removeStagedRecording(stagedOutput)
		return nil, captureOperationError("", ScreenCaptureCanceled, "recording start was canceled", ctx.Err())
	case <-timer.C:
	}
	id := fmt.Sprintf("recording-%d", captureRecordingSequence.Add(1))
	return &darwinScreenRecordingSession{
		id: id, options: options, startedAt: time.Now(), cmd: cmd,
		stagedOutput: stagedOutput, done: done, stopDone: make(chan struct{}),
	}, nil
}

type darwinScreenRecordingSession struct {
	id           string
	options      ScreenRecordingOptions
	startedAt    time.Time
	cmd          *exec.Cmd
	stagedOutput string
	done         chan error
	stopOnce     sync.Once
	stopDone     chan struct{}
	stopResult   ScreenRecordingResult
	stopErr      error
}

func (s *darwinScreenRecordingSession) ID() string                      { return s.id }
func (s *darwinScreenRecordingSession) Options() ScreenRecordingOptions { return s.options }
func (s *darwinScreenRecordingSession) StartedAt() time.Time            { return s.startedAt }

func (s *darwinScreenRecordingSession) Stop(ctx context.Context) (ScreenRecordingResult, error) {
	s.stopOnce.Do(func() {
		s.stopResult, s.stopErr = s.stop(ctx)
		close(s.stopDone)
	})
	select {
	case <-s.stopDone:
		return s.stopResult, s.stopErr
	case <-ctx.Done():
		return ScreenRecordingResult{}, captureOperationError("", ScreenCaptureTimeout, "recording did not finalize before timeout", ctx.Err())
	}
}

func (s *darwinScreenRecordingSession) stop(ctx context.Context) (ScreenRecordingResult, error) {
	// screencapture handles Ctrl-C (SIGINT) by finalizing the movie. It does
	// not accept a stop command on non-interactive stdin.
	_ = s.cmd.Process.Signal(os.Interrupt)
	var waitErr error
	select {
	case waitErr = <-s.done:
	case <-ctx.Done():
		if s.cmd != nil && s.cmd.Process != nil {
			_ = s.cmd.Process.Kill()
		}
		select {
		case <-s.done:
			removeStagedRecording(s.stagedOutput)
			return ScreenRecordingResult{}, captureEndedError(captureOperationError("", ScreenCaptureTimeout, "recording process did not stop before timeout", ctx.Err()))
		case <-time.After(time.Second):
			go func() {
				<-s.done
				removeStagedRecording(s.stagedOutput)
			}()
		}
		return ScreenRecordingResult{}, captureOperationError("", ScreenCaptureTimeout, "recording process did not stop before timeout", ctx.Err())
	}
	keepStaged := false
	defer func() {
		if !keepStaged {
			removeStagedRecording(s.stagedOutput)
		}
	}()
	if waitErr != nil {
		return ScreenRecordingResult{}, captureEndedError(mapDarwinCaptureError(waitErr, "recording process exited without finalizing", s.helperOutput()))
	}
	info, statErr := os.Lstat(s.stagedOutput)
	if statErr != nil || !info.Mode().IsRegular() || info.Size() == 0 {
		return ScreenRecordingResult{}, captureEndedError(captureOperationError("", ScreenCaptureOutputFailed, "recording output is missing or invalid", statErr))
	}
	file, openErr := os.Open(s.stagedOutput)
	if openErr != nil {
		return ScreenRecordingResult{}, captureEndedError(captureOperationError("", ScreenCaptureOutputFailed, "recording output cannot be read", openErr))
	}
	valid := validQuickTimeRecording(file, info.Size())
	_ = file.Close()
	if !valid {
		return ScreenRecordingResult{}, captureEndedError(captureOperationError("", ScreenCaptureOutputFailed, "recording output is not a QuickTime media container", nil))
	}
	metadata, metadataErr := readDarwinMOVMetadata(s.stagedOutput)
	if metadataErr != nil {
		return ScreenRecordingResult{}, captureEndedError(captureOperationError("", ScreenCaptureOutputFailed, "recording video could not be validated", metadataErr))
	}
	if err := os.Link(s.stagedOutput, s.options.Output); err != nil {
		keepStaged = true
		message := fmt.Sprintf("recording could not be published to the requested path; validated recording retained at %q", s.stagedOutput)
		failure := captureEndedError(captureOperationError("", ScreenCaptureOutputFailed, message, err))
		failure.Recovery = &screenRecordingRecovery{path: s.stagedOutput, sizeBytes: info.Size()}
		return ScreenRecordingResult{}, failure
	}
	return ScreenRecordingResult{
		ID: s.id, Output: s.options.Output, Container: "video/quicktime", Codec: metadata.Codec,
		FPS: s.options.FPS, DurationMS: metadata.DurationMS, SizeBytes: info.Size(),
		PixelWidth: metadata.PixelWidth, PixelHeight: metadata.PixelHeight,
		Target: s.options.Target, Finalized: true,
	}, nil
}

func validQuickTimeRecording(file io.ReaderAt, size int64) bool {
	var fileType, movie, media bool
	for pos := int64(0); pos < size; {
		var box [16]byte
		if _, err := file.ReadAt(box[:8], pos); err != nil {
			return false
		}
		header := int64(8)
		length := uint64(binary.BigEndian.Uint32(box[:4]))
		switch length {
		case 0:
			length = uint64(size - pos)
		case 1:
			if _, err := file.ReadAt(box[8:], pos+8); err != nil {
				return false
			}
			header = 16
			length = binary.BigEndian.Uint64(box[8:])
		}
		if length < uint64(header) || length > uint64(size-pos) {
			return false
		}
		if payloadSize := length - uint64(header); payloadSize > 0 {
			switch string(box[4:8]) {
			case "ftyp":
				fileType = payloadSize >= 8
			case "moov":
				movie = payloadSize >= 8
			case "mdat":
				media = true
			}
		}
		pos += int64(length)
	}
	return fileType && movie && media
}

func captureEndedError(err *ScreenCaptureError) *ScreenCaptureError {
	err.CaptureEnded = true
	return err
}

func removeStagedRecording(path string) {
	if path == "" {
		return
	}
	_ = os.Remove(path)
	_ = os.Remove(filepath.Dir(path))
}

func (s *darwinScreenRecordingSession) helperOutput() string {
	if s == nil || s.cmd == nil || s.cmd.Stdout == nil {
		return ""
	}
	if output, ok := s.cmd.Stdout.(*boundedCaptureBuffer); ok {
		return output.snapshot()
	}
	return ""
}

func mapDarwinCaptureError(err error, message string, helperOutput string) *ScreenCaptureError {
	if err == nil {
		return captureOperationError("", ScreenCaptureBackendFailed, message, nil)
	}
	text := strings.ToLower(err.Error() + "\n" + helperOutput)
	if strings.Contains(text, "not permitted") || strings.Contains(text, "permission") {
		return captureOperationError("", ScreenCapturePermissionDenied, message, err)
	}
	for _, marker := range []string{"cannot write", "could not write", "no such file", "read-only file", "file exists", "disk full", "no space left"} {
		if strings.Contains(text, marker) {
			return captureOperationError("", ScreenCaptureOutputFailed, message, err)
		}
	}
	return captureOperationError("", ScreenCaptureBackendFailed, message, err)
}

type boundedCaptureBuffer struct {
	mu    sync.Mutex
	limit int
	data  []byte
}

func (b *boundedCaptureBuffer) Write(value []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	remaining := b.limit - len(b.data)
	if remaining > 0 {
		if len(value) < remaining {
			remaining = len(value)
		}
		b.data = append(b.data, value[:remaining]...)
	}
	return len(value), nil
}

func (b *boundedCaptureBuffer) snapshot() string {
	if b == nil {
		return ""
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return string(append([]byte(nil), b.data...))
}
