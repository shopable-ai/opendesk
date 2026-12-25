//go:build windows

package automation

import (
	"io"
	"os"
	"runtime"

	"golang.org/x/sys/windows"
)

// Go's O_APPEND removes FILE_WRITE_DATA, which truncate needs. Keep the
// synchronous writable handle and request EOF in each WriteFile instead.
const fileHandleAppendFlag = 0

func appendRuntimeFile(file *os.File, data []byte) error {
	// FILE_WRITE_TO_END_OF_FILE avoids a seek/write race with other handles.
	end := windows.Overlapped{Offset: 0xffffffff, OffsetHigh: 0xffffffff}
	var written uint32
	err := windows.WriteFile(windows.Handle(file.Fd()), data, &written, &end)
	runtime.KeepAlive(file)
	if err == nil && int(written) != len(data) {
		return io.ErrShortWrite
	}
	return err
}
