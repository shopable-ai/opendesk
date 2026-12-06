#import "../../../../automation/region_selector_darwin.m"
#include <assert.h>
#include <stdio.h>

static void ODAssertRect(CGRect actual, CGRect expected) {
    if (CGRectEqualToRect(actual, expected)) return;
    fprintf(stderr, "rect {%.1f %.1f %.1f %.1f}, expected {%.1f %.1f %.1f %.1f}\n",
            actual.origin.x, actual.origin.y, actual.size.width, actual.size.height,
            expected.origin.x, expected.origin.y, expected.size.width, expected.size.height);
    abort();
}

static void ODTestHandles(void) {
    ODAssertRect(ODIntegerBounds(CGRectMake(-800.4, -600.1, 800.7, 600.7)), CGRectMake(-800, -600, 800, 600));
    CGRect rect = CGRectMake(-900, -600, 200, 160);
    CGRect bounds = CGRectMake(-1000, -800, 600, 500);
    const CGRect expected[] = {
        CGRectMake(-892, -607, 192, 167), CGRectMake(-900, -607, 200, 167),
        CGRectMake(-900, -607, 208, 167), CGRectMake(-900, -600, 208, 160),
        CGRectMake(-900, -600, 208, 153), CGRectMake(-900, -600, 200, 153),
        CGRectMake(-892, -600, 192, 153), CGRectMake(-892, -600, 192, 160),
    };
    for (NSUInteger i = 0; i < sizeof(ODHandleEdges) / sizeof(*ODHandleEdges); i++) {
        ODResizeEdge edges = ODHandleEdges[i];
        CGPoint point = ODHandlePoint(rect, edges);
        assert(ODResizeEdgesAtPoint(rect, CGPointMake(point.x + 14, point.y + 14)) == edges);
        ODAssertRect(ODResizeRect(rect, bounds, edges, 8, -7, 24, 24), expected[i]);
    }
    assert(ODResizeEdgesAtPoint(rect, CGPointMake(-840, -610)) == ODResizeTop);
    assert(ODResizeEdgesAtPoint(rect, CGPointMake(-690, -550)) == ODResizeRight);
    assert(ODResizeEdgesAtPoint(rect, CGPointMake(-840, -611)) == ODResizeNone);
    CGRect tiny = CGRectMake(-900, -600, 24, 24);
    assert(ODResizeEdgesAtPoint(tiny, CGPointMake(-888, -588)) == ODResizeNone);
    assert(ODResizeEdgesAtPoint(tiny, CGPointMake(-876, -600)) == (ODResizeTop | ODResizeRight));
    ODAssertRect(ODResizeRect(rect, bounds, ODResizeTop | ODResizeLeft, 999, 999, 24, 24),
                 CGRectMake(-724, -464, 24, 24));
    ODAssertRect(ODResizeRect(rect, bounds, ODResizeBottom | ODResizeRight, 999, 999, 24, 24),
                 CGRectMake(-900, -600, 500, 300));
}

static void ODTestSelection(void) {
    ODRegionSelectorController *controller = [[ODRegionSelectorController alloc] init];
    controller.minWidth = controller.minHeight = 24;
    controller.movable = controller.resizable = YES;
    ODRegionSelectorView *left = [[ODRegionSelectorView alloc] initWithFrame:NSZeroRect];
    left.displayBounds = CGRectMake(-800, -500, 800, 500);
    ODRegionSelectorView *right = [[ODRegionSelectorView alloc] initWithFrame:NSZeroRect];
    right.displayBounds = CGRectMake(0, 0, 1000, 600);

    [controller beginDragAt:CGPointMake(-200, -300) inView:left];
    [controller endDragAt:CGPointMake(-200, -300) inView:left];
    assert(!controller.canConfirmSelection);
    [controller beginDragAt:CGPointMake(-200.4, -300.4) inView:left];
    [controller dragTo:CGPointMake(-500.8, -400.2) inView:left];
    [controller endDragAt:CGPointMake(-500.8, -400.2) inView:left];
    CGRect original = CGRectMake(-501, -400, 301, 100);
    ODAssertRect(controller.selection, original);
    ODAssertRect([controller localSelectionForView:left], CGRectMake(299, 100, 301, 100));
    assert(controller.canConfirmSelection);
    assert(NSIsEmptyRect([controller localSelectionForView:right]));

    [controller beginDragAt:CGPointMake(10, 10) inView:right];
    [controller endDragAt:CGPointMake(10, 10) inView:right];
    ODAssertRect(controller.selection, original);
    assert(controller.selectionView == left);
    [controller beginDragAt:CGPointMake(50, 50) inView:right];
    [controller dragTo:CGPointMake(5000, 5000) inView:right];
    ODAssertRect(controller.selection, CGRectMake(50, 50, 950, 550));
    assert(controller.selectionView == right);
    [controller abortDragInView:right];
    assert(controller.selectionView == left);
    ODAssertRect(controller.selection, original);

    // An edge drag begins in the hit margin and keeps its initial offset.
    [controller beginDragAt:CGPointMake(-193, -372) inView:left];
    [controller dragTo:CGPointMake(-183, -368) inView:left];
    [controller endDragAt:CGPointMake(-183, -368) inView:left];
    ODAssertRect(controller.selection, CGRectMake(-501, -400, 311, 100));
    [controller handleSelectionKey:kVK_DownArrow modifiers:0 focusedEdges:ODResizeNone inView:left];
    [controller handleSelectionKey:kVK_RightArrow modifiers:NSEventModifierFlagOption focusedEdges:ODResizeNone inView:left];
    [controller handleSelectionKey:kVK_UpArrow modifiers:NSEventModifierFlagShift focusedEdges:ODResizeNone inView:left];
    [controller handleSelectionKey:kVK_LeftArrow modifiers:NSEventModifierFlagOption focusedEdges:ODResizeLeft inView:left];
    ODAssertRect(controller.selection, CGRectMake(-501, -399, 321, 99));

    [controller beginDragAt:CGPointMake(-350, -350) inView:left];
    [controller dragTo:CGPointMake(400, -1000) inView:left];
    [controller endDragAt:CGPointMake(400, -1000) inView:left];
    ODAssertRect(controller.selection, CGRectMake(-321, -500, 321, 99));
    [controller handleSelectionKey:kVK_RightArrow modifiers:NSEventModifierFlagOption focusedEdges:ODResizeNone inView:left];
    [controller handleSelectionKey:kVK_UpArrow modifiers:NSEventModifierFlagOption focusedEdges:ODResizeTop inView:left];
    ODAssertRect(controller.selection, CGRectMake(-321, -500, 321, 99));
    controller.movable = controller.resizable = NO;
    assert(![controller handleSelectionKey:kVK_LeftArrow modifiers:0 focusedEdges:ODResizeNone inView:left]);
    assert(![controller handleSelectionKey:kVK_LeftArrow modifiers:NSEventModifierFlagShift focusedEdges:ODResizeNone inView:left]);
    [controller beginDragAt:CGPointMake(-1, -1) inView:left];
    [controller dragTo:CGPointMake(-2, -3) inView:left];
    [controller endDragAt:CGPointMake(-2, -3) inView:left];
    ODAssertRect(controller.selection, CGRectMake(-25, -25, 24, 24));

    opendesk_region_selector_result result = {0};
    assert(ODRegionResult(&result, controller.selection, left.displayBounds, 8, 2, 2.0));
    assert(result.display_id == 8 && result.display_index == 2 && result.scale_factor == 2.0);
    assert(result.x == -25 && result.y == -25 && result.width == 24 && result.height == 24);
    assert(ODRegionResult(&result, CGRectMake(0, 0, 1000, 600), right.displayBounds, 3, 1, 1.0));
    assert(result.display_index == 1 && result.scale_factor == 1.0);
    assert(!ODRegionResult(&result, CGRectMake(-1, 0, 1000, 600), right.displayBounds, 3, 1, 1.0));
    assert(!ODRegionResult(&result, controller.selection, left.displayBounds, 8, 0, 2.0));
}

static void ODTestMaskAndControls(void) {
    uint8_t pixels[64 * 64 * 4] = {0};
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(pixels, 64, 64, 8, 64 * 4, space,
                                                 (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    assert(context);
    CGRect bounds = CGRectMake(0, 0, 64, 64);
    CGRect hole = CGRectMake(16, 16, 32, 32);
    ODDrawRegionMask(context, bounds, hole, YES);
    uint8_t outside = pixels[3];
    size_t center = (32 * 64 + 32) * 4;
    assert(outside >= 169 && outside <= 172);
    assert(pixels[center + 3] > 0 && pixels[center + 3] <= 3);
    CGContextClearRect(context, bounds);
    ODDrawRegionMask(context, bounds, CGRectZero, NO);
    assert(pixels[3] == pixels[center + 3] && pixels[3] > 0 && pixels[3] <= 3);
    CGContextRelease(context);

    NSRect screen = NSMakeRect(0, 0, 600, 400);
    NSSize actionsSize = NSMakeSize(210, 56), badgeSize = NSMakeSize(88, 20);
    NSRect selection = NSMakeRect(120, 250, 360, 150);
    NSRect actions = ODActionsFrame(screen, actionsSize, selection);
    ODAssertRect(actions, NSMakeRect(195, 176, 210, 56));
    ODAssertRect(ODDimensionsBadgeFrame(screen, badgeSize, selection, actions), NSMakeRect(256, 268, 88, 20));
    selection = NSMakeRect(120, 0, 360, 150);
    actions = ODActionsFrame(screen, actionsSize, selection);
    ODAssertRect(actions, NSMakeRect(195, 168, 210, 56));
    ODAssertRect(ODDimensionsBadgeFrame(screen, badgeSize, selection, actions), NSMakeRect(256, 18, 88, 20));
    ODAssertRect(ODActionsFrame(screen, actionsSize, NSMakeRect(0, 0, 300, 400)), NSMakeRect(318, 172, 210, 56));
    ODAssertRect(ODActionsFrame(screen, actionsSize, NSMakeRect(300, 0, 300, 400)), NSMakeRect(72, 172, 210, 56));
    ODAssertRect(ODActionsFrame(screen, actionsSize, NSMakeRect(0, 0, 80, 100)), NSMakeRect(0, 118, 210, 56));
    assert(NSIsEmptyRect(ODActionsFrame(screen, NSMakeSize(601, 56), NSZeroRect)));
    assert(NSIsEmptyRect(ODActionsFrame(screen, actionsSize, screen)));
    ODAssertRect(ODDimensionsBadgeFrame(screen, badgeSize, screen, NSZeroRect), NSMakeRect(256, 18, 88, 20));
}

int main(void) {
    @autoreleasepool {
        ODTestHandles();
        ODTestSelection();
        ODTestMaskAndControls();
        puts("macOS region selector host checks passed");
    }
    return 0;
}
