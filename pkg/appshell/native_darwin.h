#ifndef OPENDESK_APPSHELL_NATIVE_DARWIN_H
#define OPENDESK_APPSHELL_NATIVE_DARWIN_H

#include <stdint.h>

int ODAppShellStart(const char *iconPath, int iconTemplate, const char *tooltip, const char *menuJSON, char **errorMessage);
int ODAppShellStartReopen(uint64_t generation, char **errorMessage);
int ODAppShellInstallPromptMenu(uint64_t generation, const char *iconPath, char **errorMessage);
void ODAppShellSetPromptActionsReady(uint64_t generation, int ready);
extern void opendeskAppShellDarwinPromptAction(uint64_t generation, char *itemID);
int ODAppShellRunReopen(uint64_t generation, char **errorMessage);
void ODAppShellActivateReopen(uint64_t generation);
void ODAppShellTeardownReopen(uint64_t generation);

enum {
    ODAppShellReopenReady,
    ODAppShellReopenLaunched,
    ODAppShellReopenStopped,
    ODAppShellReopenRequested,
    ODAppShellReopenQuitRequested,
};
int ODAppShellUpdateTray(const char *iconPath, int iconTemplate, const char *tooltip, char **errorMessage);
int ODAppShellUpdateMenuItem(const char *itemID, const char *label, int hasLabel, int enabled, int hasEnabled, int visible, int hasVisible, char **errorMessage);
int ODAppShellReplaceMenu(const char *menuJSON, char **errorMessage);
void ODAppShellActivate(void);
void ODAppShellPresentPersonalMenuPanel(const char *panelJSON, uintptr_t token);
void ODAppShellPresentMenuEditor(const char *editorJSON, uintptr_t token);
void ODAppShellFocusMenuEditor(void);
void ODAppShellFinishMenuEditor(uintptr_t token, const char *resultJSON);
void ODAppShellCloseMenuEditor(void);
int ODAppShellMenuEditorHostActive(void);
int ODAppShellBrowserPrompt(const char *requestJSON, char **responseJSON, char **errorMessage);
void ODAppShellCancelBrowserPrompt(unsigned long long token);
int ODAppShellPickFlowFiles(char **pathsJSON, char **errorMessage);
int ODAppShellConfirmFlowTrust(const char *flowID, const char *name, const char *publisherID, const char *keyID, const char *fingerprint, int *decision, char **errorMessage);
int ODAppShellConfirmMarketplaceInstall(const char *flowID, const char *releaseID, const char *name, const char *version, const char *publisherID, const char *keyID, const char *fingerprint, int verifiedPublisher, int signatureVerified, int trustRequired, int *decision, char **errorMessage);
void ODAppShellTeardown(void);
void ODAppShellRun(void);
void ODAppShellFree(char *value);

extern void opendeskAppShellDarwinAction(char *itemID, char *source);
extern void opendeskAppShellDarwinReopenEvent(uint64_t generation, int event);
extern void opendeskAppShellDarwinOpenDocument(char *path);
extern void opendeskAppShellDarwinOpenURL(char *rawURL);
extern void opendeskAppShellDarwinPersonalMenuResponse(uintptr_t token, int response);
extern void opendeskAppShellDarwinMenuEditorEvent(uintptr_t token, char *eventJSON);

#endif
