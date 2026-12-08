//go:build !windows

package nativeextension

import (
	"fmt"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

func openAppPackageDirectory(path string) (*os.File, error) {
	// The packaging host may spell a parent outside the App through a system
	// alias such as macOS /var. The App root and its contents must be real.
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), path), nil
}

func appPackageDirectoryIdentity(file *os.File) (string, error) {
	var info unix.Stat_t
	if err := unix.Fstat(int(file.Fd()), &info); err != nil {
		return "", err
	}
	return fmt.Sprintf("%d:%d", info.Dev, info.Ino), nil
}

func openAppEntry(parent *os.File, name string, directory bool) (*os.File, error) {
	// O_NONBLOCK prevents a concurrently substituted FIFO from blocking open.
	flags := unix.O_RDONLY | unix.O_NOFOLLOW | unix.O_CLOEXEC | unix.O_NONBLOCK
	if directory {
		flags |= unix.O_DIRECTORY
	} else {
		var info unix.Stat_t
		if err := unix.Fstatat(int(parent.Fd()), name, &info, unix.AT_SYMLINK_NOFOLLOW); err != nil {
			return nil, err
		}
		if info.Mode&unix.S_IFMT != unix.S_IFREG || info.Nlink != 1 {
			return nil, fmt.Errorf("%q must be a regular file with one link", name)
		}
	}
	fd, err := unix.Openat(int(parent.Fd()), name, flags, 0)
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(fd), filepath.Join(parent.Name(), name))
	if directory {
		return file, nil
	}
	var info unix.Stat_t
	if err := unix.Fstat(fd, &info); err != nil {
		file.Close()
		return nil, err
	}
	if info.Mode&unix.S_IFMT != unix.S_IFREG || info.Nlink != 1 {
		file.Close()
		return nil, fmt.Errorf("%q must be a regular file with one link", name)
	}
	return file, nil
}

// POSIX build hosts have no NTFS alternate data streams.
func checkAppSourceStreams(*os.File) error { return nil }
