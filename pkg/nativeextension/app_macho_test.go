package nativeextension

import (
	"bytes"
	"debug/macho"
	"encoding/binary"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestDarwinAppDependencyInspection(t *testing.T) {
	for _, arch := range []string{"arm64", "amd64"} {
		target := AppDependencyTarget("darwin", arch)
		t.Run(target, func(t *testing.T) {
			root := t.TempDir()
			manifest := appTestManifest("com.example.app", "appCalc")
			manifest.Executable = "native-calculator"
			image := appMachTestImage(target)
			dep, bundle := writeAppTestBundle(t, root, manifest, image)
			dep.Target = target
			path := filepath.Join(bundle, manifest.Executable)
			mustAppTest(t, os.Chmod(path, 0o700))
			app, err := InspectAppDependencies(root, []AppDependency{dep})
			mustAppTest(t, err)
			opened, err := app.OpenAppExecutable(dep.ID)
			mustAppTest(t, err)
			var magic [4]byte
			_, err = opened.Read(magic[:])
			mustAppTest(t, err)
			mustAppTest(t, opened.Close())
			if binary.LittleEndian.Uint32(magic[:]) != macho.Magic64 {
				t.Fatal("validated executable did not start at offset zero")
			}
			if runtime.GOOS != "windows" {
				mustAppTest(t, os.Chmod(path, 0o600))
				_, err = InspectAppDependencies(root, []AppDependency{dep})
				requireAppRegistryCode(t, err, "invalid_app_executable")
				mustAppTest(t, os.Chmod(path, 0o700))
			}
			image[len(image)-1] ^= 1
			mustAppTest(t, os.WriteFile(path, image, 0o700))
			_, err = app.OpenAppExecutable(dep.ID)
			requireAppRegistryCode(t, err, "artifact_changed")
		})
	}
}

func TestInspectDarwinMachORejectsWrongImage(t *testing.T) {
	const target = AppTargetDarwinARM64
	const segment = appMachHeaderSize
	const platform = segment + appMachSegmentSize
	const entry = platform + 24
	order := binary.LittleEndian
	for _, test := range []struct {
		name   string
		mutate func([]byte) []byte
	}{
		{"script", func([]byte) []byte { return []byte("#!/bin/sh\nexit 0\n") }},
		{"fat image", func(image []byte) []byte { binary.BigEndian.PutUint32(image, macho.MagicFat); return image }},
		{"wrong CPU", func([]byte) []byte { return appMachTestImage(AppTargetDarwinAMD64) }},
		{"arm64e", func(image []byte) []byte { order.PutUint32(image[8:], 2); return image }},
		{"dylib", func(image []byte) []byte { order.PutUint32(image[12:], uint32(macho.TypeDylib)); return image }},
		{"truncated commands", func(image []byte) []byte { return image[:platform] }},
		{"unbounded commands", func(image []byte) []byte { order.PutUint32(image[20:], ^uint32(0)); return image }},
		{"non-macOS platform", func(image []byte) []byte { order.PutUint32(image[platform+8:], 2); return image }},
		{"invalid segment", func(image []byte) []byte { order.PutUint64(image[segment+48:], ^uint64(0)); return image }},
		{"invalid entry", func(image []byte) []byte { order.PutUint64(image[entry+8:], 4); return image }},
	} {
		t.Run(test.name, func(t *testing.T) {
			image := test.mutate(appMachTestImage(target))
			if err := inspectDarwinMachO(bytes.NewReader(image), uint64(len(image)), target); err == nil {
				t.Fatal("accepted an invalid macOS executable")
			}
		})
	}
}

func appMachTestImage(target string) []byte {
	image := make([]byte, 4096)
	order := binary.LittleEndian
	cpu, subtype := macho.CpuArm64, uint32(0)
	if target == AppTargetDarwinAMD64 {
		cpu, subtype = macho.CpuAmd64, 3
	}
	order.PutUint32(image, macho.Magic64)
	order.PutUint32(image[4:], uint32(cpu))
	order.PutUint32(image[8:], subtype)
	order.PutUint32(image[12:], uint32(macho.TypeExec))
	order.PutUint32(image[16:], 4)
	order.PutUint32(image[20:], appMachSegmentSize+24+24+appMachSegmentSize)
	segment := image[appMachHeaderSize:]
	order.PutUint32(segment, uint32(macho.LoadCmdSegment64))
	order.PutUint32(segment[4:], appMachSegmentSize)
	copy(segment[8:24], "__TEXT")
	order.PutUint64(segment[24:], 0x100000000)
	order.PutUint64(segment[32:], 0x400)
	order.PutUint64(segment[48:], 0x400)
	order.PutUint32(segment[60:], appMachExecute)
	platform := segment[appMachSegmentSize:]
	order.PutUint32(platform, appMachBuildVersion)
	order.PutUint32(platform[4:], 24)
	order.PutUint32(platform[8:], appMachPlatformMacOS)
	entry := platform[24:]
	order.PutUint32(entry, appMachMain)
	order.PutUint32(entry[4:], 24)
	order.PutUint64(entry[8:], 0x200)
	// The Go linker lays out debug data in an unmapped segment.
	dwarf := entry[24:]
	order.PutUint32(dwarf, uint32(macho.LoadCmdSegment64))
	order.PutUint32(dwarf[4:], appMachSegmentSize)
	copy(dwarf[8:24], "__DWARF")
	order.PutUint64(dwarf[40:], 0x400)
	order.PutUint64(dwarf[48:], uint64(len(image))-0x400)
	return image
}
