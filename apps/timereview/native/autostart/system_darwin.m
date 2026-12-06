//go:build darwin && cgo

#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <ServiceManagement/ServiceManagement.h>
#include <libproc.h>
#include <unistd.h>

// The bridge serializes these calls. Keep the application object so a recycled
// PID cannot redirect focus to a different app.
static NSRunningApplication *previousDialogApplication;

static BOOL isTimeReviewUIHost(NSRunningApplication *application) {
    if (![application.executableURL.lastPathComponent isEqualToString:@"opendesk-ui-host"]) return NO;
    struct proc_bsdinfo info;
    return proc_pidinfo(application.processIdentifier, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) == sizeof(info)
        && info.pbi_ppid == getppid();
}

int timereview_dialog_frontmost_pid(void) {
    @autoreleasepool {
        return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
    }
}

void timereview_remember_dialog_focus(pid_t frontmost) {
    @autoreleasepool {
        NSRunningApplication *current = [NSRunningApplication runningApplicationWithProcessIdentifier:frontmost];
        [previousDialogApplication release];
        previousDialogApplication = isTimeReviewUIHost(current) ? nil : [current retain];
    }
}

void timereview_restore_dialog_focus(pid_t frontmost) {
    @autoreleasepool {
        NSRunningApplication *previous = [previousDialogApplication autorelease];
        previousDialogApplication = nil;
        // Yield only our UI host's foreground focus. Leave any app the user
        // switched to while the dialog was open in front.
        NSRunningApplication *current = [NSRunningApplication runningApplicationWithProcessIdentifier:frontmost];
        if (previous && !previous.terminated && isTimeReviewUIHost(current)) {
            [previous activateWithOptions:0];
        }
    }
}

int timereview_legacy_login_status(const char *path) {
    @autoreleasepool {
        @try {
            if (@available(macOS 13.0, *)) {
                Class service = NSClassFromString(@"SMAppService");
                if (!service) return -1;
                return (int)[service statusForLegacyURL:[NSURL fileURLWithPath:[NSString stringWithUTF8String:path]]];
            }
            return -1;
        } @catch (NSException *exception) { return -2; }
    }
}

int timereview_open_login_items(const char *uri) {
    @autoreleasepool {
        @try {
            if (!uri) return -2;
            NSString *location;
            if (@available(macOS 13.0, *)) {
                location = [NSString stringWithUTF8String:uri];
            } else {
                location = @"x-apple.systempreferences:com.apple.preferences.users";
            }
            if (!location) return -2;
            NSURL *url = [NSURL URLWithString:location];
            if (!url) return -2;
            // Apple documents openURL: as thread-safe since macOS 10.6, with
            // a BOOL result. SMAppService's settings helper returns void.
            // https://developer.apple.com/documentation/appkit/nsworkspace/open(_:)
            // https://developer.apple.com/documentation/servicemanagement/smappservice/opensystemsettingsloginitems()
            return [[NSWorkspace sharedWorkspace] openURL:url] ? 1 : 0;
        } @catch (NSException *exception) { return -1; }
    }
}
