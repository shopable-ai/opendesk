// No COM startup, device enumeration, cameras or desktop capture. Same pixel
// code as Session, executable natively on a non-Windows host with clang++.
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include "../../apps/screen-recorder/windows-bridge/camera_capture.h"
#include <cassert>
#include <cstdio>
#include <limits>

using camera_capture::Options;
using namespace camera_capture::detail;
namespace {
const Options enabled{true, L"mf-" + std::wstring(64,L'a'), L"top-left", 28};
using Pixels = std::vector<Byte>;

void consent() {
    assert(!Options{}.valid());
    auto o = enabled;
    assert(o.valid() && o.shape == L"rectangle");
    o.enabled = false;
    assert(!o.valid());
    for (const auto *id : {L"", L"default", L"0", L"mf-abcd"}) {
        o = enabled; o.deviceId = id;
        assert(!o.valid());
    }
    o = enabled; o.deviceId[25] = 0;
    assert(!o.valid());
    o = enabled; o.position = L"center";
    assert(!o.valid());
    o = enabled; o.shape = L"oval";
    assert(!o.valid());
    for (int percent : {0,14,46,100}) {
        o = enabled; o.widthPercent = percent;
        assert(!o.valid());
    }
#ifdef _WIN32
    camera_capture::Session session;
    assert(!session.start(Options{}));
    assert(std::strcmp(session.error(),"CAMERA_PIP_INVALID") == 0);
    session.stop(); session.stop();
    assert(!session.composite(nullptr,320,180));
#endif
}

void layout() {
    auto o = enabled;
    o.widthPercent = 15;
    assert(bounds(o,560,400).w == 84);
    o.widthPercent = 45;
    assert(bounds(o,560,400).w == 252);
    const auto wide = bounds(o,560,30);
    assert(wide.w == 40 && wide.h == 30 && wide.y == 0);
    o.position = L"bottom-right"; o.shape = L"circle";
    const auto small = bounds(o,900,60);
    assert(small.x == 841 && small.y == 1 && small.w == 58 && small.h == 58);
    for (int p=15; p<=45; ++p) {
        o.widthPercent = p;
        for (auto shape: {L"rectangle", L"circle"}) {
            o.shape = shape;
            for (int w: {24,320,560,1080,4096}) for (int h: {24,60,181,1920,2160}) {
                const auto b = bounds(o,w,h);
                assert(b.x >= 0 && b.y >= 0 && b.w >= 1 && b.h >= 1 && b.x+b.w <= w && b.y+b.h <= h);
                assert(b.h == (o.shape == L"circle" ? b.w : b.w*3/4));
            }
        }
    }
}

void cornersAndMask() {
    Pixels input(64*48*4,0);
    for (int i=0; i<64*48; ++i) input[i*4 + (i%64 < 6 || i%64 >= 58 ? 1 : 2)] = 255;
    const Pixels original = input;
    Image src{input.data(),input.size(),0,64,48,64*4};
    Pixels blue(320*180*4,0);
    for (int i=0; i<320*180; ++i) blue[i*4] = 255;
    Overlay overlay;
    auto o = enabled;
    for (auto position: {L"top-left",L"top-right",L"bottom-left",L"bottom-right"}) {
        o.position = position;
        const int left = o.position.find(L"left") != std::wstring::npos ? 5 : 226;
        const int top = o.position.find(L"top") == 0 ? 5 : 109;
        Pixels dst = blue;
        assert(overlay.fit(o,320,180,src) && overlay.blend(dst.data(),320,180));
        for (int y=0; y<180; ++y) for (int x=0; x<320; ++x) {
            const int offset = (320*y+x)*4;
            if (x>=left && x<left+89 && y>=top && y<top+66) {
                assert(dst[offset] == 0 && dst[offset+3] == 255);
                if (x==left+44) assert(dst[offset+2] == 255);
            } else assert(!std::memcmp(&dst[offset],&blue[offset],4));
        }
    }
    o.position = L"top-left"; o.shape = L"circle";
    Pixels dst = blue;
    assert(overlay.fit(o,320,180,src) && overlay.blend(dst.data(),320,180));
    assert(dst[(320*9+9)*4] == 255);
    for (int x: {7,49,91}) assert(dst[(320*49+x)*4+2] == 255);
    bool blended = false;
    for (int i=0; i<320*180; ++i) {
        assert(dst[i*4+1] == 0); // excluded green columns
        if (dst[i*4] > 40 && dst[i*4+2] > 40) blended = true;
    }
    assert(blended && input == original);
    assert(!overlay.blend(dst.data(),319,180));
    overlay = {}; // same reset as pause/stop
    assert(!overlay.blend(dst.data(),320,180));
}

void stridesAndScaling() {
    // Two padded rows, with a 2x2 pattern and deliberately meaningless alpha.
    const Pixels input{0,0,0,11, 100,0,0,11, 99,99,99,99, 0,200,0,11, 100,200,0,11};
    auto o = enabled; o.widthPercent = 25;
    Overlay overlay;
    Pixels dst(20*20*4,7);
    Image src{input.data(),input.size(),0,2,2,12};
    assert(overlay.fit(o,20,20,src) && overlay.blend(dst.data(),20,20));
    const int center = (20+2)*4;
    assert(dst[center] == 50 && dst[center+1] == 100 && dst[center+3] == 255);
    // The square is center-cropped to 5x3. Row centers land at 0.1, 0.5, 0.9.
    assert(dst[1] == 20 && dst[20*2*4+1] == 180);
    src.top = 12; src.stride = -12;
    assert(overlay.fit(o,20,20,src) && overlay.blend(dst.data(),20,20));
    assert(dst[1] == 180 && dst[20*2*4+1] == 20);
    src.top = 11; assert(!src.valid());
    src.top = 0; src.stride = 12; --src.bytes; assert(!src.valid());
    src.stride = 7; assert(!src.valid());
    src.stride = std::numeric_limits<int>::min(); assert(!src.valid());
    src.top = SIZE_MAX; assert(!src.valid());
    src.data = nullptr; assert(!overlay.fit(o,20,20,src));
}

void changingFrames() {
    auto o = enabled; o.shape = L"circle";
    Overlay overlay;
    Pixels camera(640*480*4);
    const Image src{camera.data(),camera.size(),0,640,480,640*4};
    const auto b = bounds(o,960,540);
    const int center = ((b.y+b.h/2)*960 + b.x+b.w/2)*4;
    for (int i=0; i<8; ++i) {
        std::fill(camera.begin(),camera.end(),Byte(20*i));
        assert(overlay.fit(o,960,540,src));
        for (int background: {19,207}) {
            Pixels screen(960*540*4,Byte(background));
            assert(overlay.blend(screen.data(),960,540));
            assert(screen[center] == 20*i && screen[center+3] == 255);
            assert(screen.front() == background && screen.back() == background);
        }
    }
    overlay = {};
    Pixels clean(960*540*4,0);
    assert(!overlay.blend(clean.data(),960,540));
    assert(clean[center] == 0);
}
} // namespace
int main() {
    consent(); layout(); cornersAndMask(); stridesAndScaling(); changingFrames();
    std::puts("PASS synthetic camera: consent, bounds, BGRA, cropping, mask, stride, bilinear, changing frames, reset");
}
