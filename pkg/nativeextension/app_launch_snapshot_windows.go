//go:build windows && amd64

package nativeextension

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const appSnapshotName = "extension.exe"

type appSnapshot struct {
	dirs  []windows.Handle
	dir   string
	image *os.File
}

func (s *appSnapshot) cleanup() error {
	if s.image != nil {
		_ = s.image.Close()
	}
	if s.dir == "" {
		closeAppDirectories(s.dirs)
		return nil
	}
	// Keep the ancestors pinned until cleanup finishes. The child has exited
	// and its current-directory handle is gone before the work dir is removed.
	deadline := time.Now().Add(processWaitAfterKill)
	// The launch worker retains its sole slot if a filesystem filter stalls
	// cleanup. The caller has an independent deadline and bounded exit grace.
	last := len(s.dirs) - 1
	_ = windows.CloseHandle(s.dirs[last])
	defer closeAppDirectories(s.dirs[:last])
	return removeAppWorkDir(s.dir, deadline)
}

func removeAppWorkDir(path string, deadline time.Time) error {
	for {
		err := os.RemoveAll(path)
		if !errors.Is(err, windows.ERROR_SHARING_VIOLATION) && !errors.Is(err, windows.ERROR_ACCESS_DENIED) {
			return err
		}
		// A scanner may briefly retain a handle after the child exits.
		const retry = 15 * time.Millisecond
		if time.Until(deadline) < retry {
			return err
		}
		time.Sleep(retry)
	}
}

func closeAppDirectories(dirs []windows.Handle) {
	for i := len(dirs) - 1; i >= 0; i-- {
		_ = windows.CloseHandle(dirs[i])
	}
}

func appLocalPath(path string) bool {
	return filepath.IsAbs(path) && len(filepath.VolumeName(path)) == 2 && path[1] == ':' && !strings.Contains(path[2:], ":")
}

func appNtOpen(root windows.Handle, name string, access, share, disposition, options uint32, sd *windows.SECURITY_DESCRIPTOR) (windows.Handle, error) {
	ntName, err := windows.NewNTUnicodeString(name)
	if err != nil {
		return 0, err
	}
	attrs := windows.OBJECT_ATTRIBUTES{
		Length: uint32(unsafe.Sizeof(windows.OBJECT_ATTRIBUTES{})), RootDirectory: root,
		ObjectName: ntName, Attributes: windows.OBJ_CASE_INSENSITIVE | windows.OBJ_DONT_REPARSE, SecurityDescriptor: sd,
	}
	var handle windows.Handle
	err = windows.NtCreateFile(&handle, access|windows.SYNCHRONIZE, &attrs, &windows.IO_STATUS_BLOCK{}, nil,
		windows.FILE_ATTRIBUTE_NORMAL, share, disposition, options|windows.FILE_SYNCHRONOUS_IO_NONALERT, 0, 0)
	if status, ok := err.(windows.NTStatus); ok {
		err = status.Errno()
	}
	return handle, err
}

func appUserDescriptor() (*windows.SECURITY_DESCRIPTOR, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	sid := user.User.Sid.String()
	return windows.SecurityDescriptorFromString("O:" + sid + "D:P(A;OICI;FA;;;" + sid + ")(A;OICI;FA;;;SY)")
}

func (s *appSnapshot) allocate(sd *windows.SECURITY_DESCRIPTOR) error {
	base, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, windows.KF_FLAG_DEFAULT_PATH)
	if err != nil {
		return err
	}
	base = filepath.Clean(base)
	if !appLocalPath(base) || filepath.Dir(base) == base {
		return fmt.Errorf("Local AppData must be a local user directory")
	}
	root := filepath.VolumeName(base) + "\\"
	rootName, err := windows.UTF16PtrFromString(root)
	if err != nil || windows.GetDriveType(rootName) != windows.DRIVE_FIXED {
		return fmt.Errorf("Local AppData must be on a fixed drive")
	}
	const share = windows.FILE_SHARE_READ | windows.FILE_SHARE_WRITE
	// FILE_LIST_DIRECTORY makes the open participate in sharing checks.
	// Excluding SHARE_DELETE on every component prevents path replacement.
	const directoryAccess = windows.FILE_LIST_DIRECTORY | windows.FILE_READ_ATTRIBUTES | windows.READ_CONTROL
	rootPath, err := windows.UTF16PtrFromString("\\\\?\\" + root)
	if err != nil {
		return err
	}
	parent, err := windows.CreateFile(rootPath, directoryAccess, share, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return err
	}
	s.dirs = append(s.dirs, parent)
	for _, component := range strings.Split(strings.TrimPrefix(base, root), "\\") {
		parent, err = appNtOpen(parent, component, directoryAccess, share, windows.FILE_OPEN, windows.FILE_DIRECTORY_FILE, nil)
		if err != nil {
			return err
		}
		s.dirs = append(s.dirs, parent)
	}
	var flags uint32
	if err := windows.GetVolumeInformationByHandle(parent, nil, 0, nil, nil, &flags, nil, 0); err != nil {
		return err
	}
	if flags&windows.FILE_PERSISTENT_ACLS == 0 {
		return fmt.Errorf("Local AppData volume must enforce Windows ACLs")
	}
	user, _, err := sd.Owner()
	if err != nil {
		return err
	}
	if err := validateAppWorkBase(parent, user); err != nil {
		return err
	}
	name := "OpenDesk.NativeExtension-" + rand.Text()
	work, err := appNtOpen(parent, name, directoryAccess, share, windows.FILE_CREATE, windows.FILE_DIRECTORY_FILE, sd)
	if err != nil {
		return err
	}
	s.dirs = append(s.dirs, work)
	s.dir = filepath.Join(base, name)
	return nil
}

func validateAppSource(source *os.File) error {
	if source == nil {
		return fmt.Errorf("App-private executable source handle is required")
	}
	file, err := source.SyscallConn()
	if err != nil {
		return err
	}
	var info windows.ByHandleFileInformation
	var fileType uint32
	var inspectErr error
	if err := file.Control(func(fd uintptr) {
		handle := windows.Handle(fd)
		fileType, inspectErr = windows.GetFileType(handle)
		if inspectErr == nil && fileType == windows.FILE_TYPE_DISK {
			inspectErr = windows.GetFileInformationByHandle(handle, &info)
		}
	}); err != nil {
		return err
	}
	if inspectErr != nil || fileType != windows.FILE_TYPE_DISK ||
		info.NumberOfLinks != 1 || info.FileAttributes&(windows.FILE_ATTRIBUTE_REPARSE_POINT|windows.FILE_ATTRIBUTE_DIRECTORY) != 0 {
		return fmt.Errorf("App-private executable must be a regular disk file")
	}
	if info.FileSizeHigh != 0 || info.FileSizeLow > AppMaxExecutableBytes {
		return fmt.Errorf("App-private executable exceeds the snapshot size limit")
	}
	return nil
}

func (s *appSnapshot) copy(ctx context.Context, source *os.File, approved []byte) error {
	work := s.dirs[len(s.dirs)-1]
	handle, err := appNtOpen(work, appSnapshotName, windows.FILE_GENERIC_WRITE, 0, windows.FILE_CREATE, windows.FILE_NON_DIRECTORY_FILE, nil)
	if err != nil {
		return err
	}
	destination := os.NewFile(uintptr(handle), appSnapshotName)
	buffer := make([]byte, 64<<10)
	reader := io.NewSectionReader(source, 0, AppMaxExecutableBytes+1)
	n, err := io.CopyBuffer(destination, appContextReader{ctx, reader}, buffer)
	closeErr := destination.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if n > AppMaxExecutableBytes {
		return fmt.Errorf("App-private executable exceeds the snapshot size limit")
	}
	// Hash the actual staged file using the same read handle that denies writes
	// and deletes through process creation. All ancestors are pinned too.
	handle, err = appNtOpen(work, appSnapshotName, windows.FILE_GENERIC_READ, windows.FILE_SHARE_READ, windows.FILE_OPEN, windows.FILE_NON_DIRECTORY_FILE, nil)
	if err != nil {
		return err
	}
	s.image = os.NewFile(uintptr(handle), appSnapshotName)
	digest := sha256.New()
	n, err = io.CopyBuffer(digest, io.LimitReader(appContextReader{ctx, s.image}, AppMaxExecutableBytes+1), buffer)
	if err != nil {
		return err
	}
	if n > AppMaxExecutableBytes || !bytes.Equal(digest.Sum(nil), approved) {
		return fmt.Errorf("staged App-private executable SHA-256 does not match the approved digest")
	}
	return inspectWindowsAMD64PE(io.NewSectionReader(s.image, 0, n), n)
}

func decodeAppDigest(raw string) ([]byte, error) {
	if len(raw) != 2*sha256.Size {
		return nil, fmt.Errorf("App-private executable requires a SHA-256 digest")
	}
	return hex.DecodeString(raw)
}

func validateAppWorkBase(parent windows.Handle, user *windows.SID) error {
	sd, err := windows.GetSecurityInfo(parent, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return err
	}
	trusted := func(sid *windows.SID) bool {
		return sid.Equals(user) || sid.IsWellKnown(windows.WinLocalSystemSid) || sid.IsWellKnown(windows.WinBuiltinAdministratorsSid)
	}
	owner, _, err := sd.Owner()
	if err != nil || owner == nil || !trusted(owner) {
		return fmt.Errorf("Local AppData has an unexpected owner")
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		return fmt.Errorf("Local AppData must have an access control list")
	}
	const deleteChild = 0x40 // FILE_DELETE_CHILD for a directory.
	const untrustedRights = deleteChild | windows.FILE_WRITE_ATTRIBUTES | windows.FILE_WRITE_EA |
		windows.WRITE_DAC | windows.WRITE_OWNER | windows.GENERIC_WRITE | windows.GENERIC_ALL
	for i := range uint32(dacl.AceCount) {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, i, &ace); err != nil {
			return err
		}
		if ace.Header.AceFlags&windows.INHERIT_ONLY_ACE != 0 || ace.Header.AceType == windows.ACCESS_DENIED_ACE_TYPE {
			continue
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			return fmt.Errorf("Local AppData has an unexpected access control entry")
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if ace.Mask&untrustedRights != 0 && !trusted(sid) {
			return fmt.Errorf("Local AppData allows another principal to replace the extension work directory")
		}
	}
	return nil
}

func (s *appSnapshot) launchPath() (string, error) {
	expected := filepath.Join(s.dir, appSnapshotName)
	// CreateProcess takes a path, not our file handle. Check the locked image's
	// normalized DOS path against that input. All components remain pinned.
	canonical, err := windows.UTF16FromString("\\\\?\\" + expected)
	if err != nil {
		return "", err
	}
	name := make([]uint16, len(canonical))
	n, err := windows.GetFinalPathNameByHandle(windows.Handle(s.image.Fd()), &name[0], uint32(len(name)), 0)
	if err != nil {
		return "", err
	}
	if n >= uint32(len(name)) || !strings.EqualFold(windows.UTF16ToString(name[:n]), windows.UTF16ToString(canonical)) {
		return "", fmt.Errorf("locked executable does not resolve to its staging path")
	}
	return expected, nil
}
