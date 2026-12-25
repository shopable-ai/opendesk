//go:build !windows

package automation

import "os"

const fileHandleAppendFlag = os.O_APPEND

func appendRuntimeFile(file *os.File, data []byte) error {
	_, err := file.Write(data)
	return err
}
