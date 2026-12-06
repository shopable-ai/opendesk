//go:build darwin && cgo

package locale

/*
#cgo LDFLAGS: -framework Foundation
#include <stdlib.h>
char *timereview_i18n_preferred_languages(void);
*/
import "C"

import (
	"encoding/json"
	"unsafe"
)

func readSystemLanguages() ([]string, error) {
	data := C.timereview_i18n_preferred_languages()
	if data == nil {
		return nil, ErrSystemLanguagesUnavailable
	}
	defer C.free(unsafe.Pointer(data))
	var languages []string
	if err := json.Unmarshal([]byte(C.GoString(data)), &languages); err != nil {
		return nil, ErrSystemLanguagesUnavailable
	}
	return languages, nil
}
