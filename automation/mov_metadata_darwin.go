//go:build darwin && cgo

package automation

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework Foundation
#include <stdint.h>
#include <stdlib.h>

char *opendesk_read_mov_metadata(const char *path, int64_t size, int32_t *width, int32_t *height, int64_t *duration_ms);
*/
import "C"

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unsafe"
)

type darwinMOVMetadata struct {
	Codec       string
	PixelWidth  int
	PixelHeight int
	DurationMS  int64
}

// readDarwinMOVMetadata checks a closed, local recording before publication.
func readDarwinMOVMetadata(path string) (darwinMOVMetadata, error) {
	if path == "" || strings.ContainsRune(path, 0) {
		return darwinMOVMetadata{}, errors.New("invalid recording path")
	}
	path, err := filepath.Abs(path)
	if err != nil {
		return darwinMOVMetadata{}, fmt.Errorf("resolve recording path: %w", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		return darwinMOVMetadata{}, fmt.Errorf("stat recording: %w", err)
	}
	if !info.Mode().IsRegular() || info.Size() == 0 {
		return darwinMOVMetadata{}, errors.New("recording must be a nonempty regular file")
	}

	cpath := C.CString(path)
	defer C.free(unsafe.Pointer(cpath))
	var width, height C.int32_t
	var duration C.int64_t
	if message := C.opendesk_read_mov_metadata(cpath, C.int64_t(info.Size()), &width, &height, &duration); message != nil {
		defer C.free(unsafe.Pointer(message))
		return darwinMOVMetadata{}, errors.New(C.GoString(message))
	}
	if width <= 0 || height <= 0 || duration <= 0 {
		return darwinMOVMetadata{}, errors.New("AVFoundation did not return recording metadata")
	}
	return darwinMOVMetadata{
		Codec:       "H.264",
		PixelWidth:  int(width),
		PixelHeight: int(height),
		DurationMS:  int64(duration),
	}, nil
}
