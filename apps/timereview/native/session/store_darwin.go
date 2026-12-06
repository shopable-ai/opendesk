//go:build darwin && cgo

package session

/*
#cgo CFLAGS: -Wno-deprecated-declarations
#cgo LDFLAGS: -framework Security -framework CoreFoundation
#include <Security/Security.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdlib.h>

static void timereview_release_keychain_item(SecKeychainItemRef item) {
	if (item != NULL) {
		CFRelease(item);
	}
}
*/
import "C"

import (
	"errors"
	"fmt"
	"sync"
	"unsafe"
)

const keychainService = "com.opendesk.timereview.session"

// Security.framework's interaction policy is process-global. Every credential
// operation must hold this lock until its previous policy has been restored.
var keychainInteractionMu sync.Mutex

type darwinStore struct{ userLogin bool }

func newPlatformStore(_ string) (Store, error) {
	return &darwinStore{}, nil
}

func (s *darwinStore) ForUserLogin() Store {
	return &darwinStore{userLogin: true}
}

func (s *darwinStore) withKeychain(operation func() error) error {
	return withKeychainInteractionPolicy(s.userLogin, getKeychainInteractionAllowed, setKeychainInteractionAllowed, operation)
}

func (s *darwinStore) Save(key string, value []byte) error {
	if len(value) == 0 {
		return errors.New("refusing to persist an empty credential")
	}
	return s.withKeychain(func() error { return s.save(key, value) })
}

func (s *darwinStore) save(key string, value []byte) error {

	service := C.CString(keychainService)
	account := C.CString(key)
	data := C.CBytes(value)
	defer C.free(unsafe.Pointer(service))
	defer C.free(unsafe.Pointer(account))
	defer C.free(data)

	var item C.SecKeychainItemRef
	status := C.SecKeychainFindGenericPassword(
		C.CFTypeRef(0),
		C.UInt32(len(keychainService)), service,
		C.UInt32(len(key)), account,
		nil, nil, &item,
	)
	if status == C.errSecSuccess {
		defer C.timereview_release_keychain_item(item)
		status = C.SecKeychainItemModifyAttributesAndData(item, nil, C.UInt32(len(value)), data)
		if status != C.errSecSuccess {
			return keychainError("update", status)
		}
		return nil
	}
	if status != C.errSecItemNotFound {
		return keychainError("lookup-before-save", status)
	}

	status = C.SecKeychainAddGenericPassword(
		C.SecKeychainRef(0),
		C.UInt32(len(keychainService)), service,
		C.UInt32(len(key)), account,
		C.UInt32(len(value)), data,
		nil,
	)
	if status != C.errSecSuccess {
		return keychainError("add", status)
	}
	return nil
}

func (s *darwinStore) Load(key string) ([]byte, error) {
	var value []byte
	err := s.withKeychain(func() error {
		var err error
		value, err = s.load(key)
		return err
	})
	if err != nil {
		return nil, err
	}
	return value, nil
}

func (s *darwinStore) load(key string) ([]byte, error) {
	service := C.CString(keychainService)
	account := C.CString(key)
	defer C.free(unsafe.Pointer(service))
	defer C.free(unsafe.Pointer(account))

	var length C.UInt32
	var data unsafe.Pointer
	status := C.SecKeychainFindGenericPassword(
		C.CFTypeRef(0),
		C.UInt32(len(keychainService)), service,
		C.UInt32(len(key)), account,
		&length, &data, nil,
	)
	if status == C.errSecItemNotFound {
		return nil, ErrNotFound
	}
	if status != C.errSecSuccess {
		return nil, keychainError("load", status)
	}
	defer C.SecKeychainItemFreeContent(nil, data)
	return C.GoBytes(data, C.int(length)), nil
}

func (s *darwinStore) Delete(key string) error {
	return s.withKeychain(func() error { return s.delete(key) })
}

func (s *darwinStore) delete(key string) error {
	service := C.CString(keychainService)
	account := C.CString(key)
	defer C.free(unsafe.Pointer(service))
	defer C.free(unsafe.Pointer(account))

	var item C.SecKeychainItemRef
	status := C.SecKeychainFindGenericPassword(
		C.CFTypeRef(0),
		C.UInt32(len(keychainService)), service,
		C.UInt32(len(key)), account,
		nil, nil, &item,
	)
	if status == C.errSecItemNotFound {
		return nil
	}
	if status != C.errSecSuccess {
		return keychainError("lookup-before-delete", status)
	}
	defer C.timereview_release_keychain_item(item)

	if status := C.SecKeychainItemDelete(item); status != C.errSecSuccess {
		return keychainError("delete", status)
	}
	return nil
}

func keychainError(operation string, status C.OSStatus) error {
	return keychainStatusError(operation, int32(status))
}

func keychainStatusError(operation string, status int32) error {
	return fmt.Errorf("%w: macOS Keychain %s failed with OSStatus %d", ErrUnavailable, operation, status)
}

func getKeychainInteractionAllowed() (bool, error) {
	var allowed C.Boolean
	if status := C.SecKeychainGetUserInteractionAllowed(&allowed); status != C.errSecSuccess {
		return false, keychainError("get-interaction-policy", status)
	}
	return allowed != 0, nil
}

func setKeychainInteractionAllowed(allowed bool) error {
	var value C.Boolean
	if allowed {
		value = 1
	}
	if status := C.SecKeychainSetUserInteractionAllowed(value); status != C.errSecSuccess {
		return keychainError("set-interaction-policy", status)
	}
	return nil
}

func withKeychainInteractionPolicy(allowed bool, get func() (bool, error), set func(bool) error, operation func() error) (err error) {
	keychainInteractionMu.Lock()
	defer keychainInteractionMu.Unlock()
	previous, err := get()
	if err != nil {
		return fmt.Errorf("get macOS Keychain interaction policy: %w", errors.Join(ErrUnavailable, err))
	}
	// Restore even if setting the policy reports a failure: it might have
	// changed before that error was returned. Never run an operation in that case.
	defer func() {
		if restoreErr := set(previous); restoreErr != nil {
			err = errors.Join(err, fmt.Errorf("restore macOS Keychain interaction policy: %w", errors.Join(ErrUnavailable, restoreErr)))
		}
	}()
	if err := set(allowed); err != nil {
		return fmt.Errorf("set macOS Keychain interaction policy: %w", errors.Join(ErrUnavailable, err))
	}
	return operation()
}
