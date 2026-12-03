//go:build cgo


#define COBJMACROS
#include "hid_windows.h"
#include <oleauto.h>
#include <uiautomationclient.h>
#include <wchar.h>

static bool named_object(HANDLE handle, const WCHAR *expected)
{
    WCHAR name[128];
    DWORD needed;
    return handle && GetUserObjectInformationW(handle, UOI_NAME, name, sizeof(name), &needed) &&
        wcscmp(name, expected) == 0;
}

static bool input_desktop(void)
{
    if (!named_object(GetProcessWindowStation(), L"WinSta0") ||
        !named_object(GetThreadDesktop(GetCurrentThreadId()), L"Default")) return false;
    HDESK desktop = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    if (!desktop) return false;
    bool matches = named_object(desktop, L"Default");
    CloseDesktop(desktop);
    return matches;
}

static HWND focused_window(const hid_request *request)
{
    DWORD own_session, target_session, pid = 0;
    HWND window = (HWND)(uintptr_t)request->window;
    DWORD thread = GetWindowThreadProcessId(window, &pid);
    GUITHREADINFO gui = {.cbSize = sizeof(gui)};
    if (!thread || pid != request->pid || GetAncestor(window, GA_ROOT) != window ||
        GetForegroundWindow() != window || !IsWindowVisible(window) || !IsWindowEnabled(window) ||
        !ProcessIdToSessionId(GetCurrentProcessId(), &own_session) ||
        !ProcessIdToSessionId(request->pid, &target_session) || !own_session ||
        own_session != target_session || own_session != WTSGetActiveConsoleSessionId() || !input_desktop() ||
        !GetGUIThreadInfo(thread, &gui) || gui.hwndActive != window || !gui.hwndFocus ||
        GetAncestor(gui.hwndFocus, GA_ROOT) != window || !IsWindowEnabled(gui.hwndFocus) ||
        (gui.flags & (GUI_INMENUMODE | GUI_INMOVESIZE | GUI_POPUPMENUMODE | GUI_SYSTEMMENUMODE))) return NULL;

    DWORD focus_pid = 0;
    DWORD focus_thread = GetWindowThreadProcessId(gui.hwndFocus, &focus_pid);
    if (!focus_thread || focus_pid != pid) return NULL;
    if (request->layout && (uint32_t)(uintptr_t)GetKeyboardLayout(focus_thread) != request->layout) return NULL;
    return gui.hwndFocus;
}

static bool automation_focus(const hid_request *request)
{
    HRESULT initialized = CoInitializeEx(NULL, COINIT_MULTITHREADED);
    if (FAILED(initialized)) return false;
    IUIAutomation2 *automation = NULL;
    IUIAutomationElement *element = NULL;
    BSTR id = NULL;
    int pid = 0;
    BOOL focused = FALSE, enabled = FALSE;
    // CUIAutomation8 exposes connection and transaction timeouts through UIA2.
    static const CLSID clsid = {0xe22ad333, 0xb25f, 0x460c, {0x83,0xd0,0x05,0x81,0x10,0x73,0x95,0xc9}};
    static const IID iid = {0x34723aff, 0x0c9d, 0x49d0, {0x98,0x96,0x7a,0xb5,0x2d,0xf8,0xcd,0x8a}};
    bool matches = SUCCEEDED(CoCreateInstance(&clsid, NULL, CLSCTX_INPROC_SERVER, &iid, (void **)&automation)) &&
        SUCCEEDED(IUIAutomation2_put_ConnectionTimeout(automation, 350)) &&
        SUCCEEDED(IUIAutomation2_put_TransactionTimeout(automation, 350)) &&
        SUCCEEDED(IUIAutomation2_GetFocusedElement(automation, &element)) && element &&
        SUCCEEDED(IUIAutomationElement_get_CurrentProcessId(element, &pid)) && (uint32_t)pid == request->pid &&
        SUCCEEDED(IUIAutomationElement_get_CurrentIsEnabled(element, &enabled)) && enabled &&
        SUCCEEDED(IUIAutomationElement_get_CurrentHasKeyboardFocus(element, &focused)) && focused &&
        SUCCEEDED(IUIAutomationElement_get_CurrentAutomationId(element, &id)) && id &&
        SysStringLen(id) == wcslen(request->focus) && wcscmp(id, request->focus) == 0;
    SysFreeString(id);
    if (element) IUIAutomationElement_Release(element);
    if (automation) IUIAutomation2_Release(automation);
    CoUninitialize();
    return matches;
}

bool hid_guard(const hid_request *request)
{
    HWND focus = focused_window(request);
    if (!focus || (request->focus[0] && !automation_focus(request)) || focus != focused_window(request)) return false;
    const int modifiers[] = {VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_CAPITAL};
    for (size_t i = 0; i < sizeof(modifiers) / sizeof(*modifiers); ++i) {
        if (GetAsyncKeyState(modifiers[i]) < 0) return false;
    }
    BYTE keys[256];
    return GetKeyboardState(keys) && !(keys[VK_CAPITAL] & 1) &&
        GetForegroundWindow() == (HWND)(uintptr_t)request->window;
}
