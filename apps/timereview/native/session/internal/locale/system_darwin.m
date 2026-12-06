//go:build darwin && cgo

#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

// Foundation owns its objects within the pool; Go owns and frees the returned
// UTF-8 JSON copy. NSLocale's list is independent of NSBundle localizations.
char *timereview_i18n_preferred_languages(void) {
    @autoreleasepool {
        @try {
            NSArray<NSString *> *languages = [NSLocale preferredLanguages];
            if (languages.count == 0 || languages.count > 128) return NULL;
            for (NSString *language in languages) {
                if (![language isKindOfClass:[NSString class]] ||
                    language.length == 0 || language.length > 128) return NULL;
            }
            NSError *error = nil;
            NSData *data = [NSJSONSerialization dataWithJSONObject:languages options:0 error:&error];
            if (data == nil || error != nil || data.length > 65536) return NULL;
            char *result = malloc(data.length + 1);
            if (result == NULL) return NULL;
            memcpy(result, data.bytes, data.length);
            result[data.length] = '\0';
            return result;
        } @catch (NSException *exception) {
            return NULL;
        }
    }
}
