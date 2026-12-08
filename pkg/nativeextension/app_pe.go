package nativeextension

import (
	"bytes"
	"context"
	"crypto/sha256"
	"debug/pe"
	"encoding/binary"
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

func validateAppExecutable(ctx context.Context, executable *os.File, expectedDigest string) error {
	info, err := executable.Stat()
	if err != nil {
		return appRegistryError("executable_unreadable", "inspect executable: %v", err)
	}
	if info.Size() > AppMaxExecutableBytes {
		return appRegistryError("executable_too_large", "executable exceeds %d bytes", AppMaxExecutableBytes)
	}
	hash := sha256.New()
	size, err := io.Copy(hash, io.LimitReader(appContextReader{ctx, executable}, AppMaxExecutableBytes+1))
	if err != nil {
		return appRegistryError("executable_unreadable", "hash executable: %v", err)
	}
	if size > AppMaxExecutableBytes {
		return appRegistryError("executable_too_large", "executable exceeds %d bytes", AppMaxExecutableBytes)
	}
	if fmt.Sprintf("%x", hash.Sum(nil)) != expectedDigest {
		return appRegistryError("digest_mismatch", "executable does not match its pinned SHA-256 digest")
	}
	if err := inspectWindowsAMD64PE(io.NewSectionReader(executable, 0, size), size); err != nil {
		return appRegistryError("invalid_app_executable", "expected a Windows amd64 PE executable: %v", err)
	}
	if _, err := executable.Seek(0, io.SeekStart); err != nil {
		return appRegistryError("executable_unreadable", "rewind executable: %v", err)
	}
	return nil
}

func inspectWindowsAMD64PE(reader io.ReaderAt, size int64) error {
	// debug/pe also accepts raw COFF objects. Require an image signature and
	// enforce the Windows loader's section-count bound before parsing.
	var dos [64]byte
	if _, err := reader.ReadAt(dos[:], 0); err != nil || string(dos[:2]) != "MZ" {
		return fmt.Errorf("missing DOS header")
	}
	var header [24]byte
	offset := int64(binary.LittleEndian.Uint32(dos[60:]))
	if _, err := reader.ReadAt(header[:], offset); offset < int64(len(dos)) || err != nil || string(header[:4]) != "PE\x00\x00" {
		return fmt.Errorf("missing PE image signature")
	}
	machine := binary.LittleEndian.Uint16(header[4:])
	sections := binary.LittleEndian.Uint16(header[6:])
	characteristics := binary.LittleEndian.Uint16(header[22:])
	if machine != pe.IMAGE_FILE_MACHINE_AMD64 || sections == 0 || sections > 96 ||
		characteristics&pe.IMAGE_FILE_EXECUTABLE_IMAGE == 0 || characteristics&(pe.IMAGE_FILE_DLL|pe.IMAGE_FILE_SYSTEM) != 0 {
		return fmt.Errorf("invalid machine, section count or image characteristics")
	}
	// Limit debug/pe to image headers. COFF symbols, relocations, and the
	// string table are irrelevant to this check and their counts and offsets
	// must not drive allocations or reads on untrusted input.
	const sectionHeaderSize = 40
	optionalSize := int(binary.LittleEndian.Uint16(header[20:]))
	sectionTable := len(dos) + len(header) + optionalSize
	headerImage := make([]byte, sectionTable+int(sections)*sectionHeaderSize)
	copy(headerImage, dos[:])
	binary.LittleEndian.PutUint32(headerImage[60:], uint32(len(dos)))
	copy(headerImage[len(dos):], header[:])
	clear(headerImage[len(dos)+12 : len(dos)+20]) // COFF symbol-table pointer and count
	if _, err := reader.ReadAt(headerImage[len(dos)+len(header):], offset+int64(len(header))); err != nil {
		return fmt.Errorf("truncated PE headers: %w", err)
	}
	for start := sectionTable; start < len(headerImage); start += sectionHeaderSize {
		if headerImage[start] == '/' { // COFF long-name lookup
			clear(headerImage[start : start+8])
		}
		clear(headerImage[start+24 : start+36]) // COFF relocation and line-number records
	}
	image, err := pe.NewFile(bytes.NewReader(headerImage))
	if err != nil {
		return err
	}
	optional, ok := image.OptionalHeader.(*pe.OptionalHeader64)
	if !ok || optional.AddressOfEntryPoint == 0 ||
		(optional.Subsystem != pe.IMAGE_SUBSYSTEM_WINDOWS_CUI && optional.Subsystem != pe.IMAGE_SUBSYSTEM_WINDOWS_GUI) {
		return fmt.Errorf("missing PE32+ desktop subsystem or entry point")
	}
	entryInCode := false
	for _, section := range image.Sections {
		if section.Offset != 0 && int64(section.Offset)+int64(section.Size) > size {
			return fmt.Errorf("section %q extends beyond the file", section.Name)
		}
		entry, base := uint64(optional.AddressOfEntryPoint), uint64(section.VirtualAddress)
		if section.Offset != 0 && section.Characteristics&pe.IMAGE_SCN_MEM_EXECUTE != 0 && entry >= base && entry-base < uint64(section.Size) {
			entryInCode = true
		}
	}
	if !entryInCode {
		return fmt.Errorf("entry point does not refer to an executable section")
	}
	return nil
}
