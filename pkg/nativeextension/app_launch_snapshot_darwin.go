//go:build darwin && (arm64 || amd64)

package nativeextension

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"syscall"

	"golang.org/x/sys/unix"
)

const (
	darwinAppWorkBase   = "/private/tmp"
	darwinAppWorkPrefix = "OpenDesk.NativeExtension-"
	darwinAppImageName  = "extension"
	darwinAppQuarantine = "com.apple.quarantine"
)

type darwinAppSnapshot struct {
	path  string
	dir   *os.File
	image *os.File
}

func (s *darwinAppSnapshot) allocate() error {
	// Use the canonical system temporary directory rather than a path supplied
	// by the launch environment. The sticky bit prevents entry replacement
	// by other users, and the ancestor and ACL checks guard that assumption.
	for _, path := range []string{"/", "/private", darwinAppWorkBase} {
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		stat, ok := info.Sys().(*syscall.Stat_t)
		if !ok || stat.Uid != 0 || !info.IsDir() || (info.Mode().Perm()&0o022 != 0 &&
			(path != darwinAppWorkBase || info.Mode()&os.ModeSticky == 0)) {
			return fmt.Errorf("untrusted App-private snapshot directory %s", path)
		}
		if err := validatePlatformACL(path); err != nil {
			return err
		}
	}
	path, err := os.MkdirTemp(darwinAppWorkBase, darwinAppWorkPrefix)
	if err != nil {
		return err
	}
	s.path = path
	s.dir, err = openAppPackageDirectory(path)
	if err != nil {
		return err
	}
	var volume unix.Statfs_t
	if err := unix.Fstatfs(int(s.dir.Fd()), &volume); err != nil {
		return err
	}
	if volume.Flags&unix.MNT_LOCAL == 0 || volume.Flags&unix.MNT_NOEXEC != 0 {
		return fmt.Errorf("App-private snapshot requires a local executable filesystem")
	}
	return nil
}

func validateDarwinAppSource(source *os.File) error {
	info, err := source.Stat()
	if err != nil {
		return err
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || !info.Mode().IsRegular() || stat.Nlink != 1 || lacksExecutePermission(info) || info.Size() > AppMaxExecutableBytes {
		return fmt.Errorf("approved source must be a regular, executable, single-link file within the size limit")
	}
	return nil
}

// Preserve OS-managed quarantine with the staged bytes. A nil value denotes
// absence, which is distinct from a present but empty attribute.
func readDarwinAppQuarantine(file *os.File) ([]byte, error) {
	const maxQuarantineBytes = 4096
	value := make([]byte, maxQuarantineBytes)
	n, err := unix.Fgetxattr(int(file.Fd()), darwinAppQuarantine, value)
	if errors.Is(err, unix.ENOATTR) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read executable quarantine attribute: %w", err)
	}
	if n < 0 || n > len(value) {
		return nil, fmt.Errorf("executable quarantine attribute length out of bounds")
	}
	return value[:n], nil
}

func checkDarwinAppQuarantine(file *os.File, expected []byte) error {
	actual, err := readDarwinAppQuarantine(file)
	if err != nil {
		return err
	}
	if (actual == nil) != (expected == nil) || !bytes.Equal(actual, expected) {
		return fmt.Errorf("executable quarantine attribute changed during staging")
	}
	return nil
}

func (s *darwinAppSnapshot) copy(ctx context.Context, source *os.File, approved string, quarantine []byte) error {
	fd, err := unix.Openat(int(s.dir.Fd()), darwinAppImageName, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return err
	}
	destination := os.NewFile(uintptr(fd), darwinAppImageName)
	reader := io.NewSectionReader(source, 0, AppMaxExecutableBytes+1)
	n, err := io.Copy(destination, appContextReader{ctx, reader})
	if err == nil && n > AppMaxExecutableBytes {
		err = fmt.Errorf("App-private executable exceeds the snapshot size limit")
	}
	if err == nil && quarantine != nil {
		if setErr := unix.Fsetxattr(fd, darwinAppQuarantine, quarantine, 0); setErr != nil {
			err = fmt.Errorf("preserve executable quarantine attribute: %w", setErr)
		}
	}
	if err == nil {
		err = destination.Chmod(0o500)
	}
	if err := errors.Join(err, destination.Close()); err != nil {
		return err
	}
	s.image, err = openAppEntry(s.dir, darwinAppImageName, false)
	if err != nil {
		return err
	}
	return validateAppExecutable(ctx, s.image, AppDependency{
		Target: AppDependencyTarget(runtime.GOOS, runtime.GOARCH), ExecutableSHA256: approved,
	})
}

func (s *darwinAppSnapshot) launchPath(quarantine []byte) (string, error) {
	imagePath := filepath.Join(s.path, darwinAppImageName)
	for _, entry := range []struct {
		file *os.File
		path string
		mode os.FileMode
	}{
		{s.dir, s.path, os.ModeDir | 0o700},
		{s.image, imagePath, 0o500},
	} {
		actual, err := os.Lstat(entry.path)
		if err != nil {
			return "", err
		}
		opened, err := entry.file.Stat()
		if err != nil {
			return "", err
		}
		stat, ok := actual.Sys().(*syscall.Stat_t)
		if !ok || stat.Uid != uint32(os.Geteuid()) || actual.Mode() != entry.mode || !os.SameFile(opened, actual) {
			return "", fmt.Errorf("App-private snapshot path changed before launch")
		}
		if err := validatePlatformACL(entry.path); err != nil {
			return "", err
		}
	}
	if err := checkDarwinAppQuarantine(s.image, quarantine); err != nil {
		return "", err
	}
	return imagePath, nil
}

func (s *darwinAppSnapshot) cleanup() error {
	if s.image != nil {
		_ = s.image.Close()
	}
	if s.dir != nil {
		_ = s.dir.Close()
	}
	if s.path != "" {
		return os.RemoveAll(s.path)
	}
	return nil
}
