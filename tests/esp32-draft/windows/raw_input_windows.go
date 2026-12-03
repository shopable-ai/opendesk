package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unsafe"
)

var (
	cfg                  = syscall.NewLazyDLL("cfgmgr32.dll")
	setup                = syscall.NewLazyDLL("setupapi.dll")
	createDeviceInfoList = setup.NewProc("SetupDiCreateDeviceInfoList")
	closeDeviceInfoList  = setup.NewProc("SetupDiDestroyDeviceInfoList")
	openDeviceInterface  = setup.NewProc("SetupDiOpenDeviceInterfaceW")
	getInterfaceDetail   = setup.NewProc("SetupDiGetDeviceInterfaceDetailW")
	deviceListSize       = cfg.NewProc("CM_Get_Device_Interface_List_SizeW")
	deviceList           = cfg.NewProc("CM_Get_Device_Interface_ListW")
	getParent            = cfg.NewProc("CM_Get_Parent")
	getDeviceID          = cfg.NewProc("CM_Get_Device_IDW")
	getRawList           = user.NewProc("GetRawInputDeviceList")
	getRawInfo           = user.NewProc("GetRawInputDeviceInfoW")
	getRawInput          = user.NewProc("GetRawInputData")
	rawLog               *os.File
	raw                  = rawState{Edges: []keyEdge{}}
)

type guid struct {
	A    uint32
	B, C uint16
	D    [8]byte
}

var vendorGUID = guid{0xa45a1060, 0xbc62, 0x4d16, [8]byte{0xa6, 0x8a, 0x83, 0x70, 0x19, 0x86, 0xab, 0x2b}}

const keyboardPrefix = `\\?\hid#vid_cafe&pid_4020&mi_00`

type deviceBinding struct {
	KeyboardPath, KeyboardInstance, VendorPath, VendorInstance, USBParent string
	KeyboardHandle                                                        uintptr
}

type keyEdge struct {
	Path, MonotonicNs          string
	Handle                     uintptr
	Scan, Flags, VKey, Message uint16
}

type rawState struct {
	Edges                                               []keyEdge
	Changes, ForeignWhileForeground, Errors, EnterEdges int
}

type rawDevice struct {
	Handle uintptr
	Kind   uint32
}
type rawHeader struct {
	Kind, Size     uint32
	Device, WParam uintptr
}
type rawKeyboard struct {
	Scan, Flags, Reserved, VKey uint16
	Message, Extra              uint32
}

func hidPath(handle uintptr) string {
	if handle == 0 {
		return ""
	}
	var name [1024]uint16
	size := uint32(len(name))
	result, _, _ := getRawInfo.Call(handle, 0x20000007, uintptr(unsafe.Pointer(&name[0])), uintptr(unsafe.Pointer(&size))) // RIDI_DEVICENAME
	if result == 0 || result >= uintptr(len(name)) {
		return ""
	}
	return syscall.UTF16ToString(name[:])
}

// Walk PnP ancestry rather than equating a VID/PID match with the physical board.
func devNodeChain(path string) []string {
	if path == "" {
		return nil
	}
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil
	}
	list, _, _ := createDeviceInfoList.Call(0, 0)
	if list == ^uintptr(0) {
		return nil
	}
	defer closeDeviceInfoList.Call(list)
	iface := struct {
		Size     uint32
		Class    guid
		Flags    uint32
		Reserved uintptr
	}{}
	iface.Size = uint32(unsafe.Sizeof(iface))
	if ok, _, _ := openDeviceInterface.Call(list, uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&iface))); ok == 0 {
		return nil
	}
	dev := struct {
		Size     uint32
		Class    guid
		Node     uint32
		Reserved uintptr
	}{}
	dev.Size = uint32(unsafe.Sizeof(dev))
	var detail [512]uint64 // Aligned storage for SP_DEVICE_INTERFACE_DETAIL_DATA_W and its path.
	detail[0] = 8          // cbSize for Windows x64.
	if ok, _, _ := getInterfaceDetail.Call(list, uintptr(unsafe.Pointer(&iface)), uintptr(unsafe.Pointer(&detail[0])),
		unsafe.Sizeof(detail), 0, uintptr(unsafe.Pointer(&dev))); ok == 0 {
		return nil
	}
	node := dev.Node
	var chain []string
	for i := 0; i < 12; i++ {
		var id [512]uint16
		if cr, _, _ := getDeviceID.Call(uintptr(node), uintptr(unsafe.Pointer(&id[0])), uintptr(len(id)), 0); cr != 0 {
			return nil
		}
		chain = append(chain, syscall.UTF16ToString(id[:]))
		if strings.HasPrefix(strings.ToUpper(chain[i]), "USB\\VID_CAFE&PID_4020\\") {
			return chain
		}
		var parent uint32
		if cr, _, _ := getParent.Call(uintptr(unsafe.Pointer(&parent)), uintptr(node), 0); cr != 0 {
			return nil
		}
		node = parent
	}
	return nil
}

func vendorInterface() string {
	var size uint32
	if cr, _, _ := deviceListSize.Call(uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&vendorGUID)), 0, 0); cr != 0 || size < 3 || size > 4096 {
		return ""
	}
	buf := make([]uint16, size)
	if cr, _, _ := deviceList.Call(uintptr(unsafe.Pointer(&vendorGUID)), 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(size), 0); cr != 0 {
		return ""
	}
	// MULTI_SZ must contain exactly one present interface.
	for i, unit := range buf {
		if unit == 0 && i > 0 && i+2 == len(buf) && buf[i+1] == 0 {
			return syscall.UTF16ToString(buf[:i])
		}
		if unit == 0 {
			break
		}
	}
	return ""
}

func isBoardKeyboard(path string) bool {
	return strings.HasPrefix(strings.ToLower(path), keyboardPrefix)
}

func discoverDevice() *deviceBinding {
	var count uint32
	var item rawDevice
	size := unsafe.Sizeof(item)
	if result, _, _ := getRawList.Call(0, uintptr(unsafe.Pointer(&count)), size); uint32(result) != 0 || count == 0 || count > 1024 {
		return nil
	}
	devices := make([]rawDevice, count)
	result, _, _ := getRawList.Call(uintptr(unsafe.Pointer(&devices[0])), uintptr(unsafe.Pointer(&count)), size)
	if uint32(result) == 0xffffffff || result > uintptr(len(devices)) {
		return nil
	}
	binding := deviceBinding{}
	for _, device := range devices[:result] {
		if device.Kind != 1 {
			continue
		} // RIM_TYPEKEYBOARD
		path := hidPath(device.Handle)
		if !isBoardKeyboard(path) {
			continue
		}
		if binding.KeyboardHandle != 0 {
			return nil
		}
		binding.KeyboardHandle, binding.KeyboardPath = device.Handle, path
	}
	if binding.KeyboardHandle == 0 {
		return nil
	}
	binding.VendorPath = vendorInterface()
	keyboard := devNodeChain(binding.KeyboardPath)
	vendor := devNodeChain(binding.VendorPath)
	if len(keyboard) < 2 || len(vendor) != 2 || !strings.HasPrefix(strings.ToUpper(vendor[0]), "USB\\VID_CAFE&PID_4020&MI_02\\") ||
		!strings.EqualFold(keyboard[len(keyboard)-1], vendor[1]) {
		return nil
	}
	binding.KeyboardInstance, binding.VendorInstance, binding.USBParent = keyboard[0], vendor[0], vendor[1]
	return &binding
}

func startRaw() {
	var err error
	rawLog, err = os.OpenFile(filepath.Join(output, "raw-input.jsonl"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		panic(err)
	}
	device := struct {
		Page, Usage uint16
		Flags       uint32
		Target      uintptr
	}{1, 6, 0x2100, win} // INPUTSINK | DEVNOTIFY
	if ok, _, _ := user.NewProc("RegisterRawInputDevices").Call(uintptr(unsafe.Pointer(&device)), 1, unsafe.Sizeof(device)); ok == 0 {
		panic("RegisterRawInputDevices failed")
	}
}

func observeRaw(input uintptr) {
	tick := monotonic()
	var data struct {
		Header   rawHeader
		Keyboard rawKeyboard
	}
	size := uint32(unsafe.Sizeof(data))
	count, _, _ := getRawInput.Call(input, 0x10000003, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&size)), unsafe.Sizeof(data.Header)) // RID_INPUT
	if uint32(count) == 0xffffffff || count != unsafe.Sizeof(data.Header)+unsafe.Sizeof(data.Keyboard) || data.Header.Kind != 1 || tick == 0 {
		raw.Errors++
		return
	}
	path := hidPath(data.Header.Device)
	if !isBoardKeyboard(path) {
		// No scancodes, text or paths from other keyboards go into the evidence.
		if active, _, _ := foreground.Call(); active != 0 && (active == win || active == secondWin) {
			raw.ForeignWhileForeground++
		}
		return
	}
	k := data.Keyboard
	edge := keyEdge{path, strconv.FormatUint(tick, 10), data.Header.Device, k.Scan, k.Flags, k.VKey, uint16(k.Message)}
	if k.VKey == 0x0d || k.Scan == 0x1c {
		raw.EnterEdges++
	}
	if len(raw.Edges) >= 64 {
		raw.Errors++
		return
	}
	raw.Edges = append(raw.Edges, edge)
	if err := json.NewEncoder(rawLog).Encode(edge); err != nil {
		raw.Errors++
	}
}
