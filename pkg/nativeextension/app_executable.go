package nativeextension

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
)

type appContextReader struct {
	ctx    context.Context
	source io.Reader
}

func (r appContextReader) Read(buf []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.source.Read(buf)
}

func validateAppExecutable(ctx context.Context, executable *os.File, dep AppDependency) error {
	info, err := executable.Stat()
	if err != nil {
		return appRegistryError("executable_unreadable", "inspect executable: %v", err)
	}
	if info.Size() > AppMaxExecutableBytes {
		return appRegistryError("executable_too_large", "executable exceeds %d bytes", AppMaxExecutableBytes)
	}
	if dep.Target != AppTargetWindowsAMD64 && lacksExecutePermission(info) {
		return appRegistryError("invalid_app_executable", "macOS executable must have execute permission")
	}
	hash := sha256.New()
	reader := io.NewSectionReader(executable, 0, AppMaxExecutableBytes+1)
	size, err := io.Copy(hash, appContextReader{ctx, reader})
	if err != nil {
		return appRegistryError("executable_unreadable", "hash executable: %v", err)
	}
	if size > AppMaxExecutableBytes {
		return appRegistryError("executable_too_large", "executable exceeds %d bytes", AppMaxExecutableBytes)
	}
	if fmt.Sprintf("%x", hash.Sum(nil)) != dep.ExecutableSHA256 {
		return appRegistryError("digest_mismatch", "executable does not match its pinned SHA-256 digest")
	}
	image := io.NewSectionReader(executable, 0, size)
	if dep.Target == AppTargetWindowsAMD64 {
		if err := inspectWindowsAMD64PE(image, size); err != nil {
			return appRegistryError("invalid_app_executable", "expected a Windows amd64 PE executable: %v", err)
		}
	} else if err := inspectDarwinMachO(image, uint64(size), dep.Target); err != nil {
		return appRegistryError("invalid_app_executable", "expected a %s Mach-O executable: %v", dep.Target, err)
	}
	return nil
}
