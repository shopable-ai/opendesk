//go:build cgo

#import <ApplicationServices/ApplicationServices.h>
#include "transport_darwin.h"

void c2_run_runtime(c2_request_t *request, c2_target_t *target, c2_result_t *result)
{
    @autoreleasepool {
        if (request->usage && target->focus && !AXIsProcessTrusted()) {
            *result = (c2_result_t){.state = "permission_denied", .reason = "permission_denied"};
            return;
        }
        request->guard_context = target;
        request->guard = c2_front_target;
        c2_run(request, result);
        request->guard_context = NULL;
    }
}
