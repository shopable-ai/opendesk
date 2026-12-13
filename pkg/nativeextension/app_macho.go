package nativeextension

import (
	"bytes"
	"debug/macho"
	"encoding/binary"
	"fmt"
	"io"
)

const (
	appMachHeaderSize    = 32
	appMachMaxLoadBytes  = 1 << 20
	appMachMain          = 0x80000028 // LC_MAIN
	appMachBuildVersion  = 0x32       // LC_BUILD_VERSION
	appMachMinMacOS      = 0x24       // LC_VERSION_MIN_MACOSX
	appMachMinIOS        = 0x25       // LC_VERSION_MIN_IPHONEOS
	appMachMinTVOS       = 0x2f       // LC_VERSION_MIN_TVOS
	appMachMinWatchOS    = 0x30       // LC_VERSION_MIN_WATCHOS
	appMachPlatformMacOS = 1
	appMachExecute       = 4 // VM_PROT_EXECUTE
	appMachSegmentSize   = 72
	appMachSectionSize   = 80
)

// Inspect only the headers required to identify a native macOS image. Operating
// system loading and code-signing checks remain the kernel's responsibility.
func inspectDarwinMachO(reader io.ReaderAt, size uint64, target string) error {
	var header [appMachHeaderSize]byte
	order := binary.LittleEndian
	if _, err := reader.ReadAt(header[:], 0); err != nil || order.Uint32(header[:4]) != macho.Magic64 {
		return fmt.Errorf("missing thin 64-bit Mach-O header")
	}
	cpu := macho.Cpu(order.Uint32(header[4:8]))
	subtype := order.Uint32(header[8:12]) & 0x00FFFFFF // Exclude capability bits.
	if (target != AppTargetDarwinARM64 || cpu != macho.CpuArm64 || subtype > 1) &&
		(target != AppTargetDarwinAMD64 || cpu != macho.CpuAmd64 || subtype != 3) {
		return fmt.Errorf("Mach-O CPU does not match %s", target)
	}
	if macho.Type(order.Uint32(header[12:16])) != macho.TypeExec {
		return fmt.Errorf("Mach-O is not an executable image")
	}
	count := order.Uint32(header[16:20])
	loadSize := order.Uint32(header[20:24])
	if loadSize > appMachMaxLoadBytes || uint64(loadSize)+appMachHeaderSize > size || count == 0 || count > loadSize/8 {
		return fmt.Errorf("invalid Mach-O load command table")
	}
	commands := make([]byte, loadSize)
	if _, err := reader.ReadAt(commands, appMachHeaderSize); err != nil {
		return fmt.Errorf("read Mach-O load commands: %w", err)
	}
	var textStart, textSize, entry uint64
	var hasPlatform, hasEntry, fileEntry bool
	for range count {
		if len(commands) < 8 {
			return fmt.Errorf("truncated Mach-O load command")
		}
		length := order.Uint32(commands[4:8])
		if length < 8 || length%8 != 0 || uint64(length) > uint64(len(commands)) {
			return fmt.Errorf("invalid Mach-O load command size")
		}
		command := commands[:length]
		commands = commands[length:]
		switch kind := macho.LoadCmd(order.Uint32(command[:4])); kind {
		case macho.LoadCmdSegment64:
			if length < appMachSegmentSize || uint64(length) != appMachSegmentSize+uint64(order.Uint32(command[64:68]))*appMachSectionSize {
				return fmt.Errorf("invalid Mach-O segment command")
			}
			fileOffset, fileSize := order.Uint64(command[40:48]), order.Uint64(command[48:56])
			// Unmapped segments such as Go's __DWARF can carry file data
			// without taking up virtual memory in the executable image.
			protection := order.Uint32(command[60:64])
			if fileOffset > size || fileSize > size-fileOffset || (protection != 0 && fileSize > order.Uint64(command[32:40])) {
				return fmt.Errorf("Mach-O segment extends outside its image range")
			}
			if string(bytes.TrimRight(command[8:24], "\x00")) == "__TEXT" {
				if textSize != 0 || fileOffset != 0 || fileSize <= uint64(loadSize)+appMachHeaderSize || protection&appMachExecute == 0 {
					return fmt.Errorf("invalid Mach-O executable text segment")
				}
				textStart, textSize = order.Uint64(command[24:32]), fileSize
			}
		case appMachBuildVersion:
			if hasPlatform || length < 24 || order.Uint32(command[8:12]) != appMachPlatformMacOS ||
				uint64(length) != 24+uint64(order.Uint32(command[20:24]))*8 {
				return fmt.Errorf("invalid macOS build version command")
			}
			hasPlatform = true
		case appMachMinMacOS:
			if hasPlatform || length != 16 {
				return fmt.Errorf("invalid macOS minimum-version command")
			}
			hasPlatform = true
		case appMachMinIOS, appMachMinTVOS, appMachMinWatchOS:
			return fmt.Errorf("Mach-O targets a non-macOS platform")
		case appMachMain:
			if hasEntry || length != 24 {
				return fmt.Errorf("invalid Mach-O entry point command")
			}
			entry, hasEntry, fileEntry = order.Uint64(command[8:16]), true, true
		case macho.LoadCmdUnixThread:
			var err error
			if hasEntry {
				return fmt.Errorf("multiple Mach-O entry point commands")
			}
			entry, err = appMachThreadPC(command, cpu)
			if err != nil {
				return err
			}
			hasEntry = true
		}
	}
	if len(commands) != 0 || !hasPlatform || !hasEntry || textSize == 0 {
		return fmt.Errorf("incomplete macOS Mach-O load commands")
	}
	if !fileEntry {
		if entry < textStart {
			return fmt.Errorf("Mach-O entry point is outside executable code")
		}
		entry -= textStart
	}
	if entry < uint64(loadSize)+appMachHeaderSize || entry >= textSize {
		return fmt.Errorf("Mach-O entry point is outside executable code")
	}
	return nil
}

func appMachThreadPC(cmd []byte, cpu macho.Cpu) (uint64, error) {
	// The thread state follows the command header, flavor and word count.
	// Read RIP or PC directly from the corresponding 64-bit thread state.
	flavor, count, pc := uint32(4), uint32(42), 16+16*8 // x86_THREAD_STATE64
	if cpu == macho.CpuArm64 {
		flavor, count, pc = 6, 68, 16+32*8 // ARM_THREAD_STATE64
	}
	order := binary.LittleEndian
	if len(cmd) != 16+int(count)*4 || order.Uint32(cmd[8:12]) != flavor || order.Uint32(cmd[12:16]) != count {
		return 0, fmt.Errorf("invalid Mach-O thread state command")
	}
	return order.Uint64(cmd[pc : pc+8]), nil
}
