//go:build cgo


#include "hid_windows.h"
#include <aclapi.h>
#include <sddl.h>
#include <shlobj.h>
#include <inttypes.h>
#include <stdio.h>
#include <wchar.h>

#define LEDGER_ERROR "ledger_unavailable"

static bool parse_counter(const char *text, uint32_t *counter)
{
    uint64_t value = 0;
    for (int i = 0; i < 10; ++i) {
        if (text[i] < '0' || text[i] > '9') return false;
        value = value * 10 + (unsigned)(text[i] - '0');
    }
    if (text[10] != '\n' || value > UINT32_MAX) return false;
    *counter = (uint32_t)value;
    return true;
}

bool hid_record(hid_ledger *ledger, uint32_t sequence, uint32_t pending)
{
    char text[23];
    DWORD written = 0;
    if (sequence < ledger->sequence || pending > sequence ||
        snprintf(text, sizeof(text), "%010" PRIu32 "\n%010" PRIu32 "\n", sequence, pending) != 22 ||
        !SetFilePointerEx(ledger->file, (LARGE_INTEGER){0}, NULL, FILE_BEGIN) ||
        !WriteFile(ledger->file, text, 22, &written, NULL) || written != 22 || !FlushFileBuffers(ledger->file)) return false;
    ledger->sequence = sequence;
    ledger->pending = pending;
    return true;
}

static bool private_file(HANDLE file, PSID user)
{
    PSID owner = NULL;
    PACL acl = NULL;
    PSECURITY_DESCRIPTOR descriptor = NULL;
    if (GetSecurityInfo(file, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                        &owner, NULL, &acl, NULL, &descriptor) != ERROR_SUCCESS) return false;
    ACL_SIZE_INFORMATION info;
    BYTE system_storage[SECURITY_MAX_SID_SIZE];
    DWORD system_size = sizeof(system_storage);
    SECURITY_DESCRIPTOR_CONTROL control;
    DWORD revision;
    bool valid = owner && EqualSid(owner, user) && acl &&
        GetSecurityDescriptorControl(descriptor, &control, &revision) && (control & SE_DACL_PROTECTED) &&
        CreateWellKnownSid(WinLocalSystemSid, NULL, system_storage, &system_size) &&
        GetAclInformation(acl, &info, sizeof(info), AclSizeInformation) && info.AceCount > 0;
    for (DWORD i = 0; valid && i < info.AceCount; ++i) {
        void *entry = NULL;
        if (!GetAce(acl, i, &entry) || ((ACE_HEADER *)entry)->AceType != ACCESS_ALLOWED_ACE_TYPE) {
            valid = false;
            break;
        }
        PSID sid = &((ACCESS_ALLOWED_ACE *)entry)->SidStart;
        valid = IsValidSid(sid) && (EqualSid(sid, user) || EqualSid(sid, system_storage));
    }
    LocalFree(descriptor);
    return valid;
}

static HANDLE open_private_file(const WCHAR *path, bool write, bool provision, const char **failure)
{
    HANDLE token = NULL, file = INVALID_HANDLE_VALUE;
    DWORD needed = 0;
    TOKEN_USER *user = NULL;
    WCHAR *sid = NULL;
    PSECURITY_DESCRIPTOR descriptor = NULL;
    WCHAR sddl[256];
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) goto done;
    GetTokenInformation(token, TokenUser, NULL, 0, &needed);
    user = LocalAlloc(LPTR, needed);
    if (!user || !GetTokenInformation(token, TokenUser, user, needed, &needed) ||
        !ConvertSidToStringSidW(user->User.Sid, &sid) ||
        swprintf(sddl, sizeof(sddl) / sizeof(*sddl), L"O:%lsD:P(A;;FA;;;%ls)(A;;FA;;;SY)", sid, sid) < 0 ||
        !ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, SDDL_REVISION_1, &descriptor, NULL)) goto done;

    SECURITY_ATTRIBUTES attributes = {sizeof(attributes), descriptor, FALSE};
    file = CreateFileW(path, GENERIC_READ | (write ? GENERIC_WRITE : 0), 0, &attributes,
                       provision ? CREATE_NEW : OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT |
                       (write ? FILE_FLAG_WRITE_THROUGH : 0), NULL);
    DWORD error = GetLastError();
    if (file == INVALID_HANDLE_VALUE) {
        if (error == ERROR_SHARING_VIOLATION || error == ERROR_LOCK_VIOLATION) *failure = "busy";
    } else if (!private_file(file, user->User.Sid)) {
        CloseHandle(file);
        file = INVALID_HANDLE_VALUE;
    }
done:
    if (descriptor) LocalFree(descriptor);
    if (sid) LocalFree(sid);
    if (user) LocalFree(user);
    if (token) CloseHandle(token);
    return file;
}

const char *hid_open_ledger(hid_ledger *ledger, bool write, bool provision, uint32_t high_water)
{
    WCHAR local[MAX_PATH], path[MAX_PATH];
    if (FAILED(SHGetFolderPathW(NULL, CSIDL_LOCAL_APPDATA, NULL, SHGFP_TYPE_CURRENT, local)) ||
        swprintf(path, MAX_PATH, L"%ls\\OpenDesk-ESP32-C2.sequence", local) < 0) return LEDGER_ERROR;
    return hid_open_ledger_path(ledger, path, write, provision, high_water);
}

const char *hid_open_ledger_path(hid_ledger *ledger, const WCHAR *path, bool write, bool provision, uint32_t high_water)
{
    const char *error = LEDGER_ERROR;
    ledger->file = open_private_file(path, write, provision, &error);
    if (ledger->file == INVALID_HANDLE_VALUE) return error;
    BY_HANDLE_FILE_INFORMATION info;
    if (GetFileType(ledger->file) != FILE_TYPE_DISK || !GetFileInformationByHandle(ledger->file, &info) ||
        (info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) ||
        info.nNumberOfLinks != 1 || info.nFileSizeHigh) return LEDGER_ERROR;
    ledger->file_index = ((uint64_t)info.nFileIndexHigh << 32) | info.nFileIndexLow;
    ledger->volume = info.dwVolumeSerialNumber;
    ledger->created = ((uint64_t)info.ftCreationTime.dwHighDateTime << 32) | info.ftCreationTime.dwLowDateTime;
    ledger->identity = ledger->file_index ^ ((uint64_t)ledger->volume << 17) ^ ledger->created;
    if (provision) return !info.nFileSizeLow && hid_record(ledger, high_water, 0) ? NULL : LEDGER_ERROR;
    char text[22];
    DWORD read;
    if (info.nFileSizeLow != sizeof(text) || !ReadFile(ledger->file, text, sizeof(text), &read, NULL) ||
        read != sizeof(text) || !parse_counter(text, &ledger->sequence) || !parse_counter(text + 11, &ledger->pending) ||
        ledger->pending > ledger->sequence) return LEDGER_ERROR;
    return NULL;
}

void hid_close_ledger(hid_ledger *ledger)
{
    if (ledger->file && ledger->file != INVALID_HANDLE_VALUE) CloseHandle(ledger->file);
}
