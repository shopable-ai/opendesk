#import "../../../../pkg/customui/machost/floating_toolbar_darwin.m"
#include <assert.h>
#include <stdio.h>

@interface ODSelectAction : NSObject
@property(nonatomic, copy) NSString *value;
- (void)didSelect:(NSPopUpButton *)sender;
@end

@implementation ODSelectAction
- (void)didSelect:(NSPopUpButton *)sender { self.value = sender.selectedItem.representedObject; }
@end

static BOOL ODValidControl(NSDictionary *spec) {
    return CDToolbarValidControl(@{@"id": spec[@"id"], @"type": spec[@"kind"], @"control": spec}, 2);
}

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSMutableDictionary *spec = [@{
            @"id": @"mode", @"kind": @"select", @"label": @"Mode", @"width": @160,
            @"disabled": @NO, @"checked": @NO, @"text": @"", @"placeholder": @"", @"maxLength": @0,
            @"min": @0, @"max": @0, @"step": @0, @"value": @0, @"indeterminate": @NO, @"revision": @1,
            @"selected": @"mic", @"options": @[
                @{@"value": @"system", @"label": @"System", @"disabled": @YES},
                @{@"value": @"mic", @"label": @"Available", @"separatorBefore": @YES},
                @{@"value": @"both", @"label": @"Available"},
            ],
        } mutableCopy];
        assert(ODValidControl(spec));
        spec[@"selected"] = @"system";
        assert(!ODValidControl(spec));
        spec[@"selected"] = @"mic";
        spec[@"kind"] = @"segmentedControl";
        assert(!ODValidControl(spec));
        spec[@"kind"] = @"select";

        ODSelectAction *target = [[ODSelectAction alloc] init];
        CDToolbarControlView *control = [[CDToolbarControlView alloc] initWithFrame:NSZeroRect];
        assert([control configureWithSpec:spec target:target action:@selector(didSelect:) inputDelegate:nil]);
        NSPopUpButton *select = (NSPopUpButton *)control.nativeControl;
        assert(select.numberOfItems == 4 && !select.autoenablesItems);
        assert(![select itemAtIndex:0].enabled);
        assert([select itemAtIndex:1].isSeparatorItem && ![select itemAtIndex:1].representedObject);
        assert([select itemAtIndex:2].enabled && [select itemAtIndex:3].enabled);
        assert([[select itemAtIndex:2].title isEqualToString:[select itemAtIndex:3].title]);
        assert(select.indexOfSelectedItem == 2 && [[control renderedValue] isEqualToString:@"mic"]);
        assert(target.value == nil);

        [select.menu performActionForItemAtIndex:3];
        assert([target.value isEqualToString:@"both"]);
        assert([[control renderedValue] isEqualToString:@"both"]);
        spec[@"selected"] = @"mic";
        spec[@"revision"] = @2;
        spec[@"disabled"] = @YES;
        [control applySpec:spec];
        assert(!select.enabled && [[control renderedValue] isEqualToString:@"mic"]);
        assert(![select itemAtIndex:0].enabled);
        assert([target.value isEqualToString:@"both"]);
        puts("macOS floating Select host checks passed");
    }
    return 0;
}
