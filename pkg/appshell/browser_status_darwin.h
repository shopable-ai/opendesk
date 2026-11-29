#pragma once
#include <stdint.h>

void ODAppShellShowBrowserStatus(const char *optionsJSON, uintptr_t token);
void ODAppShellUpdateBrowserStatus(const char *viewJSON, uintptr_t token);
void ODAppShellCloseBrowserStatus(uintptr_t token);
