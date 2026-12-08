package nativeextension

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func TestInspectAppDependenciesRejectsWindowsJunctions(t *testing.T) {
	for _, part := range []string{"ancestor", "app root", "extensions", "bundle"} {
		t.Run(part, func(t *testing.T) {
			ancestor := filepath.Join(t.TempDir(), "outer")
			root := filepath.Join(ancestor, "app")
			dep, bundle := writeAppTestBundle(t, root, appTestManifest("com.example.app", "appCalc"), appTestImage(t))
			paths := map[string]string{"ancestor": ancestor, "app root": root, "extensions": filepath.Dir(bundle), "bundle": bundle}
			original := paths[part]
			target := filepath.Join(t.TempDir(), "real-target")
			mustAppTest(t, os.Rename(original, target))
			makeAppTestJunction(t, original, target)
			if _, err := InspectAppDependencies(root, []AppDependency{dep}); err == nil {
				t.Fatal("followed a Windows junction")
			}
		})
	}
}

func makeAppTestJunction(t *testing.T, path, target string) {
	t.Helper()
	mustAppTest(t, os.Mkdir(path, 0o700))
	name, err := windows.UTF16PtrFromString(path)
	mustAppTest(t, err)
	handle, err := windows.CreateFile(name, windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	mustAppTest(t, err)
	defer windows.CloseHandle(handle)
	substitute, err := windows.UTF16FromString(`\??\` + target)
	mustAppTest(t, err)
	printName, err := windows.UTF16FromString(target)
	mustAppTest(t, err)
	data := make([]byte, 16+2*(len(substitute)+len(printName)))
	binary.LittleEndian.PutUint32(data, windows.IO_REPARSE_TAG_MOUNT_POINT)
	binary.LittleEndian.PutUint16(data[4:], uint16(len(data)-8))
	binary.LittleEndian.PutUint16(data[10:], uint16(2*(len(substitute)-1)))
	binary.LittleEndian.PutUint16(data[12:], uint16(2*len(substitute)))
	binary.LittleEndian.PutUint16(data[14:], uint16(2*(len(printName)-1)))
	for index, unit := range append(substitute, printName...) {
		binary.LittleEndian.PutUint16(data[16+2*index:], unit)
	}
	var returned uint32
	err = windows.DeviceIoControl(handle, windows.FSCTL_SET_REPARSE_POINT, &data[0], uint32(len(data)), nil, 0, &returned, nil)
	if errors.Is(err, windows.ERROR_NOT_SUPPORTED) || errors.Is(err, windows.ERROR_INVALID_FUNCTION) {
		t.Skipf("filesystem does not support junctions: %v", err)
	}
	mustAppTest(t, err)
}
