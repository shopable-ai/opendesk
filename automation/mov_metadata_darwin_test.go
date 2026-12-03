//go:build darwin && cgo

package automation

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// AVAssetWriter (.mov, .h264, network optimized) encoded two solid frames
// at 0 and 0.5 seconds in a 32x16 pixel buffer, with a 1-second session.
const darwinMOVFixture = `
AAAAFGZ0eXBxdCAgAAAAAHF0ICAAAAMwbW9vdgAAAGxtdmhkAAAAAOc1+lTnNfpUAAACWAAAAlgA
AQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAArx0cmFrAAAAXHRraGQAAAAP5zX6VOc1+lQAAAABAAAA
AAAAAlgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAA
ACAAAAAQAAAAAABEdGFwdAAAABRjbGVmAAAAAAAgAAAAEAAAAAAAFHByb2YAAAAAACAAAAAQAAAA
AAAUZW5vZgAAAAAAIAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAAlgAAAAAAAEAAAAA
AfBtZGlhAAAAIG1kaGQAAAAA5zX6VOc1+lQAAAJYAAACWFXEAAAAAAAxaGRscgAAAABtaGxydmlk
ZWFwcGwAAAAAAAAAABBDb3JlIE1lZGlhIFZpZGVvAAABl21pbmYAAAAUdm1oZAAAAAEAQIAAgACA
AAAAADhoZGxyAAAAAGRobHJhbGlzYXBwbAAAAAAAAAAAF0NvcmUgTWVkaWEgRGF0YSBIYW5kbGVy
AAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADGFsaXMAAAABAAABH3N0YmwAAACRc3RzZAAAAAAA
AAABAAAAgWF2YzEAAAAAAAAAAQAAAAAAAAAAAAACAAAAAgAAIAAQAEgAAABIAAAAAAAAAAEFSC4y
NjQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY//8AAAAnYXZjQwFkAAv/4QAMJ2QAC6xWUMN4
FGClAQAEKO48sP34+AAAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAIAAAEsAAAAFHN0c3MAAAAAAAAA
AQAAAAEAAAAOc2R0cAAAAAAgEAAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAA
AAAAAAAAAAAAAgAAAHUAAAAVAAAAFHN0Y28AAAAAAAAAAQAAA1QAAAAId2lkZQAAAJJtZGF0AAAA
OwYFMkdWStxcTEM/lO/FETzRQ6gBAAADAAEDAAADAAECAAHmAAsAAAMAAAMAAAMAPAwDiSQBDf//
//+AAAAAMiW4IB/eCOVM/4LJ6vX5yafQARJ/tzBgC2P6Hgo0oDdiuFyHl+eANbLiWAAAG5AFXLWe
AAAAESHhBF8CgIAABINg2cZ/PeN1
`

func TestReadDarwinMOVMetadata(t *testing.T) {
	fixture, err := base64.StdEncoding.DecodeString(darwinMOVFixture)
	if err != nil {
		t.Fatal(err)
	}
	mdat := bytes.Index(fixture, []byte("mdat"))
	if mdat < 4 || int(binary.BigEndian.Uint32(fixture[mdat-4:mdat])) != len(fixture)-(mdat-4) {
		t.Fatal("fixture must end with the mdat atom")
	}
	// Keep the movie header and first sample while leaving the final sample
	// short. Repair the mdat size so that a top-level atom scan still passes.
	shortMedia := bytes.Clone(fixture[:len(fixture)-1])
	binary.BigEndian.PutUint32(shortMedia[mdat-4:mdat], uint32(len(shortMedia)-(mdat-4)))
	corruptMedia := bytes.Clone(fixture)
	clear(corruptMedia[mdat+4:])

	cases := []struct {
		name string
		data []byte
		want darwinMOVMetadata
	}{
		{"finalized", fixture, darwinMOVMetadata{Codec: "H.264", PixelWidth: 32, PixelHeight: 16, DurationMS: 1000}},
		{"empty", nil, darwinMOVMetadata{}},
		{"no movie header", fixture[:20], darwinMOVMetadata{}},
		{"truncated sample", shortMedia, darwinMOVMetadata{}},
		{"corrupt encoded samples", corruptMedia, darwinMOVMetadata{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "验收 video.mov")
			if err := os.WriteFile(path, tc.data, 0600); err != nil {
				t.Fatal(err)
			}
			got, err := readDarwinMOVMetadata(path)
			if tc.want == (darwinMOVMetadata{}) {
				if err == nil || got != tc.want {
					t.Fatalf("invalid recording accepted: got %+v, error %v", got, err)
				}
				t.Log(err)
			} else if err != nil || got != tc.want {
				t.Fatalf("got %+v, error %v; want %+v", got, err, tc.want)
			}
		})
	}
}

// AVAssetWriter (.mov, .jpeg) encoded a solid 16x16 pixel frame.
const darwinNonH264MOVFixture = `
AAAAFGZ0eXBxdCAgAAAAAHF0ICAAAAAId2lkZQAAAl1tZGF0/9j/2wCEABALDA4MChAODQ4SERAT
GCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2MBERISGBUY
LxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2Nj
Y//AABEIABAAEAMBIgACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIB
AwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBka
JSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SV
lpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX2
9/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQF
ITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdI
SUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1
tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APQK
KKKAP//ZAAAC221vb3YAAABsbXZoZAAAAADnNftg5zX7YQAAAlgAAAJYAAEAAAEAAAAAAAAAAAAA
AAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAIAAAJndHJhawAAAFx0a2hkAAAAD+c1+2DnNfthAAAAAQAAAAAAAAJYAAAAAAAAAAAA
AAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAQAAAAEAAAAAAARHRh
cHQAAAAUY2xlZgAAAAAAEAAAABAAAAAAABRwcm9mAAAAAAAQAAAAEAAAAAAAFGVub2YAAAAAABAA
AAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAJYAAAAAAABAAAAAAGbbWRpYQAAACBtZGhk
AAAAAOc1+2DnNfthAAACWAAAAChVxAAAAAAAMWhkbHIAAAAAbWhscnZpZGVhcHBsAAAAAAAAAAAQ
Q29yZSBNZWRpYSBWaWRlbwAAAUJtaW5mAAAAFHZtaGQAAAABAECAAIAAgAAAAAA4aGRscgAAAABk
aGxyYWxpc2FwcGwAAAAAAAAAABdDb3JlIE1lZGlhIERhdGEgSGFuZGxlcgAAACRkaW5mAAAAHGRy
ZWYAAAAAAAAAAQAAAAxhbGlzAAAAAQAAAMpzdGJsAAAAZnN0c2QAAAAAAAAAAQAAAFZqcGVnAAAA
AAAAAAEAAAAAAAAAAAAAAgAAAAIAABAAEABIAAAASAAAAAAAAAABBidqcGVnJwAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAGP//AAAAGHN0dHMAAAAAAAAAAQAAAAEAAAAoAAAAHHN0c2MAAAAAAAAA
AQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAAlUAAAABAAAAFHN0Y28AAAAAAAAAAQAAACQ=
`

func TestReadDarwinMOVMetadataRejectsNonH264(t *testing.T) {
	fixture, err := base64.StdEncoding.DecodeString(darwinNonH264MOVFixture)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "jpeg.mov")
	if err := os.WriteFile(path, fixture, 0600); err != nil {
		t.Fatal(err)
	}
	got, err := readDarwinMOVMetadata(path)
	if err == nil || !strings.Contains(err.Error(), "not H.264") || got != (darwinMOVMetadata{}) {
		t.Fatalf("got %+v, error %v; want H.264 codec rejection", got, err)
	}
}

func TestMOVPublishCollisionRetainsValidatedRecording(t *testing.T) {
	fixture, err := base64.StdEncoding.DecodeString(darwinMOVFixture)
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	stage := filepath.Join(root, "stage")
	if err := os.Mkdir(stage, 0700); err != nil {
		t.Fatal(err)
	}
	staged := filepath.Join(stage, "capture.mov")
	if err := os.WriteFile(staged, fixture, 0600); err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(root, "recording.mov")
	existing := []byte("pre-existing output")
	if err := os.WriteFile(output, existing, 0600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("/usr/bin/true")
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	done <- nil
	session := darwinScreenRecordingSession{
		options: ScreenRecordingOptions{Output: output}, stagedOutput: staged,
		cmd: cmd, done: done, stopDone: make(chan struct{}),
	}
	result, err := session.Stop(context.Background())
	var failure *ScreenCaptureError
	if result.Finalized || !errors.As(err, &failure) || failure.Code != ScreenCaptureOutputFailed || !failure.CaptureEnded ||
		failure.Recovery == nil || failure.Recovery.path != staged || failure.Recovery.sizeBytes != int64(len(fixture)) {
		t.Fatalf("unexpected result %+v or recovery error %+v", result, failure)
	}
	for path, expected := range map[string][]byte{staged: fixture, output: existing} {
		actual, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(expected, actual) {
			t.Fatalf("unexpected content at %q: %v", path, err)
		}
	}
}
