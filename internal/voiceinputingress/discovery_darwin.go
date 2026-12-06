//go:build darwin && cgo

package voiceinputingress

/*
#include <arpa/inet.h>
#include <dns_sd.h>
#include <errno.h>
#include <poll.h>
#include <stdlib.h>

typedef struct {
	DNSServiceRef connection;
	DNSServiceErrorType error;
} ReceiverAdvertisement;

static void DNSSD_API addressReply(DNSServiceRef ref, DNSRecordRef record,
	DNSServiceFlags flags, DNSServiceErrorType error, void *context) {
	if (error) ((ReceiverAdvertisement *)context)->error = error;
}

static void DNSSD_API serviceReply(DNSServiceRef ref, DNSServiceFlags flags,
	DNSServiceErrorType error, const char *name, const char *type, const char *domain, void *context) {
	if (error) ((ReceiverAdvertisement *)context)->error = error;
}

static DNSServiceErrorType publishReceiver(ReceiverAdvertisement *ad, uint32_t index,
	const char *host, const void *address, const char *name, uint16_t port,
	const void *txt, uint16_t length) {
	DNSServiceErrorType error = DNSServiceCreateConnection(&ad->connection);
	if (error) return error;
	DNSRecordRef record;
	error = DNSServiceRegisterRecord(ad->connection, &record, kDNSServiceFlagsUnique,
		index, host, kDNSServiceType_A, kDNSServiceClass_IN, 4, address, 120, addressReply, ad);
	if (error) return error;
	DNSServiceRef service = ad->connection;
	return DNSServiceRegister(&service, kDNSServiceFlagsShareConnection, index,
		name, "_voice-input._tcp", "local.", host, htons(port), length, txt, serviceReply, ad);
}

static DNSServiceErrorType pollAdvertisement(ReceiverAdvertisement *ad) {
	struct pollfd fd = { .fd = DNSServiceRefSockFD(ad->connection), .events = POLLIN };
	if (fd.fd < 0) return kDNSServiceErr_ServiceNotRunning;
	int ready = poll(&fd, 1, 500);
	if (ready < 0 && errno != EINTR) return kDNSServiceErr_Unknown;
	if (ready <= 0) return kDNSServiceErr_NoError;
	if (!(fd.revents & POLLIN)) return kDNSServiceErr_ServiceNotRunning;
	DNSServiceErrorType error = DNSServiceProcessResult(ad->connection);
	return error ? error : ad->error;
}
*/
import "C"

import (
	"context"
	"net"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
	"unsafe"
)

func advertiseReceiver(ctx context.Context, index int, address, name, deviceID string) {
	host, portText, err := net.SplitHostPort(address)
	if err != nil || !uuid.MatchString(deviceID) {
		return
	}
	ip := net.ParseIP(host).To4()
	port, err := strconv.ParseUint(portText, 10, 16)
	if ip == nil || err != nil || port == 0 {
		return
	}
	iface, err := net.InterfaceByIndex(index)
	if err != nil || iface.Flags&net.FlagMulticast == 0 {
		return
	}
	// Publish an address record for the selected listener. The system hostname
	// may also resolve to interfaces where this receiver does not listen.
	id := strings.ReplaceAll(deviceID, "-", "")
	suffix := " [" + id[:16] + "]"
	for len(name)+len(suffix) > 63 {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	cName := C.CString(strings.TrimSpace(name) + suffix)
	defer C.free(unsafe.Pointer(cName))
	cHost := C.CString("voice-input-" + id + ".local.")
	defer C.free(unsafe.Pointer(cHost))
	txt := append([]byte("major=1"), byte(len("id=")+len(deviceID)))
	txt = append(txt, "id="+deviceID...)
	for ctx.Err() == nil {
		if interfaceHasIP(index, ip) {
			serveAdvertisement(ctx, index, ip, uint16(port), cName, cHost, txt)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func serveAdvertisement(ctx context.Context, index int, ip net.IP, port uint16, name, host *C.char, txt []byte) {
	ad := (*C.ReceiverAdvertisement)(C.calloc(1, C.sizeof_ReceiverAdvertisement))
	if ad == nil {
		return
	}
	defer C.free(unsafe.Pointer(ad))
	defer func() {
		if ad.connection != nil {
			C.DNSServiceRefDeallocate(ad.connection)
		}
	}()
	if C.publishReceiver(ad, C.uint32_t(index), host, unsafe.Pointer(&ip[0]), name,
		C.uint16_t(port), unsafe.Pointer(&txt[0]), C.uint16_t(len(txt))) != 0 {
		return
	}
	for ctx.Err() == nil && interfaceHasIP(index, ip) {
		if C.pollAdvertisement(ad) != 0 {
			return
		}
	}
}
