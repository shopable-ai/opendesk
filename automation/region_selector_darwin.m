#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include <math.h>
#include <stdint.h>

typedef struct {
    int32_t status;
    double x;
    double y;
    double width;
    double height;
    uint32_t display_id;
    int32_t display_index;
    double scale_factor;
} opendesk_region_selector_result;

typedef struct {
    uint32_t display_id;
    double x;
    double y;
    double width;
    double height;
} opendesk_region_selector_seed;

typedef NS_OPTIONS(NSUInteger, ODResizeEdge) {
    ODResizeNone = 0,
    ODResizeLeft = 1 << 0,
    ODResizeRight = 1 << 1,
    ODResizeTop = 1 << 2,
    ODResizeBottom = 1 << 3,
};

typedef NS_ENUM(NSInteger, ODSelectionAction) {
    ODSelectionCreate,
    ODSelectionMove,
    ODSelectionResize,
};

@class ODRegionSelectorController;

@interface ODRegionSelectorWindow : NSWindow
@property(nonatomic, weak) ODRegionSelectorController *selectorController;
@end

@interface ODRegionSelectorView : NSView <NSTextFieldDelegate>
@property(nonatomic, weak) ODRegionSelectorController *selectorController;
@property(nonatomic) CGDirectDisplayID displayID;
@property(nonatomic) CGRect displayBounds;
@property(nonatomic) CGFloat backingScale;
@property(nonatomic) BOOL hasInitialRegion;
@property(nonatomic, strong) NSView *actions;
@property(nonatomic, strong) NSStackView *actionContent;
@property(nonatomic, strong) NSTextField *instructions;
@property(nonatomic, strong) NSTextField *dimensions;
@property(nonatomic, copy) NSArray<NSTextField *> *coordinates;
@property(nonatomic, strong) NSTextField *coordinateError;
@property(nonatomic, strong) NSPopUpButton *presets;
@property(nonatomic) BOOL coordinatesEdited;
@property(nonatomic, strong) NSButton *cancelButton;
@property(nonatomic, strong) NSButton *confirmButton;
@property(nonatomic, copy) NSArray<NSView *> *handleViews;
@property(nonatomic, strong) NSTrackingArea *pointerTracking;
- (void)addSelectionControls;
- (void)updateSelectionControls;
- (BOOL)applyCoordinates;
- (BOOL)applyCoordinatesReportingError:(BOOL)report;
- (void)discardCoordinates;
@end

@interface ODRegionHandleView : NSView
@property(nonatomic) ODResizeEdge edges;
@end

@interface ODRegionActionButton : NSButton
@end

@interface ODRegionPresetButton : NSPopUpButton
@end

@interface ODRegionSelectorController : NSObject
@property(nonatomic) BOOL dimOutside;
@property(nonatomic) BOOL movable;
@property(nonatomic) BOOL resizable;
@property(nonatomic) CGFloat minWidth;
@property(nonatomic) CGFloat minHeight;
@property(nonatomic) BOOL canceled;
@property(nonatomic) BOOL finished;
@property(nonatomic) CGRect selection;
@property(nonatomic, weak) ODRegionSelectorView *selectionView;
@property(nonatomic, weak) ODRegionSelectorView *dragView;
@property(nonatomic) CGPoint dragStart;
@property(nonatomic) CGRect dragStartRect;
@property(nonatomic, weak) ODRegionSelectorView *previousSelectionView;
@property(nonatomic) BOOL dragChanged;
@property(nonatomic) ODSelectionAction action;
@property(nonatomic) ODResizeEdge resizeEdges;
@property(nonatomic, strong) NSMutableArray<ODRegionSelectorWindow *> *windows;
- (void)beginDragAt:(CGPoint)point inView:(ODRegionSelectorView *)view;
- (void)dragTo:(CGPoint)point inView:(ODRegionSelectorView *)view;
- (void)endDragAt:(CGPoint)point inView:(ODRegionSelectorView *)view;
- (void)abortDragInView:(ODRegionSelectorView *)view;
- (BOOL)handleSelectionKey:(unsigned short)keyCode modifiers:(NSEventModifierFlags)modifiers
              focusedEdges:(ODResizeEdge)edges inView:(ODRegionSelectorView *)view;
- (BOOL)canConfirmSelection;
- (void)cancelSelection:(id)sender;
- (void)confirmSelection:(id)sender;
- (NSRect)localSelectionForView:(ODRegionSelectorView *)view;
- (NSString *)selectionDimensions;
- (CGRect)initialSelectionForView:(ODRegionSelectorView *)view;
- (BOOL)applySelection:(CGRect)rect inView:(ODRegionSelectorView *)view;
- (void)redraw;
- (void)stopApplicationLoop;
@end

static const ODResizeEdge ODHandleEdges[] = {
    ODResizeTop | ODResizeLeft, ODResizeTop, ODResizeTop | ODResizeRight,
    ODResizeRight, ODResizeBottom | ODResizeRight, ODResizeBottom,
    ODResizeBottom | ODResizeLeft, ODResizeLeft,
};
static const CGFloat ODHandleRadius = 15;
static const CGFloat ODEdgeTolerance = 10;
static const CGFloat ODInputSurfaceAlpha = 0.01;
static const CGSize ODRegionPresets[] = {{1280, 720}, {1920, 1080}, {1080, 1080}};

static CGRect ODNormalizedRect(CGPoint a, CGPoint b) {
    CGFloat x = MIN(a.x, b.x);
    CGFloat y = MIN(a.y, b.y);
    return CGRectMake(x, y, fabs(a.x - b.x), fabs(a.y - b.y));
}

static CGRect ODClampRectToBounds(CGRect rect, CGRect bounds) {
    if (rect.size.width > bounds.size.width) rect.size.width = bounds.size.width;
    if (rect.size.height > bounds.size.height) rect.size.height = bounds.size.height;
    rect.origin.x = MAX(bounds.origin.x, MIN(rect.origin.x, CGRectGetMaxX(bounds) - rect.size.width));
    rect.origin.y = MAX(bounds.origin.y, MIN(rect.origin.y, CGRectGetMaxY(bounds) - rect.size.height));
    return rect;
}

static CGFloat ODClamp(CGFloat value, CGFloat min, CGFloat max) {
    return MAX(min, MIN(value, max));
}

static CGRect ODIntegerBounds(CGRect bounds) {
    CGFloat x = ceil(CGRectGetMinX(bounds)), y = ceil(CGRectGetMinY(bounds));
    return CGRectMake(x, y, MAX(0, floor(CGRectGetMaxX(bounds)) - x),
                      MAX(0, floor(CGRectGetMaxY(bounds)) - y));
}

static CGRect ODSelectionBounds(ODRegionSelectorView *view) {
    return view.hasInitialRegion ? view.displayBounds : ODIntegerBounds(view.displayBounds);
}

static CGPoint ODHandlePoint(CGRect rect, ODResizeEdge edges) {
    CGFloat x = CGRectGetMidX(rect);
    CGFloat y = CGRectGetMidY(rect);
    if (edges & ODResizeLeft) x = CGRectGetMinX(rect);
    if (edges & ODResizeRight) x = CGRectGetMaxX(rect);
    if (edges & ODResizeTop) y = CGRectGetMinY(rect);
    if (edges & ODResizeBottom) y = CGRectGetMaxY(rect);
    return CGPointMake(x, y);
}

static ODResizeEdge ODResizeEdgesAtPoint(CGRect rect, CGPoint point) {
    // Keep a place to grab the frame when opposite handle hit areas overlap.
    if ((CGRectGetWidth(rect) < 2 * ODHandleRadius || CGRectGetHeight(rect) < 2 * ODHandleRadius) &&
        CGRectContainsPoint(CGRectInset(rect, ODEdgeTolerance, ODEdgeTolerance), point)) return ODResizeNone;
    ODResizeEdge nearest = ODResizeNone;
    CGFloat nearestDistance = INFINITY;
    for (NSUInteger i = 0; i < sizeof(ODHandleEdges) / sizeof(*ODHandleEdges); i++) {
        CGPoint handle = ODHandlePoint(rect, ODHandleEdges[i]);
        CGFloat dx = fabs(point.x - handle.x);
        CGFloat dy = fabs(point.y - handle.y);
        CGFloat distance = dx * dx + dy * dy;
        if (dx <= ODHandleRadius && dy <= ODHandleRadius && distance < nearestDistance) {
            nearest = ODHandleEdges[i];
            nearestDistance = distance;
        }
    }
    if (nearest != ODResizeNone) return nearest;
    CGRect hitBounds = CGRectInset(rect, -ODEdgeTolerance, -ODEdgeTolerance);
    if (point.x < CGRectGetMinX(hitBounds) || point.x > CGRectGetMaxX(hitBounds) ||
        point.y < CGRectGetMinY(hitBounds) || point.y > CGRectGetMaxY(hitBounds)) return ODResizeNone;
    ODResizeEdge edges = ODResizeNone;
    if (fabs(point.x - CGRectGetMinX(rect)) <= ODEdgeTolerance) edges |= ODResizeLeft;
    if (fabs(point.x - CGRectGetMaxX(rect)) <= ODEdgeTolerance) edges |= ODResizeRight;
    if (fabs(point.y - CGRectGetMinY(rect)) <= ODEdgeTolerance) edges |= ODResizeTop;
    if (fabs(point.y - CGRectGetMaxY(rect)) <= ODEdgeTolerance) edges |= ODResizeBottom;
    return edges;
}

static CGRect ODResizeRect(CGRect rect, CGRect bounds, ODResizeEdge edges, CGFloat dx, CGFloat dy,
                           CGFloat minWidth, CGFloat minHeight) {
    CGFloat left = CGRectGetMinX(rect), right = CGRectGetMaxX(rect);
    CGFloat top = CGRectGetMinY(rect), bottom = CGRectGetMaxY(rect);
    if (edges & ODResizeLeft) left = ODClamp(left + dx, CGRectGetMinX(bounds), right - minWidth);
    if (edges & ODResizeRight) right = ODClamp(right + dx, left + minWidth, CGRectGetMaxX(bounds));
    if (edges & ODResizeTop) top = ODClamp(top + dy, CGRectGetMinY(bounds), bottom - minHeight);
    if (edges & ODResizeBottom) bottom = ODClamp(bottom + dy, top + minHeight, CGRectGetMaxY(bounds));
    return CGRectMake(left, top, right - left, bottom - top);
}

static void ODDrawRegionMask(CGContextRef context, CGRect bounds, CGRect hole, BOOL dimOutside) {
    // WindowServer routes input through transparent pixels of a borderless window.
    CGContextSetGrayFillColor(context, 0, ODInputSurfaceAlpha);
    CGContextFillRect(context, dimOutside ? hole : bounds);
    if (!dimOutside) return;
    CGContextSetGrayFillColor(context, 0, 0.67);
    CGContextBeginPath(context);
    CGContextAddRect(context, bounds);
    if (!CGRectIsEmpty(hole)) CGContextAddRect(context, hole);
    CGContextEOFillPath(context);
}

@implementation ODRegionSelectorWindow
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return YES; }
- (void)advanceRegionFocus:(BOOL)backwards inView:(ODRegionSelectorView *)view {
    NSResponder *focus = self.firstResponder;
    NSView *start = [focus isKindOfClass:NSView.class] ? (NSView *)focus : view;
    // The shared field editor is outside the key-view loop. Navigate from its field.
    for (NSTextField *field in view.coordinates) {
        if (focus && field.currentEditor == focus) {
            start = field;
            break;
        }
    }
    NSView *next = backwards ? start.previousKeyView : start.nextKeyView;
    while (next && next != start) {
        // The selector is a keyboard-driven editor even with system-wide keyboard navigation off.
        BOOL enabled = ![next isKindOfClass:NSControl.class] || ((NSControl *)next).enabled;
        if (enabled && !next.hiddenOrHasHiddenAncestor && [self makeFirstResponder:next]) return;
        next = backwards ? next.previousKeyView : next.nextKeyView;
    }
}
- (void)sendEvent:(NSEvent *)event {
    if (event.type == NSEventTypeKeyDown) {
        NSEventModifierFlags modifiers = event.modifierFlags;
        NSResponder *focus = self.firstResponder;
        ODRegionSelectorView *view = (ODRegionSelectorView *)self.contentView;
        if (event.keyCode == kVK_Tab &&
            !(modifiers & (NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption))) {
            [self advanceRegionFocus:(modifiers & NSEventModifierFlagShift) != 0 inView:view];
            return;
        }
        if (focus && focus == view.presets && event.keyCode != kVK_Escape) {
            if (event.keyCode == kVK_Return || event.keyCode == kVK_ANSI_KeypadEnter) {
                [view.presets performClick:nil];
            } else {
                [super sendEvent:event];
            }
            return;
        }
        if ([focus isKindOfClass:NSTextView.class] && ((NSTextView *)focus).isFieldEditor &&
            event.keyCode != kVK_Escape && event.keyCode != kVK_Return && event.keyCode != kVK_ANSI_KeypadEnter) {
            NSEventModifierFlags keyModifiers = modifiers & NSEventModifierFlagDeviceIndependentFlagsMask;
            if (keyModifiers == NSEventModifierFlagCommand && [event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"a"]) {
                // The selector runs without an Edit menu to route the standard command.
                [(NSTextView *)focus selectAll:nil];
                return;
            }
            [super sendEvent:event];
            return;
        }
        // Activate the focused Cancel button before the selector's default Return action.
        if (focus && focus == view.cancelButton &&
            !(modifiers & (NSEventModifierFlagCommand | NSEventModifierFlagControl)) &&
            (event.keyCode == kVK_Return || event.keyCode == kVK_ANSI_KeypadEnter || event.keyCode == kVK_Space)) {
            [self.selectorController cancelSelection:focus];
            return;
        }
        ODResizeEdge edges = [focus isKindOfClass:ODRegionHandleView.class] ? ((ODRegionHandleView *)focus).edges : ODResizeNone;
        if ([self.selectorController handleSelectionKey:event.keyCode modifiers:modifiers focusedEdges:edges inView:view]) return;
    }
    [super sendEvent:event];
}
- (void)resignKeyWindow {
    [super resignKeyWindow];
    [self.selectorController abortDragInView:(ODRegionSelectorView *)self.contentView];
}
@end

@implementation ODRegionActionButton
- (BOOL)acceptsFirstResponder { return self.enabled; }
@end

@implementation ODRegionPresetButton
- (BOOL)acceptsFirstResponder { return self.enabled; }
@end

@implementation ODRegionHandleView
- (BOOL)acceptsFirstResponder { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)becomeFirstResponder {
    [self.superview setNeedsDisplay:YES];
    return YES;
}
- (BOOL)resignFirstResponder {
    [self.superview setNeedsDisplay:YES];
    return YES;
}
@end

static NSRect ODActionsFrame(NSRect bounds, NSSize size, NSRect selection) {
    if (size.width > NSWidth(bounds) || size.height > NSHeight(bounds)) return NSZeroRect;
    if (NSIsEmptyRect(selection)) {
        return NSMakeRect(NSMidX(bounds) - size.width / 2, NSMaxY(bounds) - size.height,
                          size.width, size.height);
    }
    CGFloat gap = ODHandleRadius + 3;
    CGFloat x = ODClamp(NSMidX(selection) - size.width / 2, NSMinX(bounds), NSMaxX(bounds) - size.width);
    CGFloat y = ODClamp(NSMidY(selection) - size.height / 2, NSMinY(bounds), NSMaxY(bounds) - size.height);
    NSRect candidates[] = {
        NSMakeRect(x, NSMaxY(selection) + gap, size.width, size.height),
        NSMakeRect(x, NSMinY(selection) - gap - size.height, size.width, size.height),
        NSMakeRect(NSMaxX(selection) + gap, y, size.width, size.height),
        NSMakeRect(NSMinX(selection) - gap - size.width, y, size.width, size.height),
    };
    for (NSUInteger i = 0; i < sizeof(candidates) / sizeof(*candidates); i++) {
        if (NSContainsRect(bounds, candidates[i])) return candidates[i];
    }
    return NSZeroRect;
}

static NSRect ODDimensionsBadgeFrame(NSRect bounds, NSSize size, NSRect selection, NSRect actions) {
    if (size.width > NSWidth(bounds) || size.height > NSHeight(bounds)) return NSZeroRect;
    CGFloat x = ODClamp(NSMidX(selection) - size.width / 2, NSMinX(bounds), NSMaxX(bounds) - size.width);
    NSRect above = NSMakeRect(x, NSMinY(selection) - size.height - 8, size.width, size.height);
    if (NSContainsRect(bounds, above) && !NSIntersectsRect(above, actions)) return above;
    NSRect below = NSMakeRect(x, NSMaxY(selection) + 8, size.width, size.height);
    if (NSContainsRect(bounds, below) && !NSIntersectsRect(below, actions)) return below;
    NSRect inside = NSMakeRect(x, MAX(NSMinY(bounds), NSMinY(selection) + ODHandleRadius + 3), size.width, size.height);
    if (NSContainsRect(bounds, inside) && NSContainsRect(selection, inside) && !NSIntersectsRect(inside, actions)) return inside;
    return NSZeroRect;
}

static NSCursor *ODResizeCursor(ODResizeEdge edges) {
    if (@available(macOS 15, *)) {
        NSCursorFrameResizePosition position = 0;
        if (edges & ODResizeLeft) position |= NSCursorFrameResizePositionLeft;
        if (edges & ODResizeRight) position |= NSCursorFrameResizePositionRight;
        if (edges & ODResizeTop) position |= NSCursorFrameResizePositionTop;
        if (edges & ODResizeBottom) position |= NSCursorFrameResizePositionBottom;
        return [NSCursor frameResizeCursorFromPosition:position inDirections:NSCursorFrameResizeDirectionsAll];
    }
    if (!(edges & (ODResizeTop | ODResizeBottom))) return NSCursor.resizeLeftRightCursor;
    if (!(edges & (ODResizeLeft | ODResizeRight))) return NSCursor.resizeUpDownCursor;
    return NSCursor.crosshairCursor;
}

@implementation ODRegionSelectorView
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstResponder { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.pointerTracking) [self removeTrackingArea:self.pointerTracking];
    self.pointerTracking = [[NSTrackingArea alloc] initWithRect:NSZeroRect
        options:NSTrackingInVisibleRect | NSTrackingActiveAlways | NSTrackingMouseMoved | NSTrackingCursorUpdate
        owner:self userInfo:nil];
    [self addTrackingArea:self.pointerTracking];
}

- (void)updatePointerForEvent:(NSEvent *)event {
    ODRegionSelectorController *controller = self.selectorController;
    if (controller.dragView == self) {
        NSCursor *cursor = NSCursor.crosshairCursor;
        if (controller.action == ODSelectionMove) cursor = NSCursor.closedHandCursor;
        if (controller.action == ODSelectionResize) cursor = ODResizeCursor(controller.resizeEdges);
        [cursor set];
        return;
    }
    NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
    if (!self.actions.hidden && NSPointInRect(local, self.actions.frame)) {
        NSView *hit = [self.actions hitTest:local];
        BOOL editing = [hit isKindOfClass:NSTextField.class] && [self.coordinates containsObject:(NSTextField *)hit];
        [(editing ? NSCursor.IBeamCursor : NSCursor.arrowCursor) set];
        return;
    }
    NSRect selection = [controller localSelectionForView:self];
    ODResizeEdge edges = controller.resizable && !NSIsEmptyRect(selection) ? ODResizeEdgesAtPoint(selection, local) : ODResizeNone;
    if (edges != ODResizeNone) [ODResizeCursor(edges) set];
    else if (controller.movable && NSPointInRect(local, selection)) [NSCursor.openHandCursor set];
    else [NSCursor.crosshairCursor set];
}

- (void)mouseMoved:(NSEvent *)event { [self updatePointerForEvent:event]; }
- (void)cursorUpdate:(NSEvent *)event { [self updatePointerForEvent:event]; }

- (CGPoint)displayPointForEvent:(NSEvent *)event {
    NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
    return CGPointMake(local.x + self.displayBounds.origin.x, local.y + self.displayBounds.origin.y);
}

- (void)mouseDown:(NSEvent *)event {
    [self.window makeFirstResponder:self];
    [self.selectorController beginDragAt:[self displayPointForEvent:event] inView:self];
    [self updatePointerForEvent:event];
}
- (void)mouseDragged:(NSEvent *)event {
    [self.selectorController dragTo:[self displayPointForEvent:event] inView:self];
}
- (void)mouseUp:(NSEvent *)event {
    [self.selectorController endDragAt:[self displayPointForEvent:event] inView:self];
    [self updatePointerForEvent:event];
}

- (void)addSelectionControls {
    BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
    NSButton *cancel = [ODRegionActionButton buttonWithTitle:(chinese ? @"取消" : @"Cancel")
                                        target:self.selectorController action:@selector(cancelSelection:)];
    self.cancelButton = cancel;
    self.confirmButton = [ODRegionActionButton buttonWithTitle:(chinese ? @"使用选区" : @"Use Selection")
                                           target:self.selectorController action:@selector(confirmSelection:)];
    self.confirmButton.keyEquivalent = @"\r";
    cancel.controlSize = NSControlSizeLarge;
    self.confirmButton.controlSize = NSControlSizeLarge;
    self.instructions = [NSTextField labelWithString:(chinese ? @"拖动鼠标框选录制区域" : @"Drag to select a recording area")];
    self.instructions.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    self.dimensions = [NSTextField labelWithString:@""];
    self.dimensions.font = [NSFont monospacedDigitSystemFontOfSize:12 weight:NSFontWeightSemibold];

    NSMutableArray<NSView *> *rows = [NSMutableArray arrayWithObject:self.instructions];
    NSMutableArray<NSView *> *actionViews = [NSMutableArray array];
    if (self.selectorController.movable && self.selectorController.resizable) {
        NSArray<NSString *> *labels = chinese ? @[@"X 坐标", @"Y 坐标", @"宽度", @"高度"]
                                               : @[@"X position", @"Y position", @"Width", @"Height"];
        NSArray<NSString *> *shortLabels = chinese ? @[@"X", @"Y", @"宽", @"高"] : @[@"X", @"Y", @"W", @"H"];
        NSMutableArray<NSTextField *> *fields = [NSMutableArray arrayWithCapacity:labels.count];
        for (NSUInteger i = 0; i < labels.count; i++) {
            NSTextField *field = [NSTextField textFieldWithString:@""];
            field.delegate = self;
            field.alignment = NSTextAlignmentRight;
            field.font = self.dimensions.font;
            [field setAccessibilityLabel:labels[i]];
            [field.widthAnchor constraintEqualToConstant:58].active = YES;
            [fields addObject:field];
            [actionViews addObject:[NSTextField labelWithString:shortLabels[i]]];
            [actionViews addObject:field];
        }
        self.coordinates = fields;
        self.presets = [[ODRegionPresetButton alloc] initWithFrame:NSZeroRect pullsDown:YES];
        [self.presets addItemsWithTitles:@[(chinese ? @"尺寸预设" : @"Size presets"),
            @"720p  ·  1280 × 720", @"1080p  ·  1920 × 1080", @"1:1  ·  1080 × 1080"]];
        self.presets.autoenablesItems = NO;
        for (NSUInteger i = 0; i < sizeof(ODRegionPresets) / sizeof(*ODRegionPresets); i++) {
            NSMenuItem *item = [self.presets itemAtIndex:(NSInteger)i + 1];
            item.target = self;
            item.action = @selector(applyPreset:);
            item.tag = (NSInteger)i;
            CGSize size = ODRegionPresets[i];
            item.enabled = size.width >= self.selectorController.minWidth && size.height >= self.selectorController.minHeight &&
                size.width <= CGRectGetWidth(self.displayBounds) && size.height <= CGRectGetHeight(self.displayBounds);
        }
        NSString *coordinateError = self.hasInitialRegion
            ? (chinese ? @"请输入屏幕范围内的坐标和尺寸" : @"Enter coordinates and dimensions within the display")
            : (chinese ? @"请输入屏幕范围内的整数坐标和尺寸" : @"Enter whole numbers within the display");
        self.coordinateError = [NSTextField labelWithString:coordinateError];
        self.coordinateError.textColor = NSColor.systemRedColor;
        self.coordinateError.hidden = YES;
        NSStackView *coordinateRow = [NSStackView stackViewWithViews:actionViews];
        coordinateRow.orientation = NSUserInterfaceLayoutOrientationHorizontal;
        coordinateRow.spacing = 6;
        [rows addObject:coordinateRow];
        actionViews = [NSMutableArray arrayWithObject:self.presets];
    } else {
        [actionViews addObject:self.dimensions];
    }
    if (self.coordinateError) {
        [rows addObject:self.coordinateError];
    }
    [actionViews addObjectsFromArray:@[cancel, self.confirmButton]];
    NSStackView *buttons = [NSStackView stackViewWithViews:actionViews];
    buttons.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    buttons.alignment = NSLayoutAttributeCenterY;
    buttons.spacing = 8;
    [rows addObject:buttons];
    self.actionContent = [NSStackView stackViewWithViews:rows];
    self.actionContent.orientation = NSUserInterfaceLayoutOrientationVertical;
    self.actionContent.alignment = NSLayoutAttributeCenterX;
    self.actionContent.spacing = 4;
    self.actions = [[NSView alloc] initWithFrame:NSZeroRect];
    [self.actions addSubview:self.actionContent];
    self.actions.wantsLayer = YES;
    self.actions.layer.backgroundColor = [NSColor colorWithWhite:0.11 alpha:0.92].CGColor;
    self.actions.layer.cornerRadius = 10;
    self.actions.layer.borderWidth = 1;
    self.actions.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.22].CGColor;
    self.actions.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    [self addSubview:self.actions];
    [cancel.heightAnchor constraintGreaterThanOrEqualToConstant:40].active = YES;
    [self.confirmButton.heightAnchor constraintGreaterThanOrEqualToConstant:40].active = YES;

    NSArray<NSString *> *names = chinese
        ? @[@"左上角", @"上边", @"右上角", @"右边", @"右下角", @"下边", @"左下角", @"左边"]
        : @[@"Top left", @"Top", @"Top right", @"Right", @"Bottom right", @"Bottom", @"Bottom left", @"Left"];
    NSMutableArray<NSView *> *handles = [NSMutableArray array];
    NSView *previous = self;
    for (NSUInteger i = 0; i < sizeof(ODHandleEdges) / sizeof(*ODHandleEdges); i++) {
        ODRegionHandleView *handle = [[ODRegionHandleView alloc] initWithFrame:NSZeroRect];
        handle.edges = ODHandleEdges[i];
        handle.hidden = YES;
        [handle setAccessibilityElement:YES];
        [handle setAccessibilityRole:NSAccessibilityHandleRole];
        [handle setAccessibilityLabel:names[i]];
        [self addSubview:handle];
        [handles addObject:handle];
        previous.nextKeyView = handle;
        previous = handle;
    }
    for (NSTextField *field in self.coordinates) {
        previous.nextKeyView = field;
        previous = field;
    }
    if (self.presets) {
        previous.nextKeyView = self.presets;
        previous = self.presets;
    }
    previous.nextKeyView = cancel;
    cancel.nextKeyView = self.confirmButton;
    self.confirmButton.nextKeyView = self;
    self.handleViews = handles;
    [self updateSelectionControls];
}

- (void)controlTextDidChange:(NSNotification *)notification {
    self.coordinatesEdited = YES;
    self.coordinateError.hidden = YES;
    if (![self applyCoordinatesReportingError:NO]) [self updateSelectionControls];
}

- (void)discardCoordinates {
    self.coordinatesEdited = NO;
    self.coordinateError.hidden = YES;
}

- (BOOL)rejectCoordinateAtIndex:(NSUInteger)index reportingError:(BOOL)report {
    if (!report) return NO;
    self.coordinateError.hidden = NO;
    [self updateSelectionControls];
    [self.window makeFirstResponder:self.coordinates[index]];
    NSAccessibilityPostNotificationWithUserInfo(self, NSAccessibilityAnnouncementRequestedNotification, @{
        NSAccessibilityAnnouncementKey: self.coordinateError.stringValue,
        NSAccessibilityPriorityKey: @(NSAccessibilityPriorityHigh),
    });
    return NO;
}

- (BOOL)applyCoordinates {
    if (!self.coordinatesEdited) return YES;
    if (![self applyCoordinatesReportingError:YES]) return NO;
    [self discardCoordinates];
    return YES;
}

- (BOOL)applyCoordinatesReportingError:(BOOL)report {
    double values[4] = {0};
    for (NSUInteger i = 0; i < self.coordinates.count; i++) {
        NSTextField *field = self.coordinates[i];
        NSScanner *scanner = [NSScanner scannerWithString:field.currentEditor.string ?: field.stringValue];
        scanner.charactersToBeSkipped = nil;
        if (self.hasInitialRegion) {
            if (![scanner scanDouble:&values[i]] || !scanner.isAtEnd || !isfinite(values[i]))
                return [self rejectCoordinateAtIndex:i reportingError:report];
        } else {
            long long value;
            if (![scanner scanLongLong:&value] || !scanner.isAtEnd || value < INT32_MIN || value > INT32_MAX)
                return [self rejectCoordinateAtIndex:i reportingError:report];
            values[i] = value;
        }
    }
    CGRect bounds = ODSelectionBounds(self);
    if (values[0] < CGRectGetMinX(bounds) || values[0] > CGRectGetMaxX(bounds) - self.selectorController.minWidth)
        return [self rejectCoordinateAtIndex:0 reportingError:report];
    if (values[1] < CGRectGetMinY(bounds) || values[1] > CGRectGetMaxY(bounds) - self.selectorController.minHeight)
        return [self rejectCoordinateAtIndex:1 reportingError:report];
    if (values[2] < self.selectorController.minWidth || values[2] > CGRectGetMaxX(bounds) - values[0])
        return [self rejectCoordinateAtIndex:2 reportingError:report];
    if (values[3] < self.selectorController.minHeight || values[3] > CGRectGetMaxY(bounds) - values[1])
        return [self rejectCoordinateAtIndex:3 reportingError:report];
    return [self.selectorController applySelection:CGRectMake(values[0], values[1], values[2], values[3]) inView:self];
}

- (void)applyPreset:(NSMenuItem *)item {
    CGSize size = ODRegionPresets[item.tag];
    CGRect bounds = ODIntegerBounds(self.displayBounds);
    CGRect current = self.selectorController.selectionView == self ? self.selectorController.selection : bounds;
    CGRect rect = CGRectMake(round(CGRectGetMidX(current) - size.width / 2),
                             round(CGRectGetMidY(current) - size.height / 2), size.width, size.height);
    [self discardCoordinates];
    [self.selectorController applySelection:ODClampRectToBounds(rect, bounds) inView:self];
}

- (void)updateSelectionControls {
    if (!self.actions) return;
    ODRegionSelectorController *controller = self.selectorController;
    NSRect rect = [controller localSelectionForView:self];
    BOOL showHandles = controller.resizable && NSWidth(rect) >= controller.minWidth && NSHeight(rect) >= controller.minHeight;
    for (ODRegionHandleView *handle in self.handleViews) {
        if (!showHandles && self.window.firstResponder == handle) [self.window makeFirstResponder:self];
        handle.hidden = !showHandles;
        if (showHandles) {
            CGPoint center = ODHandlePoint(rect, handle.edges);
            handle.frame = NSIntersectionRect(self.bounds, NSMakeRect(center.x - ODHandleRadius, center.y - ODHandleRadius,
                                                                        2 * ODHandleRadius, 2 * ODHandleRadius));
        }
    }
    self.confirmButton.enabled = self.coordinatesEdited || (controller.selectionView == self && controller.canConfirmSelection);
    self.instructions.hidden = !NSIsEmptyRect(rect);
    self.dimensions.stringValue = controller.selectionDimensions;
    self.dimensions.hidden = self.coordinates.count != 0 || self.dimensions.stringValue.length == 0;
    if (self.coordinates.count && !self.coordinatesEdited) {
        CGRect draft = controller.selectionView == self ? controller.selection : [controller initialSelectionForView:self];
        CGFloat values[] = {draft.origin.x, draft.origin.y, draft.size.width, draft.size.height};
        for (NSUInteger i = 0; i < self.coordinates.count; i++) {
            self.coordinates[i].stringValue = self.hasInitialRegion ? @(values[i]).stringValue
                                                                  : [NSString stringWithFormat:@"%.0f", values[i]];
        }
    }
    NSEdgeInsets insets = self.safeAreaInsets;
    NSRect safeBounds = NSMakeRect(insets.left, insets.top,
                                  NSWidth(self.bounds) - insets.left - insets.right,
                                  NSHeight(self.bounds) - insets.top - insets.bottom);
    NSSize contentSize = self.actionContent.fittingSize;
    NSSize panelSize = NSMakeSize(contentSize.width + 24, contentSize.height + 16);
    NSRect actionsFrame = ODActionsFrame(NSInsetRect(safeBounds, 12, 16), panelSize, rect);
    if (NSIsEmptyRect(actionsFrame)) {
        actionsFrame = ODActionsFrame(NSInsetRect(safeBounds, 20, 20), panelSize, NSZeroRect);
    }
    self.actions.hidden = controller.dragView != nil || NSIsEmptyRect(actionsFrame);
    self.actions.frame = actionsFrame;
    self.actionContent.frame = NSMakeRect(12, 8, contentSize.width, contentSize.height);
}

- (void)drawRect:(NSRect)dirtyRect {
    ODRegionSelectorController *controller = self.selectorController;
    if (!controller) return;
    CGContextRef context = NSGraphicsContext.currentContext.CGContext;
    NSRect rect = [controller localSelectionForView:self];
    CGContextClearRect(context, dirtyRect);
    ODDrawRegionMask(context, self.bounds, rect, controller.dimOutside);
    if (NSIsEmptyRect(rect)) return;

    NSColor *accent = [NSColor colorWithSRGBRed:1 green:0.35 blue:0.42 alpha:1];
    NSRect outline = NSInsetRect(rect, 1.5, 1.5);
    NSBezierPath *border = [NSBezierPath bezierPathWithRect:outline];
    [NSColor.blackColor setStroke];
    border.lineWidth = 3;
    [border stroke];
    [accent setStroke];
    border.lineWidth = 1.5;
    [border stroke];

    for (ODRegionHandleView *handle in self.handleViews) {
        if (handle.hidden) continue;
        ODResizeEdge edges = handle.edges;
        NSPoint point = ODHandlePoint(outline, edges);
        NSBezierPath *mark = [NSBezierPath bezierPath];
        if ((edges & (ODResizeLeft | ODResizeRight)) && (edges & (ODResizeTop | ODResizeBottom))) {
            CGFloat dx = MIN(12, NSWidth(rect) / 3) * ((edges & ODResizeLeft) ? 1 : -1);
            CGFloat dy = MIN(12, NSHeight(rect) / 3) * ((edges & ODResizeTop) ? 1 : -1);
            [mark moveToPoint:NSMakePoint(point.x, point.y + dy)];
            [mark lineToPoint:point];
            [mark lineToPoint:NSMakePoint(point.x + dx, point.y)];
        } else if (edges & (ODResizeTop | ODResizeBottom)) {
            [mark moveToPoint:NSMakePoint(point.x - 5, point.y)];
            [mark lineToPoint:NSMakePoint(point.x + 5, point.y)];
        } else {
            [mark moveToPoint:NSMakePoint(point.x, point.y - 5)];
            [mark lineToPoint:NSMakePoint(point.x, point.y + 5)];
        }
        [(self.window.firstResponder == handle ? NSColor.whiteColor : NSColor.blackColor) setStroke];
        mark.lineWidth = 6;
        [mark stroke];
        [accent setStroke];
        mark.lineWidth = 3;
        [mark stroke];
    }

    NSString *label = controller.selectionDimensions;
    NSDictionary *attributes = @{
        NSFontAttributeName: [NSFont monospacedDigitSystemFontOfSize:12 weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName: NSColor.whiteColor,
    };
    NSSize labelSize = [label sizeWithAttributes:attributes];
    NSSize badgeSize = NSMakeSize(ceil(labelSize.width) + 12, ceil(labelSize.height) + 6);
    NSRect badge = ODDimensionsBadgeFrame(NSInsetRect(self.bounds, 4, 4), badgeSize, rect,
                                         self.actions.hidden ? NSZeroRect : self.actions.frame);
    if (!NSIsEmptyRect(badge)) {
        [[NSColor colorWithWhite:0.11 alpha:0.92] setFill];
        [[NSBezierPath bezierPathWithRoundedRect:badge xRadius:4 yRadius:4] fill];
        [label drawAtPoint:NSMakePoint(NSMinX(badge) + 6, NSMinY(badge) + 3) withAttributes:attributes];
    }
}
@end

@implementation ODRegionSelectorController

- (NSRect)localSelectionForView:(ODRegionSelectorView *)view {
    if (self.selectionView != view) return NSZeroRect;
    return NSOffsetRect(self.selection, -view.displayBounds.origin.x, -view.displayBounds.origin.y);
}

- (NSString *)selectionDimensions {
    if (!self.selectionView) return @"";
    return [NSString stringWithFormat:@"%.0f × %.0f", self.selection.size.width, self.selection.size.height];
}

- (CGRect)initialSelectionForView:(ODRegionSelectorView *)view {
    CGRect bounds = ODIntegerBounds(view.displayBounds);
    CGFloat width = MIN(CGRectGetWidth(bounds), MAX(self.minWidth, 640));
    CGFloat height = MIN(CGRectGetHeight(bounds), MAX(self.minHeight, 360));
    return CGRectMake(round(CGRectGetMidX(bounds) - width / 2), round(CGRectGetMidY(bounds) - height / 2), width, height);
}

- (BOOL)applySelection:(CGRect)rect inView:(ODRegionSelectorView *)view {
    if (!view || self.dragView || rect.size.width < self.minWidth || rect.size.height < self.minHeight ||
        !CGRectContainsRect(ODSelectionBounds(view), rect)) return NO;
    self.selection = rect;
    self.selectionView = view;
    [self redraw];
    return YES;
}

- (void)redraw {
    for (ODRegionSelectorWindow *window in self.windows) {
        ODRegionSelectorView *view = (ODRegionSelectorView *)window.contentView;
        [view updateSelectionControls];
        [view setNeedsDisplay:YES];
    }
}

- (void)beginDragAt:(CGPoint)point inView:(ODRegionSelectorView *)view {
    if (self.dragView) return;
    CGRect bounds = ODIntegerBounds(view.displayBounds);
    if (CGRectGetWidth(bounds) < self.minWidth || CGRectGetHeight(bounds) < self.minHeight) return;
    self.dragStart = CGPointMake(ODClamp(round(point.x), CGRectGetMinX(bounds), CGRectGetMaxX(bounds)),
                                 ODClamp(round(point.y), CGRectGetMinY(bounds), CGRectGetMaxY(bounds)));
    self.dragStartRect = self.selection;
    self.previousSelectionView = self.selectionView;
    self.dragView = view;
    self.dragChanged = NO;
    self.resizeEdges = ODResizeNone;
    if (self.selectionView == view && self.resizable) self.resizeEdges = ODResizeEdgesAtPoint(self.selection, point);
    if (self.resizeEdges != ODResizeNone) {
        self.action = ODSelectionResize;
    } else if (self.selectionView == view && CGRectContainsPoint(self.selection, point)) {
        if (!self.movable) {
            self.dragView = nil;
            return;
        }
        self.action = ODSelectionMove;
    } else {
        self.action = ODSelectionCreate;
    }
    [self redraw];
}

- (void)dragTo:(CGPoint)point inView:(ODRegionSelectorView *)view {
    if (self.dragView != view) return;
    CGFloat dx = round(point.x) - self.dragStart.x;
    CGFloat dy = round(point.y) - self.dragStart.y;
    if (!self.dragChanged && dx == 0 && dy == 0) return;
    self.dragChanged = YES;
    CGRect bounds = self.action == ODSelectionCreate ? ODIntegerBounds(view.displayBounds) : ODSelectionBounds(view);
    switch (self.action) {
        case ODSelectionCreate: {
            CGPoint end = CGPointMake(ODClamp(round(point.x), CGRectGetMinX(bounds), CGRectGetMaxX(bounds)),
                                      ODClamp(round(point.y), CGRectGetMinY(bounds), CGRectGetMaxY(bounds)));
            self.selection = ODNormalizedRect(self.dragStart, end);
            self.selectionView = view;
            break;
        }
        case ODSelectionMove:
            self.selection = ODClampRectToBounds(CGRectOffset(self.dragStartRect, dx, dy), bounds);
            break;
        case ODSelectionResize:
            self.selection = ODResizeRect(self.dragStartRect, bounds, self.resizeEdges, dx, dy,
                                          self.minWidth, self.minHeight);
            break;
    }
    [self redraw];
}

- (void)endDragAt:(CGPoint)point inView:(ODRegionSelectorView *)view {
    if (self.dragView != view) return;
    if (self.dragChanged) {
        [self dragTo:point inView:view];
        if (self.action == ODSelectionCreate) {
            CGRect rect = self.selection;
            if (rect.size.width < self.minWidth) {
                rect.size.width = self.minWidth;
                if (point.x < self.dragStart.x) rect.origin.x = self.dragStart.x - self.minWidth;
            }
            if (rect.size.height < self.minHeight) {
                rect.size.height = self.minHeight;
                if (point.y < self.dragStart.y) rect.origin.y = self.dragStart.y - self.minHeight;
            }
            self.selection = ODClampRectToBounds(rect, ODIntegerBounds(view.displayBounds));
        }
        [view discardCoordinates];
    }
    self.dragView = nil;
    [self redraw];
}

- (void)abortDragInView:(ODRegionSelectorView *)view {
    if (!view || self.dragView != view) return;
    self.selection = self.dragStartRect;
    self.selectionView = self.previousSelectionView;
    self.dragView = nil;
    [self redraw];
}

- (BOOL)handleSelectionKey:(unsigned short)keyCode modifiers:(NSEventModifierFlags)modifiers
              focusedEdges:(ODResizeEdge)edges inView:(ODRegionSelectorView *)view {
    if (modifiers & (NSEventModifierFlagCommand | NSEventModifierFlagControl)) return NO;
    switch (keyCode) {
        case kVK_Escape:
            [self cancelSelection:nil];
            return YES;
        case kVK_Return:
        case kVK_ANSI_KeypadEnter:
            [self confirmSelection:nil];
            return YES;
    }
    CGFloat step = modifiers & NSEventModifierFlagOption ? 10 : 1;
    CGFloat dx = 0, dy = 0;
    switch (keyCode) {
        case kVK_LeftArrow: dx = -step; break;
        case kVK_RightArrow: dx = step; break;
        case kVK_UpArrow: dy = -step; break;
        case kVK_DownArrow: dy = step; break;
        default: return NO;
    }
    if (![view applyCoordinates]) return YES;
    if (self.selectionView != view && self.movable && self.resizable && !self.dragView) {
        [self applySelection:[self initialSelectionForView:view] inView:view];
    }
    if (self.selectionView != view || !self.canConfirmSelection) return NO;
    CGRect bounds = ODSelectionBounds(view);
    if (edges == ODResizeNone && (modifiers & NSEventModifierFlagShift)) edges = ODResizeRight | ODResizeBottom;
    if (edges != ODResizeNone) {
        if (!self.resizable) return NO;
        self.selection = ODResizeRect(self.selection, bounds, edges, dx, dy, self.minWidth, self.minHeight);
    } else {
        if (!self.movable) return NO;
        self.selection = ODClampRectToBounds(CGRectOffset(self.selection, dx, dy), bounds);
    }
    [self redraw];
    return YES;
}

- (BOOL)canConfirmSelection {
    return self.selectionView && !self.dragView &&
        self.selection.size.width >= self.minWidth && self.selection.size.height >= self.minHeight;
}

- (void)cancelSelection:(id)sender {
    self.canceled = YES;
    self.finished = YES;
    [self stopApplicationLoop];
}

- (void)confirmSelection:(id)sender {
    NSWindow *window = [sender isKindOfClass:NSView.class] ? ((NSView *)sender).window : NSApp.keyWindow;
    ODRegionSelectorView *view = (ODRegionSelectorView *)window.contentView;
    if ([view isKindOfClass:ODRegionSelectorView.class] && ![view applyCoordinates]) return;
    if (view != self.selectionView || !self.canConfirmSelection) return;
    self.canceled = NO;
    self.finished = YES;
    [self stopApplicationLoop];
}

- (void)stopApplicationLoop {
    [NSApp stop:nil];
    NSEvent *wake = [NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:0
                                    windowNumber:0
                                         context:nil
                                         subtype:0
                                           data1:0
                                           data2:0];
    [NSApp postEvent:wake atStart:NO];
}
@end

static int32_t ODDisplayIndex(CGDirectDisplayID displayID) {
    uint32_t count = 0;
    if (CGGetActiveDisplayList(0, NULL, &count) != kCGErrorSuccess || count == 0) return 0;
    CGDirectDisplayID *displays = calloc(count, sizeof(CGDirectDisplayID));
    if (displays == NULL) return 0;
    int32_t index = 0;
    if (CGGetActiveDisplayList(count, displays, &count) == kCGErrorSuccess) {
        for (uint32_t i = 0; i < count; i++) {
            if (displays[i] == displayID) {
                index = (int32_t)i + 1;
                break;
            }
        }
    }
    free(displays);
    return index;
}

static BOOL ODRegionResult(opendesk_region_selector_result *result, CGRect rect, CGRect bounds,
                           CGDirectDisplayID displayID, int32_t displayIndex, double scale) {
    if (displayIndex <= 0 || !isfinite(scale) || scale <= 0 ||
        CGRectIsEmpty(rect) || !CGRectContainsRect(bounds, rect)) return NO;
    *result = (opendesk_region_selector_result){
        .status = 0,
        .x = rect.origin.x,
        .y = rect.origin.y,
        .width = rect.size.width,
        .height = rect.size.height,
        .display_id = displayID,
        .display_index = displayIndex,
        .scale_factor = scale,
    };
    return YES;
}

opendesk_region_selector_result opendesk_region_selector_run(
    int dim_outside, int movable, int resizable, int min_width, int min_height,
    const opendesk_region_selector_seed *seed) {
    opendesk_region_selector_result result = {0};
    result.status = -1;
    @autoreleasepool {
        if (![NSThread isMainThread]) return result;
        NSApplication *application = NSApplication.sharedApplication;
        [application setActivationPolicy:NSApplicationActivationPolicyAccessory];
        [application finishLaunching];
        NSArray<NSScreen *> *screens = NSScreen.screens;
        NSScreen *initialScreen = nil;
        CGRect initialBounds = CGRectZero;
        CGRect initialRect = CGRectZero;
        if (seed) {
            for (NSScreen *screen in screens) {
                if ([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == seed->display_id) {
                    initialScreen = screen;
                    break;
                }
            }
            if (!initialScreen || ODDisplayIndex(seed->display_id) <= 0) {
                result.status = 2;
                return result;
            }
            initialBounds = CGDisplayBounds(seed->display_id);
            initialRect = CGRectMake(seed->x, seed->y, seed->width, seed->height);
            if (!isfinite(seed->x) || !isfinite(seed->y) || !isfinite(seed->width) || !isfinite(seed->height) ||
                seed->width < min_width || seed->height < min_height || !CGRectContainsRect(initialBounds, initialRect)) {
                result.status = 3;
                return result;
            }
        }
        ODRegionSelectorController *controller = [[ODRegionSelectorController alloc] init];
        controller.dimOutside = dim_outside != 0;
        controller.movable = movable != 0;
        controller.resizable = resizable != 0;
        controller.minWidth = min_width;
        controller.minHeight = min_height;
        controller.windows = [NSMutableArray array];

        ODRegionSelectorWindow *initialWindow = nil;
        for (NSScreen *screen in screens) {
            CGDirectDisplayID displayID = [screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
            if (displayID == kCGNullDirectDisplay) continue;
            ODRegionSelectorWindow *window = [[ODRegionSelectorWindow alloc]
                initWithContentRect:screen.frame
                          styleMask:NSWindowStyleMaskBorderless
                            backing:NSBackingStoreBuffered
                              defer:NO];
            window.selectorController = controller;
            window.title = @"OpenDesk Region Selector";
            window.opaque = NO;
            window.backgroundColor = NSColor.clearColor;
            window.alphaValue = 1;
            window.hasShadow = NO;
            window.level = NSScreenSaverWindowLevel;
            window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
            window.acceptsMouseMovedEvents = YES;
            window.ignoresMouseEvents = NO;
            window.releasedWhenClosed = NO;
            ODRegionSelectorView *view = [[ODRegionSelectorView alloc] initWithFrame:NSMakeRect(0, 0, screen.frame.size.width, screen.frame.size.height)];
            view.selectorController = controller;
            view.displayID = displayID;
            view.hasInitialRegion = screen == initialScreen;
            view.displayBounds = view.hasInitialRegion ? initialBounds : CGDisplayBounds(displayID);
            view.backingScale = screen.backingScaleFactor;
            window.contentView = view;
            window.initialFirstResponder = view;
            [view addSelectionControls];
            [controller.windows addObject:window];
            if (view.hasInitialRegion) {
                initialWindow = window;
                if (![controller applySelection:initialRect inView:view]) {
                    result.status = 3;
                    return result;
                }
            }
        }
        if (seed && !initialWindow) {
            result.status = 2;
            return result;
        }
        if (controller.windows.count == 0) return result;
        ODRegionSelectorWindow *keyWindow = initialWindow ?: controller.windows.firstObject;
        dispatch_async(dispatch_get_main_queue(), ^{
            [application activateIgnoringOtherApps:YES];
            for (ODRegionSelectorWindow *window in controller.windows) {
                [window orderFrontRegardless];
                [(ODRegionSelectorView *)window.contentView updateSelectionControls];
                [window displayIfNeeded];
            }
            [keyWindow makeKeyAndOrderFront:nil];
            [keyWindow makeFirstResponder:keyWindow.contentView];
        });
        [application run];
        ODRegionSelectorView *selectedView = controller.selectionView;
        for (ODRegionSelectorWindow *window in controller.windows) {
            [window orderOut:nil];
            [window close];
        }
        if (controller.canceled || !controller.finished) {
            result.status = 1;
            return result;
        }
        CGDirectDisplayID displayID = selectedView.displayID;
        CGRect bounds = CGDisplayBounds(displayID);
        int32_t displayIndex = ODDisplayIndex(displayID);
        if (!CGRectEqualToRect(selectedView.displayBounds, bounds) || displayIndex <= 0) {
            if (selectedView.hasInitialRegion) result.status = 2;
            return result;
        }
        ODRegionResult(&result, controller.selection, bounds, displayID, displayIndex, selectedView.backingScale);
    }
    return result;
}
