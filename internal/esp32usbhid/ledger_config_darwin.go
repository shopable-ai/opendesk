package esp32usbhid

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

type ledgerBinding struct {
	Path   string `json:"path"`
	Device int32  `json:"device"`
	Inode  uint64 `json:"inode"`
}

func (b ledgerBinding) valid() bool {
	return b.Inode != 0 && filepath.IsAbs(b.Path) && !strings.ContainsRune(b.Path, 0)
}

// The Runtime consumes the previous deployment's ledger identity as data.
// The native transport opens and validates that same ledger before using it.
func configuredLedger() (ledgerBinding, bool) {
	path, hasPath := os.LookupEnv("OPENDESK_ESP32_HID_LEDGER")
	volume, hasVolume := os.LookupEnv("OPENDESK_ESP32_HID_LEDGER_DEVICE")
	fileID, hasFileID := os.LookupEnv("OPENDESK_ESP32_HID_LEDGER_INODE")
	if hasPath || hasVolume || hasFileID {
		device, deviceErr := strconv.ParseInt(volume, 10, 32)
		inode, inodeErr := strconv.ParseUint(fileID, 10, 64)
		binding := ledgerBinding{Path: path, Device: int32(device), Inode: inode}
		return binding, deviceErr == nil && inodeErr == nil && binding.valid()
	}

	var binding ledgerBinding
	root, err := os.UserConfigDir()
	if err != nil || !filepath.IsAbs(root) {
		return binding, false
	}
	config := filepath.Join(root, "OpenDesk", "ESP32HIDLedger.json")
	fd, err := syscall.Open(config, syscall.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_CLOEXEC|syscall.O_NONBLOCK, 0)
	if err != nil {
		return binding, false
	}
	file := os.NewFile(uintptr(fd), config)
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		return binding, false
	}
	identity := info.Sys().(*syscall.Stat_t)
	if identity.Uid != uint32(os.Geteuid()) || identity.Nlink != 1 {
		return binding, false
	}
	const maximumBytes = 4096
	data, err := io.ReadAll(io.LimitReader(file, maximumBytes+1))
	if err != nil || len(data) > maximumBytes || json.Unmarshal(data, &binding) != nil {
		return binding, false
	}
	return binding, binding.valid()
}
