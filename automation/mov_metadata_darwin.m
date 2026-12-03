//go:build darwin && cgo

#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#include <stdint.h>
#include <string.h>

static BOOL sampleIsInsideFile(AVSampleCursor *cursor, int64_t fileSize) {
    if (cursor == nil) {
        return NO;
    }
    AVSampleCursorStorageRange range = cursor.currentSampleStorageRange;
    return range.offset >= 0 && range.offset < fileSize &&
           range.length > 0 && range.length <= fileSize - range.offset;
}

static NSString *firstFrameError(AVAsset *asset, AVAssetTrack *track) {
    NSError *error = nil;
    AVAssetReader *reader = [[AVAssetReader alloc] initWithAsset:asset error:&error];
    if (reader == nil) {
        return error.localizedDescription ?: @"AVFoundation could not open the video track";
    }
    AVAssetReaderTrackOutput *output = [[AVAssetReaderTrackOutput alloc] initWithTrack:track outputSettings:@{
        (NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
    }];
    output.alwaysCopiesSampleData = NO;
    if (![reader canAddOutput:output]) {
        return @"AVFoundation could not configure the video decoder";
    }
    [reader addOutput:output];
    if (![reader startReading]) {
        return reader.error.localizedDescription ?: @"AVFoundation could not start reading the video track";
    }
    CMSampleBufferRef frame = [output copyNextSampleBuffer];
    BOOL decoded = frame != NULL && CMSampleBufferGetImageBuffer(frame) != NULL;
    if (frame != NULL) {
        CFRelease(frame);
    }
    NSString *failure = decoded ? nil : (reader.error.localizedDescription ?: @"no decodable video frame");
    [reader cancelReading];
    return failure;
}

// This runs on the recording stop worker against a closed local file. Use the
// synchronous AVFoundation properties to keep the file's lifetime in the caller.
char *opendesk_read_mov_metadata(const char *path, int64_t size, int32_t *width, int32_t *height, int64_t *duration_ms) {
    @autoreleasepool {
        NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
        AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:@{
            AVURLAssetPreferPreciseDurationAndTimingKey: @YES,
            AVURLAssetReferenceRestrictionsKey: @(AVAssetReferenceRestrictionForbidAll),
        }];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        NSArray<AVAssetTrack *> *tracks = [asset tracksWithMediaType:AVMediaTypeVideo];
#pragma clang diagnostic pop
        if (tracks.count != 1) {
            return strdup("recording must contain exactly one video track");
        }
        AVAssetTrack *track = tracks.firstObject;
        CMVideoDimensions dimensions = {0, 0};
        for (id value in track.formatDescriptions) {
            CMFormatDescriptionRef format = (__bridge CMFormatDescriptionRef)value;
            if (CMFormatDescriptionGetMediaType(format) != kCMMediaType_Video ||
                CMFormatDescriptionGetMediaSubType(format) != kCMVideoCodecType_H264) {
                return strdup("recording video track is not H.264");
            }
            CMVideoDimensions encoded = CMVideoFormatDescriptionGetDimensions(format);
            if (encoded.width <= 0 || encoded.height <= 0 ||
                (dimensions.width != 0 && (dimensions.width != encoded.width || dimensions.height != encoded.height))) {
                return strdup("recording has invalid or inconsistent encoded video dimensions");
            }
            dimensions = encoded;
        }
        if (dimensions.width == 0) {
            return strdup("recording has no encoded video format");
        }

        CMTime duration = asset.duration;
        CMTime videoDuration = track.timeRange.duration;
        if (!CMTIME_IS_NUMERIC(duration) || CMTimeCompare(duration, kCMTimeZero) <= 0 ||
            !CMTIME_IS_NUMERIC(videoDuration) || CMTimeCompare(videoDuration, kCMTimeZero) <= 0) {
            return strdup("recording has no finite positive video duration");
        }
        CMTime milliseconds = CMTimeConvertScale(duration, 1000, kCMTimeRoundingMethod_RoundHalfAwayFromZero);
        if (!CMTIME_IS_NUMERIC(milliseconds)) {
            return strdup("recording duration cannot be represented in milliseconds");
        }
        if (!sampleIsInsideFile([track makeSampleCursorAtFirstSampleInDecodeOrder], size) ||
            !sampleIsInsideFile([track makeSampleCursorAtLastSampleInDecodeOrder], size)) {
            return strdup("recording is missing first or last video sample data");
        }
        NSString *failure = firstFrameError(asset, track);
        if (failure != nil) {
            return strdup(failure.UTF8String);
        }
        *width = dimensions.width;
        *height = dimensions.height;
        *duration_ms = MAX(1, milliseconds.value);
        return NULL;
    }
}
