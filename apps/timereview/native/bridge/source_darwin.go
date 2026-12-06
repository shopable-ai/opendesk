//go:build darwin && !timereview_fixture && cgo

package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AppKit -framework CoreGraphics
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <dispatch/dispatch.h>
#include <math.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>

typedef struct { char *bundle, *name, *path; pid_t pid; } tr_app;
static tr_app tr_frontmost_on_main(void) {
    tr_app out = {0};
    @autoreleasepool {
        NSRunningApplication *app = [[NSWorkspace sharedWorkspace] frontmostApplication];
        if (app.processIdentifier <= 0 || !app.bundleIdentifier.length || !app.localizedName.length ||
            [app.bundleIdentifier isEqualToString:@"com.apple.loginwindow"] ||
            [app.bundleIdentifier isEqualToString:@"com.apple.ScreenSaver.Engine"]) return out;
        out.pid = app.processIdentifier;
        out.bundle = strdup(app.bundleIdentifier.UTF8String);
        out.name = strdup(app.localizedName.UTF8String);
        const char *path = app.bundleURL.path.UTF8String;
        if (path) out.path = strdup(path);
        return out;
    }
}
// NSWorkspace changes are delivered on the main run loop in this headless
// helper. Run only while serve owns the process; ctl never creates a workspace.
static void tr_source_perform(void *unused) {}
static void tr_run_loop(void) {
    @autoreleasepool {
        CFRunLoopSourceContext ctx = {0};
        ctx.perform = tr_source_perform;
        CFRunLoopSourceRef source = CFRunLoopSourceCreate(NULL, 0, &ctx);
        CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopDefaultMode);
        CFRunLoopRun();
        CFRunLoopRemoveSource(CFRunLoopGetMain(), source, kCFRunLoopDefaultMode);
        CFRelease(source);
    }
}
static void tr_stop_loop(void) {
    CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{ CFRunLoopStop(CFRunLoopGetMain()); });
    CFRunLoopWakeUp(CFRunLoopGetMain());
}
static tr_app tr_frontmost(void) {
    __block tr_app app = {0};
    dispatch_sync(dispatch_get_main_queue(), ^{ app = tr_frontmost_on_main(); });
    return app;
}
static void tr_free(tr_app a) { free(a.bundle); free(a.name); free(a.path); }
typedef struct { void *bytes; int size; } tr_icon;
static tr_icon tr_application_icon(const char *path) {
    __block tr_icon out = {0};
    dispatch_sync(dispatch_get_main_queue(), ^{
        @autoreleasepool {
            NSString *bundle = [NSString stringWithUTF8String:path];
            if (!bundle) return;
            NSImage *icon = [[NSWorkspace sharedWorkspace] iconForFile:bundle];
            NSSize size = icon.size;
            if (!isfinite(size.width) || !isfinite(size.height) || size.width <= 0 || size.height <= 0) return;
            double scale = fmin(1.0, 256.0 / fmax(size.width, size.height));
            NSInteger width = MAX(1, lround(size.width * scale));
            NSInteger height = MAX(1, lround(size.height * scale));
            NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
                pixelsWide:width pixelsHigh:height bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
                isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
            if (!bitmap) return;
            NSGraphicsContext *graphics = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
            if (graphics) {
                [NSGraphicsContext saveGraphicsState];
                [NSGraphicsContext setCurrentContext:graphics];
                graphics.imageInterpolation = NSImageInterpolationHigh;
                [icon drawInRect:NSMakeRect(0, 0, width, height) fromRect:NSZeroRect
                    operation:NSCompositingOperationCopy fraction:1.0];
                [NSGraphicsContext restoreGraphicsState];
                NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                if (png.length > 0 && png.length <= (1 << 20)) {
                    out.bytes = malloc(png.length);
                    if (out.bytes) {
                        memcpy(out.bytes, png.bytes, png.length);
                        out.size = (int)png.length;
                    }
                }
            }
            [bitmap release];
        }
    });
    return out;
}
static double tr_idle(void) {
    @autoreleasepool {
        CFDictionaryRef raw = CGSessionCopyCurrentDictionary();
        if (!raw) return -1;
        NSDictionary *session = (NSDictionary *)raw;
        NSNumber *uid = session[(NSString *)kCGSessionUserIDKey];
        BOOL active = uid && uid.unsignedIntValue == geteuid() &&
            [session[(NSString *)kCGSessionOnConsoleKey] boolValue] &&
            [session[(NSString *)kCGSessionLoginDoneKey] boolValue] &&
            ![session[@"CGSSessionScreenIsLocked"] boolValue];
        CFRelease(raw);
        if (!active) return -1;
        return CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType);
    }
}
*/
import "C"
import (
	"context"
	"errors"
	"math"
	"os"
	"runtime"
	"time"
	"unsafe"

	"opendesk/internal/timereview"
)

func init() {
	if len(os.Args) > 1 && os.Args[1] == "serve" {
		runtime.LockOSThread()
	}
}

func runOwner(ctx context.Context, cfg config) error {
	done := make(chan error, 1)
	go func() { done <- serve(ctx, cfg); C.tr_stop_loop() }()
	C.tr_run_loop()
	return <-done
}

const samplePeriod = time.Second

type sampleSource struct{}

func newSampleSource(string) (*sampleSource, error)     { return &sampleSource{}, nil }
func (*sampleSource) now() time.Time                    { return time.Now() }
func (*sampleSource) firstReport() time.Time            { return time.Now().Add(time.Minute) }
func (*sampleSource) advance() (bool, error)            { return true, nil }
func (*sampleSource) complete() error                   { return nil }
func (*sampleSource) iconLoader() timereview.IconLoader { return applicationIcon }

func applicationIcon(ctx context.Context, app timereview.Observation) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	path := C.CString(app.Path)
	defer C.free(unsafe.Pointer(path))
	icon := C.tr_application_icon(path)
	defer C.free(icon.bytes)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if icon.bytes == nil {
		return nil, errors.New("macOS application icon unavailable")
	}
	return C.GoBytes(icon.bytes, icon.size), nil
}

func (*sampleSource) reportIdle() (time.Duration, bool) {
	s := float64(C.tr_idle())
	if math.IsNaN(s) || math.IsInf(s, 0) || s < 0 || s >= float64(math.MaxInt64)/float64(time.Second) {
		return 0, false
	}
	return time.Duration(s * float64(time.Second)), true
}
func (s *sampleSource) observe() timereview.Observation {
	idle, ok := s.reportIdle()
	obs := timereview.Observation{Idle: idle}
	if !ok || idle >= 30*time.Second {
		return obs
	}
	app := C.tr_frontmost()
	defer C.tr_free(app)
	obs.AppID = C.GoString(app.bundle)
	obs.Name = C.GoString(app.name)
	obs.Path = C.GoString(app.path)
	obs.PID = uint32(app.pid)
	obs.Trusted = app.pid > 0 && obs.AppID != "" && obs.Name != ""
	return obs
}
