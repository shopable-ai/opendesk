package nativeextension

import (
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

func appPackageDirectoryIdentity(file *os.File) (string, error) {
	// FILE_ID_INFO is a volume serial and a 128-bit file identifier. Unlike
	// case-folded paths it distinguishes per-directory case-sensitive roots.
	var info [24]byte
	if err := windows.GetFileInformationByHandleEx(windows.Handle(file.Fd()), windows.FileIdInfo, &info[0], uint32(len(info))); err != nil {
		return "", err
	}
	return hex.EncodeToString(info[:]), nil
}

func openAppPackageDirectory(path string) (*os.File, error) {
	if strings.TrimSpace(path) != path {
		return nil, fmt.Errorf("App path must not have leading or trailing whitespace")
	}
	path, err := cleanWindowsAbsolute(path)
	if err != nil {
		return nil, err
	}
	volume := filepath.VolumeName(path)
	if len(volume) != 2 || volume[1] != ':' {
		return nil, fmt.Errorf("App-private Native Extensions require a local fixed drive")
	}
	root := volume + `\`
	rootName, err := windows.UTF16PtrFromString(root)
	if err != nil || windows.GetDriveType(rootName) != windows.DRIVE_FIXED {
		return nil, fmt.Errorf("App-private Native Extensions require a local fixed drive")
	}
	nativeRoot := `\\?\` + root
	name, err := windows.UTF16PtrFromString(nativeRoot)
	if err != nil {
		return nil, err
	}
	handle, err := windows.CreateFile(name, windows.FILE_GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	parent, err := checkedWindowsAppHandle(handle, root, true)
	if err != nil {
		return nil, err
	}
	relative := strings.TrimPrefix(path[len(volume):], `\`)
	if relative == "" {
		return parent, nil
	}
	for _, component := range strings.Split(relative, `\`) {
		if strings.ContainsAny(component, `:<>"|?*`) || strings.TrimRight(component, " .") != component {
			parent.Close()
			return nil, fmt.Errorf("unsafe App path component %q", component)
		}
		next, err := openAppEntry(parent, component, true)
		parent.Close()
		if err != nil {
			return nil, err
		}
		parent = next
	}
	return parent, nil
}

func openAppEntry(parent *os.File, name string, directory bool) (*os.File, error) {
	objectName, err := windows.NewNTUnicodeString(name)
	if err != nil {
		return nil, err
	}
	attributes := windows.OBJECT_ATTRIBUTES{
		RootDirectory: windows.Handle(parent.Fd()), ObjectName: objectName,
		Attributes: windows.OBJ_CASE_INSENSITIVE | windows.OBJ_DONT_REPARSE,
	}
	attributes.Length = uint32(unsafe.Sizeof(attributes))
	// Open each child relative to its already checked parent handle. The reparse
	// flag opens the entry itself so the attribute check cannot follow a link.
	options := uint32(windows.FILE_OPEN_REPARSE_POINT | windows.FILE_SYNCHRONOUS_IO_NONALERT)
	share := uint32(windows.FILE_SHARE_READ)
	if directory {
		options |= windows.FILE_DIRECTORY_FILE
		share |= windows.FILE_SHARE_WRITE
	} else {
		options |= windows.FILE_NON_DIRECTORY_FILE
	}
	var handle windows.Handle
	err = windows.NtCreateFile(&handle, windows.FILE_GENERIC_READ, &attributes, &windows.IO_STATUS_BLOCK{},
		nil, 0, share, windows.FILE_OPEN, options, 0, 0)
	if err != nil {
		return nil, fmt.Errorf("open %q: %w", name, err)
	}
	return checkedWindowsAppHandle(handle, filepath.Join(parent.Name(), name), directory)
}

func checkedWindowsAppHandle(handle windows.Handle, path string, directory bool) (*os.File, error) {
	fileType, err := windows.GetFileType(handle)
	if err == nil && fileType != windows.FILE_TYPE_DISK {
		err = fmt.Errorf("%q must be on a disk file system", path)
	}
	var info windows.ByHandleFileInformation
	if err == nil {
		err = windows.GetFileInformationByHandle(handle, &info)
	}
	if err == nil && info.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		err = fmt.Errorf("%q is a reparse point", path)
	}
	if err == nil && (info.FileAttributes&windows.FILE_ATTRIBUTE_DIRECTORY != 0) != directory {
		err = fmt.Errorf("%q has an unexpected file type", path)
	}
	if err == nil && !directory && info.NumberOfLinks != 1 {
		err = fmt.Errorf("%q must have one link", path)
	}
	if err != nil {
		windows.CloseHandle(handle)
		return nil, err
	}
	return os.NewFile(uintptr(handle), path), nil
}

func checkAppSourceStreams(source *os.File) error {
	file, err := source.SyscallConn()
	if err != nil {
		return err
	}
	// FILE_STREAM_INFO. Accept exactly the unnamed stream. A bounded query
	// that cannot enumerate the streams is also grounds to refuse staging.
	var info struct {
		next, nameBytes uint32
		size, allocated int64
		name            [64]uint16
	}
	var queryErr error
	if err := file.Control(func(fd uintptr) {
		queryErr = windows.GetFileInformationByHandleEx(windows.Handle(fd), windows.FileStreamInfo, (*byte)(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)))
	}); err != nil {
		return err
	}
	if queryErr != nil {
		return fmt.Errorf("verify App-private executable has no alternate data streams: %w", queryErr)
	}
	const unnamed = "::$DATA"
	if info.next != 0 || info.nameBytes != uint32(2*len(unnamed)) || !strings.EqualFold(windows.UTF16ToString(info.name[:len(unnamed)]), unnamed) {
		return fmt.Errorf("App-private executable has an alternate data stream (including possible Zone.Identifier)")
	}
	return nil
}
