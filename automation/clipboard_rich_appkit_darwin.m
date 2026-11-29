#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT -72000
#define OPENDESK_CLIPBOARD_SERIALIZATION_FAILED -72001
#define OPENDESK_CLIPBOARD_WRITE_FAILED -72002
#define OPENDESK_CLIPBOARD_CHANGED -72003
#define OPENDESK_CLIPBOARD_TOO_LARGE -72004
#define OPENDESK_CLIPBOARD_RESTORE_FAILED -72005
#define OPENDESK_CLIPBOARD_TEMPORARY_BUSY -72006

static NSString * const OpenDeskTransientPasteboardType = @"org.nspasteboard.TransientType";

// A snapshot keeps the original items and native representations intact. A
// canonical rich read can flatten multiple items or drop app-specific data.
int32_t opendesk_clipboard_stage_text(const void *text, int64_t size, int64_t max_size,
                                     void **snapshot, int64_t *revision) {
    @autoreleasepool {
        *snapshot = NULL;
        NSPasteboard *board = [NSPasteboard generalPasteboard];
        if (board == nil) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        NSInteger before = board.changeCount;
        NSArray<NSPasteboardItem *> *original = board.pasteboardItems ?: @[];
        if (original.count == 0 && board.types.count != 0) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
        NSMutableArray<NSPasteboardItem *> *saved = [NSMutableArray array];
        NSUInteger total = 0;
        for (NSPasteboardItem *item in original) {
            if ([item.types containsObject:OpenDeskTransientPasteboardType]) return OPENDESK_CLIPBOARD_TEMPORARY_BUSY;
            if (item.types.count == 0) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
            NSPasteboardItem *copy = [[NSPasteboardItem alloc] init];
            for (NSPasteboardType type in item.types) {
                // File promises rely on a provider in the original process.
                if ([type caseInsensitiveCompare:@"com.apple.pasteboard.promised-file-url"] == NSOrderedSame ||
                    [type caseInsensitiveCompare:@"com.apple.pasteboard.promised-file-content-type"] == NSOrderedSame ||
                    [type caseInsensitiveCompare:@"NSFilesPromisePboardType"] == NSOrderedSame) {
                    return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
                }
                NSData *data = [item dataForType:type];
                if (data == nil) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
                if (data.length > (NSUInteger)max_size - total) return OPENDESK_CLIPBOARD_TOO_LARGE;
                total += data.length;
                if (![copy setData:data forType:type]) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
            }
            [saved addObject:copy];
        }
        NSPasteboardItem *temporary = [[NSPasteboardItem alloc] init];
        NSData *data = [NSData dataWithBytes:text length:(NSUInteger)size];
        if (![temporary setData:data forType:NSPasteboardTypeString] ||
            ![temporary setData:[NSData data] forType:OpenDeskTransientPasteboardType]) {
            return OPENDESK_CLIPBOARD_WRITE_FAILED;
        }
        // AppKit has no compare-and-swap. Recheck immediately before clearing
        // and before publishing; never knowingly replace a newer clipboard.
        if (board.changeCount != before) return OPENDESK_CLIPBOARD_CHANGED;
        NSInteger owned = [board clearContents];
        if (board.changeCount != owned) return OPENDESK_CLIPBOARD_CHANGED;
        BOOL written = [board writeObjects:@[temporary]];
        if (board.changeCount != owned) return OPENDESK_CLIPBOARD_CHANGED;
        if (!written || ![[board dataForType:NSPasteboardTypeString] isEqualToData:data]) {
            if (board.changeCount != owned) return OPENDESK_CLIPBOARD_CHANGED;
            NSInteger cleared = [board clearContents];
            if (board.changeCount != cleared) return OPENDESK_CLIPBOARD_CHANGED;
            if (saved.count != 0 && ![board writeObjects:saved]) return OPENDESK_CLIPBOARD_RESTORE_FAILED;
            return OPENDESK_CLIPBOARD_WRITE_FAILED;
        }
        if (board.changeCount != owned) return OPENDESK_CLIPBOARD_CHANGED;
        *snapshot = (void *)CFBridgingRetain(saved);
        *revision = (int64_t)owned;
        return 0;
    }
}

int32_t opendesk_clipboard_restore_staged(void *snapshot, int64_t revision) {
    @autoreleasepool {
        NSArray<NSPasteboardItem *> *saved = CFBridgingRelease(snapshot);
        NSPasteboard *board = [NSPasteboard generalPasteboard];
        if (board == nil) return OPENDESK_CLIPBOARD_RESTORE_FAILED;
        if (board.changeCount != revision) return OPENDESK_CLIPBOARD_CHANGED;
        NSInteger cleared = [board clearContents];
        if (board.changeCount != cleared) return OPENDESK_CLIPBOARD_CHANGED;
        if (saved.count != 0 && ![board writeObjects:saved]) return OPENDESK_CLIPBOARD_RESTORE_FAILED;
        return board.changeCount == cleared ? 0 : OPENDESK_CLIPBOARD_CHANGED;
    }
}

static int32_t OpenDeskClipboardJSONData(id object, char **json) {
    if (json == NULL) return OPENDESK_CLIPBOARD_SERIALIZATION_FAILED;
    *json = NULL;
    NSError *error = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:&error];
    if (data == nil || error != nil) return OPENDESK_CLIPBOARD_SERIALIZATION_FAILED;
    char *result = malloc(data.length + 1);
    if (result == NULL) return OPENDESK_CLIPBOARD_SERIALIZATION_FAILED;
    memcpy(result, data.bytes, data.length);
    result[data.length] = '\0';
    *json = result;
    return 0;
}

int32_t opendesk_clipboard_native_formats_json(char **json) {
    @autoreleasepool {
        NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
        if (pasteboard == nil) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        NSMutableOrderedSet *types = [NSMutableOrderedSet orderedSet];
        for (NSPasteboardItem *item in pasteboard.pasteboardItems ?: @[]) {
            [types addObjectsFromArray:item.types ?: @[]];
        }
        if (types.count == 0) [types addObjectsFromArray:pasteboard.types ?: @[]];
        return OpenDeskClipboardJSONData(types.array, json);
    }
}

int64_t opendesk_clipboard_change_count(void) {
    @autoreleasepool {
        NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
        return pasteboard == nil ? -1 : (int64_t)pasteboard.changeCount;
    }
}

static NSPasteboardType OpenDeskClipboardType(int format) {
    switch (format) {
        case 1: return NSPasteboardTypeString;
        case 2: return NSPasteboardTypeHTML;
        case 3: return NSPasteboardTypeRTF;
        case 4: return NSPasteboardTypePNG;
        default: return nil;
    }
}

int32_t opendesk_clipboard_read_data(int format, void **data, int64_t *size) {
    if (data == NULL || size == NULL) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
    *data = NULL;
    *size = 0;
    @autoreleasepool {
        NSPasteboardType type = OpenDeskClipboardType(format);
        if (type == nil) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
        NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
        if (pasteboard == nil) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        NSData *representation = nil;
        if (format == 1 || format == 2) {
            NSString *string = [pasteboard stringForType:type];
            if (string == nil) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
            representation = [string dataUsingEncoding:NSUTF8StringEncoding];
        } else {
            representation = [pasteboard dataForType:type];
        }
        if (representation == nil) return OPENDESK_CLIPBOARD_UNSUPPORTED_FORMAT;
        if (representation.length == 0) return 0;
        void *result = malloc(representation.length);
        if (result == NULL) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        memcpy(result, representation.bytes, representation.length);
        *data = result;
        *size = (int64_t)representation.length;
        return 0;
    }
}

int32_t opendesk_clipboard_read_files_json(char **json) {
    @autoreleasepool {
        NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
        if (pasteboard == nil) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        NSDictionary *options = @{NSPasteboardURLReadingFileURLsOnlyKey: @YES};
        NSArray *urls = [pasteboard readObjectsForClasses:@[[NSURL class]] options:options] ?: @[];
        NSMutableArray *paths = [NSMutableArray array];
        for (NSURL *url in urls) {
            if (url.isFileURL && url.path != nil) [paths addObject:url.path];
        }
        return OpenDeskClipboardJSONData(paths, json);
    }
}

static NSString *OpenDeskClipboardString(const void *bytes, int64_t size) {
    if (size == 0) return @"";
    if (bytes == NULL || size < 0) return nil;
    return [[NSString alloc] initWithBytes:bytes length:(NSUInteger)size encoding:NSUTF8StringEncoding];
}

int32_t opendesk_clipboard_write_payload(
    const void *text, int64_t text_size, int has_text,
    const void *html, int64_t html_size, int has_html,
    const void *rtf, int64_t rtf_size, int has_rtf,
    const void *png, int64_t png_size, int has_png,
    const char *files_json, int has_files,
    int64_t *change_count) {
    if (change_count == NULL) return OPENDESK_CLIPBOARD_WRITE_FAILED;
    @autoreleasepool {
        NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
        if (pasteboard == nil) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        NSMutableArray *objects = [NSMutableArray array];
        if (has_text || has_html || has_rtf || has_png) {
            NSPasteboardItem *item = [[NSPasteboardItem alloc] init];
            if (has_text) {
                NSString *value = OpenDeskClipboardString(text, text_size);
                if (value == nil || ![item setString:value forType:NSPasteboardTypeString]) return OPENDESK_CLIPBOARD_WRITE_FAILED;
            }
            if (has_html) {
                NSString *value = OpenDeskClipboardString(html, html_size);
                if (value == nil || ![item setString:value forType:NSPasteboardTypeHTML]) return OPENDESK_CLIPBOARD_WRITE_FAILED;
            }
            if (has_rtf) {
                NSData *value = [NSData dataWithBytes:rtf length:(NSUInteger)rtf_size];
                if (![item setData:value forType:NSPasteboardTypeRTF]) return OPENDESK_CLIPBOARD_WRITE_FAILED;
            }
            if (has_png) {
                NSData *value = [NSData dataWithBytes:png length:(NSUInteger)png_size];
                if (![item setData:value forType:NSPasteboardTypePNG]) return OPENDESK_CLIPBOARD_WRITE_FAILED;
            }
            [objects addObject:item];
        }
        if (has_files) {
            if (files_json == NULL) return OPENDESK_CLIPBOARD_SERIALIZATION_FAILED;
            NSData *jsonData = [NSData dataWithBytes:files_json length:strlen(files_json)];
            NSError *error = nil;
            NSArray *paths = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:&error];
            if (![paths isKindOfClass:[NSArray class]] || error != nil) return OPENDESK_CLIPBOARD_SERIALIZATION_FAILED;
            for (id path in paths) {
                if (![path isKindOfClass:[NSString class]]) return OPENDESK_CLIPBOARD_SERIALIZATION_FAILED;
                [objects addObject:[NSURL fileURLWithPath:path]];
            }
        }
        if (objects.count == 0) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        NSInteger count = [pasteboard clearContents];
        if (![pasteboard writeObjects:objects]) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        *change_count = (int64_t)MAX(count, pasteboard.changeCount);
        return 0;
    }
}

int32_t opendesk_clipboard_clear(int64_t *change_count) {
    if (change_count == NULL) return OPENDESK_CLIPBOARD_WRITE_FAILED;
    @autoreleasepool {
        NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
        if (pasteboard == nil) return OPENDESK_CLIPBOARD_WRITE_FAILED;
        *change_count = (int64_t)[pasteboard clearContents];
        return 0;
    }
}
