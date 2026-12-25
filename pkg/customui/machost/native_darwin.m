//go:build darwin && cgo

#import <Cocoa/Cocoa.h>
#import <CoreGraphics/CoreGraphics.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>
#import <unistd.h>
#import <fcntl.h>
#import <math.h>
#import <stdlib.h>
#import <string.h>
#import "native_darwin.h"
#import "floating_toolbar_darwin.h"
#import "notification_darwin.h"

static NSString *const CDProtocolVersion = @"1.16.0";
static NSMutableDictionary<NSString *, id> *CDWindows;
static NSMutableDictionary<NSString *, NSDictionary *> *CDClosedNotifications;
static void CDReflowBottomNotifications(NSString *session);
static BOOL CDSyncDockPresentation(void);
static uint64_t CDPresentationSequence;

// Only the managed parent uses this negotiated internal protocol. Its reader
// thread can revoke a queued main-thread Show without entering AppKit or waiting
// behind that Show. The lock defines the revoke-vs-native-commit boundary.
static void CDRejectManagedShow(NSDictionary *request, NSString *message);
static NSLock *CDShowIntentLock;
static NSMutableDictionary<NSArray<NSString *> *, NSMutableDictionary *> *CDShowIntents;
static void CDInitializeShowIntents(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        CDShowIntentLock = [NSLock new];
        CDShowIntents = [NSMutableDictionary dictionary];
    });
}
static NSDictionary *CDRequestShowIntent(NSDictionary *request) {
    id payload = request[@"payload"];
    if (![payload isKindOfClass:NSDictionary.class]) return nil;
    id intent = payload[@"showIntent"];
    if (![intent isKindOfClass:NSDictionary.class] ||
        ![intent[@"scope"] isKindOfClass:NSString.class] || ![intent[@"scope"] length] ||
        ![intent[@"generation"] isKindOfClass:NSNumber.class] ||
        ![request[@"sessionId"] isKindOfClass:NSString.class] ||
        ![request[@"windowId"] isKindOfClass:NSString.class]) return nil;
    return intent;
}
static NSMutableDictionary *CDShowIntentRecord(NSDictionary *request, NSDictionary *intent) {
    NSArray *key = @[request[@"sessionId"], request[@"windowId"], intent[@"scope"]];
    NSMutableDictionary *record = CDShowIntents[key];
    if (!record) {
        record = [@{@"generation": @0, @"committed": @NO} mutableCopy];
        CDShowIntents[key] = record;
    }
    return record;
}

// Begin/End hold the same gate across all native presentation effects. Revocation
// runs on ingress; it either raises the floor first or observes a completed commit.
static void CDTraceShowIntent(NSString *phase, NSDictionary *intent) {
    static uint64_t sequence;
    uint64_t next = __atomic_add_fetch(&sequence, 1, __ATOMIC_RELAXED);
    fprintf(stderr, "[PROMPT_SHOW_INTENT] phase=%s scope=%s generation=%llu sequence=%llu monotonicMs=%.3f\n",
        phase.UTF8String, [intent[@"scope"] UTF8String], [intent[@"generation"] unsignedLongLongValue],
        (unsigned long long)next, NSProcessInfo.processInfo.systemUptime * 1000.0);
}
// Opt-in, one-shot diagnostic pause in the final host. Only scheduling changes:
// real ingress, revocation, commit validation and responses remain untouched.
// <base>.arm is consumed; <base>.waiting signals queued; <base>.release resumes.
static void CDPauseManagedShowForDiagnostics(NSDictionary *intent) {
    const char *base = getenv("OPENDESK_UI_DEBUG_MANAGED_SHOW_GATE");
    if (!base || base[0] != '/') return;
    NSString *path = [NSString stringWithUTF8String:base];
    if (unlink([[path stringByAppendingString:@".arm"] fileSystemRepresentation]) != 0) return;
    NSString *waiting = [path stringByAppendingString:@".waiting"];
    NSString *release = [path stringByAppendingString:@".release"];
    int fd = open(waiting.fileSystemRepresentation, O_CREAT | O_WRONLY | O_TRUNC, 0600);
    if (fd >= 0) close(fd);
    CDTraceShowIntent(@"diagnostic-before-commit-wait", intent);
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 8.0;
    while (access(release.fileSystemRepresentation, F_OK) != 0 && NSProcessInfo.processInfo.systemUptime < deadline) usleep(10000);
    unlink(release.fileSystemRepresentation);
    unlink(waiting.fileSystemRepresentation);
    CDTraceShowIntent(@"diagnostic-before-commit-resume", intent);
}
static BOOL CDBeginShowIntent(NSDictionary *request, NSDictionary *intent) {
    CDInitializeShowIntents();
    [CDShowIntentLock lock];
    if ([intent[@"generation"] unsignedLongLongValue] < [CDShowIntentRecord(request, intent)[@"generation"] unsignedLongLongValue]) {
        CDTraceShowIntent(@"revoked-before-commit", intent);
        [CDShowIntentLock unlock];
        return NO;
    }
    return YES;
}
static void CDEndShowIntent(NSDictionary *request, NSDictionary *intent, BOOL committed) {
    if (committed) {
        CDShowIntentRecord(request, intent)[@"committed"] = @YES;
        CDTraceShowIntent(@"committed", intent);
    }
    [CDShowIntentLock unlock];
}

// Internal C bridge also permits gate tests without starting AppKit or windows.
int OpenDeskUIBeginShowIntent(const char *json) {
    @autoreleasepool {
        NSDictionary *request = [NSJSONSerialization JSONObjectWithData:[[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        NSDictionary *intent = [request isKindOfClass:NSDictionary.class] ? CDRequestShowIntent(request) : nil;
        if (intent) CDPauseManagedShowForDiagnostics(intent);
        if (!intent) return NO;
        if (CDBeginShowIntent(request, intent)) return YES;
        CDRejectManagedShow(request, @"managed Show revoked before native commit");
        return NO;
    }
}
void OpenDeskUIEndShowIntent(const char *json, int committed) {
    @autoreleasepool {
        NSDictionary *request = [NSJSONSerialization JSONObjectWithData:[[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        CDEndShowIntent(request, CDRequestShowIntent(request), committed != 0);
    }
}

static BOOL CDDragDebugEnabled(void) {
	const char *value = getenv("OPENDESK_UI_DEBUG_DRAG");
	return value != NULL && value[0] != '\0' && value[0] != '0';
}

static void CDDragDebug(NSString *message) {
	if (!CDDragDebugEnabled() || !message.length) return;
	fprintf(stderr, "opendesk-ui-host drag: %s\n", message.UTF8String);
	fflush(stderr);
}

static void CDEmit(NSDictionary *object) {
    if (![NSJSONSerialization isValidJSONObject:object]) {
        return;
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    OpenDeskUIEmitJSON((char *)json.UTF8String);
}

static void CDEmitHello(void) {
    CDEmit(@{@"version": CDProtocolVersion, @"kind": @"hello", @"capabilities": @{@"revocableShow": @YES}});
}

static void CDRespond(NSString *requestID, id result) {
    CDEmit(@{
        @"version": CDProtocolVersion,
        @"kind": @"response",
        @"requestId": requestID ?: @"",
        @"ok": @YES,
        @"result": result ?: NSNull.null,
    });
}

static void CDFail(NSString *requestID, NSString *code, NSString *operation,
                   NSString *windowID, NSString *targetID, NSString *message) {
    NSMutableDictionary *error = [@{
        @"code": code ?: @"UI_DRIVER_FAILURE",
        @"message": message ?: @"native UI host failure",
    } mutableCopy];
    if (operation.length) error[@"operation"] = operation;
    if (windowID.length) error[@"windowId"] = windowID;
    if (targetID.length) error[@"targetId"] = targetID;
    CDEmit(@{
        @"version": CDProtocolVersion,
        @"kind": @"response",
        @"requestId": requestID ?: @"",
        @"ok": @NO,
        @"error": error,
    });
}

static void CDRejectManagedShow(NSDictionary *request, NSString *message) {
    CDFail(request[@"requestId"], @"UI_CANCELED", @"show", request[@"windowId"], nil, message);
}

static NSString *CDWindowKey(NSString *sessionID, NSString *windowID) {
    return [NSString stringWithFormat:@"%@/%@", sessionID ?: @"", windowID ?: @""];
}

static NSString *CDJSONString(id object) {
	NSError *error = nil;
	NSData *data = [NSJSONSerialization dataWithJSONObject:object ?: NSNull.null options:NSJSONWritingFragmentsAllowed error:&error];
	if (!data || error) return @"null";
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static NSString *CDTimestamp(void) {
    static NSISO8601DateFormatter *formatter;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        formatter = [NSISO8601DateFormatter new];
        formatter.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
    });
    return [formatter stringFromDate:NSDate.date];
}

// Measurement is intentionally a nonactivating, full-screen panel so it does
// not replace the application being measured in the user's window cycle. A
// local WKWebView listener alone therefore cannot see keys while that
// application remains active. Keep the small, explicit Measurement key
// vocabulary in the native host and relay it only while its panel is visible.
static NSString *CDMeasurementKeyForEvent(NSEvent *event) {
	switch (event.keyCode) {
		case 18: return @"1";
		case 19: return @"2";
		case 20: return @"3";
		case 21: return @"4";
		case 34: return @"i";
		case 8: return @"c";
		case 15: return @"r";
		case 53: return @"Escape";
		case 48: return @"Tab";
		case 58:
		case 61: return @"Alt";
		default: return nil;
	}
}

static BOOL CDIsMeasurementKey(NSString *key, NSEventModifierFlags modifiers) {
	if (!key.length) return NO;
	if ([key isEqualToString:@"c"]) {
		return (modifiers & (NSEventModifierFlagCommand | NSEventModifierFlagControl)) != 0;
	}
	return YES;
}

static NSScreen *CDPrimaryScreen(void) {
	CGDirectDisplayID primaryDisplay = CGMainDisplayID();
	for (NSScreen *screen in NSScreen.screens) {
		NSNumber *screenNumber = screen.deviceDescription[@"NSScreenNumber"];
		if ([screenNumber isKindOfClass:NSNumber.class] && screenNumber.unsignedIntValue == primaryDisplay) return screen;
	}
	return NSScreen.screens.firstObject ?: NSScreen.mainScreen;
}

static NSRect CDNativeRect(NSDictionary *bounds) {
	// CoreGraphics desktop APIs use a global top-left coordinate system whose
	// origin is the primary display. AppKit uses global bottom-left coordinates.
	// Never subtract the current screen origin: doing so would turn a window on a
	// secondary display into a false primary-display identity.
	NSScreen *screen = CDPrimaryScreen();
    NSRect frame = screen ? screen.frame : NSMakeRect(0, 0, 1440, 900);
    CGFloat x = [bounds[@"x"] doubleValue];
    CGFloat y = [bounds[@"y"] doubleValue];
    CGFloat width = MAX(1, [bounds[@"width"] doubleValue]);
    CGFloat height = MAX(1, [bounds[@"height"] doubleValue]);
	return NSMakeRect(x, NSMaxY(frame) - y - height, width, height);
}

static NSScreen *CDActiveDialogScreen(void) {
	NSPoint pointer = [NSEvent mouseLocation];
	for (NSScreen *screen in NSScreen.screens) {
		if (NSMouseInRect(pointer, screen.frame, NO)) return screen;
	}
	return CDPrimaryScreen();
}

static NSScreen *CDPlacementScreen(NSWindow *window, NSDictionary *placement) {
	NSString *display = [placement[@"display"] isKindOfClass:NSString.class] ? placement[@"display"] : @"active";
	if ([display isEqualToString:@"primary"]) {
		return CDPrimaryScreen();
	}
	if ([display isEqualToString:@"current"]) {
		return window.screen ?: CDActiveDialogScreen();
	}
	return CDActiveDialogScreen();
}

static BOOL CDResolvePlacementRect(NSWindow *window, NSDictionary *placement, NSRect *resolved, NSString **message) {
	if (![placement isKindOfClass:NSDictionary.class]) {
		if (message) *message = @"window placement is required";
		return NO;
	}
	NSString *horizontal = [placement[@"horizontal"] isKindOfClass:NSString.class] ? placement[@"horizontal"] : @"";
	NSString *vertical = [placement[@"vertical"] isKindOfClass:NSString.class] ? placement[@"vertical"] : @"";
	NSString *display = [placement[@"display"] isKindOfClass:NSString.class] ? placement[@"display"] : @"active";
	double margin = [placement[@"margin"] doubleValue];
	if (!([horizontal isEqualToString:@"left"] || [horizontal isEqualToString:@"center"] || [horizontal isEqualToString:@"right"]) ||
		!([vertical isEqualToString:@"top"] || [vertical isEqualToString:@"center"] || [vertical isEqualToString:@"bottom"]) ||
		!([display isEqualToString:@"active"] || [display isEqualToString:@"current"] || [display isEqualToString:@"primary"]) ||
		!isfinite(margin) || margin < 0) {
		if (message) *message = @"window placement contains an unsupported axis, display, or margin";
		return NO;
	}
	NSScreen *screen = CDPlacementScreen(window, placement);
	NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
	NSSize size = window.frame.size;
	BOOL horizontalFits = [horizontal isEqualToString:@"center"] ? size.width <= NSWidth(visible) : size.width + margin <= NSWidth(visible);
	BOOL verticalFits = [vertical isEqualToString:@"center"] ? size.height <= NSHeight(visible) : size.height + margin <= NSHeight(visible);
	if (!horizontalFits || !verticalFits) {
		if (message) *message = @"window and placement margin do not fit the selected display work area";
		return NO;
	}
	CGFloat x = NSMidX(visible) - size.width / 2.0;
	if ([horizontal isEqualToString:@"left"]) x = NSMinX(visible) + margin;
	if ([horizontal isEqualToString:@"right"]) x = NSMaxX(visible) - margin - size.width;
	CGFloat y = NSMidY(visible) - size.height / 2.0;
	if ([vertical isEqualToString:@"top"]) y = NSMaxY(visible) - margin - size.height;
	if ([vertical isEqualToString:@"bottom"]) y = NSMinY(visible) + margin;
	if (resolved) *resolved = NSMakeRect(x, y, size.width, size.height);
	return YES;
}

static BOOL CDResolveRelativeRect(NSWindow *window, NSDictionary *payload, NSRect *resolved, NSString **message) {
	NSDictionary *anchor = [payload[@"anchor"] isKindOfClass:NSDictionary.class] ? payload[@"anchor"] : nil;
	NSArray *sides = [payload[@"preferredSides"] isKindOfClass:NSArray.class] ? payload[@"preferredSides"] : nil;
	NSString *align = [payload[@"align"] isKindOfClass:NSString.class] ? payload[@"align"] : @"center";
	id rawGap = payload[@"gap"];
	double gap = rawGap ? [rawGap doubleValue] : 0;
	for (NSString *key in @[@"x", @"y", @"width", @"height"]) {
		id value = anchor[key];
		if (![value isKindOfClass:NSNumber.class] || !isfinite([value doubleValue])) {
			if (message) *message = @"relative anchor must contain finite bounds";
			return NO;
		}
	}
	if (!anchor || [anchor[@"width"] doubleValue] <= 0 || [anchor[@"height"] doubleValue] <= 0 || !sides.count || sides.count > 4 ||
		!([align isEqual:@"start"] || [align isEqual:@"center"] || [align isEqual:@"end"]) || !isfinite(gap) || gap < 0) {
		if (message) *message = @"relative placement is invalid";
		return NO;
	}
	NSMutableSet *seen = [NSMutableSet set];
	for (id side in sides) {
		if (![side isKindOfClass:NSString.class] || !([side isEqual:@"above"] || [side isEqual:@"below"] || [side isEqual:@"left"] || [side isEqual:@"right"]) || [seen containsObject:side]) {
			if (message) *message = @"relative preferredSides is invalid";
			return NO;
		}
		[seen addObject:side];
	}
	NSRect target = CDNativeRect(anchor);
	NSPoint center = NSMakePoint(NSMidX(target), NSMidY(target));
	NSScreen *screen = nil;
	for (NSScreen *candidate in NSScreen.screens) if (NSPointInRect(center, candidate.frame)) { screen = candidate; break; }
	if (!screen) screen = window.screen ?: CDPrimaryScreen();
	NSRect work = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
	NSSize size = window.frame.size;
	if (size.width > NSWidth(work) || size.height > NSHeight(work)) {
		if (message) *message = @"window must fit the anchor display work area";
		return NO;
	}
	NSRect (^place)(NSString *) = ^NSRect(NSString *side) {
		NSRect frame = NSMakeRect(0, 0, size.width, size.height);
		if ([side isEqual:@"above"] || [side isEqual:@"below"]) {
			frame.origin.x = [align isEqual:@"start"] ? NSMinX(target) : [align isEqual:@"end"] ? NSMaxX(target) - size.width : NSMidX(target) - size.width / 2.0;
			frame.origin.y = [side isEqual:@"above"] ? NSMaxY(target) + gap : NSMinY(target) - size.height - gap;
		} else {
			frame.origin.y = [align isEqual:@"start"] ? NSMaxY(target) - size.height : [align isEqual:@"end"] ? NSMinY(target) : NSMidY(target) - size.height / 2.0;
			frame.origin.x = [side isEqual:@"left"] ? NSMinX(target) - size.width - gap : NSMaxX(target) + gap;
		}
		return frame;
	};
	NSRect frame = place(sides.firstObject);
	for (NSString *side in sides) {
		frame = place(side);
		if (NSContainsRect(work, frame)) { if (resolved) *resolved = frame; return YES; }
	}
	frame.origin.x = MAX(NSMinX(work), MIN(NSMinX(frame), NSMaxX(work) - size.width));
	frame.origin.y = MAX(NSMinY(work), MIN(NSMinY(frame), NSMaxY(work) - size.height));
	if (resolved) *resolved = frame;
	return YES;
}

static NSRect CDCenteredDialogRect(NSRect requested) {
	NSScreen *screen = CDActiveDialogScreen();
	NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
	CGFloat width = MIN(MAX(1, requested.size.width), NSWidth(visible));
	CGFloat height = MIN(MAX(1, requested.size.height), NSHeight(visible));
	return NSMakeRect(NSMidX(visible) - width / 2.0, NSMidY(visible) - height / 2.0, width, height);
}

static NSDictionary *CDBoundsFromNativeRect(NSRect rect) {
	NSScreen *screen = CDPrimaryScreen();
    NSRect frame = screen ? screen.frame : NSMakeRect(0, 0, 1440, 900);
    return @{
		@"x": @(NSMinX(rect)),
        @"y": @(NSMaxY(frame) - NSMaxY(rect)),
        @"width": @(NSWidth(rect)),
        @"height": @(NSHeight(rect)),
    };
}

static NSDictionary *CDWindowServerSnapshot(CGWindowID windowID) {
	CFArrayRef descriptions = CGWindowListCopyWindowInfo(kCGWindowListOptionIncludingWindow, windowID);
	if (!descriptions) return @{};
	NSDictionary *result = @{};
	CFIndex count = CFArrayGetCount(descriptions);
	for (CFIndex index = 0; index < count; index++) {
		CFDictionaryRef description = (CFDictionaryRef)CFArrayGetValueAtIndex(descriptions, index);
		CFNumberRef numberValue = (CFNumberRef)CFDictionaryGetValue(description, kCGWindowNumber);
		int64_t number = 0;
		if (!numberValue || !CFNumberGetValue(numberValue, kCFNumberSInt64Type, &number) || number != windowID) continue;
		CFNumberRef layerValue = (CFNumberRef)CFDictionaryGetValue(description, kCGWindowLayer);
		CFNumberRef ownerValue = (CFNumberRef)CFDictionaryGetValue(description, kCGWindowOwnerPID);
		CFNumberRef alphaValue = (CFNumberRef)CFDictionaryGetValue(description, kCGWindowAlpha);
		CFBooleanRef onScreenValue = (CFBooleanRef)CFDictionaryGetValue(description, kCGWindowIsOnscreen);
		int layer = 0;
		int ownerPID = 0;
		double alpha = 0;
		if (layerValue) CFNumberGetValue(layerValue, kCFNumberIntType, &layer);
		if (ownerValue) CFNumberGetValue(ownerValue, kCFNumberIntType, &ownerPID);
		if (alphaValue) CFNumberGetValue(alphaValue, kCFNumberDoubleType, &alpha);
		if (ownerPID != getpid()) continue;
		CFDictionaryRef boundsValue = (CFDictionaryRef)CFDictionaryGetValue(description, kCGWindowBounds);
		CGRect bounds = CGRectZero;
		NSDictionary *boundsDictionary = @{};
		if (boundsValue && CGRectMakeWithDictionaryRepresentation(boundsValue, &bounds)) {
			boundsDictionary = @{@"x": @(bounds.origin.x), @"y": @(bounds.origin.y), @"width": @(bounds.size.width), @"height": @(bounds.size.height)};
		}
		result = @{
			@"onScreen": @((BOOL)(onScreenValue && CFBooleanGetValue(onScreenValue))),
			@"layer": @(layer), @"ownerPid": @(ownerPID), @"alpha": @(alpha), @"bounds": boundsDictionary,
		};
		break;
	}
	CFRelease(descriptions);
	return result;
}

static NSDictionary *CDWindowServerEvidence(NSWindow *window) {
	return CDWindowServerSnapshot((CGWindowID)window.windowNumber);
}

static BOOL CDWindowServerConfirmsOffscreen(CGWindowID windowID) {
	if (windowID == kCGNullWindowID) return NO;
	CFArrayRef onScreen = CGWindowListCreate(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
	if (!onScreen) return NO;
	// CGWindowListCreate stores window IDs as pointer-sized integers.
	BOOL found = CFArrayContainsValue(onScreen, CFRangeMake(0, CFArrayGetCount(onScreen)),
		(const void *)(uintptr_t)windowID);
	CFRelease(onScreen);
	return !found;
}

static NSDictionary *CDBoundsForWindow(NSWindow *window) {
	NSDictionary *bounds = CDWindowServerEvidence(window)[@"bounds"];
	return bounds.count ? bounds : CDBoundsFromNativeRect(window.frame);
}

static NSString *CDBridgeSource(NSArray *controls, NSString *css, BOOL draggable, NSString *measurementTarget, BOOL keyEvents) {
    NSMutableArray *ids = [NSMutableArray arrayWithCapacity:controls.count];
    NSMutableDictionary *types = [NSMutableDictionary dictionaryWithCapacity:controls.count];
    for (NSDictionary *control in controls) {
        NSString *identifier = control[@"id"];
        if (identifier.length) {
            [ids addObject:identifier];
            types[identifier] = control[@"type"] ?: @"unknown";
        }
    }
    NSDictionary *configuration = @{
        @"ids": ids,
        @"types": types,
        @"css": css ?: @"",
		@"draggable": @(draggable),
		@"measurementTarget": measurementTarget ?: @"",
		@"keyEvents": @(keyEvents),
    };
    return [NSString stringWithFormat:
        @"(() => {\n"
         "'use strict';\n"
         "const config = %@;\n"
         "const allowed = new Set(config.ids);\n"
         "const send = (message) => window.webkit.messageHandlers.opendesk.postMessage(message);\n"
         "if (config.css) { const style = document.createElement('style'); style.textContent = config.css; (document.head || document.documentElement).appendChild(style); }\n"
         "const element = (id) => { if (!allowed.has(id)) throw new Error('unknown custom UI control: ' + id); return document.getElementById(id); };\n"
         "const typeFor = (id) => config.types[id] || 'unknown';\n"
         "const dragRects = () => Array.from(document.querySelectorAll('[data-clawdesk-drag],[data-opendesk-drag]')).map(el => { const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; }).filter(r => r.width>0 && r.height>0);\n"
	         "const state = (id) => { const el = element(id); const r = el.getBoundingClientRect(); return {id, type:typeFor(id), inputType:el.tagName === 'INPUT' ? String(el.type || '').toLowerCase() : '', text:el.textContent || '', icon:el.dataset.icon || '', source:el.tagName === 'IMG' ? (el.getAttribute('src') || '') : '', value:('value' in el ? el.value : null), checked:('checked' in el ? !!el.checked : null), active:el.getAttribute('aria-pressed') === 'true', disabled:!!el.disabled, readOnly:!!el.readOnly, accessibilityName:el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || '', busy:el.getAttribute('aria-busy') === 'true', error:el.dataset.error || '', visible:!!(el.offsetWidth || el.offsetHeight || el.getClientRects().length), classes:Array.from(el.classList), imageComplete:el.tagName === 'IMG' ? !!el.complete : null, imageNaturalWidth:el.tagName === 'IMG' ? Number(el.naturalWidth || 0) : null, imageNaturalHeight:el.tagName === 'IMG' ? Number(el.naturalHeight || 0) : null, localBounds:{x:r.x,y:r.y,width:r.width,height:r.height}, screenBounds:{x:window.screenX+r.x,y:window.screenY+r.y,width:r.width,height:r.height}}; };\n"
	         "const toolbarState = (id) => { const value=state(id); const el=element(id); if (el.dataset.opendeskIconOnly === 'true') { value.accessibilityName=el.getAttribute('aria-label') || ''; value.iconPresentation={systemSymbol:el.dataset.iconSymbol || '',scale:Number(el.dataset.iconScale || 1),offsetX:Number(el.dataset.iconOffsetX || 0),offsetY:Number(el.dataset.iconOffsetY || 0)}; } return value; };\n"
	         "const states = () => config.ids.map(toolbarState);\n"
	         "const px = value => { const number=Number.parseFloat(value); return Number.isFinite(number) ? number : 0; };\n"
	         "const dialogLayout = () => { const root=document.getElementById('dialogRoot'); if (!root || !root.classList.contains('dialog')) return null; const icon=document.getElementById('dialogIcon'); const message=document.getElementById('dialogMessage'); const input=document.querySelector('.dialog-input'); const actions=document.getElementById('dialogButtons'); if (!icon || !message || !actions) return null; const rs=getComputedStyle(root); const is=getComputedStyle(icon); const ms=getComputedStyle(message); const messageHeight=Math.ceil(Math.max(message.scrollHeight,message.getBoundingClientRect().height)); const iconHeight=px(is.marginTop)+icon.getBoundingClientRect().height+px(is.marginBottom); const inputHeight=input ? px(getComputedStyle(input).marginTop)+input.getBoundingClientRect().height+px(getComputedStyle(input).marginBottom) : 0; const actionStyle=getComputedStyle(actions); const actionHeight=actions.getBoundingClientRect().height+px(actionStyle.marginBottom); const rightHeight=px(ms.marginTop)+messageHeight+px(ms.marginBottom)+inputHeight+actionHeight; return {contentHeight:Math.ceil(px(rs.paddingTop)+Math.max(iconHeight,rightHeight)+px(rs.paddingBottom)),messageHeight,inputHeight,actionHeight}; };\n"
	         "const update = (id, patch) => { const el = element(id); if (Object.prototype.hasOwnProperty.call(patch,'text')) { const text=String(patch.text ?? ''); el.textContent=text; if (el.tagName === 'BUTTON') { el.title=text; el.setAttribute('aria-label',text); } } if (Object.prototype.hasOwnProperty.call(patch,'icon')) el.dataset.icon=String(patch.icon ?? ''); if (Object.prototype.hasOwnProperty.call(patch,'value')) el.value = patch.value ?? ''; if (Object.prototype.hasOwnProperty.call(patch,'checked')) el.checked = !!patch.checked; if (Object.prototype.hasOwnProperty.call(patch,'active')) el.setAttribute('aria-pressed',patch.active ? 'true' : 'false'); if (Object.prototype.hasOwnProperty.call(patch,'disabled')) el.disabled = !!patch.disabled; if (Object.prototype.hasOwnProperty.call(patch,'busy')) { el.dataset.busy=patch.busy ? 'true' : 'false'; el.setAttribute('aria-busy',patch.busy ? 'true' : 'false'); } if (Object.prototype.hasOwnProperty.call(patch,'error')) { const message=String(patch.error ?? ''); el.dataset.error=message; el.setAttribute('aria-invalid',message ? 'true' : 'false'); } if (Object.prototype.hasOwnProperty.call(patch,'visible')) el.hidden = !patch.visible; if (Array.isArray(patch.classes)) el.className = patch.classes.join(' '); if (Object.prototype.hasOwnProperty.call(patch,'source')) { if (el.tagName !== 'IMG') throw new Error('source is supported only for img controls'); el.src = patch.source || ''; if (measurementOverlay) measurementOverlay.clear(); } if (Array.isArray(patch.options)) { if (el.tagName !== 'SELECT') throw new Error('options are supported only for select controls'); el.replaceChildren(...patch.options.map(o => { const option=document.createElement('option'); option.value=String(o.value); option.textContent=String(o.label); return option; })); } return state(id); };\n"
	         "const toolbarUpdate = (id, patch) => { update(id, patch); const el=element(id); if (el.dataset.opendeskIconOnly === 'true') { if (Object.prototype.hasOwnProperty.call(patch,'text')) el.textContent=''; const p=patch.iconPresentation; if (p && typeof p.systemSymbol === 'string') { el.dataset.iconSymbol=p.systemSymbol; el.dataset.iconScale=String(p.scale); el.dataset.iconOffsetX=String(p.offsetX); el.dataset.iconOffsetY=String(p.offsetY); } } return toolbarState(id); };\n"
	         "const targetFor = (event) => { const el = event.target && event.target.closest ? event.target.closest('[id]') : null; return el && allowed.has(el.id) ? el : null; };\n"
	         "document.addEventListener('click', event => { const el=targetFor(event); if (el && !el.disabled && el.dataset.busy !== 'true') send({type:'click',targetId:el.id,value:('value' in el ? el.value : null),checked:('checked' in el ? !!el.checked : null),bounds:state(el.id).screenBounds}); });\n"
	         "document.addEventListener('input', event => { const el=targetFor(event); if (el && !el.hasAttribute('data-opendesk-dialog-private-input')) send({type:'input',targetId:el.id,value:('value' in el ? el.value : null),checked:('checked' in el ? !!el.checked : null)}); });\n"
	         "document.addEventListener('change', event => { const el=targetFor(event); if (el && !el.hasAttribute('data-opendesk-dialog-private-input')) send({type:'change',targetId:el.id,value:('value' in el ? el.value : null),checked:('checked' in el ? !!el.checked : null)}); });\n"
	         "document.addEventListener('keydown', event => { if (!config.keyEvents || event.isComposing || event.defaultPrevented) return; send({type:'key',fields:{key:String(event.key || ''),code:String(event.code || ''),repeat:!!event.repeat,shift:!!event.shiftKey,alt:!!event.altKey,ctrl:!!event.ctrlKey,meta:!!event.metaKey}}); });\n"
	         "const measurementPoint = (event, el) => { const r=el.getBoundingClientRect(); const nw=el.naturalWidth||r.width, nh=el.naturalHeight||r.height; const s=Math.min(r.width/nw,r.height/nh); const w=nw*s,h=nh*s,left=r.left+(r.width-w)/2,top=r.top+(r.height-h)/2; return {u:(event.clientX-left)/w,v:(event.clientY-top)/h,left,top,width:w,height:h}; };\n"
	         "const measurementOverlay = (() => { if (!config.measurementTarget) return null; const el=document.getElementById(config.measurementTarget); if (!el) return null; el.style.touchAction='none'; el.style.userSelect='none'; const micro=document.getElementById('measurementMicro'); const placeMicro=event=>{if(!micro)return;const inset=8,gap=16,r=micro.getBoundingClientRect();let left=event.clientX+gap,top=event.clientY+gap;if(left+r.width>window.innerWidth-inset)left=event.clientX-r.width-gap;if(top+r.height>window.innerHeight-inset)top=event.clientY-r.height-gap;micro.style.left=Math.max(inset,left)+'px';micro.style.top=Math.max(inset,top)+'px';micro.style.right='auto';micro.style.bottom='auto';}; const box=document.createElement('div'); box.style.cssText='position:fixed;pointer-events:none;border:1px solid #34a8ff;background:rgba(52,168,255,.15);z-index:2147483646;display:none'; document.body.append(box); let start=null; const paint=(event,p) => { placeMicro(event); const x=p.left+Math.max(0,Math.min(1,p.u))*p.width,y=p.top+Math.max(0,Math.min(1,p.v))*p.height; if(start){const sx=start.left+Math.max(0,Math.min(1,start.u))*start.width,sy=start.top+Math.max(0,Math.min(1,start.v))*start.height;box.style.display='block';box.style.left=Math.min(sx,x)+'px';box.style.top=Math.min(sy,y)+'px';box.style.width=Math.abs(x-sx)+'px';box.style.height=Math.abs(y-sy)+'px';} }; const emit=(phase,event) => { const p=measurementPoint(event,el); if(p.u<0||p.v<0||p.u>1||p.v>1)return; if(phase==='pointerdown')start=p; paint(event,p); send({type:'measurement.'+phase,targetId:el.id,fields:{u:p.u,v:p.v,button:event.button,shift:event.shiftKey,alt:event.altKey,ctrl:event.ctrlKey,meta:event.metaKey}}); if(phase==='pointerup')start=null; }; el.addEventListener('pointerdown',event=>{if(event.button!==0)return;event.preventDefault();el.setPointerCapture(event.pointerId);emit('pointerdown',event);}); el.addEventListener('pointermove',event=>{if(event.buttons===1)event.preventDefault();emit('pointermove',event);}); el.addEventListener('pointerup',event=>{if(event.button!==0)return;event.preventDefault();emit('pointerup',event);}); return {clear:()=>{box.style.display='none';start=null;}}; })();\n"
	         "const measurementToolbar=(()=>{if(!config.measurementTarget)return null;const toolbar=document.querySelector('[data-opendesk-measurement-toolbar]'),handle=toolbar&&toolbar.querySelector('[data-opendesk-measurement-toolbar-drag]');if(!toolbar||!handle)return null;const inset=12;let drag=null;const syncMenu=()=>{const panel=toolbar.querySelector('#copyMenuPanel');if(!panel)return;const r=toolbar.getBoundingClientRect();toolbar.dataset.opendeskToolbarMenuPlacement=r.top+r.height+180>window.innerHeight?'above':'below';};const place=(left,top)=>{const r=toolbar.getBoundingClientRect(),maxLeft=Math.max(inset,window.innerWidth-r.width-inset),maxTop=Math.max(inset,window.innerHeight-r.height-inset);toolbar.style.left=Math.max(inset,Math.min(left,maxLeft))+'px';toolbar.style.top=Math.max(inset,Math.min(top,maxTop))+'px';toolbar.style.right='auto';toolbar.style.bottom='auto';toolbar.style.transform='none';syncMenu();};handle.addEventListener('pointerdown',event=>{if(event.button!==0)return;const r=toolbar.getBoundingClientRect();drag={x:event.clientX,y:event.clientY,left:r.left,top:r.top};event.preventDefault();event.stopPropagation();handle.setPointerCapture(event.pointerId);});handle.addEventListener('pointermove',event=>{if(!drag)return;event.preventDefault();event.stopPropagation();place(drag.left+event.clientX-drag.x,drag.top+event.clientY-drag.y);});const end=event=>{if(!drag)return;drag=null;event.preventDefault();event.stopPropagation();};handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);window.addEventListener('resize',()=>{const r=toolbar.getBoundingClientRect();place(r.left,r.top);});requestAnimationFrame(syncMenu);return {syncMenu};})();\n"
	         "const measurementKey=(event,phase)=>{if(!config.measurementTarget)return false;const key=event.key,editing=!!(event.target&&event.target.closest&&event.target.closest('select,input,textarea')),inspector=document.querySelector('[data-opendesk-measurement-inspector]:not([hidden])');if(phase==='up'){if(key!=='Alt')return false;send({type:'measurement.key',targetId:config.measurementTarget,fields:{key,phase,shift:event.shiftKey,alt:event.altKey,ctrl:event.ctrlKey,meta:event.metaKey}});return true;}const allowedKey=key==='Escape'||key==='Tab'||key==='Alt'||key==='1'||key==='2'||key==='3'||key==='4'||key.toLowerCase()==='i';if(!allowedKey)return false;if(editing&&key!=='Escape')return false;if(inspector&&key!=='Escape')return false;event.preventDefault();send({type:'measurement.key',targetId:config.measurementTarget,fields:{key,phase,shift:event.shiftKey,alt:event.altKey,ctrl:event.ctrlKey,meta:event.metaKey}});return true;};\n"
	         "document.addEventListener('keydown',event=>{if(event.isComposing||event.defaultPrevented)return;if(measurementKey(event,'down'))return;if(event.key==='Escape'){const cancel=document.querySelector('[data-opendesk-dialog-cancel]');if(cancel||document.querySelector('[data-opendesk-dialog-default]')){event.preventDefault();send({type:'dialogCancel'});}return;}if(event.key==='Enter'){const button=document.querySelector('[data-opendesk-dialog-default]');if(button&&!button.disabled){event.preventDefault();send({type:'click',targetId:button.id,bounds:state(button.id).screenBounds});}}});\n"
	         "document.addEventListener('keyup',event=>{measurementKey(event,'up');}); window.addEventListener('blur',()=>{if(config.measurementTarget)send({type:'measurement.key',targetId:config.measurementTarget,fields:{key:'Alt',phase:'up',shift:false,alt:false,ctrl:false,meta:false}});});\n"
	         "const dialogFocus = document.querySelector('[data-opendesk-dialog-focus]'); if (dialogFocus) requestAnimationFrame(() => dialogFocus.focus());\n"
         "const setDraggable = (enabled) => { config.draggable = !!enabled; };\n"
	         "Object.defineProperty(window, '__opendesk', {value:Object.freeze({state:toolbarState,states,update:toolbarUpdate,setDraggable,dragRects}), configurable:false, writable:false});\n"
	         "send({type:'ready',dragRects:dragRects(),controls:states(),dialogLayout:dialogLayout()});\n"
         "})();", CDJSONString(configuration)];
}

// WKWebView does not reliably grant file: subresource access to documents
// created with loadHTMLString, even when a contained file base URL is supplied.
// Serve already-validated local image references through a host-owned scheme so
// the restricted document keeps network and arbitrary filesystem access off.
#include "trusted_darwin.h"

@interface CDAssetSchemeHandler : NSObject <WKURLSchemeHandler>
@property(nonatomic, copy) NSString *basePath;
@end

@implementation CDAssetSchemeHandler

- (void)failTask:(id<WKURLSchemeTask>)task code:(NSInteger)code message:(NSString *)message {
	NSError *error = [NSError errorWithDomain:NSURLErrorDomain code:code userInfo:@{
		NSLocalizedDescriptionKey: message ?: @"local image resource failed",
	}];
	[task didFailWithError:error];
}

- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
	NSURL *url = task.request.URL;
	if (![url.scheme.lowercaseString isEqualToString:@"opendesk-asset"] || ![url.host.lowercaseString isEqualToString:@"local"]) {
		[self failTask:task code:NSURLErrorUnsupportedURL message:@"local image URL is invalid"];
		return;
	}
	NSString *relative = url.path.stringByRemovingPercentEncoding ?: @"";
	while ([relative hasPrefix:@"/"]) relative = [relative substringFromIndex:1];
	NSString *root = self.basePath.stringByStandardizingPath.stringByResolvingSymlinksInPath;
	NSString *path = [[root stringByAppendingPathComponent:relative].stringByStandardizingPath stringByResolvingSymlinksInPath];
	NSString *prefix = [root stringByAppendingString:@"/"];
	if (!relative.length || ![path hasPrefix:prefix]) {
		[self failTask:task code:NSURLErrorNoPermissionsToReadFile message:@"local image must stay within content.basePath"];
		return;
	}
	NSString *extension = path.pathExtension.lowercaseString;
	NSDictionary<NSString *, NSString *> *types = @{
		@"png": @"image/png", @"jpg": @"image/jpeg", @"jpeg": @"image/jpeg",
		@"gif": @"image/gif", @"webp": @"image/webp", @"bmp": @"image/bmp", @"ico": @"image/x-icon",
	};
	NSString *mime = types[extension];
	NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
	unsigned long long size = [attributes[NSFileSize] unsignedLongLongValue];
	if (!mime.length || ![attributes[NSFileType] isEqualToString:NSFileTypeRegular] || size == 0 || size > 8ULL * 1024ULL * 1024ULL) {
		[self failTask:task code:NSURLErrorNoPermissionsToReadFile message:@"local image type or size is not allowed"];
		return;
	}
	NSData *data = [NSData dataWithContentsOfFile:path options:NSDataReadingMappedIfSafe error:nil];
	if (!data || data.length != size) {
		[self failTask:task code:NSURLErrorCannotOpenFile message:@"local image could not be read"];
		return;
	}
	NSURLResponse *response = [[NSURLResponse alloc] initWithURL:url MIMEType:mime expectedContentLength:(NSInteger)data.length textEncodingName:nil];
	[task didReceiveResponse:response];
	[task didReceiveData:data];
	[task didFinish];
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
	// Reads are synchronous and bounded above; there is no retained task state.
}

@end

// A nonactivating panel must still receive the user's first physical click.
// WKWebView otherwise treats that event as activation-only and the controlled
// pointer bridge never sees a drag start. Accepting first mouse does not make
// the application active or grant page JavaScript any Runtime capability.
@interface CDWebView : WKWebView <NSDraggingDestination>
@property(nonatomic, weak) id<CDFileDropDelegate> fileDropDelegate;
@end

@implementation CDWebView

- (instancetype)initWithFrame:(NSRect)frame configuration:(WKWebViewConfiguration *)configuration {
	self = [super initWithFrame:frame configuration:configuration];
	if (self) [self registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
	return self;
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
	return CDFileURLsFromDraggingInfo(sender).count ? NSDragOperationCopy : NSDragOperationNone;
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
	return [self draggingEntered:sender];
}

- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)sender {
	return CDFileURLsFromDraggingInfo(sender).count > 0;
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
	NSArray<NSURL *> *urls = CDFileURLsFromDraggingInfo(sender);
	if (!urls.count) return NO;
	[self.fileDropDelegate fileDropDidReceiveURLs:urls];
	return YES;
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
@end

@protocol CDDragOverlayDelegate <NSObject>
- (void)dragOverlayDidBeginAtScreenPoint:(NSPoint)point;
- (void)dragOverlayDidMoveToScreenPoint:(NSPoint)point;
- (void)dragOverlayDidEndAtScreenPoint:(NSPoint)point;
@end

// This transparent AppKit view is above WKWebView only at validated DOM drag
// rectangles. Everywhere else hitTest returns nil so buttons and inputs remain
// owned by WebKit. It keeps dragging inside the nonactivating panel and avoids
// a global event tap or page JavaScript pointer privileges.
@interface CDDragOverlayView : NSView
@property(nonatomic, weak) id<CDDragOverlayDelegate> dragDelegate;
@property(nonatomic, copy) NSArray<NSDictionary *> *regions;
@property(nonatomic) NSSize trustedViewportSize;
@property(nonatomic) BOOL enabled;
@property(nonatomic) NSUInteger debugDragEvents;
@end

@implementation CDDragOverlayView
- (BOOL)isFlipped {
	return YES;
}

- (BOOL)isAccessibilityElement {
	return NO;
}

- (BOOL)accessibilityIsIgnored {
	return YES;
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
	return YES;
}

- (NSView *)hitTest:(NSPoint)point {
	if (!self.enabled || self.hidden) return nil;
	NSSize viewport = self.trustedViewportSize;
	if (viewport.width > 0 && (fabs(viewport.width - NSWidth(self.bounds)) > 1 ||
		fabs(viewport.height - NSHeight(self.bounds)) > 1 || !NSPointInRect(point, self.bounds))) return nil;
	for (NSDictionary *region in self.regions) {
		NSRect rect = NSMakeRect([region[@"x"] doubleValue], [region[@"y"] doubleValue],
			[region[@"width"] doubleValue], [region[@"height"] doubleValue]);
		if (NSPointInRect(point, rect)) return self;
	}
	return nil;
}

- (void)mouseDown:(NSEvent *)event {
	self.debugDragEvents = 0;
	CDDragDebug([NSString stringWithFormat:@"overlay mouseDown window=%ld point=(%.1f,%.1f)",
		(long)event.window.windowNumber, event.locationInWindow.x, event.locationInWindow.y]);
	[self.dragDelegate dragOverlayDidBeginAtScreenPoint:NSEvent.mouseLocation];
}

- (void)mouseDragged:(NSEvent *)event {
	self.debugDragEvents += 1;
	CDDragDebug([NSString stringWithFormat:@"overlay mouseDragged count=%lu screen=(%.1f,%.1f)",
		(unsigned long)self.debugDragEvents, NSEvent.mouseLocation.x, NSEvent.mouseLocation.y]);
	[self.dragDelegate dragOverlayDidMoveToScreenPoint:NSEvent.mouseLocation];
}

- (void)mouseUp:(NSEvent *)event {
	CDDragDebug([NSString stringWithFormat:@"overlay mouseUp dragged=%lu screen=(%.1f,%.1f)",
		(unsigned long)self.debugDragEvents, NSEvent.mouseLocation.x, NSEvent.mouseLocation.y]);
	[self.dragDelegate dragOverlayDidEndAtScreenPoint:NSEvent.mouseLocation];
}
@end

// Explicit AX child arrays bypass AppKit's normal hidden-subview filtering.
// Keep peers for later page reuse, but do not export hidden pages to clients.
static NSArray *CDVisibleAccessibilityChildren(NSArray<NSView *> *children) {
	NSMutableArray *visible = [NSMutableArray array];
	for (NSView *view in children) {
		if (!view.hiddenOrHasHiddenAncestor) [visible addObject:view];
	}
	return visible.copy;
}

@interface CDContentView : NSView
@property(nonatomic, weak) WKWebView *webView;
@property(nonatomic, weak) CDDragOverlayView *dragOverlay;
@property(nonatomic, copy) NSArray<NSView *> *nativeAccessibilityChildren;
@end

@implementation CDContentView
- (BOOL)isAccessibilityElement {
	// AppKit omits an ignored content view and its descendants from the Window
	// AX tree. Expose a minimal group only after the fixed host bridge has
	// published native button peers; pointer hit-testing remains unchanged.
	return self.nativeAccessibilityChildren.count > 0;
}

- (BOOL)accessibilityIsIgnored {
	return self.nativeAccessibilityChildren.count == 0;
}

- (NSString *)accessibilityRole {
	return NSAccessibilityGroupRole;
}

- (NSArray *)accessibilityChildren {
	// CDContentView is intentionally ignored so it does not add a meaningless
	// wrapper to VoiceOver. Accessory processes hosting a nonactivating NSPanel
	// do not reliably export the remote WebKit subtree, so validated buttons are
	// mirrored by non-drawing native AXButton children below.
	if (self.nativeAccessibilityChildren.count) return CDVisibleAccessibilityChildren(self.nativeAccessibilityChildren);
	return self.webView ? @[self.webView] : @[];
}

- (NSView *)hitTest:(NSPoint)point {
	if (self.dragOverlay) {
		NSPoint overlayPoint = [self.dragOverlay convertPoint:point fromView:self];
		NSView *dragHit = [self.dragOverlay hitTest:overlayPoint];
		if (dragHit) return dragHit;
	}
	if (self.webView) {
		NSPoint webPoint = [self.webView convertPoint:point fromView:self];
		return [self.webView hitTest:webPoint];
	}
	return [super hitTest:point];
}

- (id)accessibilityHitTest:(NSPoint)point {
	return self.webView ? [self.webView accessibilityHitTest:point] : [super accessibilityHitTest:point];
}
@end

@protocol CDWebAccessibilityButtonProxyDelegate <NSObject>
- (void)accessibilityButtonDidPress:(NSString *)targetID;
@end

@protocol CDWebAccessibilityInputProxyDelegate <NSObject>
- (void)accessibilityInputDidSetValue:(NSString *)targetID value:(id)value priorValue:(id)priorValue inputKind:(NSString *)inputKind;
@end

// A native, non-drawing Accessibility peer for a validated DOM button. Pointer
// hit-testing remains owned by WKWebView; this object exists only so VoiceOver
// and AXPress receive a stable semantic name, bounds, and action in an
// NSApplicationActivationPolicyAccessory host.
@interface CDWebAccessibilityButtonProxy : NSButton
@property(nonatomic, copy) NSString *targetID;
@property(nonatomic, weak) id<CDWebAccessibilityButtonProxyDelegate> eventDelegate;
@property(nonatomic) BOOL callbackBusy;
@end

@implementation CDWebAccessibilityButtonProxy
- (void)drawRect:(NSRect)dirtyRect {
	(void)dirtyRect;
}

- (BOOL)isAccessibilityElement {
	return YES;
}

- (NSString *)accessibilityRole {
	return NSAccessibilityButtonRole;
}

- (id)accessibilityParent {
	// These peers are intentionally exported from CDDialogWindow rather than
	// the ignored WebKit content hierarchy. Returning the window explicitly
	// keeps the parent/child relationship coherent for AX tree enumeration and
	// point hit-testing.
	return self.window;
}

- (BOOL)accessibilityPerformPress {
	if (!self.enabled || self.hiddenOrHasHiddenAncestor || self.callbackBusy || !self.targetID.length) return NO;
	[self.eventDelegate accessibilityButtonDidPress:self.targetID];
	return YES;
}
@end

// WKWebView does not reliably export editable DOM controls from an
// accessory-process host. Mirror declared Custom UI text inputs, selects, and
// checkboxes as non-drawing native peers, so assistive clients can use the
// same bounded value-change bridge as a user interacting in the WebView.
@interface CDWebAccessibilityInputProxy : NSView
@property(nonatomic, copy) NSString *targetID;
@property(nonatomic, weak) id<CDWebAccessibilityInputProxyDelegate> eventDelegate;
@property(nonatomic, copy) NSString *value;
@property(nonatomic) BOOL enabled;
@property(nonatomic) BOOL readOnly;
@property(nonatomic, copy) NSString *inputKind;
@property(nonatomic) BOOL checked;
@end

@implementation CDWebAccessibilityInputProxy
- (void)drawRect:(NSRect)dirtyRect {
	(void)dirtyRect;
}

- (BOOL)isAccessibilityElement {
	return YES;
}

- (NSString *)accessibilityRole {
	if ([self.inputKind isEqualToString:@"checkbox"]) return NSAccessibilityCheckBoxRole;
	if ([self.inputKind isEqualToString:@"select"]) return NSAccessibilityPopUpButtonRole;
	return NSAccessibilityTextFieldRole;
}

- (id)accessibilityParent {
	return self.window;
}

- (id)accessibilityValue {
	if ([self.inputKind isEqualToString:@"checkbox"]) return @(self.checked);
	return self.value ?: @"";
}

- (id)accessibilityAttributeValue:(NSAccessibilityAttributeName)attribute {
	if ([attribute isEqualToString:NSAccessibilityValueAttribute]) return self.value ?: @"";
	return [super accessibilityAttributeValue:attribute];
}

- (NSArray<NSAccessibilityAttributeName> *)accessibilityAttributeNames {
	NSMutableArray<NSAccessibilityAttributeName> *names = [[super accessibilityAttributeNames] mutableCopy] ?: [NSMutableArray array];
	if (![names containsObject:NSAccessibilityValueAttribute]) [names addObject:NSAccessibilityValueAttribute];
	return names;
}

- (BOOL)isAccessibilityEnabled {
	return self.enabled;
}

- (BOOL)accessibilityIsAttributeSettable:(NSAccessibilityAttributeName)attribute {
	if ([attribute isEqualToString:NSAccessibilityValueAttribute]) {
		return self.enabled && (![self.inputKind isEqualToString:@"text"] || !self.readOnly);
	}
	return [super accessibilityIsAttributeSettable:attribute];
}

- (void)setAccessibilityValue:(id)value {
	if (!self.enabled || ([self.inputKind isEqualToString:@"text"] && self.readOnly)) return;
	if ([self.inputKind isEqualToString:@"checkbox"]) {
		if (![value isKindOfClass:NSNumber.class]) return;
		BOOL next = [(NSNumber *)value boolValue];
		if (self.checked == next) return;
		BOOL prior = self.checked;
		self.checked = next;
		[self.eventDelegate accessibilityInputDidSetValue:self.targetID value:@(next) priorValue:@(prior) inputKind:self.inputKind];
		return;
	}
	NSString *next = nil;
	if ([value isKindOfClass:NSString.class]) next = (NSString *)value;
	else if ([value isKindOfClass:NSAttributedString.class]) next = [(NSAttributedString *)value string];
	else if (value != nil && value != NSNull.null) next = [value description];
	if (next == nil) return;
	if ([self.value isEqualToString:next]) return;
	NSString *prior = self.value ?: @"";
	self.value = next;
	[self.eventDelegate accessibilityInputDidSetValue:self.targetID value:next priorValue:prior inputKind:self.inputKind ?: @"text"];
}

- (void)accessibilitySetValue:(id)value forAttribute:(NSAccessibilityAttributeName)attribute {
	if ([attribute isEqualToString:NSAccessibilityValueAttribute]) {
		[self setAccessibilityValue:value];
		return;
	}
	[super accessibilitySetValue:value forAttribute:attribute];
}
@end

// Dialog buttons live visually in a WKWebView, whose remote subtree is not
// exported reliably from this accessory-process host. Publishing the bounded
// native peers directly from the host-owned window gives VoiceOver and
// mouse.clickForPID a stable AXButton parent without making arbitrary WebView
// content accessible as native controls.
@interface CDDialogWindow : NSWindow
@property(nonatomic, copy) NSArray<NSView *> *dialogAccessibilityChildren;
@end

@implementation CDDialogWindow
- (NSArray *)accessibilityChildren {
	if (self.dialogAccessibilityChildren.count) return CDVisibleAccessibilityChildren(self.dialogAccessibilityChildren);
	return [super accessibilityChildren];
}
@end

@interface CDHostWindow : NSWindow
@property(nonatomic) BOOL routesManagedClose;
@end

@implementation CDHostWindow
- (BOOL)performKeyEquivalent:(NSEvent *)event {
	// WKWebView also processes key equivalents. Handle this window command
	// before it reaches the web view, and share the title-bar close decision.
	NSEventModifierFlags chord = NSEventModifierFlagCommand | NSEventModifierFlagShift |
		NSEventModifierFlagControl | NSEventModifierFlagOption;
	if (self.routesManagedClose && self.isKeyWindow && self.visible &&
		(event.modifierFlags & chord) == NSEventModifierFlagCommand &&
		[event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"w"]) {
		if (!event.isARepeat) [self performClose:nil];
		return YES;
	}
	return [super performKeyEquivalent:event];
}
@end

// Measurement owns the full display-sized surface but must not become a
// document window merely because it receives the bounded Measurement input.
// A borderless nonactivating panel is absent from normal window cycling and
// Dock/window-menu presentation. Allowing it to become key gives its WKWebView
// Esc/arrow-key delivery without activating the frozen target application.
@interface CDMeasurementPanel : NSPanel
@end

@implementation CDMeasurementPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface CDTrustedFloatingPanel : NSPanel
@property(nonatomic) BOOL routesAppClose;
@end

@implementation CDTrustedFloatingPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }

- (BOOL)performKeyEquivalent:(NSEvent *)event {
	NSEventModifierFlags chord = NSEventModifierFlagCommand | NSEventModifierFlagShift |
		NSEventModifierFlagControl | NSEventModifierFlagOption;
	if (self.routesAppClose && self.isKeyWindow && self.visible &&
		(event.modifierFlags & chord) == NSEventModifierFlagCommand &&
		[event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"w"]) {
		// A borderless panel has no close button for performClose: to use.
		if (!event.isARepeat && [self.delegate windowShouldClose:self]) [self close];
		return YES;
	}
	return [super performKeyEquivalent:event];
}

- (BOOL)accessibilityIsAttributeSettable:(NSAccessibilityAttributeName)attribute {
	if ((self.styleMask & NSWindowStyleMaskResizable) && [attribute isEqualToString:NSAccessibilitySizeAttribute]) return YES;
	return [super accessibilityIsAttributeSettable:attribute];
}

- (void)accessibilitySetValue:(id)value forAttribute:(NSAccessibilityAttributeName)attribute {
	if (!(self.styleMask & NSWindowStyleMaskResizable) || ![attribute isEqualToString:NSAccessibilitySizeAttribute]) {
		[super accessibilitySetValue:value forAttribute:attribute];
		return;
	}
	if (![value isKindOfClass:NSValue.class] || strcmp([value objCType], @encode(NSSize)) != 0) return;
	CGFloat width = [value sizeValue].width;
	if (!isfinite(width) || width <= 0) return;
	NSRect frame = self.frame;
	frame.size.width = MIN(self.maxSize.width, MAX(self.minSize.width, width));
	[self setFrame:frame display:YES];
}
@end

@interface CDKeyboardToolbarPanel : NSPanel
@end

@implementation CDKeyboardToolbarPanel
- (BOOL)canBecomeKeyWindow { return YES; }

- (void)sendEvent:(NSEvent *)event {
	if (event.type == NSEventTypeKeyDown && self.keyWindow && [self.contentView isKindOfClass:CDToolbarView.class] &&
		[(CDToolbarView *)self.contentView handleNavigationKey:event]) return;
	[super sendEvent:event];
}
@end

// Reference selection must visually preserve the candidate window. A WKWebView
// may report a transparent document while still composing an opaque backing
// layer, so this small host-owned view paints directly in AppKit instead.
@interface CDReferenceSelectionView : NSView
@property(nonatomic, copy) NSString *role;
@property(nonatomic, copy) NSString *label;
- (instancetype)initWithFrame:(NSRect)frame role:(NSString *)role label:(NSString *)label;
@end

@implementation CDReferenceSelectionView

- (instancetype)initWithFrame:(NSRect)frame role:(NSString *)role label:(NSString *)label {
	self = [super initWithFrame:frame];
	if (self) {
		_role = role.copy ?: @"candidate";
		_label = label.copy ?: @"";
		self.wantsLayer = YES;
		self.layer.backgroundColor = NSColor.clearColor.CGColor;
		self.accessibilityElement = NO;
		self.accessibilityHidden = YES;
	}
	return self;
}

- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)event { (void)event; return [self.role isEqualToString:@"candidate"]; }
- (NSView *)hitTest:(NSPoint)point {
	if (![self.role isEqualToString:@"candidate"]) return nil;
	return [super hitTest:point];
}

- (void)drawRect:(NSRect)dirtyRect {
	[super drawRect:dirtyRect];
	if ([self.role isEqualToString:@"dimmer"]) {
		[[NSColor colorWithCalibratedWhite:0.035 alpha:0.58] setFill];
		NSRectFillUsingOperation(self.bounds, NSCompositingOperationSourceOver);
		return;
	}
	if ([self.role isEqualToString:@"instruction"]) {
		NSBezierPath *background = [NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:8 yRadius:8];
		[[NSColor colorWithCalibratedRed:0.03 green:0.075 blue:0.115 alpha:0.95] setFill];
		[background fill];
		NSDictionary *attributes = @{
			NSFontAttributeName: [NSFont systemFontOfSize:12 weight:NSFontWeightMedium],
			NSForegroundColorAttributeName: [NSColor colorWithCalibratedWhite:0.96 alpha:1.0],
		};
		NSSize labelSize = [self.label sizeWithAttributes:attributes];
		NSRect labelRect = NSMakeRect(MAX(8, floor((NSWidth(self.bounds) - labelSize.width) / 2)),
			floor((NSHeight(self.bounds) - labelSize.height) / 2),
			MAX(0, NSWidth(self.bounds) - 16), labelSize.height);
		[self.label drawInRect:labelRect withAttributes:attributes];
		return;
	}
	NSRect border = NSInsetRect(self.bounds, 1, 1);
	NSBezierPath *path = [NSBezierPath bezierPathWithRect:border];
	path.lineWidth = 2.0;
	[[NSColor colorWithCalibratedRed:0.26 green:0.72 blue:1.0 alpha:1.0] setStroke];
	[path stroke];
}

@end

// Reference selection is deliberately not a Measurement surface. It may
// receive the one candidate click to stop it reaching the underlying app, but
// it must never become key/main or pull focus back from a system app switch.
@interface CDReferenceSelectionPanel : NSPanel
@end

@implementation CDReferenceSelectionPanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

// Generic ui.createWindow() remains a WebKit surface. This compatibility-only
// overlay is constructed exclusively after the native-toolbar branch returns;
// it is never part of FloatingWindow and consults the generated icon registry.
@interface CDWebIconOverlayView : NSView
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *iconStates;
- (void)syncState:(NSDictionary *)state;
- (void)clear;
@end

@implementation CDWebIconOverlayView

- (instancetype)initWithFrame:(NSRect)frame {
	self = [super initWithFrame:frame];
	if (self) {
		_iconStates = [NSMutableDictionary dictionary];
		self.accessibilityElement = NO;
		self.accessibilityHidden = YES;
	}
	return self;
}

- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { (void)point; return nil; }

- (void)syncState:(NSDictionary *)state {
	NSString *targetID = [state[@"id"] isKindOfClass:NSString.class] ? state[@"id"] : @"";
	NSDictionary *presentation = [state[@"iconPresentation"] isKindOfClass:NSDictionary.class] ? state[@"iconPresentation"] : nil;
	NSString *symbol = [presentation[@"systemSymbol"] isKindOfClass:NSString.class] ? presentation[@"systemSymbol"] : @"";
	NSDictionary *bounds = [state[@"localBounds"] isKindOfClass:NSDictionary.class] ? state[@"localBounds"] : nil;
	if (!targetID.length || !bounds || !CDIsTrustedToolbarSymbol(symbol)) {
		if (targetID.length) [self.iconStates removeObjectForKey:targetID];
		[self setNeedsDisplay:YES];
		return;
	}
	self.iconStates[targetID] = [state copy];
	[self setNeedsDisplay:YES];
}

- (void)clear {
	[self.iconStates removeAllObjects];
	[self setNeedsDisplay:YES];
}

- (void)drawRect:(NSRect)dirtyRect {
	[super drawRect:dirtyRect];
	for (NSString *targetID in self.iconStates.allKeys) {
		NSDictionary *state = self.iconStates[targetID];
		if (![state[@"visible"] boolValue]) continue;
		NSDictionary *bounds = state[@"localBounds"];
		NSDictionary *presentation = state[@"iconPresentation"];
		NSString *symbolName = presentation[@"systemSymbol"];
		if (!CDIsTrustedToolbarSymbol(symbolName)) continue;
		double x = [bounds[@"x"] doubleValue], y = [bounds[@"y"] doubleValue];
		double width = [bounds[@"width"] doubleValue], height = [bounds[@"height"] doubleValue];
		if (!isfinite(x) || !isfinite(y) || !isfinite(width) || !isfinite(height) || width <= 0 || height <= 0) continue;
		double scale = [presentation[@"scale"] doubleValue];
		if (!isfinite(scale) || scale < 0.5 || scale > 1.25) continue;
		double offsetX = [presentation[@"offsetX"] doubleValue], offsetY = [presentation[@"offsetY"] doubleValue];
		if (!isfinite(offsetX) || !isfinite(offsetY) || fabs(offsetX) > 4 || fabs(offsetY) > 4) continue;
		CGFloat pointSize = 16.0 * scale;
		NSImage *image = [NSImage imageWithSystemSymbolName:symbolName accessibilityDescription:nil];
		if (!image) continue;
		NSImageSymbolConfiguration *configuration = [NSImageSymbolConfiguration configurationWithPointSize:pointSize weight:NSFontWeightMedium scale:NSImageSymbolScaleMedium];
		image = [image imageWithSymbolConfiguration:configuration] ?: image;
		image.template = YES;
		BOOL disabled = [state[@"disabled"] boolValue];
		BOOL busy = [state[@"busy"] boolValue];
		// The DOM busy spinner occupies this same fixed box. Do not draw an
		// overlapping SF Symbol underneath it: replacement is visually clear and
		// does not participate in layout, so no icon/button width can be squeezed.
		if (busy) continue;
		BOOL active = [state[@"active"] boolValue];
		NSString *error = [state[@"error"] isKindOfClass:NSString.class] ? state[@"error"] : @"";
		NSColor *color;
		if (disabled) color = [NSColor colorWithCalibratedRed:0.56 green:0.60 blue:0.67 alpha:1];
		else if (error.length) color = [NSColor colorWithCalibratedRed:1 green:0.83 blue:0.85 alpha:1];
		else if (active) color = NSColor.whiteColor;
		else color = [NSColor colorWithCalibratedRed:0.97 green:0.98 blue:1 alpha:1];
		NSRect rect = NSMakeRect(x + (width - pointSize) / 2.0 + offsetX,
			y + (height - pointSize) / 2.0 + offsetY, pointSize, pointSize);
		// NSImage template rendering defaults to black outside a control cell.
		// Rasterize and tint it in an offscreen image, so the icon remains
		// legible above every toolbar background/state without affecting hit tests.
		NSImage *tinted = [[NSImage alloc] initWithSize:rect.size];
		[tinted lockFocusFlipped:YES];
		[image drawInRect:NSMakeRect(0, 0, rect.size.width, rect.size.height) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
		[color setFill];
		NSRectFillUsingOperation(NSMakeRect(0, 0, rect.size.width, rect.size.height), NSCompositingOperationSourceIn);
		[tinted unlockFocus];
		[tinted drawInRect:rect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
	}
}

@end

@interface CDWindowController : NSObject <WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, CDDragOverlayDelegate, CDWebAccessibilityButtonProxyDelegate, CDWebAccessibilityInputProxyDelegate, CDFloatingToolbarDelegate, CDFileDropDelegate>
@property(nonatomic, copy) NSString *sessionID;
@property(nonatomic, copy) NSString *windowID;
@property(nonatomic, copy) NSString *kind;
@property(nonatomic, copy) NSString *basePath;
@property(nonatomic, copy) NSString *createRequestID;
@property(nonatomic, copy) NSString *createFailureMessage;
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) CDAssetSchemeHandler *assetSchemeHandler;
@property(nonatomic, strong) CDTrustedSchemeHandler *trustedSchemeHandler;
@property(nonatomic, copy) NSString *trustedNonce;
@property(nonatomic, copy) void (^trustedMenuReply)(id, NSString *);
@property(nonatomic, strong) NSUUID *trustedMenuRequest;
@property(nonatomic, strong) NSMenu *trustedMenu;
@property(nonatomic, copy) NSString *trustedMenuSelection;
@property(nonatomic) BOOL trustedMenuCanceled;
@property(nonatomic, weak) CDWindowController *trustedFocusOwner;
@property(nonatomic) pid_t trustedFocusFrontmost;
@property(nonatomic) BOOL trustedFocusOriginalKeyPolicy;
@property(nonatomic, strong) NSUUID *trustedFocusLink;
@property(nonatomic, strong) id trustedFocusActivationObserver;
@property(nonatomic, strong) id trustedMenuActivationObserver;
@property(nonatomic) BOOL trustedFrameless;
@property(nonatomic, strong) CDDragOverlayView *dragOverlay;
@property(nonatomic, strong) CDWebIconOverlayView *webIconOverlay;
@property(nonatomic, strong) CDToolbarView *floatingToolbarView;
// Nil for toolbars containing items outside the replacement contract.
@property(nonatomic, copy) NSSet<NSString *> *replaceableToolbarItemIDs;
@property(nonatomic) BOOL replacingToolbar;
@property(nonatomic, copy) NSDictionary *toolbarPlacement;
@property(nonatomic) NSPoint toolbarPlacementOrigin;
@property(nonatomic, strong) CDNotificationView *notificationView;
@property(nonatomic, copy) NSDictionary *notificationPosition;
@property(nonatomic, strong) NSScreen *notificationScreen;
@property(nonatomic, copy) NSString *notificationTarget;
@property(nonatomic) NSInteger notificationSlot;
@property(nonatomic, weak) CDContentView *contentView;
@property(nonatomic, strong) NSMutableDictionary<NSString *, CDWebAccessibilityButtonProxy *> *webAccessibilityButtons;
@property(nonatomic, strong) NSMutableDictionary<NSString *, CDWebAccessibilityInputProxy *> *webAccessibilityInputs;
@property(nonatomic, strong) NSSet<NSString *> *controlIDs;
@property(nonatomic, copy) NSArray<NSDictionary *> *dragRegions;
@property(nonatomic) CGWindowID nativeWindowID;
@property(nonatomic) BOOL alwaysOnTop;
	@property(nonatomic) BOOL draggable;
	@property(nonatomic) BOOL keyEvents;
	@property(nonatomic, copy) NSString *interactionGroup;
@property(nonatomic) BOOL closed;
@property(nonatomic) BOOL programmaticClose;
@property(nonatomic) BOOL managedClose;
@property(nonatomic) BOOL miniaturizing;
@property(nonatomic) BOOL hiddenByOwner;
@property(nonatomic, readonly) uint64_t ownerVisibilityGeneration;
@property(nonatomic, copy) NSString *managedShowScope;
@property(nonatomic) uint64_t presentationOrder;
@property(nonatomic, copy) NSString *appCloseBehavior;
@property(nonatomic) BOOL appOwned;
@property(nonatomic, copy) NSString *measurementTarget;
@property(nonatomic, strong) id measurementKeyboardMonitor;
@property(nonatomic) BOOL dragActive;
@property(nonatomic) BOOL navigationFinished;
@property(nonatomic) BOOL bridgeReady;
@property(nonatomic) BOOL dialogLayoutFitting;
@property(nonatomic) BOOL initialNavigationStarted;
@property(nonatomic) BOOL closeEventEmitted;
@property(nonatomic) NSPoint dragStart;
@property(nonatomic) NSRect dragFrame;
@property(nonatomic) uint64_t sequence;
@property(nonatomic) uint64_t revision;
- (void)completeCreateIfReady;
- (void)emitType:(NSString *)type target:(NSString *)target body:(NSDictionary *)body reason:(NSString *)reason;
- (void)setDragRegionsFromValue:(id)value;
- (void)syncAccessibilityControlsFromValue:(id)value;
- (void)syncAccessibilityControlFromState:(NSDictionary *)state;
- (void)syncAccessibilityInputValue:(id)value checked:(id)checked targetID:(NSString *)targetID;
- (void)startMeasurementKeyboardMonitor;
- (void)stopMeasurementKeyboardMonitor;
- (BOOL)fitHostDialogToContentLayout:(NSDictionary *)layout;
- (void)failInitialNavigation:(NSError *)error;
	- (void)refreshDragRegionsWithCompletion:(void (^)(NSError *error))completion;
- (void)fileDropDidReceiveURLs:(NSArray<NSURL *> *)urls;
@end

static void CDFinalizeClosedWindow(CDWindowController *controller, NSUInteger attempt);

static BOOL CDInteractionGroupContainsWindow(CDWindowController *controller, NSWindow *candidate) {
	if (!controller.interactionGroup.length || !candidate) return NO;
	for (CDWindowController *other in CDWindows.allValues) {
		if (other.window == candidate && [other.sessionID isEqualToString:controller.sessionID] && [other.interactionGroup isEqualToString:controller.interactionGroup]) return YES;
	}
	return NO;
}

static BOOL CDWebViewHasFirstResponder(CDWindowController *controller);

@implementation CDWindowController

#include "trusted_menu_darwin.h"

- (void)setHiddenByOwner:(BOOL)hiddenByOwner {
	_hiddenByOwner = hiddenByOwner;
	_ownerVisibilityGeneration += 1;
}

- (void)startMeasurementKeyboardMonitor {
	if (self.measurementKeyboardMonitor || self.closed || !self.measurementTarget.length) return;
	__weak CDWindowController *weakSelf = self;
	self.measurementKeyboardMonitor = [NSEvent addGlobalMonitorForEventsMatchingMask:(NSEventMaskKeyDown | NSEventMaskKeyUp | NSEventMaskFlagsChanged) handler:^(NSEvent *event) {
		NSString *key = CDMeasurementKeyForEvent(event);
		if (!key.length) return;
		NSEventModifierFlags modifiers = event.modifierFlags;
		NSString *phase = @"down";
		if (event.type == NSEventTypeKeyUp) {
			if (![key isEqualToString:@"Alt"]) return;
			phase = @"up";
		} else if (event.type == NSEventTypeFlagsChanged) {
			if (![key isEqualToString:@"Alt"]) return;
			phase = (modifiers & NSEventModifierFlagOption) ? @"down" : @"up";
		}
		if (!CDIsMeasurementKey(key, modifiers)) return;
		NSDictionary *fields = @{
			@"key": key,
			@"phase": phase,
			@"shift": @((modifiers & NSEventModifierFlagShift) != 0),
			@"alt": @((modifiers & NSEventModifierFlagOption) != 0),
			@"ctrl": @((modifiers & NSEventModifierFlagControl) != 0),
			@"meta": @((modifiers & NSEventModifierFlagCommand) != 0),
		};
		dispatch_async(dispatch_get_main_queue(), ^{
			CDWindowController *controller = weakSelf;
			if (!controller || controller.closed || !controller.window.visible || !controller.measurementTarget.length) return;
			[controller emitType:@"measurement.key" target:controller.measurementTarget body:@{@"fields": fields} reason:nil];
		});
	}];
}

- (void)stopMeasurementKeyboardMonitor {
	if (!self.measurementKeyboardMonitor) return;
	[NSEvent removeMonitor:self.measurementKeyboardMonitor];
	self.measurementKeyboardMonitor = nil;
}

- (BOOL)fitHostDialogToContentLayout:(NSDictionary *)layout {
	if (![self.window isKindOfClass:CDDialogWindow.class]) return YES;
	NSNumber *rawContentHeight = [layout isKindOfClass:NSDictionary.class] ? layout[@"contentHeight"] : nil;
	double contentHeight = [rawContentHeight isKindOfClass:NSNumber.class] ? rawContentHeight.doubleValue : 0;
	if (!isfinite(contentHeight) || contentHeight <= 0) return NO;
	NSRect frame = self.window.frame;
	NSRect contentRect = [self.window contentRectForFrameRect:frame];
	CGFloat chromeHeight = MAX(0, NSHeight(frame) - NSHeight(contentRect));
	CGFloat minimumHeight = MAX(1, self.window.minSize.height);
	NSScreen *screen = self.window.screen ?: CDActiveDialogScreen();
	NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
	CGFloat maximumHeight = MAX(minimumHeight, NSHeight(visible) - 80.0);
	CGFloat targetHeight = MIN(maximumHeight, MAX(minimumHeight, ceil(contentHeight + chromeHeight)));
	NSRect target = NSMakeRect(NSMidX(visible) - NSWidth(frame) / 2.0,
		NSMidY(visible) - targetHeight / 2.0, NSWidth(frame), targetHeight);
	self.dialogLayoutFitting = YES;
	[self.window setMinSize:target.size];
	[self.window setMaxSize:target.size];
	[self.window setFrame:target display:NO];
	[self.window.contentView layoutSubtreeIfNeeded];
	self.dialogLayoutFitting = NO;
	return YES;
}

- (void)floatingToolbarDidActivateButton:(NSString *)targetID {
	if (self.closed || ![self.controlIDs containsObject:targetID]) return;
	NSDictionary *state = [self.floatingToolbarView stateForButtonID:targetID window:self.window];
	NSDictionary *bounds = [state[@"screenBounds"] isKindOfClass:NSDictionary.class] ? state[@"screenBounds"] : nil;
	[self emitType:@"click" target:targetID body:(bounds ? @{@"bounds": bounds} : @{}) reason:nil];
}

- (void)fileDropDidReceiveURLs:(NSArray<NSURL *> *)urls {
	if (self.closed || !urls.count) return;
	NSMutableArray<NSString *> *paths = [NSMutableArray arrayWithCapacity:MIN(urls.count, 32)];
	for (NSURL *url in urls) {
		if (![url isKindOfClass:NSURL.class] || !url.isFileURL) continue;
		NSString *path = url.path.stringByStandardizingPath;
		if (!path.length || path.length > 4096 || !path.isAbsolutePath) continue;
		NSString *extension = path.pathExtension.lowercaseString;
		if (![@[@"odflow", @"js", @"mjs"] containsObject:extension]) continue;
		NSDictionary *attributes = [[NSFileManager defaultManager] attributesOfItemAtPath:path error:nil];
		if (![attributes[NSFileType] isEqualToString:NSFileTypeRegular]) continue;
		if (![paths containsObject:path]) [paths addObject:path];
		if (paths.count >= 32) break;
	}
	if (paths.count) {
		[self emitType:@"fileDrop" target:nil body:@{ @"paths": paths.copy } reason:@"externalFileDrop"];
	}
}

- (void)floatingToolbarDidChangeControl:(NSString *)targetID type:(NSString *)type value:(id)value checked:(NSNumber *)checked {
	if (self.closed || ![self.controlIDs containsObject:targetID]) return;
	NSMutableDictionary *body = [NSMutableDictionary dictionary];
	if (value && value != NSNull.null) body[@"value"] = value;
	if (checked) body[@"checked"] = checked;
	[self emitType:type target:targetID body:body.copy reason:nil];
}

- (void)syncAccessibilityControlFromState:(NSDictionary *)state {
	if (![state isKindOfClass:NSDictionary.class] || !self.contentView) return;
	NSString *type = state[@"type"];
	NSString *targetID = state[@"id"];
	if (![targetID isKindOfClass:NSString.class] || ![self.controlIDs containsObject:targetID]) return;
	if ([type isEqualToString:@"input"] || [type isEqualToString:@"select"]) {
		CDWebAccessibilityInputProxy *input = self.webAccessibilityInputs[targetID];
		if (!input) {
			input = [[CDWebAccessibilityInputProxy alloc] initWithFrame:NSZeroRect];
			input.targetID = targetID;
			input.eventDelegate = self;
			input.accessibilityElement = YES;
			[self.contentView addSubview:input positioned:NSWindowBelow relativeTo:self.webView];
			self.webAccessibilityInputs[targetID] = input;
		}
		NSString *label = [state[@"accessibilityName"] isKindOfClass:NSString.class] ? state[@"accessibilityName"] : @"";
		input.accessibilityLabel = label;
		input.toolTip = label;
		NSString *inputType = [state[@"inputType"] isKindOfClass:NSString.class] ? state[@"inputType"] : @"";
		input.inputKind = [type isEqualToString:@"select"] ? @"select" : ([inputType isEqualToString:@"checkbox"] ? @"checkbox" : @"text");
		input.readOnly = [state[@"readOnly"] boolValue];
		input.enabled = ![state[@"disabled"] boolValue];
		input.hidden = state[@"visible"] && ![state[@"visible"] boolValue];
		id value = state[@"value"];
		input.value = [value isKindOfClass:NSString.class] ? value : @"";
		id checked = state[@"checked"];
		input.checked = [checked isKindOfClass:NSNumber.class] && [checked boolValue];
		NSDictionary *bounds = state[@"localBounds"];
		if ([bounds isKindOfClass:NSDictionary.class]) {
			double x = [bounds[@"x"] doubleValue];
			double y = [bounds[@"y"] doubleValue];
			double width = [bounds[@"width"] doubleValue];
			double height = [bounds[@"height"] doubleValue];
			if (isfinite(x) && isfinite(y) && isfinite(width) && isfinite(height) && width > 0 && height > 0) {
				input.frame = NSMakeRect(x, NSHeight(self.contentView.bounds) - y - height, width, height);
			}
		}
		NSAccessibilityPostNotification(input, NSAccessibilityValueChangedNotification);
		return;
	}
	if (![type isEqualToString:@"button"]) return;
	CDWebAccessibilityButtonProxy *button = self.webAccessibilityButtons[targetID];
	if (!button) {
		button = [[CDWebAccessibilityButtonProxy alloc] initWithFrame:NSZeroRect];
		button.targetID = targetID;
		button.eventDelegate = self;
		button.bordered = NO;
		button.transparent = YES;
		button.focusRingType = NSFocusRingTypeNone;
		button.accessibilityElement = YES;
		[self.contentView addSubview:button positioned:NSWindowBelow relativeTo:self.webView];
		self.webAccessibilityButtons[targetID] = button;
	}
	NSString *label = [state[@"text"] isKindOfClass:NSString.class] ? state[@"text"] : @"";
	button.title = label;
	button.toolTip = label;
	button.accessibilityLabel = label;
	NSString *error = [state[@"error"] isKindOfClass:NSString.class] ? state[@"error"] : @"";
	button.accessibilityHelp = error.length ? error : nil;
	button.callbackBusy = [state[@"busy"] boolValue];
	button.enabled = ![state[@"disabled"] boolValue] && !button.callbackBusy;
	button.hidden = state[@"visible"] && ![state[@"visible"] boolValue];
	NSDictionary *bounds = state[@"localBounds"];
	if ([bounds isKindOfClass:NSDictionary.class]) {
		double x = [bounds[@"x"] doubleValue];
		double y = [bounds[@"y"] doubleValue];
		double width = [bounds[@"width"] doubleValue];
		double height = [bounds[@"height"] doubleValue];
		if (isfinite(x) && isfinite(y) && isfinite(width) && isfinite(height) && width > 0 && height > 0) {
			button.frame = NSMakeRect(x, NSHeight(self.contentView.bounds) - y - height, width, height);
		}
	}
	[self.webIconOverlay syncState:state];
	NSAccessibilityPostNotification(button, NSAccessibilityValueChangedNotification);
}

- (void)syncAccessibilityControlsFromValue:(id)value {
	if (![value isKindOfClass:NSArray.class] || !self.contentView) return;
	NSMutableArray<NSView *> *orderedControls = [NSMutableArray array];
	for (id rawState in (NSArray *)value) {
		if (![rawState isKindOfClass:NSDictionary.class]) continue;
		NSDictionary *state = (NSDictionary *)rawState;
		NSString *type = state[@"type"];
		if (![type isEqualToString:@"button"] && ![type isEqualToString:@"input"] && ![type isEqualToString:@"select"]) continue;
		[self syncAccessibilityControlFromState:state];
		if ([type isEqualToString:@"button"]) {
			CDWebAccessibilityButtonProxy *button = self.webAccessibilityButtons[state[@"id"]];
			if (button) [orderedControls addObject:button];
		} else {
			CDWebAccessibilityInputProxy *input = self.webAccessibilityInputs[state[@"id"]];
			if (input) [orderedControls addObject:input];
		}
	}
	self.contentView.nativeAccessibilityChildren = orderedControls.copy;
	if ([self.window isKindOfClass:CDDialogWindow.class]) {
		((CDDialogWindow *)self.window).dialogAccessibilityChildren = orderedControls.copy;
	}
	NSAccessibilityPostNotification(self.contentView, NSAccessibilityLayoutChangedNotification);
	NSAccessibilityPostNotification(self.window, NSAccessibilityLayoutChangedNotification);
}

- (void)accessibilityButtonDidPress:(NSString *)targetID {
	if (self.closed || ![self.controlIDs containsObject:targetID]) return;
	CDWebAccessibilityButtonProxy *button = self.webAccessibilityButtons[targetID];
	if (!button || !button.enabled || button.hiddenOrHasHiddenAncestor || button.callbackBusy) return;
	[self emitType:@"click" target:targetID body:@{} reason:nil];
}

- (void)syncAccessibilityInputValue:(id)value checked:(id)checked targetID:(NSString *)targetID {
	CDWebAccessibilityInputProxy *input = self.webAccessibilityInputs[targetID];
	if (!input) return;
	if ([input.inputKind isEqualToString:@"checkbox"]) {
		if (![checked isKindOfClass:NSNumber.class]) return;
		input.checked = [checked boolValue];
	} else {
		if (![value isKindOfClass:NSString.class]) return;
		input.value = value;
	}
	NSAccessibilityPostNotification(input, NSAccessibilityValueChangedNotification);
}

- (void)accessibilityInputDidSetValue:(NSString *)targetID value:(id)value priorValue:(id)priorValue inputKind:(NSString *)inputKind {
	if (self.closed || ![self.controlIDs containsObject:targetID]) return;
	CDWebAccessibilityInputProxy *input = self.webAccessibilityInputs[targetID];
	if (!input || !input.enabled || ([inputKind isEqualToString:@"text"] && input.readOnly)) return;
	BOOL checkbox = [inputKind isEqualToString:@"checkbox"];
	if ((checkbox && ![value isKindOfClass:NSNumber.class]) || (!checkbox && ![value isKindOfClass:NSString.class])) return;
	NSDictionary *patch = checkbox ? @{@"checked": @([(NSNumber *)value boolValue])} : @{@"value": value};
	NSString *script = [NSString stringWithFormat:@"window.__opendesk.update(%@, %@)", CDJSONString(targetID), CDJSONString(patch)];
	__weak CDWindowController *weakSelf = self;
	[self.webView evaluateJavaScript:script inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id result, NSError *error) {
		CDWindowController *controller = weakSelf;
		if (!controller || controller.closed) return;
		if (error || ![result isKindOfClass:NSDictionary.class]) {
			[controller.webView evaluateJavaScript:[NSString stringWithFormat:@"window.__opendesk.state(%@)", CDJSONString(targetID)] inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id state, NSError *stateError) {
				if (!stateError && [state isKindOfClass:NSDictionary.class]) [controller syncAccessibilityControlFromState:state];
			}];
			return;
		}
		NSDictionary *state = (NSDictionary *)result;
		BOOL accepted = checkbox
			? ([state[@"checked"] isKindOfClass:NSNumber.class] && [state[@"checked"] boolValue] == [(NSNumber *)value boolValue])
			: ([state[@"value"] isKindOfClass:NSString.class] && [state[@"value"] isEqualToString:(NSString *)value]);
		if (!accepted) {
			NSDictionary *restore = checkbox ? @{@"checked": @([priorValue boolValue])} : @{@"value": ([priorValue isKindOfClass:NSString.class] ? priorValue : @"")};
			NSString *restoreScript = [NSString stringWithFormat:@"window.__opendesk.update(%@, %@)", CDJSONString(targetID), CDJSONString(restore)];
			[controller.webView evaluateJavaScript:restoreScript inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id restored, NSError *restoreError) {
				if (!restoreError && [restored isKindOfClass:NSDictionary.class]) [controller syncAccessibilityControlFromState:(NSDictionary *)restored];
			}];
			return;
		}
		[controller syncAccessibilityControlFromState:state];
		[controller emitType:([inputKind isEqualToString:@"text"] ? @"input" : @"change") target:targetID body:(checkbox ? @{@"checked": value} : @{@"value": value}) reason:nil];
	}];
}

- (void)setDragRegionsFromValue:(id)value {
	NSMutableArray<NSDictionary *> *regions = [NSMutableArray array];
	if ([value isKindOfClass:NSArray.class]) {
		for (id rawRegion in (NSArray *)value) {
			if (![rawRegion isKindOfClass:NSDictionary.class]) continue;
			NSDictionary *raw = (NSDictionary *)rawRegion;
			NSNumber *x = raw[@"x"];
			NSNumber *y = raw[@"y"];
			NSNumber *width = raw[@"width"];
			NSNumber *height = raw[@"height"];
			if (![x isKindOfClass:NSNumber.class] || ![y isKindOfClass:NSNumber.class] ||
				![width isKindOfClass:NSNumber.class] || ![height isKindOfClass:NSNumber.class]) continue;
			double xValue = x.doubleValue;
			double yValue = y.doubleValue;
			double widthValue = width.doubleValue;
			double heightValue = height.doubleValue;
			if (!isfinite(xValue) || !isfinite(yValue) || !isfinite(widthValue) ||
				!isfinite(heightValue) || widthValue <= 0 || heightValue <= 0) continue;
			if (self.trustedFrameless) {
				NSSize viewport = self.dragOverlay.trustedViewportSize;
				if (xValue < 0 || yValue < 0 || widthValue > viewport.width - xValue ||
					heightValue > viewport.height - yValue) continue;
			}
			[regions addObject:@{@"x": @(xValue), @"y": @(yValue),
				@"width": @(widthValue), @"height": @(heightValue)}];
		}
	}
	self.dragRegions = regions.copy;
	self.dragOverlay.regions = self.dragRegions;
	if (self.dragOverlay && self.webView && self.dragRegions.count > 0 && CDDragDebugEnabled()) {
		NSDictionary *region = self.dragRegions.firstObject;
		NSPoint overlayPoint = NSMakePoint([region[@"x"] doubleValue] + [region[@"width"] doubleValue] / 2,
			[region[@"y"] doubleValue] + [region[@"height"] doubleValue] / 2);
		NSView *rootView = self.webView.superview ?: self.webView;
		NSPoint rootPoint = [self.dragOverlay convertPoint:overlayPoint toView:rootView];
		NSView *hit = [rootView hitTest:rootPoint];
		CDDragDebug([NSString stringWithFormat:@"regions=%lu programmaticHit=%@ overlayPoint=(%.1f,%.1f) rootPoint=(%.1f,%.1f)",
			(unsigned long)self.dragRegions.count, hit == self.dragOverlay ? @"overlay" : NSStringFromClass(hit.class),
			overlayPoint.x, overlayPoint.y, rootPoint.x, rootPoint.y]);
	}
}

- (void)dragOverlayDidBeginAtScreenPoint:(NSPoint)point {
	if (self.closed || !self.draggable) return;
	self.dragActive = YES;
	self.dragStart = point;
	self.dragFrame = self.window.frame;
}

- (void)dragOverlayDidMoveToScreenPoint:(NSPoint)point {
	if (self.closed || !self.dragActive) return;
	NSRect frame = self.dragFrame;
	frame.origin.x += point.x - self.dragStart.x;
	frame.origin.y += point.y - self.dragStart.y;
	[self.window setFrame:frame display:YES];
}

- (void)dragOverlayDidEndAtScreenPoint:(NSPoint)point {
	if (self.closed || !self.dragActive) return;
	[self dragOverlayDidMoveToScreenPoint:point];
	__weak CDWindowController *weakSelf = self;
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDWindowController *controller = weakSelf;
		if (!controller || controller.closed || !controller.dragActive) return;
		controller.dragActive = NO;
		controller.revision += 1;
		[controller emitType:@"move" target:nil body:@{} reason:nil];
	});
}

- (void)refreshDragRegionsWithCompletion:(void (^)(NSError *error))completion {
	if (self.closed || !self.webView || self.trustedSchemeHandler) {
		if (completion) completion(nil);
		return;
	}
	__weak CDWindowController *weakSelf = self;
	[self.webView evaluateJavaScript:@"window.__opendesk.dragRects()" inFrame:nil
		inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id result, NSError *error) {
			CDWindowController *controller = weakSelf;
			if (!controller || controller.closed) {
				if (completion) completion(error);
				return;
			}
			if (!error) [controller setDragRegionsFromValue:result];
			if (completion) completion(error);
		}];
}

- (NSDictionary *)state {
    NSString *status = self.closed ? (self.closeEventEmitted ? @"closed" : @"closing") : (self.window.visible ? @"visible" : @"hidden");
	NSDictionary *evidence = CDWindowServerSnapshot(self.nativeWindowID);
	NSDictionary *bounds = evidence[@"bounds"];
	if (!bounds.count) bounds = CDBoundsFromNativeRect(self.window.frame);
	BOOL visible = !self.closed && self.window.visible;
    NSMutableDictionary *state = [@{
        @"id": self.windowID,
        @"sessionId": self.sessionID,
        @"status": status,
		@"visible": @(visible),
		@"bounds": bounds,
        @"alwaysOnTop": @(self.alwaysOnTop),
        @"draggable": @(self.draggable),
        @"hostPid": @(getpid()),
		@"nativeWindowId": @(self.nativeWindowID),
		@"surfaceClass": NSStringFromClass(self.window.class) ?: @"",
		@"borderless": ((self.window.styleMask & NSWindowStyleMaskTitled) == 0) ? @YES : @NO,
		@"nonActivatingPanel": ((self.window.styleMask & NSWindowStyleMaskNonactivatingPanel) != 0) ? @YES : @NO,
		@"excludedFromWindowCycle": ((self.window.collectionBehavior & NSWindowCollectionBehaviorIgnoresCycle) != 0) ? @YES : @NO,
		@"isPanel": [self.window isKindOfClass:NSPanel.class] ? @YES : @NO,
		@"screenOverlayLevel": self.window.level >= NSScreenSaverWindowLevel ? @YES : @NO,
		@"hostAccessory": NSApp.activationPolicy == NSApplicationActivationPolicyAccessory ? @YES : @NO,
		@"onScreen": @((BOOL)(visible && [evidence[@"onScreen"] boolValue])),
		@"layer": evidence[@"layer"] ?: @0,
		@"alpha": visible ? (evidence[@"alpha"] ?: @0) : @0,
        @"revision": @(self.revision),
        @"lastSequence": @(self.sequence),
    } mutableCopy];
    if (self.floatingToolbarView && self.window.screen) {
        state[@"workArea"] = CDBoundsFromNativeRect(self.window.screen.visibleFrame);
    }
    if (self.notificationView) state[@"notification"] = self.notificationView.state;
    return state;
}

- (void)emitType:(NSString *)type target:(NSString *)target body:(NSDictionary *)body reason:(NSString *)reason {
    self.sequence += 1;
    NSMutableDictionary *event = [@{
        @"sessionId": self.sessionID,
        @"windowId": self.windowID,
        @"type": type,
        @"sequence": @(self.sequence),
        @"timestamp": CDTimestamp(),
    } mutableCopy];
    if (target.length) event[@"targetId"] = target;
	if (body[@"value"]) event[@"value"] = body[@"value"];
	if (body[@"checked"] && body[@"checked"] != NSNull.null) event[@"checked"] = body[@"checked"];
	if ([body[@"bounds"] isKindOfClass:NSDictionary.class]) event[@"bounds"] = body[@"bounds"];
	if ([body[@"fields"] isKindOfClass:NSDictionary.class]) event[@"fields"] = body[@"fields"];
	if ([body[@"paths"] isKindOfClass:NSArray.class]) event[@"paths"] = body[@"paths"];
	if ([type isEqualToString:@"move"] || [type isEqualToString:@"resize"]) event[@"bounds"] = CDBoundsForWindow(self.window);
    if (reason.length) event[@"reason"] = reason;
    CDEmit(@{@"version": CDProtocolVersion, @"kind": @"event", @"event": event});
}

- (void)userContentController:(WKUserContentController *)userContentController didReceiveScriptMessage:(WKScriptMessage *)message {
    if (self.trustedSchemeHandler) {
     if (![self isTrustedMessage:message]) return;
     NSDictionary *body=message.body;
     if (self.trustedFrameless && [message.name isEqualToString:@"opendeskTrustedDrag"]) {
      id width = body[@"width"], height = body[@"height"], regions = body[@"regions"];
      if (![width isKindOfClass:NSNumber.class] || ![height isKindOfClass:NSNumber.class] ||
          ![regions isKindOfClass:NSArray.class] || [regions count] > 128) {
       [self setDragRegionsFromValue:nil]; return;
      }
      double w = [width doubleValue], h = [height doubleValue];
      if (!isfinite(w) || !isfinite(h) || w <= 0 || h <= 0 || w > INT_MAX || h > INT_MAX) {
       [self setDragRegionsFromValue:nil]; return;
      }
      self.dragOverlay.trustedViewportSize = NSMakeSize(w, h);
      [self setDragRegionsFromValue:regions];
      return;
     }
     if (![message.name isEqualToString:@"opendeskTrusted"]) return;
     if (![body[@"nonce"] isEqual:self.trustedNonce]) return;
     if ([body[@"kind"] isEqual:@"ready"]) { self.bridgeReady=YES; [self completeCreateIfReady]; return; }
     if (![body[@"kind"] isEqual:@"message"] || ![body[@"json"] isKindOfClass:NSString.class]) return;
     NSData *data=[body[@"json"] dataUsingEncoding:NSUTF8StringEncoding];
     if (data.length>65536) return;
     id value=[NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil];
     if (CDTrustedJSON(value)) [self emitType:@"message" target:nil body:@{@"value":value} reason:nil];
     return;
    }
    if (![message.name isEqualToString:@"opendesk"] || !message.frameInfo.mainFrame || ![message.body isKindOfClass:NSDictionary.class] || self.closed) return;
    NSDictionary *body = (NSDictionary *)message.body;
    NSString *type = body[@"type"];
	if (![type isKindOfClass:NSString.class]) return;
	if ([type isEqualToString:@"ready"]) {
		[self setDragRegionsFromValue:body[@"dragRects"]];
		if ([self.window isKindOfClass:CDDialogWindow.class]) {
			if (![self fitHostDialogToContentLayout:body[@"dialogLayout"]]) {
				NSError *error = [NSError errorWithDomain:@"OpenDeskDialog" code:1
					userInfo:@{NSLocalizedDescriptionKey: @"native Dialog content layout was invalid"}];
				[self failInitialNavigation:error];
				return;
			}
			__weak CDWindowController *weakSelf = self;
			[self.webView evaluateJavaScript:@"window.__opendesk.states()" inFrame:nil
				inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id result, NSError *error) {
					CDWindowController *controller = weakSelf;
					if (!controller || controller.closed) return;
					if (error || ![result isKindOfClass:NSArray.class]) {
						NSError *layoutError = error ?: [NSError errorWithDomain:@"OpenDeskDialog" code:2
							userInfo:@{NSLocalizedDescriptionKey: @"native Dialog controls could not be measured after fitting"}];
						[controller failInitialNavigation:layoutError];
						return;
					}
					[controller syncAccessibilityControlsFromValue:result];
					controller.bridgeReady = YES;
					[controller completeCreateIfReady];
				}];
			return;
		}
		[self syncAccessibilityControlsFromValue:body[@"controls"]];
		self.bridgeReady = YES;
		[self completeCreateIfReady];
		return;
	}
	if ([type isEqualToString:@"click"] || [type isEqualToString:@"input"] || [type isEqualToString:@"change"]) {
		NSString *targetID = body[@"targetId"];
		if (![targetID isKindOfClass:NSString.class] || ![self.controlIDs containsObject:targetID]) return;
		if ([type isEqualToString:@"input"] || [type isEqualToString:@"change"]) {
			[self syncAccessibilityInputValue:body[@"value"] checked:body[@"checked"] targetID:targetID];
		}
		[self emitType:type target:targetID body:body reason:nil];
		return;
    }
	if ([type hasPrefix:@"measurement."]) {
		NSString *targetID = body[@"targetId"];
		if (self.measurementTarget.length && [targetID isKindOfClass:NSString.class] && [targetID isEqualToString:self.measurementTarget] && [body[@"fields"] isKindOfClass:NSDictionary.class]) {
			[self emitType:type target:targetID body:body reason:nil];
		}
		return;
	}
	if ([type isEqualToString:@"key"]) {
		if (self.keyEvents && [body[@"fields"] isKindOfClass:NSDictionary.class]) [self emitType:@"key" target:nil body:body reason:nil];
		return;
	}
	if ([type isEqualToString:@"dialogCancel"]) {
		// This message is emitted only by the native, fixed Dialog bridge. It
		// preserves the user-close semantics instead of exposing a new public
		// Custom UI event type or accepting caller-supplied script behavior.
		[self.window close];
	}
}

- (void)windowDidMove:(NSNotification *)notification {
    [self cancelTrustedMenu];
    [self.floatingToolbarView invalidateTooltips];
    if (!self.dragActive && !self.closed && !self.replacingToolbar) {
        self.revision += 1;
        [self emitType:@"move" target:nil body:@{} reason:nil];
    }
}

- (void)windowWillMove:(NSNotification *)notification {
    [self cancelTrustedMenu];
}

- (void)windowDidChangeScreen:(NSNotification *)notification {
    [self cancelTrustedMenu];
}

- (NSSize)windowWillResize:(NSWindow *)window toSize:(NSSize)size {
    [self cancelTrustedMenu];
	// The direct setFrame:display: used by setBounds bypasses this delegate.
	if ([window isKindOfClass:CDTrustedFloatingPanel.class] && (window.styleMask & NSWindowStyleMaskResizable)) {
		size.height = NSHeight(window.frame);
	}
	return size;
}

- (void)windowDidResize:(NSNotification *)notification {
    [self cancelTrustedMenu];
    [self.floatingToolbarView invalidateTooltips];
    if (!self.closed && !self.dialogLayoutFitting && !self.replacingToolbar) {
        self.revision += 1;
        [self emitType:@"resize" target:nil body:@{} reason:nil];
		if (self.webView) [self refreshDragRegionsWithCompletion:nil];
    }
}

- (void)windowDidResignKey:(NSNotification *)notification {
    [self cancelTrustedMenu];
	[self.floatingToolbarView redrawKeyboardFocus];
	if (self.closed || !self.interactionGroup.length || !self.window.visible) return;
	dispatch_async(dispatch_get_main_queue(), ^{
		if (self.closed || self.window.isKeyWindow || !self.window.visible) return;
		NSWindow *next = NSApp.keyWindow;
		if (CDInteractionGroupContainsWindow(self, next)) return;
		[self emitType:@"interactionOutside" target:nil body:@{} reason:(next ? @"outsideGroup" : @"appDeactivated")];
	});
}

- (void)windowDidBecomeKey:(NSNotification *)notification {
	self.presentationOrder = ++CDPresentationSequence;
	[self.floatingToolbarView redrawKeyboardFocus];
}

- (void)windowWillMiniaturize:(NSNotification *)notification {
    [self cancelTrustedMenu];
	// Promote before the animation so an accessory NSPanel has a Dock owner.
	self.miniaturizing = YES;
	self.presentationOrder = ++CDPresentationSequence;
	[self.floatingToolbarView invalidateTooltips];
	[self.floatingToolbarView setAnimationsActive:NO];
	CDSyncDockPresentation();
}

- (void)windowDidMiniaturize:(NSNotification *)notification {
	self.miniaturizing = NO;
	self.revision += 1;
	CDSyncDockPresentation();
}

- (void)windowDidDeminiaturize:(NSNotification *)notification {
	self.miniaturizing = NO;
	self.presentationOrder = ++CDPresentationSequence;
	self.revision += 1;
	[self.floatingToolbarView setAnimationsActive:!self.hiddenByOwner];
	CDSyncDockPresentation();
}

- (void)windowWillClose:(NSNotification *)notification {
    [self cancelTrustedMenu];
	if (self.closed) return;
	[self clearTrustedFocusOwner];
	self.closed = YES;
	self.miniaturizing = NO;
	CDSyncDockPresentation();
	[self stopMeasurementKeyboardMonitor];
	self.dragActive = NO;
	self.dragOverlay.enabled = NO;
	self.dragOverlay.dragDelegate = nil;
	[self.floatingToolbarView releaseResources];
	[self.notificationView dispose];
    if (self.notificationView) CDReflowBottomNotifications(self.sessionID);
	for (CDWebAccessibilityButtonProxy *button in self.webAccessibilityButtons.allValues) button.eventDelegate = nil;
	for (CDWebAccessibilityInputProxy *input in self.webAccessibilityInputs.allValues) input.eventDelegate = nil;
	self.contentView.nativeAccessibilityChildren = @[];
	[self.webIconOverlay clear];
    self.revision += 1;
 [self.webView stopLoading];
 [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"opendeskTrusted" contentWorld:WKContentWorld.pageWorld];
 [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"opendeskTrustedMenu" contentWorld:WKContentWorld.pageWorld];
	if (self.trustedFrameless) {
		[self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"opendeskTrustedDrag" contentWorld:WKContentWorld.defaultClientWorld];
	}
 [self.webView.configuration.userContentController removeAllUserScripts];
 self.trustedSchemeHandler.html=nil;
 self.trustedNonce=nil;
 self.webView.navigationDelegate=nil;
 self.webView.UIDelegate=nil;
 [self.webView.configuration.userContentController removeAllContentRuleLists];
	[self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"opendesk" contentWorld:WKContentWorld.defaultClientWorld];
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDFinalizeClosedWindow(self, 0);
	});
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    [self cancelTrustedMenu];
	if (!self.programmaticClose && self.managedClose) {
		[self.webView callAsyncJavaScript:@"window.__opendeskTrustedReceive(nonce,json);"
			arguments:@{@"nonce":self.trustedNonce, @"json":@"{\"v\":1,\"type\":\"closeRequest\"}"}
			inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
		return NO;
	}
	if (self.programmaticClose) return YES;
	if (self.appOwned && [self.appCloseBehavior isEqualToString:@"quit"]) {
		// Keep the real window alive until the App Mode quit guard has finished.
		[self emitType:@"appQuit" target:nil body:@{} reason:@"window-close"];
		return NO;
	}
	[self restoreTrustedOwnerFocus];
	if (![self.appCloseBehavior isEqualToString:@"hide"]) return YES;
	// A user X in App Mode hide policy keeps this exact NSWindow and its WKWebView
	// alive. Programmatic/session close paths set programmaticClose and bypass it.
	self.hiddenByOwner = YES;
	if (sender.isMiniaturized) [sender deminiaturize:nil];
	[sender orderOut:nil];
	self.revision += 1;
	CDSyncDockPresentation();
	[self emitType:@"appWindowHidden" target:nil body:@{} reason:@"user"];
	return NO;
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    [self cancelTrustedMenu];
    BOOL linked = self.trustedFocusActivationObserver != nil;
    [self restoreTrustedOwnerFocus];
	if (self.trustedFrameless) [self setDragRegionsFromValue:nil];
	if (self.createRequestID.length) {
		[self failInitialNavigation:[NSError errorWithDomain:@"OpenDeskTrusted" code:2 userInfo:@{NSLocalizedDescriptionKey:@"Web content process terminated during initialization"}]];
	} else if (self.managedClose || linked) {
		self.programmaticClose = YES;
		[self.window close];
	}
}

- (void)webView:(WKWebView *)webView didStartProvisionalNavigation:(WKNavigation *)navigation {
    [self cancelTrustedMenu];
    [self clearTrustedFocusOwner];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
	self.navigationFinished = YES;
	[self completeCreateIfReady];
}

- (void)completeCreateIfReady {
	if (self.closed || !self.createRequestID.length || !self.navigationFinished || !self.bridgeReady) return;
	CDRespond(self.createRequestID, self.state);
	self.createRequestID = nil;
}

- (void)failInitialNavigation:(NSError *)error {
	if (self.closed || !self.createRequestID.length) return;
	self.createFailureMessage = error.localizedDescription ?: @"custom UI document failed to load";
	self.programmaticClose = YES;
	[self.window close];
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
	[self failInitialNavigation:error];
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
	[self failInitialNavigation:error];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
	BOOL mainFrame = navigationAction.targetFrame == nil || navigationAction.targetFrame.mainFrame;
	BOOL allowed = NO;
	if (mainFrame && !self.initialNavigationStarted) {
		self.initialNavigationStarted = YES;
		allowed = self.trustedSchemeHandler ? (navigationAction.targetFrame != nil && navigationAction.targetFrame.mainFrame &&
       [navigationAction.request.URL.absoluteString isEqualToString:self.trustedSchemeHandler.url.absoluteString]) : YES;
	}
    if (@available(macOS 11.3, *)) { if (self.trustedSchemeHandler && navigationAction.shouldPerformDownload) allowed=NO; }
    decisionHandler(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

// Trusted app windows never create another WebView or expose file pickers.
- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features { return nil; }
- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completionHandler { completionHandler(nil); }

- (void)webView:(WKWebView *)webView decidePolicyForNavigationResponse:(WKNavigationResponse *)response decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
 if (self.trustedSchemeHandler) {
  BOOL allowed=response.isForMainFrame && response.canShowMIMEType &&
    [response.response.URL.absoluteString isEqualToString:self.trustedSchemeHandler.url.absoluteString] &&
    [response.response.MIMEType isEqualToString:@"text/html"];
  decisionHandler(allowed ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel); return;
 }
 decisionHandler(WKNavigationResponsePolicyAllow);
}

@end

#import "window_presentation_darwin.h"

static BOOL CDTryFinalizeClosedWindow(CDWindowController *controller) {
	if (controller.closeEventEmitted) return YES;
	if (!controller.closed) return NO;
	NSString *key = CDWindowKey(controller.sessionID, controller.windowID);
	if (CDWindows[key] != controller) return NO;
	if (controller.floatingToolbarView) {
		// A closed AppKit window remains owned until a readable WindowServer
		// enumeration excludes the original native ID.
		if (controller.window.visible || !CDWindowServerConfirmsOffscreen(controller.nativeWindowID)) return NO;
	} else {
		NSDictionary *evidence = CDWindowServerSnapshot(controller.nativeWindowID);
		if ([evidence[@"onScreen"] boolValue]) return NO;
	}
	controller.closeEventEmitted = YES;
	[controller emitType:@"close" target:nil body:@{} reason:(controller.notificationView.closeReason ?: (controller.programmaticClose ? @"script" : @"user"))];
	if (controller.notificationView) {
		if (!CDClosedNotifications) CDClosedNotifications = [NSMutableDictionary dictionary];
		CDClosedNotifications[key] = controller.state;
		while (CDClosedNotifications.count > 64) [CDClosedNotifications removeObjectForKey:CDClosedNotifications.allKeys.firstObject];
	}
	[CDWindows removeObjectForKey:key];
	CDSyncDockPresentation();
	// Explicit rejection of a registered create is terminal. The driver must
	// consume the close event before it sees the rejection and retires its sink.
	if (controller.createRequestID.length) {
		CDFail(controller.createRequestID, @"UI_DRIVER_FAILURE", @"create", controller.windowID, nil,
			controller.createFailureMessage ?: @"custom UI window closed before its document became ready");
		controller.createRequestID = nil;
	}
	return YES;
}

static void CDFinalizeClosedWindow(CDWindowController *controller, NSUInteger attempt) {
	if (CDTryFinalizeClosedWindow(controller) || attempt >= 500) return;
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDFinalizeClosedWindow(controller, attempt + 1);
	});
}

static void CDFailCreateIfNotReady(CDWindowController *controller, NSUInteger attempt) {
	if (controller.closed || !controller.createRequestID.length) return;
	if (controller.navigationFinished && controller.bridgeReady) {
		[controller completeCreateIfReady];
		return;
	}
	if (attempt >= 500) {
		controller.createFailureMessage = @"custom UI document and isolated bridge did not become ready";
		controller.programmaticClose = YES;
		[controller.window close];
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDFailCreateIfNotReady(controller, attempt + 1);
	});
}

static CDWindowController *CDFindWindow(NSDictionary *request, NSString *requestID, NSString *operation) {
    NSString *windowID = request[@"windowId"] ?: @"";
    CDWindowController *controller = CDWindows[CDWindowKey(request[@"sessionId"], windowID)];
    if (!controller) {
        CDFail(requestID, @"NOT_FOUND", operation, windowID, nil, @"custom UI window was not found");
    }
    return controller;
}

static BOOL CDWebViewHasFirstResponder(CDWindowController *controller) {
	NSResponder *responder = controller.window.firstResponder;
	return responder == controller.webView || ([responder isKindOfClass:NSView.class] &&
		[(NSView *)responder isDescendantOf:controller.webView]);
}

static void CDRespondWhenVisible(CDWindowController *controller, NSString *requestID, BOOL focus, NSUInteger attempt) {
	NSDictionary *state = controller.state;
	BOOL onScreen = [state[@"onScreen"] boolValue] && [state[@"alpha"] doubleValue] > 0;
	if (onScreen && (!focus || (controller.window.isKeyWindow && CDWebViewHasFirstResponder(controller)))) {
		if (focus) {
			NSMutableDictionary *confirmedState = state.mutableCopy;
			confirmedState[@"focusConfirmed"] = @YES;
			state = confirmedState;
		}
		CDRespond(requestID, state);
		return;
	}
	if (attempt >= 100) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", @"show", controller.windowID, nil,
			onScreen ? @"the trusted panel did not become key with WebKit as first responder" : @"WindowServer did not report the custom UI window on screen");
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDRespondWhenVisible(controller, requestID, focus, attempt + 1);
	});
}

static void CDRespondWhenToolbarHidden(CDWindowController *controller, NSString *requestID,
									  CGWindowID windowID, uint64_t generation, NSTimeInterval deadline) {
	if (controller.closed || !controller.hiddenByOwner || controller.nativeWindowID != windowID ||
		controller.ownerVisibilityGeneration != generation) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", @"hide", controller.windowID, nil, @"toolbar hide was superseded");
		return;
	}
	if (NSProcessInfo.processInfo.systemUptime < deadline && !controller.window.visible &&
		CDWindowServerConfirmsOffscreen(windowID) && NSProcessInfo.processInfo.systemUptime < deadline) {
		CDRespond(requestID, controller.state);
		return;
	}
	if (NSProcessInfo.processInfo.systemUptime >= deadline) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", @"hide", controller.windowID, nil,
			@"AppKit and WindowServer did not confirm that the toolbar was hidden");
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDRespondWhenToolbarHidden(controller, requestID, windowID, generation, deadline);
	});
}

static BOOL CDBoundsMatch(NSDictionary *actual, NSDictionary *expected) {
	if (!actual || !expected) return NO;
	for (NSString *key in @[@"x", @"y", @"width", @"height"]) {
		if (fabs([actual[key] doubleValue] - [expected[key] doubleValue]) > 0.5) return NO;
	}
	return YES;
}

static void CDRespondWhenBoundsMatch(CDWindowController *controller, NSString *requestID,
										 NSString *operation, NSDictionary *expected, NSUInteger attempt) {
	NSDictionary *actual = CDBoundsForWindow(controller.window);
	if (actual.count && CDBoundsMatch(actual, expected)) {
		[controller refreshDragRegionsWithCompletion:^(NSError *error) {
			if (error) {
					CDFail(requestID, @"UI_DRIVER_FAILURE", operation, controller.windowID, nil,
					error.localizedDescription ?: @"failed to refresh custom UI drag regions");
				return;
			}
			CDRespond(requestID, controller.state);
		}];
		return;
	}
	if (attempt >= 100) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", operation, controller.windowID, nil, @"WindowServer did not apply the requested custom UI bounds");
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDRespondWhenBoundsMatch(controller, requestID, operation, expected, attempt + 1);
	});
}

static void CDRespondWhenClosed(CDWindowController *controller, NSString *requestID, NSUInteger attempt) {
	if (CDTryFinalizeClosedWindow(controller)) {
		CDRespond(requestID, controller.state);
		return;
	}
	if (attempt >= 100) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", @"close", controller.windowID, nil, @"WindowServer did not confirm the custom UI window was offscreen after close");
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDRespondWhenClosed(controller, requestID, attempt + 1);
	});
}

static void CDRespondWhenLayerMatches(CDWindowController *controller, NSString *requestID, NSInteger expectedLayer, NSUInteger attempt) {
	NSDictionary *evidence = CDWindowServerSnapshot(controller.nativeWindowID);
	if (evidence.count && [evidence[@"layer"] integerValue] == expectedLayer) {
		CDRespond(requestID, controller.state);
		return;
	}
	if (attempt >= 100) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", @"setAlwaysOnTop", controller.windowID, nil, @"WindowServer did not apply the requested window layer");
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDRespondWhenLayerMatches(controller, requestID, expectedLayer, attempt + 1);
	});
}

static void CDRespondWhenSessionClosed(NSArray<CDWindowController *> *controllers, NSString *requestID, NSUInteger attempt) {
	BOOL allClosed = YES;
	for (CDWindowController *controller in controllers) {
		if (!CDTryFinalizeClosedWindow(controller)) allClosed = NO;
	}
	if (allClosed) {
		NSMutableArray *states = [NSMutableArray arrayWithCapacity:controllers.count];
		for (CDWindowController *controller in controllers) {
			[states addObject:controller.state];
		}
		CDRespond(requestID, states);
		return;
	}
	if (attempt >= 100) {
		CDFail(requestID, @"UI_DRIVER_FAILURE", @"closeSession", nil, nil, @"WindowServer did not confirm the custom UI windows were offscreen after closing the session");
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
		CDRespondWhenSessionClosed(controllers, requestID, attempt + 1);
	});
}


// Bottom anchors form independent, session/screen/placement-scoped groups.
static BOOL CDBottomNotificationAnchor(NSDictionary *p) {
    return [p[@"mode"] isEqual:@"anchor"] && [p[@"vertical"] isEqual:@"bottom"];
}
static BOOL CDPlaceBottomNotificationStack(CDWindowController *c, NSDictionary *p, NSRect work, NSSize size, NSString **error) {
    NSMutableArray<CDWindowController *> *group = [NSMutableArray arrayWithObject:c];
    for (CDWindowController *other in CDWindows.allValues) {
        if (other != c && other.notificationView && !other.closed && [other.sessionID isEqual:c.sessionID] &&
            other.notificationScreen == c.notificationScreen && [other.notificationPosition isEqual:p]) [group addObject:other];
    }
    [group sortUsingComparator:^NSComparisonResult(CDWindowController *a, CDWindowController *b) {
        return a.notificationSlot < b.notificationSlot ? NSOrderedAscending : a.notificationSlot > b.notificationSlot ? NSOrderedDescending : NSOrderedSame;
    }];
    NSMutableArray<NSValue *> *frames = [NSMutableArray array];
    CGFloat offset = 0, margin = p[@"margin"] ? [p[@"margin"] doubleValue] : 24;
    NSString *horizontal = p[@"horizontal"];
    for (CDWindowController *member in group) {
        NSSize measured = member == c ? size : member.window.frame.size;
        CGFloat x = [horizontal isEqual:@"left"] ? NSMinX(work)+margin : [horizontal isEqual:@"right"] ? NSMaxX(work)-measured.width-margin : NSMidX(work)-measured.width/2;
        NSRect frame = NSMakeRect(x, NSMinY(work)+margin+offset, measured.width, measured.height);
        if (!NSContainsRect(work,frame)) { if (error) *error=@"notification stack cannot fit display work area"; return NO; }
        [frames addObject:[NSValue valueWithRect:frame]];
        offset += measured.height + 8;
    }
    // Commit only after every measured rectangle fits; failed updates move none.
    for (NSUInteger i=0; i<group.count; i++) {
        CDWindowController *member = group[i];
        member.notificationView.positionAdjustment = @"";
        NSRect frame = frames[i].rectValue;
        if (!NSEqualRects(member.window.frame,frame)) [member.window setFrame:frame display:member.window.visible];
    }
    return YES;
}
static void CDReflowBottomNotifications(NSString *session) {
    for (CDWindowController *member in CDWindows.allValues) {
        if (!member.closed && member.notificationView && [member.sessionID isEqual:session] && CDBottomNotificationAnchor(member.notificationPosition)) {
            NSRect work = (member.notificationScreen ?: CDPrimaryScreen()).visibleFrame;
            CDPlaceBottomNotificationStack(member,member.notificationPosition,work,member.window.frame.size,nil);
        }
    }
}

// Notification positions are resolved from native screen work areas. An auto
// target is chosen once, never reselected by a subsequent message update.
static BOOL CDPlaceNotification(CDWindowController *c, NSDictionary *p, BOOL resolve, NSSize size, NSString **error) {
    NSString *mode = p[@"mode"] ?: @"auto";
    if (resolve) {
        c.notificationPosition = p;
        c.notificationScreen = [p[@"display"] isEqual:@"primary"] ? CDPrimaryScreen() : CDActiveDialogScreen();
        c.notificationTarget = nil;
        if ([mode isEqual:@"relative"]) c.notificationTarget = p[@"target"];
        if ([mode isEqual:@"auto"]) {
            NSMutableArray *targets = [NSMutableArray array];
            for (CDWindowController *target in CDWindows.allValues) {
                if ([target.sessionID isEqual:c.sessionID] && target.floatingToolbarView && target.window.visible && !target.closed) [targets addObject:target];
            }
            if (targets.count == 1) c.notificationTarget = ((CDWindowController *)targets.firstObject).windowID;
        }
    }
    CDWindowController *target = c.notificationTarget.length ? CDWindows[CDWindowKey(c.sessionID, c.notificationTarget)] : nil;
    if (target && !target.closed && target.window.visible) c.notificationScreen = target.window.screen ?: c.notificationScreen;
    if (![NSScreen.screens containsObject:c.notificationScreen]) c.notificationScreen = CDPrimaryScreen();
    NSRect work = (c.notificationScreen ?: CDPrimaryScreen()).visibleFrame;
    if (NSWidth(work) < size.width + 32 || NSHeight(work) < size.height + 32) {
        if (error) *error = @"display work area cannot fit notification"; return NO;
    }
    if (CDBottomNotificationAnchor(p)) return CDPlaceBottomNotificationStack(c,p,work,size,error);
    CGFloat stackOffset = 0;
    if ([mode isEqual:@"auto"]) {
        for (CDWindowController *existing in CDWindows.allValues) {
            if (existing == c || !existing.notificationView || existing.closed || ![existing.sessionID isEqual:c.sessionID]
                || existing.notificationSlot >= c.notificationSlot || ![existing.notificationPosition[@"mode"] isEqual:@"auto"]) continue;
            stackOffset += NSHeight(existing.window.frame) + 8;
        }
    }
    NSRect frame = NSMakeRect(NSMidX(work)-size.width/2, NSMinY(work)+24+stackOffset, size.width, size.height);
    NSString *adjustment = @"";
    if ([mode isEqual:@"absolute"]) {
        frame = CDNativeRect(@{@"x":p[@"x"],@"y":p[@"y"],@"width":@(size.width),@"height":@(size.height)});
        // Select the monitor containing the declared point, not the mouse.
        for (NSScreen *screen in NSScreen.screens) if (NSContainsRect(screen.visibleFrame, frame)) { work=screen.visibleFrame; c.notificationScreen=screen; break; }
        if (!NSContainsRect(work, frame)) { if (error) *error=@"absolute notification lies outside a work area"; return NO; }
    } else if ([mode isEqual:@"anchor"]) {
        CGFloat margin = p[@"margin"] ? [p[@"margin"] doubleValue] : 24;
        NSString *h=p[@"horizontal"], *v=p[@"vertical"];
        frame.origin.x = [h isEqual:@"left"] ? NSMinX(work)+margin : [h isEqual:@"right"] ? NSMaxX(work)-size.width-margin : NSMidX(work)-size.width/2;
        frame.origin.y = [v isEqual:@"top"] ? NSMaxY(work)-size.height-margin : [v isEqual:@"bottom"] ? NSMinY(work)+margin : NSMidY(work)-size.height/2;
        if (!NSContainsRect(work, frame)) { if (error) *error=@"notification anchor does not fit work area"; return NO; }
    } else if (c.notificationTarget.length) {
        if (target && !target.closed && target.window.visible) {
            NSRect t=target.window.frame;
            CGFloat gap=p[@"gap"] ? [p[@"gap"] doubleValue] : 8;
            NSString *side=p[@"side"] ?: @"bottom", *align=p[@"align"] ?: @"center";
            NSRect (^place)(NSString *) = ^NSRect(NSString *which) {
                NSRect r=NSMakeRect(NSMidX(t)-size.width/2, NSMidY(t)-size.height/2, size.width,size.height);
                if ([which isEqual:@"bottom"] || [which isEqual:@"top"]) {
                    if ([align isEqual:@"start"]) r.origin.x=NSMinX(t);
                    if ([align isEqual:@"end"]) r.origin.x=NSMaxX(t)-size.width;
                    r.origin.y=[which isEqual:@"bottom"] ? NSMinY(t)-size.height-gap-stackOffset : NSMaxY(t)+gap+stackOffset;
                } else {
                    if ([align isEqual:@"start"]) r.origin.y=NSMaxY(t)-size.height;
                    if ([align isEqual:@"end"]) r.origin.y=NSMinY(t);
                    r.origin.x=[which isEqual:@"left"] ? NSMinX(t)-size.width-gap : NSMaxX(t)+gap;
                }
                return r;
            };
            NSRect proposed=place(side);
            if (!NSContainsRect(work,proposed)) {
                NSString *opposite=@{@"bottom":@"top",@"top":@"bottom",@"left":@"right",@"right":@"left"}[side];
                proposed=place(opposite);
                adjustment=[@"flipped-" stringByAppendingString:opposite];
            }
            if (NSContainsRect(work,proposed)) frame=proposed; else adjustment=@"work-area-fallback";
        } else adjustment=@"target-unavailable";
    }
    if (!NSContainsRect(work,frame)) { if(error)*error=@"notification stack cannot fit display work area";return NO; }
    c.notificationView.positionAdjustment=adjustment;
    if (!NSEqualRects(c.window.frame,frame)) [c.window setFrame:frame display:c.window.visible];
    return YES;
}

static void CDCreateNotification(NSDictionary *request, NSString *requestID) {
    NSDictionary *spec=request[@"payload"], *notice=spec[@"notification"];
    if (![CDNotificationView validateImageForSpec:notice]) {
        CDFail(requestID,@"INVALID_SPEC",@"create",request[@"windowId"],nil,@"notification image could not be decoded"); return;
    }
    NSSize preferredSize = [CDNotificationView preferredSizeForSpec:notice];
    CDWindowController *c=[CDWindowController new];
    c.sessionID=request[@"sessionId"]; c.windowID=request[@"windowId"]; c.kind=@"notification";
    c.alwaysOnTop=YES; c.draggable=NO; c.revision=1; c.controlIDs=[NSSet set];
    NSMutableIndexSet *used=[NSMutableIndexSet indexSet];
    for(CDWindowController *existing in CDWindows.allValues) if(existing.notificationView && [existing.sessionID isEqual:c.sessionID]) [used addIndex:existing.notificationSlot];
    NSInteger slot=0;while([used containsIndex:slot])slot++;
    if(slot>=3){CDFail(requestID,@"UI_BUSY",@"create",c.windowID,nil,@"at most three notifications may be open");return;}
    c.notificationSlot=slot;
    NSPanel *panel=[[NSPanel alloc] initWithContentRect:NSMakeRect(0,0,preferredSize.width,preferredSize.height)
        styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
    panel.releasedWhenClosed=NO; panel.hidesOnDeactivate=NO; panel.floatingPanel=YES;
    // A transient panel must report its placed geometry without AppKit's zoom.
    panel.animationBehavior=NSWindowAnimationBehaviorNone;
    panel.becomesKeyOnlyIfNeeded=YES; panel.level=NSStatusWindowLevel;
    panel.collectionBehavior=NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorFullScreenAuxiliary;
    // Treat the transparent frame as composited even when the panel is wholly
    // click-through. Otherwise WindowServer may omit a compact passive panel's
    // content layer from capture; the layer still owns the rounded alpha mask.
    panel.opaque=YES; panel.backgroundColor=NSColor.clearColor; panel.hasShadow=YES;
    panel.appearance=[NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    panel.ignoresMouseEvents=![notice[@"closable"] boolValue];
    c.window=panel; c.nativeWindowID=(CGWindowID)panel.windowNumber;
    c.notificationView=[[CDNotificationView alloc] initWithSpec:notice]; panel.contentView=c.notificationView;
    NSString *placementError=nil;
    if (!CDPlaceNotification(c,notice[@"position"],YES,preferredSize,&placementError)) {
        [c.notificationView dispose]; [panel close];
        CDFail(requestID,@"INVALID_SPEC",@"create",c.windowID,nil,placementError); return;
    }
    __weak CDWindowController *weak=c;
    c.notificationView.didClose=^(NSString *reason) {
        CDWindowController *strong=weak;
        if (!strong || strong.closed) return;
        strong.notificationView.closeReason=reason; [strong.window close];
    };
    c.notificationView.followPosition=^{
        CDWindowController *strong=weak;
        if (!strong || strong.closed || !strong.window.visible) return;
        NSDictionary *position=strong.notificationPosition;
        if (CDBottomNotificationAnchor(position) || [position[@"mode"] isEqual:@"auto"] || ([position[@"mode"] isEqual:@"relative"] && [position[@"follow"] boolValue])) {
            NSString *error=nil;
            if (!CDPlaceNotification(strong,position,NO,strong.window.frame.size,&error) && CDBottomNotificationAnchor(position)) {
                strong.notificationView.closeReason=@"placement-unavailable";
                [strong.window close];
            }
        }
    };
    panel.delegate=c;
    CDWindows[CDWindowKey(c.sessionID,c.windowID)]=c;
    CDRespond(requestID,c.state);
}

static void CDHandleCreate(NSDictionary *request, NSString *requestID) {
    NSDictionary *spec = request[@"payload"];
    NSString *sessionID = request[@"sessionId"] ?: @"";
    NSString *windowID = request[@"windowId"] ?: spec[@"id"];
    NSString *key = CDWindowKey(sessionID, windowID);
    if (CDWindows[key]) {
        CDFail(requestID, @"DUPLICATE_ID", @"create", windowID, nil, @"window id already exists");
        return;
    }
    if ([spec[@"notification"] isKindOfClass:NSDictionary.class]) {
        CDCreateNotification(request, requestID); return;
    }
    NSDictionary *bounds = spec[@"bounds"];
    if (![bounds isKindOfClass:NSDictionary.class]) {
        CDFail(requestID, @"INVALID_SPEC", @"create", windowID, nil, @"window bounds are required");
        return;
    }
	NSDictionary *toolbarSpec = [spec[@"toolbar"] isKindOfClass:NSDictionary.class] ? spec[@"toolbar"] : nil;
	BOOL isNativeToolbar = toolbarSpec != nil;
	BOOL toolbarNeedsKeyboard = isNativeToolbar && [CDToolbarView requiresKeyboardActivationForSpec:toolbarSpec];
	BOOL keyboardNavigation = [toolbarSpec[@"keyboardNavigation"] boolValue];
	if (isNativeToolbar) bounds = [CDToolbarView contentBoundsForSpec:toolbarSpec position:bounds];
    NSString *kind = spec[@"kind"] ?: @"normal";
	// Host-owned Dialog frames deliberately keep the compact, non-resizable
	// AppKit alert shape. Public Custom UI windows retain their existing normal
	// window chrome and resize behavior.
	BOOL isHostDialog = [spec[@"centerOnActiveDisplay"] boolValue];
	BOOL isMeasurement = [kind isEqualToString:@"measurement"];
	BOOL isReferenceSelection = [kind isEqualToString:@"reference-selection"];
	BOOL frameless = [spec[@"chrome"] isEqualToString:@"none"];
	BOOL trusted = [spec[@"trustedContent"] isKindOfClass:NSDictionary.class];
	BOOL trustedFrameless = trusted && frameless && [kind isEqualToString:@"floating"];
	BOOL resizableWidth = trustedFrameless && [spec[@"resizableWidth"] boolValue];
	CGFloat cornerRadius = 0;
	id radius = spec[@"cornerRadius"];
	if (radius) {
		if (![radius isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)radius) == CFBooleanGetTypeID()) {
			CDFail(requestID, @"INVALID_SPEC", @"create", windowID, nil, @"cornerRadius must be a number");
			return;
		}
		cornerRadius = [radius doubleValue];
		if (!isfinite(cornerRadius) || cornerRadius < 0 || cornerRadius > 32 || (cornerRadius > 0 && !trustedFrameless)) {
			CDFail(requestID, @"INVALID_SPEC", @"create", windowID, nil, @"cornerRadius requires 0–32 points and trusted floating chrome none for positive values");
			return;
		}
	}
    NSWindowStyleMask style = frameless ? NSWindowStyleMaskBorderless : (NSWindowStyleMaskTitled | NSWindowStyleMaskClosable);
	if (!frameless && !isHostDialog) style |= NSWindowStyleMaskMiniaturizable;
	if (!frameless && !isHostDialog && !isNativeToolbar) style |= NSWindowStyleMaskResizable;
    NSRect frame = CDNativeRect(bounds);
	if ([spec[@"centerOnActiveDisplay"] boolValue]) {
		frame = CDCenteredDialogRect(frame);
	}
    NSWindow *window;
	if (isMeasurement) {
		CDMeasurementPanel *panel = [[CDMeasurementPanel alloc] initWithContentRect:frame
			styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
			backing:NSBackingStoreBuffered defer:NO];
		panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorTransient | NSWindowCollectionBehaviorIgnoresCycle;
		panel.floatingPanel = YES;
		panel.becomesKeyOnlyIfNeeded = NO;
		panel.hidesOnDeactivate = NO;
		panel.titleVisibility = NSWindowTitleHidden;
		panel.titlebarAppearsTransparent = YES;
		window = panel;
	} else if (isReferenceSelection) {
		CDReferenceSelectionPanel *panel = [[CDReferenceSelectionPanel alloc] initWithContentRect:frame
			styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
			backing:NSBackingStoreBuffered defer:NO];
		panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorTransient | NSWindowCollectionBehaviorIgnoresCycle;
		panel.floatingPanel = YES;
		panel.becomesKeyOnlyIfNeeded = NO;
		panel.hidesOnDeactivate = NO;
		panel.opaque = NO;
		panel.backgroundColor = NSColor.clearColor;
		panel.hasShadow = NO;
		panel.ignoresMouseEvents = NO;
		window = panel;
	} else if ([kind isEqualToString:@"floating"]) {
		NSWindowStyleMask panelStyle = frameless
			? (NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel |
				(resizableWidth ? NSWindowStyleMaskResizable : 0))
			: ((toolbarNeedsKeyboard || keyboardNavigation) ? style : (style | NSWindowStyleMaskNonactivatingPanel));
		Class panelClass = trustedFrameless ? CDTrustedFloatingPanel.class :
			(keyboardNavigation ? CDKeyboardToolbarPanel.class : NSPanel.class);
		NSPanel *panel = [[panelClass alloc] initWithContentRect:frame styleMask:panelStyle backing:NSBackingStoreBuffered defer:NO];
        panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
		panel.floatingPanel = YES;
		panel.becomesKeyOnlyIfNeeded = !keyboardNavigation && !trustedFrameless;
		panel.hidesOnDeactivate = NO;
		if (frameless) {
			panel.titleVisibility = NSWindowTitleHidden;
			panel.titlebarAppearsTransparent = YES;
			panel.hasShadow = YES;
		}
        window = panel;
	} else {
		Class windowClass = isHostDialog ? CDDialogWindow.class : CDHostWindow.class;
		window = [[windowClass alloc] initWithContentRect:frame styleMask:style backing:NSBackingStoreBuffered defer:NO];
	}
	window.title = (isMeasurement || isReferenceSelection) ? @"" : (spec[@"title"] ?: @"");
	if ([spec[@"disableWindowAnimation"] boolValue]) window.animationBehavior = NSWindowAnimationBehaviorNone;
	[[window standardWindowButton:NSWindowCloseButton] setAccessibilityIdentifier:@"opendesk.window.close"];
	[[window standardWindowButton:NSWindowMiniaturizeButton] setAccessibilityIdentifier:@"opendesk.window.minimize"];
	[[window standardWindowButton:NSWindowZoomButton] setAccessibilityIdentifier:@"opendesk.window.zoom"];
	if (isNativeToolbar || isHostDialog) [[window standardWindowButton:NSWindowZoomButton] setHidden:YES];
	if (isHostDialog || (isNativeToolbar && frame.size.width < 90)) [[window standardWindowButton:NSWindowMiniaturizeButton] setHidden:YES];
	if (isNativeToolbar && [toolbarSpec[@"orientation"] isEqualToString:@"vertical"]) {
		// A 60pt one-column toolbar cannot fit a title beside the close button.
		// Keep the native drag/close area without clipped text or inactive buttons.
		window.titleVisibility = NSWindowTitleHidden;
		[[window standardWindowButton:NSWindowMiniaturizeButton] setHidden:YES];
		[[window standardWindowButton:NSWindowZoomButton] setHidden:YES];
	}
	// FloatingWindow paints a near-black native toolbar surface regardless of
	// the user's system appearance. Scope Dark Aqua to that window so standard
	// AppKit controls keep readable foregrounds, tracks, and disabled states.
	if (isNativeToolbar) window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
	// Public bounds describe the outer native window. initWithContentRect treats
	// the input as content size, so normalize the actual frame explicitly.
	if (isNativeToolbar) {
		// Fixed toolbar geometry is already verified against WindowServer. The
		// default zoom animation exposes inset heights and delays focus switches.
		window.animationBehavior = NSWindowAnimationBehaviorNone;
		// The toolbar layout owns content padding; AppKit owns titlebar height.
		// Preserve the requested outer top edge while fitting the content to the
		// actual panel chrome before placement and fixed-size constraints.
		CGFloat chromeHeight = NSHeight(window.frame) - NSHeight([window contentRectForFrameRect:window.frame]);
		frame.origin.y -= chromeHeight;
		frame.size.height += chromeHeight;
	}
    [window setFrame:frame display:NO];
	NSDictionary *placement = [spec[@"placement"] isKindOfClass:NSDictionary.class] ? spec[@"placement"] : nil;
	if (isNativeToolbar && [spec[@"constrainToWorkArea"] boolValue] && !placement) {
		// This host-owned marker is never accepted from public JS declarations.
		// Resolve before first presentation, while preserving a valid saved point.
		NSRect work = (window.screen ?: CDPrimaryScreen()).visibleFrame;
		if (NSWidth(frame) > NSWidth(work) || NSHeight(frame) > NSHeight(work)) {
			CDFail(requestID, @"INVALID_SPEC", @"create", windowID, nil, @"managed toolbar must fit the display work area");
			[window close];
			return;
		}
		frame.origin.x = MAX(NSMinX(work), MIN(NSMinX(frame), NSMaxX(work) - NSWidth(frame)));
		frame.origin.y = MAX(NSMinY(work), MIN(NSMinY(frame), NSMaxY(work) - NSHeight(frame)));
		[window setFrame:frame display:NO];
	}
	if (placement) {
		NSRect placedFrame = NSZeroRect;
		NSString *placementError = nil;
		if (!CDResolvePlacementRect(window, placement, &placedFrame, &placementError)) {
			CDFail(requestID, @"INVALID_SPEC", @"create", windowID, nil, placementError);
			[window close];
			return;
		}
		[window setFrame:placedFrame display:NO];
		frame = placedFrame;
	}
	if (isHostDialog || isNativeToolbar) {
		[window setMinSize:frame.size];
		[window setMaxSize:frame.size];
	}
	window.releasedWhenClosed = NO;

	CDWindowController *controller = [CDWindowController new];
    controller.sessionID = sessionID;
    controller.windowID = windowID;
	controller.kind = kind;
	controller.trustedFrameless = trustedFrameless;
	controller.appOwned = [spec[@"appOwned"] boolValue];
	controller.appCloseBehavior = [spec[@"appCloseBehavior"] isKindOfClass:NSString.class] ? spec[@"appCloseBehavior"] : @"";
	if (trustedFrameless && controller.appOwned) {
		((CDTrustedFloatingPanel *)window).routesAppClose = [controller.appCloseBehavior isEqualToString:@"hide"] ||
			[controller.appCloseBehavior isEqualToString:@"quit"];
	}
	controller.measurementTarget = [spec[@"measurement"] isKindOfClass:NSDictionary.class] ? spec[@"measurement"][@"targetId"] : nil;
    controller.window = window;
	controller.nativeWindowID = (CGWindowID)window.windowNumber;
    controller.alwaysOnTop = [spec[@"alwaysOnTop"] boolValue];
    controller.draggable = [spec[@"draggable"] boolValue];
	controller.keyEvents = [spec[@"keyEvents"] boolValue];
	controller.interactionGroup = [spec[@"interactionGroup"] isKindOfClass:NSString.class] ? spec[@"interactionGroup"] : @"";
	NSMutableSet<NSString *> *controlIDs = [NSMutableSet set];
	for (NSDictionary *control in spec[@"controls"] ?: @[]) {
		NSString *identifier = control[@"id"];
		if ([identifier isKindOfClass:NSString.class] && identifier.length) [controlIDs addObject:identifier];
	}
	controller.controlIDs = controlIDs.copy;
    controller.revision = 1;
	// Host-owned Dialogs must remain visible above always-on-top Custom UI
	// surfaces from the same execution. A normal-level confirm can otherwise be
	// fully covered by the floating History window that requested it.
	window.level = isHostDialog ? NSModalPanelWindowLevel :
		((isMeasurement || isReferenceSelection) ? NSScreenSaverWindowLevel : (controller.alwaysOnTop ? NSFloatingWindowLevel : NSNormalWindowLevel));
	window.movableByWindowBackground = NO;
	window.delegate = controller;
	if (isNativeToolbar) {
		NSError *toolbarError = nil;
		CDToolbarView *toolbarView = [[CDToolbarView alloc] initWithFrame:window.contentView.bounds spec:toolbarSpec error:&toolbarError];
		if (!toolbarView || toolbarError) {
			CDFail(requestID, @"INVALID_SPEC", @"create", windowID, nil, toolbarError.localizedDescription ?: @"native toolbar declaration is invalid");
			window.delegate = nil;
			[window close];
			return;
		}
		toolbarView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
		toolbarView.eventDelegate = controller;
		toolbarView.fileDropDelegate = controller;
		controller.floatingToolbarView = toolbarView;
		NSMutableSet<NSString *> *replaceableItemIDs = [NSMutableSet set];
		for (NSDictionary *item in toolbarSpec[@"items"]) {
			if (![item[@"type"] isEqual:@"button"] && ![item[@"type"] isEqual:@"separator"]) {
				replaceableItemIDs = nil;
				break;
			}
			[replaceableItemIDs addObject:item[@"id"]];
		}
		controller.replaceableToolbarItemIDs = replaceableItemIDs;
		controller.toolbarPlacement = placement;
		controller.toolbarPlacementOrigin = window.frame.origin;
		window.contentView = toolbarView;
		window.movableByWindowBackground = controller.draggable;
		CDWindows[key] = controller;
		CDRespond(requestID, controller.state);
		return;
	}
	if (isReferenceSelection) {
		NSDictionary *referenceSelection = [spec[@"referenceSelection"] isKindOfClass:NSDictionary.class] ? spec[@"referenceSelection"] : @{};
		NSString *role = [referenceSelection[@"role"] isKindOfClass:NSString.class] ? referenceSelection[@"role"] : @"candidate";
		NSString *label = [referenceSelection[@"label"] isKindOfClass:NSString.class] ? referenceSelection[@"label"] : @"";
		CDReferenceSelectionView *view = [[CDReferenceSelectionView alloc] initWithFrame:window.contentView.bounds role:role label:label];
		view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
		window.contentView = view;
		// Dimmers and instructions only communicate state. The candidate shield
		// remains the sole native surface that consumes a click.
		((NSPanel *)window).ignoresMouseEvents = ![role isEqualToString:@"candidate"];
		CDWindows[key] = controller;
		CDRespond(requestID, controller.state);
		return;
	}
	// Generic WebKit compatibility controls are allocated only after the
	// native-toolbar branch has returned. FloatingWindow therefore has no DOM,
	// icon overlay, or non-drawing Accessibility proxy objects.
	controller.webAccessibilityButtons = [NSMutableDictionary dictionary];
	controller.webAccessibilityInputs = [NSMutableDictionary dictionary];

    NSDictionary *content = spec[@"content"];
    NSString *html = content[@"html"] ?: @"";
    NSString *css = content[@"css"] ?: @"";
    controller.basePath = [content[@"basePath"] stringByStandardizingPath] ?: @"";
	controller.createRequestID = requestID;
	WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
 if (trusted) { if (@available(macOS 11.0, *)) {} else { CDFail(requestID,@"UNSUPPORTED_CAPABILITY",@"createTrustedWindow",windowID,nil,@"trusted windows require macOS 11 or later"); window.delegate = nil; [window close]; return; } }
 if (trusted) {
  // Window following and AX calibration use the actual outer frame. AppKit's
  // opening animation otherwise briefly publishes scaled WindowServer bounds.
  window.animationBehavior=NSWindowAnimationBehaviorNone;
  configuration.websiteDataStore=WKWebsiteDataStore.nonPersistentDataStore;
  controller.trustedNonce=CDTrustedNonce();
  CDTrustedSchemeHandler *handler=[CDTrustedSchemeHandler new];
  NSString *scheme=[@"opendesk-app-" stringByAppendingString:controller.trustedNonce];
  handler.url=[NSURL URLWithString:[NSString stringWithFormat:@"%@://app/index.html",scheme]];
  NSString *protectedDocument=[NSString stringWithFormat:@"<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"%@\">%@",CDTrustedCSP(),spec[@"trustedContent"][@"html"]];
  handler.html=[protectedDocument dataUsingEncoding:NSUTF8StringEncoding];
  controller.trustedSchemeHandler=handler;
  [configuration setURLSchemeHandler:handler forURLScheme:scheme];
  configuration.defaultWebpagePreferences.allowsContentJavaScript=YES;
  configuration.preferences.javaScriptCanOpenWindowsAutomatically=NO;
  [configuration.userContentController addScriptMessageHandler:controller contentWorld:WKContentWorld.pageWorld name:@"opendeskTrusted"];
  [configuration.userContentController addScriptMessageHandlerWithReply:controller contentWorld:WKContentWorld.pageWorld name:@"opendeskTrustedMenu"];
  WKUserScript *script=[[WKUserScript alloc] initWithSource:CDTrustedBridgeSource(controller.trustedNonce) injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES inContentWorld:WKContentWorld.pageWorld];
  [configuration.userContentController addUserScript:script];
		if (trustedFrameless) {
			WKContentWorld *world = WKContentWorld.defaultClientWorld;
			[configuration.userContentController addScriptMessageHandler:controller contentWorld:world name:@"opendeskTrustedDrag"];
			[configuration.userContentController addUserScript:[[WKUserScript alloc]
				initWithSource:CDTrustedDragSource() injectionTime:WKUserScriptInjectionTimeAtDocumentEnd
				forMainFrameOnly:YES inContentWorld:world]];
		}
 } else {
	configuration.defaultWebpagePreferences.allowsContentJavaScript = NO;
	configuration.preferences.javaScriptCanOpenWindowsAutomatically = NO;
	CDAssetSchemeHandler *assetSchemeHandler = [CDAssetSchemeHandler new];
	assetSchemeHandler.basePath = controller.basePath;
	[configuration setURLSchemeHandler:assetSchemeHandler forURLScheme:@"opendesk-asset"];
	controller.assetSchemeHandler = assetSchemeHandler;
	[configuration.userContentController addScriptMessageHandler:controller contentWorld:WKContentWorld.defaultClientWorld name:@"opendesk"];
	NSString *measurementTarget = [spec[@"measurement"] isKindOfClass:NSDictionary.class] ? spec[@"measurement"][@"targetId"] : nil;
	NSString *bridge = CDBridgeSource(spec[@"controls"] ?: @[], css, controller.draggable, measurementTarget, controller.keyEvents);
	WKUserScript *script = [[WKUserScript alloc] initWithSource:bridge injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES inContentWorld:WKContentWorld.defaultClientWorld];
    [configuration.userContentController addUserScript:script];
 }
	CDContentView *contentView = [[CDContentView alloc] initWithFrame:window.contentView.bounds];
	contentView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
	contentView.accessibilityElement = YES;
	if (cornerRadius > 0) {
		// Clip the native surface, including WebKit's opaque backing. The clear
		// window backing lets WindowServer compose the corners and their shadow.
		window.opaque = NO;
		window.backgroundColor = NSColor.clearColor;
		contentView.wantsLayer = YES;
		contentView.layer.cornerRadius = cornerRadius;
		contentView.layer.masksToBounds = YES;
	}
	WKWebView *webView = [[CDWebView alloc] initWithFrame:contentView.bounds configuration:configuration];
    webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    webView.navigationDelegate = controller;
    if (trusted) webView.UIDelegate = controller;
	controller.webView = webView;
	((CDWebView *)webView).fileDropDelegate = trusted ? nil : controller;
	CDWebIconOverlayView *webIconOverlay = [[CDWebIconOverlayView alloc] initWithFrame:contentView.bounds];
	webIconOverlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
	controller.webIconOverlay = webIconOverlay;
	CDDragOverlayView *dragOverlay = [[CDDragOverlayView alloc] initWithFrame:contentView.bounds];
	dragOverlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
	dragOverlay.accessibilityElement = NO;
	dragOverlay.accessibilityHidden = YES;
	dragOverlay.enabled = controller.draggable && (!trusted || trustedFrameless);
	dragOverlay.dragDelegate = controller;
	controller.dragOverlay = dragOverlay;
	contentView.webView = webView;
	contentView.dragOverlay = dragOverlay;
	controller.contentView = contentView;
	[contentView addSubview:webView];
	[contentView addSubview:webIconOverlay positioned:NSWindowAbove relativeTo:webView];
	[contentView addSubview:dragOverlay positioned:NSWindowAbove relativeTo:webView];
	window.contentView = contentView;
	if (trustedFrameless) window.initialFirstResponder = webView;
    NSURL *baseURL = controller.basePath.length ? [NSURL URLWithString:@"opendesk-asset://local/"] : nil;
    CDWindows[key] = controller;
	NSString *policy = @"default-src 'none'; img-src data: opendesk-asset:; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'; media-src 'none'; font-src 'none'; child-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
	NSString *protectedHTML = [NSString stringWithFormat:@"<meta http-equiv=\"Content-Security-Policy\" content=\"%@\">%@", policy, html];
 if (trusted) {
  NSString *rules=@"[{\"trigger\":{\"url-filter\":\"^https?:.*\"},\"action\":{\"type\":\"block\"}},{\"trigger\":{\"url-filter\":\"^wss?:.*\"},\"action\":{\"type\":\"block\"}}]";
  NSString *identifier=[@"opendesk-trusted-" stringByAppendingString:controller.trustedNonce];
  [[WKContentRuleListStore defaultStore] compileContentRuleListForIdentifier:identifier encodedContentRuleList:rules completionHandler:^(WKContentRuleList *list,NSError *error) {
   [[WKContentRuleListStore defaultStore] removeContentRuleListForIdentifier:identifier completionHandler:^(NSError *ignored) {}];
   if (controller.closed) return;
   if (!list || error) { [controller failInitialNavigation:error ?: [NSError errorWithDomain:@"OpenDeskTrusted" code:1 userInfo:nil]]; return; }
   [configuration.userContentController addContentRuleList:list];
   [webView loadRequest:[NSURLRequest requestWithURL:controller.trustedSchemeHandler.url]];
  }];
 } else {
  [webView loadHTMLString:protectedHTML baseURL:baseURL];
 }
	CDFailCreateIfNotReady(controller, 0);
}

static void CDEvaluateControl(CDWindowController *controller, NSDictionary *request,
                              NSString *requestID, NSString *operation) {
    NSDictionary *payload = request[@"payload"] ?: @{};
    NSString *targetID = payload[@"id"] ?: @"";
    NSString *script;
    if ([operation isEqualToString:@"getControlState"]) {
        script = [NSString stringWithFormat:@"window.__opendesk.state(%@)", CDJSONString(targetID)];
    } else {
        script = [NSString stringWithFormat:@"window.__opendesk.update(%@, %@)", CDJSONString(targetID), CDJSONString(payload[@"patch"] ?: @{})];
    }
	[controller.webView evaluateJavaScript:script inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id result, NSError *error) {
        if (error) {
            CDFail(requestID, @"UI_DRIVER_FAILURE", operation, controller.windowID, targetID, error.localizedDescription);
            return;
        }
		if (![result isKindOfClass:NSDictionary.class]) {
			CDFail(requestID, @"UI_DRIVER_FAILURE", operation, controller.windowID, targetID, @"custom UI control state was not an object");
			return;
		}
		[controller syncAccessibilityControlFromState:(NSDictionary *)result];
		NSMutableDictionary *state = [(NSDictionary *)result mutableCopy];
		// Return the name from the real native AXButton peer rather than merely
		// echoing the DOM aria-label. The JS conformance result can therefore
		// prove the name used by the subsequent PID-directed AXPress.
		CDWebAccessibilityButtonProxy *accessibilityButton = controller.webAccessibilityButtons[targetID];
		if (accessibilityButton.accessibilityLabel.length) {
			state[@"accessibilityName"] = accessibilityButton.accessibilityLabel;
		}
		NSDictionary *local = state[@"localBounds"];
		if ([local isKindOfClass:NSDictionary.class]) {
			NSRect frame = controller.window.frame;
			NSRect content = [controller.window contentRectForFrameRect:frame];
			NSDictionary *outer = CDBoundsForWindow(controller.window);
			state[@"screenBounds"] = @{
				@"x": @([outer[@"x"] doubleValue] + NSMinX(content) - NSMinX(frame) + [local[@"x"] doubleValue]),
				@"y": @([outer[@"y"] doubleValue] + NSMaxY(frame) - NSMaxY(content) + [local[@"y"] doubleValue]),
				@"width": local[@"width"] ?: @0,
				@"height": local[@"height"] ?: @0,
			};
		}
			if ([operation isEqualToString:@"updateControl"]) {
				[controller refreshDragRegionsWithCompletion:^(NSError *refreshError) {
					if (refreshError) {
						CDFail(requestID, @"UI_DRIVER_FAILURE", operation, controller.windowID, targetID,
							refreshError.localizedDescription ?: @"failed to refresh custom UI drag regions");
						return;
					}
					CDRespond(requestID, state);
				}];
				return;
			}
			CDRespond(requestID, state);
	    }];
}

static void CDReplaceToolbarButtons(CDWindowController *controller, NSDictionary *request, NSString *requestID) {
	NSString *operation = @"replaceToolbarButtons";
	if (!controller.floatingToolbarView || !controller.replaceableToolbarItemIDs || controller.closed ||
		![controller.window isKindOfClass:NSPanel.class]) {
		CDFail(requestID, @"INVALID_STATE", operation, controller.windowID, nil, @"replacement requires a live panel containing only buttons and separators");
		return;
	}
	NSDictionary *spec = [request[@"payload"] isKindOfClass:NSDictionary.class] ? request[@"payload"] : nil;
	NSArray *items = [spec[@"items"] isKindOfClass:NSArray.class] ? spec[@"items"] : nil;
	NSMutableSet<NSString *> *itemIDs = [NSMutableSet set];
	NSMutableSet<NSString *> *buttonIDs = [NSMutableSet set];
	for (id rawItem in items) {
		NSDictionary *item = [rawItem isKindOfClass:NSDictionary.class] ? rawItem : nil;
		NSString *target = [item[@"id"] isKindOfClass:NSString.class] ? item[@"id"] : nil;
		BOOL isButton = [item[@"type"] isEqual:@"button"];
		if ((!isButton && ![item[@"type"] isEqual:@"separator"]) || !target.length || [controller.replaceableToolbarItemIDs containsObject:target]) {
			CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, nil, @"replacement must contain only fresh buttons and separators");
			return;
		}
		[itemIDs addObject:target];
		if (isButton) [buttonIDs addObject:target];
	}
	NSError *error = nil;
	NSWindow *window = controller.window;
	CDToolbarView *view = [[CDToolbarView alloc] initWithFrame:window.contentView.bounds spec:spec error:&error];
	if (!view || error) {
		CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, nil, error.localizedDescription ?: @"invalid toolbar declaration");
		return;
	}
	NSDictionary *content = [CDToolbarView contentBoundsForSpec:spec position:@{}];
	NSRect frame = window.frame;
	NSSize size = [window frameRectForContentRect:NSMakeRect(0, 0, [content[@"width"] doubleValue], [content[@"height"] doubleValue])].size;
	// Keep the last explicit screen anchor on the same display. A manual
	// move supersedes the anchor and fixed coordinates keep the top-left.
	NSDictionary *placement = controller.toolbarPlacement;
	if (fabs(frame.origin.x - controller.toolbarPlacementOrigin.x) >= 1 ||
		fabs(frame.origin.y - controller.toolbarPlacementOrigin.y) >= 1) placement = nil;
	NSString *horizontal = placement[@"horizontal"];
	NSString *vertical = placement[@"vertical"];
	CGFloat horizontalAnchor = [horizontal isEqual:@"right"] ? 1 : ([horizontal isEqual:@"center"] ? 0.5 : 0);
	CGFloat verticalAnchor = [vertical isEqual:@"bottom"] ? 0 : ([vertical isEqual:@"center"] ? 0.5 : 1);
	frame.origin.x += (NSWidth(frame) - size.width) * horizontalAnchor;
	frame.origin.y += (NSHeight(frame) - size.height) * verticalAnchor;
	frame.size = size;

	// Build everything before committing. All AppKit changes run in this one
	// main-thread operation, without any order/front, close, or activation call.
	controller.replacingToolbar = YES;
	[controller.floatingToolbarView releaseResources];
	view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
	view.eventDelegate = controller;
	view.fileDropDelegate = controller;
	controller.floatingToolbarView = view;
	controller.controlIDs = buttonIDs.copy;
	controller.replaceableToolbarItemIDs = itemIDs;
	window.contentView = view;
	window.minSize = NSZeroSize;
	window.maxSize = size;
	[window setFrame:frame display:NO];
	window.minSize = size;
	[view layoutSubtreeIfNeeded];
	[[window standardWindowButton:NSWindowMiniaturizeButton] setHidden:size.width < 90];
	controller.toolbarPlacement = placement;
	controller.toolbarPlacementOrigin = window.frame.origin;
	controller.replacingToolbar = NO;
	controller.revision += 1;
	if (window.visible) [window displayIfNeeded];
	CDRespond(requestID, controller.state);
}

static void CDEvaluateToolbarButton(CDWindowController *controller, NSDictionary *request,
								 NSString *requestID, NSString *operation) {
	NSDictionary *payload = [request[@"payload"] isKindOfClass:NSDictionary.class] ? request[@"payload"] : @{};
	NSString *targetID = @"";
	NSDictionary *result = nil;
	if ([operation isEqualToString:@"getToolbarButtonState"]) {
		targetID = [payload[@"id"] isKindOfClass:NSString.class] ? payload[@"id"] : @"";
		result = [controller.floatingToolbarView stateForButtonID:targetID window:controller.window];
	} else {
		NSDictionary *button = [payload[@"button"] isKindOfClass:NSDictionary.class] ? payload[@"button"] : nil;
		targetID = [button[@"id"] isKindOfClass:NSString.class] ? button[@"id"] : @"";
		NSError *error = nil;
		result = [controller.floatingToolbarView applyButtonSpec:button window:controller.window error:&error];
		if (error) {
			CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, targetID, error.localizedDescription);
			return;
		}
	}
	if (!result) {
		CDFail(requestID, @"NOT_FOUND", operation, controller.windowID, targetID, @"native toolbar button was not found");
		return;
	}
	CDRespond(requestID, result);
}

static void CDEvaluateToolbarLabel(CDWindowController *controller, NSDictionary *request,
								NSString *requestID, NSString *operation) {
	NSDictionary *payload = [request[@"payload"] isKindOfClass:NSDictionary.class] ? request[@"payload"] : @{};
	NSString *targetID = @"";
	NSDictionary *result = nil;
	if ([operation isEqualToString:@"getToolbarLabelState"]) {
		targetID = [payload[@"id"] isKindOfClass:NSString.class] ? payload[@"id"] : @"";
		result = [controller.floatingToolbarView stateForLabelID:targetID window:controller.window];
	} else {
		NSDictionary *label = [payload[@"label"] isKindOfClass:NSDictionary.class] ? payload[@"label"] : nil;
		targetID = [label[@"id"] isKindOfClass:NSString.class] ? label[@"id"] : @"";
		NSError *error = nil;
		result = [controller.floatingToolbarView applyLabelSpec:label window:controller.window error:&error];
		if (error) {
			CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, targetID, error.localizedDescription);
			return;
		}
	}
	if (!result) {
		CDFail(requestID, @"NOT_FOUND", operation, controller.windowID, targetID, @"native toolbar label was not found");
		return;
	}
	CDRespond(requestID, result);
}

static void CDEvaluateToolbarControl(CDWindowController *controller, NSDictionary *request,
								  NSString *requestID, NSString *operation) {
	NSDictionary *payload = [request[@"payload"] isKindOfClass:NSDictionary.class] ? request[@"payload"] : @{};
	NSString *targetID = @"";
	NSDictionary *result = nil;
	if ([operation isEqualToString:@"getToolbarControlState"]) {
		targetID = [payload[@"id"] isKindOfClass:NSString.class] ? payload[@"id"] : @"";
		result = [controller.floatingToolbarView stateForControlID:targetID window:controller.window];
	} else {
		NSDictionary *control = [payload[@"control"] isKindOfClass:NSDictionary.class] ? payload[@"control"] : nil;
		targetID = [control[@"id"] isKindOfClass:NSString.class] ? control[@"id"] : @"";
		NSError *error = nil;
		result = [controller.floatingToolbarView applyControlSpec:control window:controller.window error:&error];
		if (error) {
			CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, targetID, error.localizedDescription);
			return;
		}
	}
	if (!result) {
		CDFail(requestID, @"NOT_FOUND", operation, controller.windowID, targetID, @"native toolbar control was not found");
		return;
	}
	CDRespond(requestID, result);
}

static void CDHandleRequest(NSDictionary *request) {
    NSString *version = request[@"version"];
    NSString *requestID = request[@"requestId"] ?: @"";
    NSString *operation = request[@"operation"] ?: @"";
    if (![version isEqualToString:CDProtocolVersion]) {
        CDFail(requestID, @"UI_DRIVER_FAILURE", operation, request[@"windowId"], nil, @"custom UI protocol version mismatch");
        return;
    }
    if ([operation isEqualToString:@"create"]) {
        CDHandleCreate(request, requestID);
        return;
    }
    if ([operation isEqualToString:@"closeSession"]) {
        NSString *sessionID = request[@"sessionId"] ?: @"";
		NSMutableArray<CDWindowController *> *controllers = [NSMutableArray array];
        for (NSString *key in CDWindows.allKeys.copy) {
            CDWindowController *controller = CDWindows[key];
            if ([controller.sessionID isEqualToString:sessionID]) {
				[controllers addObject:controller];
                controller.programmaticClose = YES;
                [controller.window close];
            }
        }
		CDRespondWhenSessionClosed(controllers, requestID, 0);
        return;
    }
    if ([operation isEqualToString:@"shutdown"]) {
		CDShutdownRequested = YES;
        for (CDWindowController *controller in CDWindows.allValues.copy) {
            controller.programmaticClose = YES;
            [controller.window close];
        }
        CDRespond(requestID, NSNull.null);
        [NSApp terminate:nil];
        return;
    }

    NSDictionary *closedNotice=CDClosedNotifications[CDWindowKey(request[@"sessionId"],request[@"windowId"])];
    if (closedNotice && ([operation isEqual:@"updateNotification"] || [operation isEqual:@"getState"] || [operation isEqual:@"close"])) {
        CDRespond(requestID,closedNotice); return;
    }
    CDWindowController *controller = CDFindWindow(request, requestID, operation);
    if (!controller) return;
	if (controller.closed && ![operation isEqualToString:@"close"] && ![operation isEqualToString:@"getState"]) {
		CDFail(requestID, @"INVALID_STATE", operation, controller.windowID, nil, @"custom UI window is closing");
		return;
	}
	if ([operation isEqualToString:@"enableManagedClose"]) {
		if (!controller.trustedSchemeHandler || ![controller.kind isEqualToString:@"normal"] ||
			![controller.window isKindOfClass:CDHostWindow.class] ||
			!(controller.window.styleMask & NSWindowStyleMaskClosable) || controller.presentationOrder != 0) {
			CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, nil, @"managed close requires a new trusted window with native chrome");
			return;
		}
		controller.managedClose = YES;
		((CDHostWindow *)controller.window).routesManagedClose = YES;
		CDRespond(requestID, NSNull.null);
		return;
	}
 if ([operation isEqualToString:@"postMessage"]) {
  NSString *json=request[@"payload"][@"json"];
  NSData *data=[json isKindOfClass:NSString.class] ? [json dataUsingEncoding:NSUTF8StringEncoding] : nil;
  id value=data && data.length<=65536 ? [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil] : nil;
  if (!controller.trustedSchemeHandler || controller.closed || !CDTrustedJSON(value)) { CDFail(requestID,@"INVALID_SPEC",operation,controller.windowID,nil,@"invalid trusted message"); return; }
  [controller.webView callAsyncJavaScript:@"window.__opendeskTrustedReceive(nonce,json);" arguments:@{@"nonce":controller.trustedNonce,@"json":json} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id result,NSError *error) {
   if (error) CDFail(requestID,@"UI_DRIVER_FAILURE",operation,controller.windowID,nil,error.localizedDescription);
   else CDRespond(requestID,NSNull.null);
  }]; return;
 }
	if ([operation isEqualToString:@"show"]) {
		NSDictionary *payload = [request[@"payload"] isKindOfClass:NSDictionary.class] ? request[@"payload"] : nil;
		BOOL focus = [payload[@"focus"] isEqual:@YES];
		if (focus && !controller.trustedFrameless) {
			CDFail(requestID, @"UNSUPPORTED_CAPABILITY", operation, controller.windowID, nil,
				@"focused show requires a trusted frameless floating window");
			return;
		}
		BOOL linkedFocus = controller.trustedFocusLink != nil && !controller.window.visible;
		if (linkedFocus && ![controller canShowWithTrustedFocusOwner]) {
			[controller clearTrustedFocusOwner];
			CDFail(requestID, @"INVALID_STATE", operation, controller.windowID, nil,
				@"Trusted focus owner is no longer key in the same foreground application");
			return;
		}
        NSDictionary *intent = payload[@"showIntent"] ? CDRequestShowIntent(request) : nil;
        if (payload[@"showIntent"] && (!intent || !controller.trustedSchemeHandler || ![controller.kind isEqualToString:@"normal"])) {
            CDFail(requestID, @"INVALID_SPEC", operation, controller.windowID, nil, @"managed Show intent requires a trusted normal window");
            return;
        }
        if (intent && controller.managedShowScope && ![controller.managedShowScope isEqual:intent[@"scope"]]) {
            CDRejectManagedShow(request, @"managed Show belongs to a different window generation");
            return;
        }
        if (intent) CDPauseManagedShowForDiagnostics(intent);
        if (intent && !CDBeginShowIntent(request, intent)) {
            CDRejectManagedShow(request, @"managed Show revoked before native commit");
            return;
        }
        BOOL intentCommitted = NO;
        @try {
            if (intent) controller.managedShowScope = intent[@"scope"];
		controller.hiddenByOwner = NO;
		controller.presentationOrder = ++CDPresentationSequence;
		if ([controller.kind isEqualToString:@"measurement"]) {
			// A nonactivating panel is intentionally absent from ordinary window
			// cycling, but AppKit only delivers its local WebView key events after
			// the host application owns a key window. The Session restores the
			// captured external target on exit, so this activation is bounded to the
			// frozen Measurement interaction rather than a permanent app switch.
			[NSApp activateIgnoringOtherApps:YES];
			[controller.window orderFrontRegardless];
			[controller.window makeKeyWindow];
			[controller.window makeFirstResponder:controller.webView];
			[controller startMeasurementKeyboardMonitor];
			[controller.window displayIfNeeded];
		} else if ([controller.kind isEqualToString:@"floating"] || controller.notificationView) {
			if (controller.window.isMiniaturized) [controller.window deminiaturize:nil];
			if (linkedFocus) ((NSPanel *)controller.window).becomesKeyOnlyIfNeeded = NO;
            [controller.window orderFrontRegardless];
			if (focus || linkedFocus) {
				[controller.window makeKeyWindow];
				if (!CDWebViewHasFirstResponder(controller)) [controller.window makeFirstResponder:controller.webView];
			}
			[controller.floatingToolbarView setAnimationsActive:YES];
            [controller.notificationView start];
			[controller.notificationView displayIfNeeded];
			[controller.window displayIfNeeded];
		} else if ([controller.kind isEqualToString:@"reference-selection"]) {
			// Reference selection follows the desktop under the pointer; it never
			// activates OpenDesk or turns the candidate into a key window.
			[controller.window orderFrontRegardless];
			[controller.window displayIfNeeded];
		}
		else {
			// show() is also the re-open path for a hidden or minimized normal
			// product window. Restoring is deliberately separate from the
			// floating-level branch above: it must not alter the window level.
			if (controller.window.isMiniaturized) [controller.window deminiaturize:nil];
			// Promote before activation; visibility is not updated until orderFront.
			if (!CDSetDockPolicy(NSApplicationActivationPolicyRegular)) {
				CDFail(requestID, @"UI_DRIVER_FAILURE", operation, controller.windowID, nil, @"cannot present application in Dock");
				return;
			}
            [NSApp activateIgnoringOtherApps:YES];
			[controller.window makeKeyAndOrderFront:nil];
			[controller.window makeFirstResponder:controller.webView];
			// Dialog templates use this host-owned marker to make their input the
			// first responder. Floating panels intentionally retain nonactivating
			// behavior; normal windows are allowed to receive keyboard input.
			if (!controller.trustedSchemeHandler) [controller.webView evaluateJavaScript:@"(function(){var el=document.querySelector('[data-opendesk-dialog-focus]');if(el){el.focus();return true;}return false;})()" completionHandler:nil];
        }
        controller.revision += 1;
		CDSyncDockPresentation();
        intentCommitted = YES;
        } @finally { if (intent) CDEndShowIntent(request, intent, intentCommitted); }
		CDRespondWhenVisible(controller, requestID, focus || linkedFocus, 0);
	} else if ([operation isEqualToString:@"hide"]) {
		[controller cancelTrustedMenu];
		[controller restoreTrustedOwnerFocus];
		controller.hiddenByOwner = YES;
		uint64_t generation = controller.ownerVisibilityGeneration;
		CGWindowID windowID = controller.nativeWindowID;
		// Leave time for the confirmation response to reach the caller before its 2 s deadline.
		NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 1.0;
		[controller.floatingToolbarView invalidateTooltips];
		[controller.floatingToolbarView setAnimationsActive:NO];
		if (controller.window.isMiniaturized) [controller.window deminiaturize:nil];
        [controller.window orderOut:nil];
        controller.revision += 1;
		CDSyncDockPresentation();
		if (controller.floatingToolbarView) {
			CDRespondWhenToolbarHidden(controller, requestID, windowID, generation, deadline);
		} else {
			CDRespond(requestID, controller.state);
		}
    } else if ([operation isEqualToString:@"close"]) {
        if (!controller.closed) {
            [controller restoreTrustedOwnerFocus];
			controller.programmaticClose = YES;
			[controller.window close];
		}
		CDRespondWhenClosed(controller, requestID, 0);
	} else if ([operation isEqualToString:@"setBounds"]) {
		NSDictionary *expected = request[@"payload"];
		if (controller.floatingToolbarView) {
			controller.toolbarPlacement = nil;
			// The toolbar layout fixes its outer size. WindowServer can report a
			// scaled presentation frame during show/hide; setPosition must not
			// turn that observed animation size into a permanent resize.
			NSMutableDictionary *position = [expected mutableCopy];
			NSSize fixedSize = controller.window.minSize;
			position[@"width"] = @(fixedSize.width);
			position[@"height"] = @(fixedSize.height);
			expected = position;
		}
        [controller.floatingToolbarView invalidateTooltips];
		[controller.window setFrame:CDNativeRect(expected) display:YES];
        controller.revision += 1;
		CDRespondWhenBoundsMatch(controller, requestID, @"setBounds", expected, 0);
	} else if ([operation isEqualToString:@"setPlacement"]) {
		NSRect placedFrame = NSZeroRect;
		NSString *placementError = nil;
		if (!CDResolvePlacementRect(controller.window, request[@"payload"], &placedFrame, &placementError)) {
			CDFail(requestID, @"INVALID_SPEC", @"setPlacement", controller.windowID, nil, placementError);
			return;
		}
		[controller.floatingToolbarView invalidateTooltips];
		[controller.window setFrame:placedFrame display:YES];
		if (controller.floatingToolbarView) {
			controller.toolbarPlacement = request[@"payload"];
			controller.toolbarPlacementOrigin = controller.window.frame.origin;
		}
		controller.revision += 1;
		NSDictionary *expected = CDBoundsFromNativeRect(placedFrame);
		CDRespondWhenBoundsMatch(controller, requestID, @"setPlacement", expected, 0);
	} else if ([operation isEqualToString:@"setRelativeTo"]) {
		NSRect placedFrame = NSZeroRect;
		NSString *placementError = nil;
		if (!CDResolveRelativeRect(controller.window, request[@"payload"], &placedFrame, &placementError)) {
			CDFail(requestID, @"INVALID_SPEC", @"setRelativeTo", controller.windowID, nil, placementError);
			return;
		}
		[controller.floatingToolbarView invalidateTooltips];
		controller.toolbarPlacement = nil;
		[controller.window setFrame:placedFrame display:YES];
		controller.revision += 1;
		NSDictionary *expected = CDBoundsFromNativeRect(placedFrame);
		CDRespondWhenBoundsMatch(controller, requestID, @"setRelativeTo", expected, 0);
	} else if ([operation isEqualToString:@"setAlwaysOnTop"]) {
        [controller.floatingToolbarView invalidateTooltips];
        controller.alwaysOnTop = [request[@"payload"][@"enabled"] boolValue];
		controller.window.level = controller.alwaysOnTop ? NSFloatingWindowLevel : NSNormalWindowLevel;
        controller.revision += 1;
		CDRespondWhenLayerMatches(controller, requestID, controller.window.level, 0);
	} else if ([operation isEqualToString:@"setDraggable"]) {
  if (controller.trustedSchemeHandler) {
   controller.draggable=[request[@"payload"][@"enabled"] boolValue];
   controller.dragOverlay.enabled=controller.trustedFrameless && controller.draggable;
   controller.window.movableByWindowBackground=!controller.trustedFrameless && controller.draggable;
   controller.revision+=1;
   CDRespond(requestID,controller.state); return;
  }

        controller.draggable = [request[@"payload"][@"enabled"] boolValue];
		if (controller.floatingToolbarView) {
			controller.window.movableByWindowBackground = controller.draggable;
			controller.revision += 1;
			CDRespond(requestID, controller.state);
			return;
		}
		controller.dragOverlay.enabled = controller.draggable;
		controller.window.movableByWindowBackground = NO;
        controller.revision += 1;
		NSString *script = [NSString stringWithFormat:@"window.__opendesk.setDraggable(%@)", controller.draggable ? @"true" : @"false"];
		[controller.webView evaluateJavaScript:script inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id result, NSError *error) {
			if (error) {
				CDFail(requestID, @"UI_DRIVER_FAILURE", @"setDraggable", controller.windowID, nil, error.localizedDescription);
				return;
			}
			CDRespond(requestID, controller.state);
		}];
    } else if ([operation isEqualToString:@"updateNotification"]) {
        if (!controller.notificationView) {
            CDFail(requestID,@"UNSUPPORTED_CAPABILITY",operation,controller.windowID,nil,@"window is not a notification"); return;
        }
        NSDictionary *payload=request[@"payload"], *next=payload[@"spec"];
        if (![CDNotificationView validateImageForSpec:next]) {
            CDFail(requestID,@"INVALID_SPEC",operation,controller.windowID,nil,@"notification image could not be decoded"); return;
        }
        BOOL reposition = [payload[@"reposition"] boolValue];
        NSString *error=nil;
        NSDictionary *previousPosition=controller.notificationPosition;
        NSString *previousTarget=controller.notificationTarget;
        NSScreen *previousScreen=controller.notificationScreen;
        NSSize nextSize = [CDNotificationView preferredSizeForSpec:next];
        NSDictionary *nextPosition = reposition ? next[@"position"] : controller.notificationPosition;
        if (!CDPlaceNotification(controller,nextPosition,reposition,nextSize,&error)) {
            controller.notificationPosition=previousPosition; controller.notificationTarget=previousTarget; controller.notificationScreen=previousScreen;
            CDFail(requestID,@"INVALID_SPEC",operation,controller.windowID,nil,error); return;
        }
        NSDictionary *expected = CDBoundsFromNativeRect(controller.window.frame);
        [controller.notificationView applySpec:next resetTimeout:[payload[@"resetTimeout"] boolValue]];
        if (reposition) CDReflowBottomNotifications(controller.sessionID);
        controller.window.ignoresMouseEvents=![next[@"closable"] boolValue];
        controller.revision+=1;
        CDRespondWhenBoundsMatch(controller,requestID,operation,expected,0);
    } else if ([operation isEqualToString:@"getState"]) {
        CDRespond(requestID, controller.state);
	} else if ([operation isEqualToString:@"replaceToolbarButtons"]) {
		CDReplaceToolbarButtons(controller, request, requestID);
	} else if ([operation isEqualToString:@"getToolbarButtonState"] || [operation isEqualToString:@"applyToolbarButton"]) {
		if (!controller.floatingToolbarView) {
			CDFail(requestID, @"UNSUPPORTED_CAPABILITY", operation, controller.windowID, nil, @"window is not a native toolbar");
			return;
		}
		CDEvaluateToolbarButton(controller, request, requestID, operation);
	} else if ([operation isEqualToString:@"getToolbarLabelState"] || [operation isEqualToString:@"applyToolbarLabel"]) {
		if (!controller.floatingToolbarView) {
			CDFail(requestID, @"UNSUPPORTED_CAPABILITY", operation, controller.windowID, nil, @"window is not a native toolbar");
			return;
		}
		CDEvaluateToolbarLabel(controller, request, requestID, operation);
	} else if ([operation isEqualToString:@"getToolbarControlState"] || [operation isEqualToString:@"applyToolbarControl"]) {
		if (!controller.floatingToolbarView) {
			CDFail(requestID, @"UNSUPPORTED_CAPABILITY", operation, controller.windowID, nil, @"window is not a native toolbar");
			return;
		}
		CDEvaluateToolbarControl(controller, request, requestID, operation);
	} else if ([operation isEqualToString:@"getControlState"] || [operation isEqualToString:@"updateControl"]) {
		if (controller.floatingToolbarView) {
			CDFail(requestID, @"UNSUPPORTED_CAPABILITY", operation, controller.windowID, nil, @"native toolbar requires structured item operations");
			return;
		}
        CDEvaluateControl(controller, request, requestID, operation);
    } else {
        CDFail(requestID, @"UNSUPPORTED_CAPABILITY", operation, controller.windowID, nil, @"native UI operation is unsupported");
    }
}

void OpenDeskUIHandleCommand(const char *json) {
    if (!json) return;
    @autoreleasepool {
        NSData *data = [[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding];
        NSError *error = nil;
        id value = [NSJSONSerialization JSONObjectWithData:data options:0 error:&error];
        if (![value isKindOfClass:NSDictionary.class]) {
            CDFail(@"", @"UI_DRIVER_FAILURE", @"decode", nil, nil, error.localizedDescription ?: @"invalid protocol frame");
            return;
        }
        NSDictionary *request = value;
        if ([request[@"operation"] isEqual:@"revokeShow"]) {
            NSDictionary *intent = CDRequestShowIntent(request);
            if (!intent || ![request[@"version"] isEqual:CDProtocolVersion] || ![request[@"kind"] isEqual:@"request"]) {
                CDFail(request[@"requestId"], @"INVALID_SPEC", @"revokeShow", request[@"windowId"], nil, @"invalid Show revocation");
                return;
            }
            CDInitializeShowIntents();
            [CDShowIntentLock lock];
            NSMutableDictionary *record = CDShowIntentRecord(request, intent);
            NSString *outcome = [record[@"committed"] boolValue] ? @"already-committed" : @"revoked-before-commit";
            if ([intent[@"generation"] unsignedLongLongValue] > [record[@"generation"] unsignedLongLongValue])
                record[@"generation"] = intent[@"generation"];
            CDTraceShowIntent(outcome, intent);
            [CDShowIntentLock unlock];
            // This is a revocation receipt, not a hide or cleanup receipt.
            CDRespond(request[@"requestId"], @{@"outcome": outcome});
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{ CDHandleRequest(request); });
    }
}

void OpenDeskUIShutdown(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
		CDShutdownRequested = YES;
        for (CDWindowController *controller in CDWindows.allValues.copy) {
            controller.programmaticClose = YES;
            [controller.window close];
        }
        [NSApp terminate:nil];
    });
}

void OpenDeskUIRun(void) {
    @autoreleasepool {
        CDWindows = [NSMutableDictionary dictionary];
        NSApplication *application = NSApplication.sharedApplication;
        [application setActivationPolicy:NSApplicationActivationPolicyAccessory];
		CDAppDelegate = [CDApplicationDelegate new];
		application.delegate = CDAppDelegate;
		CDInstallWindowMenu();
		[application finishLaunching];
        CDEmitHello();
        [application run];
    }
}

int OpenDeskUIIsMainThread(void) {
	return NSThread.isMainThread ? 1 : 0;
}
