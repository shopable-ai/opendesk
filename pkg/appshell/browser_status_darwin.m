//go:build darwin && cgo

#import <Cocoa/Cocoa.h>
#import "browser_status_darwin.h"
#import "native_darwin.h"

extern void opendeskAppShellDarwinBrowserStatusEvent(uintptr_t token, char *event);

@interface ODBrowserStatusPanel : NSPanel
@property(nonatomic, copy) NSArray<NSControl *> *traversalControls;
- (NSControl *)focusedControl;
- (void)focusControl:(NSControl *)control;
@end
@implementation ODBrowserStatusPanel
- (void)cancelOperation:(id)sender { [self performClose:sender]; }
- (NSControl *)focusedControl {
    NSResponder *responder = self.firstResponder;
    for (NSControl *control in self.traversalControls) {
        if (control == responder || (responder && [control currentEditor] == responder)) return control;
    }
    return nil;
}
- (void)focusControl:(NSControl *)control {
    if ([control isKindOfClass:NSTextField.class]) [(NSTextField *)control selectText:nil];
    else [self makeFirstResponder:control];
    [control scrollRectToVisible:NSInsetRect(control.bounds, 0, -6)];
}
- (void)sendEvent:(NSEvent *)event {
    NSEventModifierFlags modifiers = event.modifierFlags;
    if (event.type == NSEventTypeKeyDown && event.keyCode == 48 && !self.attachedSheet &&
        !(modifiers & (NSEventModifierFlagCommand | NSEventModifierFlagOption | NSEventModifierFlagControl)) &&
        self.traversalControls.count) {
        NSUInteger count = self.traversalControls.count;
        NSUInteger current = [self.traversalControls indexOfObjectIdenticalTo:[self focusedControl]];
        BOOL backward = (modifiers & NSEventModifierFlagShift) != 0;
        NSUInteger next = current == NSNotFound ? (backward ? count - 1 : 0) : (current + (backward ? count - 1 : 1)) % count;
        [self focusControl:self.traversalControls[next]];
        return;
    }
    [super sendEvent:event];
}
- (BOOL)performKeyEquivalent:(NSEvent *)event {
    if (!self.attachedSheet && (event.modifierFlags & NSEventModifierFlagCommand) &&
        [event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"w"]) {
        [self performClose:nil];
        return YES;
    }
    return [super performKeyEquivalent:event];
}
- (void)dealloc {
    [_traversalControls release];
    [super dealloc];
}
@end

@interface ODBrowserStatusDocument : NSView
@end
@implementation ODBrowserStatusDocument
- (BOOL)isFlipped { return YES; }
@end

@interface ODBrowserStatusCard : NSView
@end
@implementation ODBrowserStatusCard
- (void)drawRect:(NSRect)dirtyRect {
    NSBezierPath *outline = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds, 0.5, 0.5) xRadius:10 yRadius:10];
    [NSColor.controlBackgroundColor setFill];
    [outline fill];
    [NSColor.separatorColor setStroke];
    [outline stroke];
}
- (void)viewDidChangeEffectiveAppearance {
    [super viewDidChangeEffectiveAppearance];
    self.needsDisplay = YES;
}
@end

@interface ODBrowserStatusButton : NSButton
@property(nonatomic, retain) NSDictionary *scope;
@property(nonatomic, retain) NSDictionary *grant;
@end
@implementation ODBrowserStatusButton
- (void)dealloc {
    [_scope release];
    [_grant release];
    [super dealloc];
}
@end

@interface ODBrowserStatusController : NSObject <NSWindowDelegate>
@property(nonatomic) uintptr_t token;
@property(nonatomic) BOOL english;
@property(nonatomic, readonly) BOOL busy;
@property(nonatomic) BOOL advanced;
@property(nonatomic) BOOL showConnections;
@property(nonatomic) BOOL showGuide;
@property(nonatomic) BOOL guideManuallyToggled;
@property(nonatomic) BOOL automaticHeight;
@property(nonatomic, copy) NSString *section;
@property(nonatomic, retain) NSURL *extensionStoreURL;
@property(nonatomic, retain) NSDictionary *view;
@property(nonatomic, retain) ODBrowserStatusPanel *window;
@property(nonatomic, retain) NSScrollView *scroll;
@property(nonatomic, retain) NSStackView *stack;
@property(nonatomic, retain) NSTextField *status;
@property(nonatomic, retain) NSMutableArray<NSControl *> *controls;
@property(nonatomic, retain) NSControl *pendingFocus;
@property(nonatomic, copy) NSString *pendingAction;
- (void)show;
- (void)focusSection:(NSString *)section;
- (void)finish:(NSDictionary *)view;
@end

static ODBrowserStatusController *ODBrowserStatus;

static NSDictionary *ODBrowserStatusDecode(NSString *raw) {
    id object = [NSJSONSerialization JSONObjectWithData:[raw dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL];
    return [object isKindOfClass:NSDictionary.class] ? object : nil;
}

static NSArray *ODBrowserStatusArray(id object) {
    return [object isKindOfClass:NSArray.class] ? object : @[];
}

static BOOL ODBrowserStatusRegistrationConflict(NSString *code) {
    return [code isEqualToString:@"E_MIGRATION_REQUIRED"] || [code isEqualToString:@"E_MANIFEST_CONFLICT"];
}

@implementation ODBrowserStatusController
- (NSString *)en:(NSString *)english zh:(NSString *)chinese { return self.english ? english : chinese; }
- (BOOL)busy { return self.pendingAction.length > 0; }

- (NSTextField *)text:(NSString *)text size:(CGFloat)size weight:(NSFontWeight)weight color:(NSColor *)color {
    NSTextField *label = [NSTextField wrappingLabelWithString:text ?: @""];
    label.font = [NSFont systemFontOfSize:size weight:weight];
    label.textColor = color;
    [label setContentCompressionResistancePriority:NSLayoutPriorityRequired forOrientation:NSLayoutConstraintOrientationVertical];
    return label;
}

- (void)addFullWidth:(NSView *)view to:(NSStackView *)stack {
    [stack addArrangedSubview:view];
    [view.widthAnchor constraintEqualToAnchor:stack.widthAnchor].active = YES;
}

- (NSTextField *)body:(NSString *)text in:(NSStackView *)stack {
    NSColor *color = [NSColor colorWithName:nil dynamicProvider:^NSColor *(NSAppearance *appearance) {
        __block NSColor *resolved;
        [appearance performAsCurrentDrawingAppearance:^{
            resolved = [NSColor.labelColor blendedColorWithFraction:0.62 ofColor:NSColor.secondaryLabelColor];
        }];
        return resolved ?: NSColor.labelColor;
    }];
    NSTextField *label = [self text:text size:13 weight:NSFontWeightRegular color:color];
    [self addFullWidth:label to:stack];
    return label;
}

- (NSTextField *)heading:(NSString *)text in:(NSStackView *)stack {
    NSTextField *label = [self text:text size:14 weight:NSFontWeightSemibold color:NSColor.labelColor];
    if (@available(macOS 26.0, *)) [label setAccessibilityRole:NSAccessibilityHeadingRole];
    [self addFullWidth:label to:stack];
    return label;
}

- (void)copyableText:(NSString *)text id:(NSString *)identifier in:(NSStackView *)stack {
    NSTextField *label = [self body:text in:stack];
    label.selectable = YES;
    label.focusRingType = NSFocusRingTypeExterior;
    [label setAccessibilityIdentifier:identifier];
    [self.controls addObject:label];
}

- (NSStackView *)column:(CGFloat)spacing {
    NSStackView *column = [[[NSStackView alloc] initWithFrame:NSZeroRect] autorelease];
    column.orientation = NSUserInterfaceLayoutOrientationVertical;
    column.alignment = NSLayoutAttributeLeading;
    column.spacing = spacing;
    return column;
}

- (NSStackView *)cardIn:(NSStackView *)stack spacing:(CGFloat)spacing {
    NSView *card = [[[ODBrowserStatusCard alloc] initWithFrame:NSZeroRect] autorelease];
    NSStackView *content = [self column:spacing];
    content.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:content];
    [self addFullWidth:card to:stack];
    [NSLayoutConstraint activateConstraints:@[
        [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14],
        [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14],
        [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:13],
        [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-13],
    ]];
    return content;
}

- (void)separatorIn:(NSStackView *)stack {
    NSBox *line = [[[NSBox alloc] initWithFrame:NSZeroRect] autorelease];
    line.boxType = NSBoxSeparator;
    [self addFullWidth:line to:stack];
    [line.heightAnchor constraintEqualToConstant:1].active = YES;
}

- (void)row:(NSArray<NSView *> *)items in:(NSStackView *)stack flexible:(NSView *)flexible {
    NSStackView *row = [NSStackView stackViewWithViews:items];
    row.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    row.alignment = NSLayoutAttributeCenterY;
    row.distribution = NSStackViewDistributionFill;
    row.spacing = 10;
    [flexible setContentHuggingPriority:NSLayoutPriorityDefaultLow - 1 forOrientation:NSLayoutConstraintOrientationHorizontal];
    for (NSView *item in items) {
        if (item != flexible) {
            [item setContentHuggingPriority:NSLayoutPriorityRequired forOrientation:NSLayoutConstraintOrientationHorizontal];
            [item setContentCompressionResistancePriority:NSLayoutPriorityRequired forOrientation:NSLayoutConstraintOrientationHorizontal];
        }
    }
    [self addFullWidth:row to:stack];
}

- (NSImage *)symbol:(NSString *)name size:(CGFloat)size {
    NSImage *image = [NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    return [image imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPointSize:size weight:NSFontWeightMedium]];
}

- (ODBrowserStatusButton *)button:(NSString *)title id:(NSString *)identifier action:(SEL)action {
    ODBrowserStatusButton *button = [[[ODBrowserStatusButton alloc] initWithFrame:NSZeroRect] autorelease];
    button.title = title;
    button.bezelStyle = NSBezelStyleRounded;
    button.target = self;
    button.action = action;
    [button setAccessibilityIdentifier:identifier];
    [self.controls addObject:button];
    return button;
}

- (NSButton *)disclosure:(NSString *)title id:(NSString *)identifier expanded:(BOOL)expanded action:(SEL)action {
    NSButton *button = [self button:title id:identifier action:action];
    button.image = [self symbol:expanded ? @"chevron.down" : @"chevron.right" size:9];
    button.imagePosition = NSImageLeading;
    [button setAccessibilityLabel:title];
    [button setAccessibilityExpanded:expanded];
    return button;
}

- (NSString *)scopeName:(NSDictionary *)scope {
    NSString *idValue = scope[@"id"];
    if ([idValue isEqualToString:@"legacy-offline"]) return [self en:@"Saved legacy authorizations · Offline" zh:@"已保存的旧版授权 · 离线"];
    if ([idValue isEqualToString:@"legacy"]) return [self en:@"Default connection" zh:@"默认连接"];
    NSUInteger length = MIN(idValue.length, 12);
    for (NSDictionary *other in ODBrowserStatusArray(self.view[@"connections"])) {
        NSString *otherID = other[@"id"];
        if ([otherID isEqualToString:idValue]) continue;
        while (length < idValue.length && [otherID hasPrefix:[idValue substringToIndex:length]]) length++;
    }
    return [NSString stringWithFormat:[self en:@"Connection · %@" zh:@"连接 · %@"], [idValue substringToIndex:length]];
}

- (NSString *)verifiedCount:(NSUInteger)count {
    if (count == 1) return [self en:@"1 verified connection" zh:@"已验证 1 个连接"];
    return [NSString stringWithFormat:[self en:@"%lu verified connections" zh:@"已验证 %lu 个连接"], (unsigned long)count];
}

- (NSButton *)renderStatus:(NSArray *)connections {
    NSString *state = self.view[@"state"];
    NSString *code = self.view[@"code"];
    NSString *title;
    NSString *next;
    NSString *count = nil;
    NSString *symbol = @"link.circle";
    NSColor *tint = NSColor.secondaryLabelColor;
    BOOL attention = NO;
    if (self.busy) {
        if ([self.pendingAction isEqualToString:@"revoke"]) {
            title = [self en:@"Revoking authorization…" zh:@"正在撤销授权…"];
            next = @"";
        } else {
            title = [self en:@"Checking connection…" zh:@"正在检测…"];
            next = [self en:@"Looking for an active OpenDesk connection in Chrome." zh:@"正在查找 Chrome 中的 OpenDesk 活动连接。"];
        }
    } else if ([state isEqualToString:@"connected"]) {
        title = [self en:@"Connected" zh:@"已连接"];
        count = [self verifiedCount:connections.count];
        attention = [self.view[@"partial"] boolValue];
        if (attention) {
            next = [self en:@"Some connections could not be verified. You can still use the verified connections."
                          zh:@"部分连接无法确认。仍可使用已验证的连接。"];
        } else if (connections.count > 1) {
            next = [self en:@"Open the workspace link from the CLI in the selected Chrome profile."
                          zh:@"请在所选 Chrome 用户档案中打开 CLI 输出的工作区链接。"];
        }
        symbol = @"checkmark.circle.fill";
        tint = NSColor.systemGreenColor;
    } else if ([state isEqualToString:@"inactive"]) {
        title = [self en:@"No active connection detected" zh:@"未检测到活动连接"];
        next = [self en:@"Check Local Connection in the extension, then check again here." zh:@"请在对应扩展中检查「本机连接」，然后重新检测。"];
    } else if ([state isEqualToString:@"not-configured"]) {
        title = [self en:@"Setup required" zh:@"尚未设置"];
        next = [self en:@"See How to connect for the steps. For a development extension, start pairing from the extension."
                         zh:@"连接步骤见「如何连接」。开发版请从扩展发起配对。"];
    } else if ([state isEqualToString:@"unsupported"]) {
        title = [self en:@"Unsupported on this platform" zh:@"此平台暂不支持"];
        next = @"";
    } else {
        title = [self en:@"Connection could not be verified" zh:@"无法确认连接"];
        next = [self en:@"Check again or view diagnostics." zh:@"请重新检测，或查看诊断。"];
        attention = YES;
        symbol = @"exclamationmark.circle.fill";
        tint = NSColor.systemOrangeColor;
        if (ODBrowserStatusRegistrationConflict(code)) {
            next = [self en:@"An existing host registration needs attention. Review the OpenDesk installation or migration instructions before pairing again."
                            zh:@"现有 Host 登记需要处理。再次配对前，请查阅 OpenDesk 安装或迁移说明。"];
        }
    }

    NSStackView *card = [self cardIn:self.stack spacing:8];
    self.status = [self text:title size:17 weight:NSFontWeightSemibold color:NSColor.labelColor];
    [self.status setAccessibilityIdentifier:@"browser-status"];
    NSStackView *statusText = [self column:2];
    [self addFullWidth:self.status to:statusText];
    if (count) [[self body:count in:statusText] setAccessibilityIdentifier:@"browser-verified-count"];
    NSButton *refresh = [self button:[self en:@"Check again" zh:@"重新检测"] id:@"browser-refresh" action:@selector(refresh:)];
    refresh.bezelColor = NSColor.controlAccentColor;
    refresh.enabled = !self.busy;
    NSView *indicator;
    if (self.busy) {
        NSProgressIndicator *spinner = [[[NSProgressIndicator alloc] initWithFrame:NSZeroRect] autorelease];
        spinner.style = NSProgressIndicatorStyleSpinning;
        spinner.controlSize = NSControlSizeSmall;
        [spinner startAnimation:nil];
        indicator = spinner;
    } else {
        NSImageView *icon = [NSImageView imageViewWithImage:[self symbol:symbol size:21]];
        icon.contentTintColor = tint;
        indicator = icon;
    }
    [indicator setAccessibilityElement:NO];
    [self row:@[indicator, statusText, refresh] in:card flexible:statusText];
    [indicator.widthAnchor constraintEqualToConstant:24].active = YES;
    [indicator.heightAnchor constraintEqualToConstant:24].active = YES;
    if (next.length) [self body:next in:card];
    if (connections.count > 1 || attention) {
        NSStackView *actions = [NSStackView stackViewWithViews:@[]];
        actions.spacing = 8;
        [card addArrangedSubview:actions];
        if (connections.count > 1) {
            [actions addArrangedSubview:[self disclosure:[self en:@"Connection details" zh:@"连接详情"] id:@"browser-connections"
                                               expanded:self.showConnections action:@selector(toggleConnections:)]];
        }
        if (attention) {
            [actions addArrangedSubview:[self button:[self en:@"View diagnostics" zh:@"查看诊断"] id:@"browser-view-diagnostics" action:@selector(openDiagnostics:)]];
        }
    }
    if (connections.count > 1 && self.showConnections) {
        [self body:[self en:@"Use the connection IDs to distinguish these verified connections."
                         zh:@"这些连接均已验证，可通过连接 ID 区分。"] in:card];
        for (NSDictionary *scope in connections) {
            NSString *idValue = scope[@"id"];
            [self copyableText:idValue id:[@"browser-connection-id-" stringByAppendingString:idValue] in:card];
        }
    }
    return refresh;
}

- (NSStackView *)renderGuideIn:(NSStackView *)stack {
    NSStackView *guide = [self column:6];
    [self addFullWidth:guide to:stack];
    [self body:[self en:@"Use OpenDesk in Chrome to access local Codex, scripts, and file workspaces."
                     zh:@"通过 Chrome 中的 OpenDesk 扩展，可使用本机 Codex、脚本和文件工作区。"] in:guide];
    if (self.extensionStoreURL) {
        NSString *title = [self en:@"Get GrayDove from the Chrome Web Store" zh:@"在 Chrome 网上应用店获取 GrayDove"];
        NSButton *link = [self button:title id:@"browser-extension-store" action:@selector(openExtensionStore:)];
        link.bordered = NO;
        link.attributedTitle = [[[NSAttributedString alloc] initWithString:title attributes:@{
            NSFontAttributeName: [NSFont systemFontOfSize:13],
            NSForegroundColorAttributeName: NSColor.linkColor,
            NSUnderlineStyleAttributeName: @(NSUnderlineStyleSingle),
        }] autorelease];
        [link setAccessibilityRole:NSAccessibilityLinkRole];
        [link setAccessibilityLabel:title];
        [link setAccessibilityURL:self.extensionStoreURL];
        [guide addArrangedSubview:link];
    }
    [self body:[self en:@"1. Open the OpenDesk extension in the intended Chrome profile.\n2. Enable Local Connection and follow the Chrome permission prompt.\n3. Return here and choose Check again."
                     zh:@"1. 在对应的 Chrome 用户档案中打开 OpenDesk 扩展。\n2. 在「本机连接」中启用连接，并按 Chrome 提示授权。\n3. 回到这里，点击「重新检测」。"] in:guide];
    return guide;
}

- (void)openExtensionStore:(id)sender {
    if (self.extensionStoreURL) [[NSWorkspace sharedWorkspace] openURL:self.extensionStoreURL];
}

- (void)renderWorkspaces:(NSArray *)connections {
    NSStackView *workspaces = [self column:8];
    [self addFullWidth:workspaces to:self.stack];
    NSTextField *heading = [self heading:[self en:@"Workspaces" zh:@"工作区"] in:workspaces];
    [heading setAccessibilityIdentifier:@"browser-workspaces"];
    if (self.busy) {
        [self body:[self en:@"Checking workspace access…" zh:@"正在检查工作区访问权限…"] in:workspaces];
        return;
    }
    if (connections.count > 1) {
        [self body:[self en:@"From the workspace directory, run with an ID from Connection details."
                         zh:@"在工作区目录中运行以下命令，ID 可从「连接详情」复制。"] in:workspaces];
        [self copyableText:@"opendesk browser --connection <ID> dev" id:@"browser-workspace-command" in:workspaces];
    } else {
        [self body:[self en:@"Run from the workspace directory in Terminal:" zh:@"在终端进入工作区目录后运行："] in:workspaces];
        [self copyableText:@"opendesk browser" id:@"browser-workspace-command" in:workspaces];
    }
    for (NSDictionary *scope in connections) {
        NSStackView *card = [self cardIn:workspaces spacing:7];
        [self heading:[self scopeName:scope] in:card];
        NSString *code = scope[@"workspaceCode"];
        if (code.length) {
            NSString *detail = [code isEqualToString:@"E_WORKSPACE_STATUS_UNSUPPORTED"]
                ? [self en:@"This connection does not report workspace access. Reconnect after updating the local component."
                        zh:@"此连接无法报告工作区访问权限。请更新本机组件后重新连接。"]
                : [self en:@"Workspace access could not be verified. Check again or view diagnostics."
                        zh:@"无法验证工作区访问权限。请重新检测或查看诊断。"];
            [self body:detail in:card];
            continue;
        }
        NSArray *rows = ODBrowserStatusArray(scope[@"workspaces"]);
        if (!rows.count) {
            [self body:[self en:@"No workspace access on this connection." zh:@"此连接没有已授权的工作区。"] in:card];
        }
        for (NSDictionary *workspace in rows) {
            [self separatorIn:card];
            [self addFullWidth:[self text:workspace[@"displayName"] size:13 weight:NSFontWeightMedium color:NSColor.labelColor] to:card];
            NSString *access = [workspace[@"access"] isEqualToString:@"read-write"]
                ? [self en:@"Read and write" zh:@"读写"] : [self en:@"Read only" zh:@"只读"];
            NSString *lifetime;
            if ([workspace[@"temporary"] boolValue]) lifetime = [self en:@"Until the CLI session ends" zh:@"临时 · 随 CLI 会话结束"];
            else if ([workspace[@"sessionActive"] boolValue]) lifetime = [self en:@"Saved access · CLI session active" zh:@"长期授权 · CLI 会话进行中"];
            else lifetime = [self en:@"Saved access" zh:@"长期授权"];
            [self body:[NSString stringWithFormat:@"%@ · %@", access, lifetime] in:card];
        }
    }
}

- (void)renderLegacyProjects:(NSArray *)connections in:(NSStackView *)projects {
    NSDictionary *offline = self.view[@"offlineLegacy"];
    NSMutableArray *scopes = [NSMutableArray array];
    for (NSDictionary *scope in connections) {
        if (ODBrowserStatusArray(scope[@"projects"]).count || [scope[@"listCode"] length]) [scopes addObject:scope];
    }
    if (offline) [scopes addObject:offline];
    NSString *feedback = self.view[@"feedback"];
    NSString *actionCode = self.view[@"actionCode"];
    NSString *offlineCode = self.view[@"offlineCode"];
    if (!scopes.count && !offlineCode.length && !feedback.length && !actionCode.length) return;

    NSTextField *heading = [self heading:[self en:@"Legacy file authorizations" zh:@"旧版单文件授权"] in:projects];
    [heading setAccessibilityIdentifier:@"browser-projects"];
    if ([feedback isEqualToString:@"revoke"]) {
        [self body:[self en:@"File authorization revoked." zh:@"文件授权已撤销。"] in:projects];
    } else if (actionCode.length) {
        NSString *detail = [self en:@"The change could not be completed. Review diagnostics and try again." zh:@"更改未完成。请查看诊断后重试。"];
        if ([@[@"E_CONNECTION_GONE", @"E_DEV_DETACHED", @"E_DEV_CONFLICT"] containsObject:actionCode]) {
            detail = [self en:@"The connection or grant changed. Check the updated list and select again." zh:@"连接或授权记录已变化。请查看更新后的列表，并重新选择。"];
        }
        [self body:detail in:projects];
    }
    if (offlineCode.length) {
        [self body:[self en:@"Saved legacy authorizations could not be read. Check again or view diagnostics."
                         zh:@"无法读取已保存的旧版授权。请重新检测或查看诊断。"] in:projects];
    }
    for (NSDictionary *scope in scopes) {
        NSStackView *card = [self cardIn:projects spacing:8];
        [self heading:[self scopeName:scope] in:card];
        if (scope == offline) {
            [self body:[self en:@"You can revoke these grants from the previous single-connection host."
                             zh:@"这些授权属于旧版单连接 Host，可在此撤销。"] in:card];
        }
        if ([scope[@"listCode"] length]) {
            [self body:[self en:@"File authorizations could not be read. Check again or view diagnostics." zh:@"无法读取文件授权。请重新检测或查看诊断。"] in:card];
            continue;
        }
        NSArray *grants = ODBrowserStatusArray(scope[@"projects"]);
        for (NSDictionary *grant in grants) {
            [self separatorIn:card];
            NSString *name = [self displayNameForGrant:grant scope:scope];
            NSStackView *file = [self column:3];
            [self addFullWidth:[self text:name size:13 weight:NSFontWeightMedium color:NSColor.labelColor] to:file];
            NSString *originID = [NSString stringWithFormat:@"browser-origin-%@-%@", scope[@"id"], grant[@"bindingId"]];
            [self copyableText:grant[@"siteOrigin"] id:originID in:file];
            [self body:[self kindForGrant:grant] in:file];
            ODBrowserStatusButton *revoke = [self button:[self en:@"Revoke…" zh:@"撤销授权…"] id:@"browser-revoke" action:@selector(confirmRevoke:)];
            revoke.scope = scope;
            revoke.grant = grant;
            revoke.enabled = !self.busy;
            NSString *purpose = [NSString stringWithFormat:[self en:@"Revoke file authorization for %@, %@, %@" zh:@"撤销文件授权：%@，%@，%@"], name, grant[@"siteOrigin"], [self scopeName:scope]];
            revoke.toolTip = purpose;
            [revoke setAccessibilityLabel:purpose];
            [self row:@[file, revoke] in:card flexible:file];
        }
    }
}

- (NSView *)renderDiagnostics:(NSArray *)connections in:(NSStackView *)advanced {
    NSStackView *diagnostics = [self cardIn:advanced spacing:6];
    NSTextField *heading = [self heading:[self en:@"Diagnostics" zh:@"诊断"] in:diagnostics];
    [heading setAccessibilityIdentifier:@"browser-diagnostics"];
    for (NSString *key in @[@"code", @"actionCode", @"offlineCode"]) {
        if ([self.view[key] length]) [self copyableText:self.view[key] id:[@"browser-diagnostic-" stringByAppendingString:key] in:diagnostics];
    }
    if ([self.view[@"registeredExtensionId"] length]) {
        NSString *registration = [NSString stringWithFormat:[self en:@"Registered extension: %@ (%@)" zh:@"已登记的扩展：%@（%@）"], self.view[@"registeredExtensionId"], self.view[@"browser"]];
        [self copyableText:registration id:@"browser-diagnostic-registration" in:diagnostics];
    }
    for (NSDictionary *scope in connections) {
        NSString *version = scope[@"extensionVersion"] ?: [self en:@"Unavailable" zh:@"未报告"];
        [self separatorIn:diagnostics];
        NSString *idValue = scope[@"id"];
        NSString *details = [NSString stringWithFormat:[self en:@"%@\nExtension: %@ · Version %@ · Protocol %@" zh:@"%@\n扩展：%@ · 版本 %@ · 协议 %@"], idValue, scope[@"extensionId"], version, scope[@"protocolVersion"]];
        [self copyableText:details id:[@"browser-diagnostic-connection-" stringByAppendingString:idValue] in:diagnostics];
        if ([scope[@"listCode"] length]) [self copyableText:scope[@"listCode"] id:[@"browser-diagnostic-list-" stringByAppendingString:idValue] in:diagnostics];
        if ([scope[@"workspaceCode"] length]) [self copyableText:scope[@"workspaceCode"] id:[@"browser-diagnostic-workspaces-" stringByAppendingString:idValue] in:diagnostics];
    }
    if (diagnostics.arrangedSubviews.count == 1 && !self.busy) {
        [self body:[self en:@"No registration details available." zh:@"暂无登记信息。"] in:diagnostics];
    }
    return diagnostics;
}

- (void)fitHeight {
    NSScreen *screen = self.window.screen ?: NSScreen.mainScreen;
    if (!screen) return;
    CGFloat minimum = self.window.contentMinSize.height;
    CGFloat maximum = MAX(minimum, MIN(570, NSHeight(screen.visibleFrame) - 48));
    CGFloat height = MIN(MAX(NSHeight(self.stack.frame) + 36, minimum), maximum);
    NSRect content = [self.window contentRectForFrameRect:self.window.frame];
    if (fabs(NSHeight(content) - height) < 1) return;
    content.origin.y = NSMaxY(content) - height;
    content.size.height = height;
    NSRect frame = [self.window frameRectForContentRect:content];
    [self.window setFrame:[self.window constrainFrameRect:frame toScreen:screen] display:NO];
}

- (void)render {
    NSClipView *clip = self.scroll.contentView;
    NSPoint scrollPosition = clip.bounds.origin;
    NSControl *focused = [self.window focusedControl] ?: self.pendingFocus;
    ODBrowserStatusButton *focusedButton = [focused isKindOfClass:ODBrowserStatusButton.class] ? (ODBrowserStatusButton *)focused : nil;
    [[focused retain] autorelease];
    if (focused.currentEditor) [self.window makeFirstResponder:nil];
    for (NSView *child in [[self.stack.arrangedSubviews copy] autorelease]) {
        [self.stack removeArrangedSubview:child];
        [child removeFromSuperview];
    }
    [self.controls removeAllObjects];

    NSArray *connections = ODBrowserStatusArray(self.view[@"connections"]);
    NSButton *refresh = [self renderStatus:connections];
    NSString *state = self.view[@"state"];
    BOOL connected = [state isEqualToString:@"connected"];
    BOOL supported = state.length && ![state isEqualToString:@"unsupported"];
    BOOL offersGuide = connected || (supported && !ODBrowserStatusRegistrationConflict(self.view[@"code"]));
    if (connected) [self renderWorkspaces:connections];
    NSStackView *advanced = [self column:8];
    [self addFullWidth:advanced to:self.stack];
    [self separatorIn:advanced];
    NSStackView *utilities = [NSStackView stackViewWithViews:@[]];
    utilities.spacing = 8;
    [advanced addArrangedSubview:utilities];
    NSButton *guideToggle = nil;
    if (offersGuide) {
        guideToggle = [self disclosure:[self en:@"How to connect" zh:@"如何连接"] id:@"browser-guide"
                              expanded:self.showGuide action:@selector(toggleGuide:)];
        [utilities addArrangedSubview:guideToggle];
    }
    NSButton *toggle = [self disclosure:[self en:@"Advanced" zh:@"高级"] id:@"browser-advanced" expanded:self.advanced action:@selector(toggleAdvanced:)];
    [utilities addArrangedSubview:toggle];
    NSView *guide = offersGuide && self.showGuide ? [self renderGuideIn:advanced] : nil;
    NSView *diagnostics = nil;
    if (self.advanced) {
        [self renderLegacyProjects:connections in:advanced];
        diagnostics = [self renderDiagnostics:connections in:advanced];
    }

    [self.window.contentView layoutSubtreeIfNeeded];
    if (self.automaticHeight && !self.busy) [self fitHeight];
    [self.window.contentView layoutSubtreeIfNeeded];
    NSRect proposed = clip.bounds;
    proposed.origin = scrollPosition;
    [clip scrollToPoint:[clip constrainBoundsRect:proposed].origin];
    [self.scroll reflectScrolledClipView:clip];
    NSMutableArray<NSControl *> *controls = [NSMutableArray array];
    NSControl *restored = nil;
    NSButton *firstRevoke = nil;
    NSControl *firstDiagnostic = nil;
    for (NSControl *control in self.controls) {
        if (!control.enabled) continue;
        [controls addObject:control];
        ODBrowserStatusButton *button = [control isKindOfClass:ODBrowserStatusButton.class] ? (ODBrowserStatusButton *)control : nil;
        if (!firstRevoke && button.grant) firstRevoke = button;
        if (!firstDiagnostic && [control.accessibilityIdentifier hasPrefix:@"browser-diagnostic-"]) firstDiagnostic = control;
        if ([control.accessibilityIdentifier isEqualToString:focused.accessibilityIdentifier] &&
            (!focusedButton.scope || [button.scope[@"id"] isEqual:focusedButton.scope[@"id"]]) &&
            (!focusedButton.grant || [button.grant[@"bindingId"] isEqual:focusedButton.grant[@"bindingId"]])) restored = control;
    }
    self.window.traversalControls = controls;
    NSView *reveal = nil;
    if ([self.section isEqualToString:@"diagnostics"]) {
        restored = firstDiagnostic ?: toggle;
        reveal = diagnostics;
    } else if ([self.section isEqualToString:@"guide"]) {
        restored = guideToggle;
        reveal = guide;
    } else if ([self.section isEqualToString:@"advanced"]) {
        restored = toggle;
        reveal = advanced;
    } else if (!self.busy && focused && !restored) {
        restored = focusedButton.grant ? (firstRevoke ?: toggle) : refresh;
    }
    [self.window recalculateKeyViewLoop];
    [self.window focusControl:restored];
    if (reveal && [self.section isEqualToString:@"diagnostics"]) {
        NSRect sectionBounds = clip.bounds;
        NSView *document = self.scroll.documentView;
        NSRect target = [reveal convertRect:reveal.bounds toView:document];
        sectionBounds.origin.y = MAX(0, NSMinY(target) - 18);
        [clip scrollToPoint:[clip constrainBoundsRect:sectionBounds].origin];
        [self.scroll reflectScrolledClipView:clip];
    } else if (reveal) {
        CGFloat top = NSHeight(reveal.bounds);
        CGFloat height = MIN(top, 84);
        [reveal scrollRectToVisible:NSMakeRect(0, top - height, 1, height)];
    }
    if (!self.busy) {
        self.pendingFocus = nil;
        self.section = nil;
    }
}

- (NSString *)kindForGrant:(NSDictionary *)grant {
    if ([grant[@"runtimeKind"] isEqualToString:@"controller"]) return [self en:@"Controller · async main" zh:@"控制器 · async main"];
    return [grant[@"entryFormat"] isEqualToString:@"classic-userscript"]
        ? [self en:@"Page · classic userscript" zh:@"页面 · 经典用户脚本"]
        : [self en:@"Page · async main" zh:@"页面 · async main"];
}

- (NSString *)displayNameForGrant:(NSDictionary *)grant scope:(NSDictionary *)scope {
    NSString *name = grant[@"name"];
    for (NSDictionary *other in ODBrowserStatusArray(scope[@"projects"])) {
        if (other != grant && [other[@"name"] isEqualToString:name]) {
            return [NSString stringWithFormat:@"%@ (%@)", name, grant[@"bindingId"]];
        }
    }
    return name;
}

- (void)send:(NSDictionary *)event {
    if (!self.token || self.busy) return;
    NSData *data = [NSJSONSerialization dataWithJSONObject:event options:0 error:NULL];
    if (!data) return;
    NSString *value = [[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] autorelease];
    self.pendingFocus = [self.window focusedControl];
    self.pendingAction = event[@"kind"];
    [self render];
    opendeskAppShellDarwinBrowserStatusEvent(self.token, (char *)value.UTF8String);
}

- (void)refresh:(id)sender { [self send:@{@"kind": @"refresh"}]; }
- (void)toggleConnections:(id)sender { self.showConnections = !self.showConnections; [self render]; }
- (void)toggleGuide:(id)sender {
    self.guideManuallyToggled = YES;
    self.showGuide = !self.showGuide;
    self.section = @"guide";
    [self render];
}
- (void)openDiagnostics:(id)sender { self.advanced = YES; self.section = @"diagnostics"; [self render]; }
- (void)toggleAdvanced:(id)sender { self.advanced = !self.advanced; self.section = @"advanced"; [self render]; }

- (void)confirmRevoke:(ODBrowserStatusButton *)sender {
    NSDictionary *scope = sender.scope;
    NSDictionary *grant = sender.grant;
    NSAlert *alert = [[[NSAlert alloc] init] autorelease];
    alert.messageText = [self en:@"Revoke file authorization?" zh:@"撤销文件授权？"];
    alert.informativeText = [NSString stringWithFormat:@"%@\n%@\n%@\n%@\n\n%@", [self displayNameForGrant:grant scope:scope], grant[@"siteOrigin"], [self kindForGrant:grant], [self scopeName:scope],
        [self en:@"This blocks future reads of this file on the selected connection. To stop a current task, use the Chrome extension."
              zh:@"撤销后，所选连接将无法再次读取此文件。如需停止当前任务，请在 Chrome 扩展中操作。"]];
    [alert addButtonWithTitle:[self en:@"Cancel" zh:@"取消"]];
    [alert addButtonWithTitle:[self en:@"Revoke authorization" zh:@"撤销授权"]];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        if (response != NSAlertSecondButtonReturn || ODBrowserStatus != self) return;
        [self send:@{@"kind": @"revoke", @"approved": @YES, @"connectionId": scope[@"id"], @"bindingId": grant[@"bindingId"]}];
    }];
}

- (void)show {
    self.window = [[[ODBrowserStatusPanel alloc] initWithContentRect:NSMakeRect(0, 0, 530, 380)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO] autorelease];
    self.window.title = [self en:@"Browser Connection" zh:@"浏览器连接"];
    self.window.contentMinSize = NSMakeSize(350, 244);
    self.automaticHeight = YES;
    self.controls = [NSMutableArray array];
    self.window.releasedWhenClosed = NO;
    self.window.hidesOnDeactivate = NO;
    self.window.delegate = self;
    [self.window center];
    self.scroll = [[[NSScrollView alloc] initWithFrame:self.window.contentView.bounds] autorelease];
    self.scroll.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    self.scroll.hasVerticalScroller = YES;
    self.scroll.scrollerStyle = NSScrollerStyleLegacy;
    self.scroll.autohidesScrollers = YES;
    self.scroll.backgroundColor = NSColor.windowBackgroundColor;
    [self.window.contentView addSubview:self.scroll];
    NSView *document = [[[ODBrowserStatusDocument alloc] initWithFrame:NSZeroRect] autorelease];
    self.scroll.documentView = document;
    document.translatesAutoresizingMaskIntoConstraints = NO;
    self.stack = [self column:16];
    self.stack.translatesAutoresizingMaskIntoConstraints = NO;
    [document addSubview:self.stack];
    [NSLayoutConstraint activateConstraints:@[
        [document.widthAnchor constraintEqualToAnchor:self.scroll.contentView.widthAnchor],
        [self.stack.leadingAnchor constraintEqualToAnchor:document.leadingAnchor constant:20],
        [self.stack.trailingAnchor constraintEqualToAnchor:document.trailingAnchor constant:-20],
        [self.stack.topAnchor constraintEqualToAnchor:document.topAnchor constant:18],
        [self.stack.bottomAnchor constraintEqualToAnchor:document.bottomAnchor constant:-18],
    ]];
    self.advanced = [self.section isEqualToString:@"advanced"];
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
    [self refresh:nil];
}

- (void)focusSection:(NSString *)section {
    if (section.length && !self.window.attachedSheet) {
        self.section = section;
        if ([section isEqualToString:@"advanced"]) self.advanced = YES;
        [self render];
    }
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
    if (!self.window.attachedSheet && !section.length) [self refresh:nil];
}

- (void)finish:(NSDictionary *)view {
    if (view && !self.guideManuallyToggled) {
        self.showGuide = ODBrowserStatusArray(view[@"connections"]).count == 0;
    }
    self.view = view;
    self.pendingAction = nil;
    [self render];
    NSString *announcement = self.status.stringValue;
    if ([view[@"state"] isEqualToString:@"connected"]) {
        announcement = [NSString stringWithFormat:@"%@. %@", announcement, [self verifiedCount:ODBrowserStatusArray(view[@"connections"]).count]];
    }
    if ([view[@"partial"] boolValue]) {
        announcement = [NSString stringWithFormat:@"%@. %@", announcement,
            [self en:@"Some connections could not be verified." zh:@"部分连接无法确认。"]];
    }
    if ([view[@"feedback"] isEqualToString:@"revoke"]) announcement = [self en:@"File authorization revoked." zh:@"文件授权已撤销。"];
    if ([view[@"actionCode"] length]) announcement = [self en:@"The file authorization change needs attention." zh:@"文件授权更改未完成。"];
    NSAccessibilityPostNotificationWithUserInfo(self.window, NSAccessibilityAnnouncementRequestedNotification,
        @{NSAccessibilityAnnouncementKey: announcement, NSAccessibilityPriorityKey: @(NSAccessibilityPriorityMedium)});
}

- (void)windowWillStartLiveResize:(NSNotification *)notification { self.automaticHeight = NO; }

- (void)windowWillClose:(NSNotification *)notification {
    uintptr_t token = self.token;
    self.token = 0;
    ODBrowserStatus = nil;
    [self autorelease];
    opendeskAppShellDarwinBrowserStatusEvent(token, NULL);
}

- (void)dealloc {
    _window.delegate = nil;
    [_window release];
    [_scroll release];
    [_stack release];
    [_status release];
    [_controls release];
    [_pendingFocus release];
    [_pendingAction release];
    [_view release];
    [_section release];
    [_extensionStoreURL release];
    [super dealloc];
}
@end

void ODAppShellShowBrowserStatus(const char *optionsJSON, uintptr_t token) {
    @autoreleasepool {
        NSString *request = [NSString stringWithUTF8String:optionsJSON ?: ""];
        dispatch_async(dispatch_get_main_queue(), ^{
            NSDictionary *options = ODBrowserStatusDecode(request);
            if (!ODAppShellMenuEditorHostActive() || !options || ODBrowserStatus) {
                [ODBrowserStatus focusSection:options[@"section"]];
                opendeskAppShellDarwinBrowserStatusEvent(token, NULL);
                return;
            }
            ODBrowserStatus = [ODBrowserStatusController new];
            ODBrowserStatus.english = [options[@"english"] boolValue];
            ODBrowserStatus.section = options[@"section"];
            NSString *storeURL = options[@"extensionStoreUrl"];
            NSURL *target = storeURL.length ? [NSURL URLWithString:storeURL] : nil;
            if ([target.scheme isEqualToString:@"https"] && target.host.length && !target.user) {
                ODBrowserStatus.extensionStoreURL = target;
            }
            ODBrowserStatus.token = token;
            [ODBrowserStatus show];
        });
    }
}

void ODAppShellUpdateBrowserStatus(const char *viewJSON, uintptr_t token) {
    @autoreleasepool {
        NSString *response = [NSString stringWithUTF8String:viewJSON ?: ""];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (ODBrowserStatus.token == token) [ODBrowserStatus finish:ODBrowserStatusDecode(response)];
        });
    }
}

void ODAppShellCloseBrowserStatus(uintptr_t token) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (ODBrowserStatus.token != token) return;
        NSWindow *sheet = ODBrowserStatus.window.attachedSheet;
        if (sheet) [ODBrowserStatus.window endSheet:sheet returnCode:NSModalResponseCancel];
        [ODBrowserStatus.window close];
    });
}
