// Offline test. No COM, audio devices, files or media encoders. All PCM is zero.
#define OPENDESK_AUDIO_CORE_ONLY
#include "../../apps/screen-recorder/windows-bridge/audio_capture.h"
#include <array>
#include <cassert>
#include <cstdio>

using namespace recorder_audio;

static void arguments() {
    Options off;
    assert(!off.enabled() && !off.system() && !off.mic() && off.mode == L"none");
    const wchar_t *sys[] = {L"audio", L"system", L"default", L"1", L"camera"};
    assert(!off.parse(3, sys) && !off.enabled());
    Options output;
    assert(output.parse(5, sys) && output.system() && !output.mic());
    assert(!output.parse(4, sys));
    const wchar_t *mic[] = {L"audio", L"microphone", L"{synthetic id}", L"0.25"};
    Options input;
    assert(input.parse(4, mic) && !input.system() && input.mic());
    assert(input.gain == 0.25 && input.microphone == mic[2]);
    const wchar_t *mixed[] = {L"audio", L"mixed", L"default", L"2"};
    Options both;
    assert(both.parse(4, mixed) && both.mic() && both.system() && both.gain == 2);
    mixed[3] = L"0";
    Options zero;
    assert(zero.parse(4, mixed) && zero.gain == 0);
    for (auto bad : {L"", L".", L"1.2.3", L"-1", L"2.0001", L" 1", L"1e0", L"NaN", L"inf", L"1,2"}) {
        mixed[3] = bad;
        assert(!off.parse(4, mixed) && !off.enabled());
    }
    const wchar_t *invalid[] = {L"audio", L"auto", L"default", L"1"};
    assert(!off.parse(4, invalid));
    invalid[1] = L"microphone";
    invalid[2] = L"";
    assert(!off.parse(4, invalid));
    std::wstring oversized(257, L'x');
    invalid[2] = oversized.c_str();
    assert(!off.parse(4, invalid) && !off.enabled());
}

static void clocks() {
    PacketClock mic, system;
    assert(mic.place(0, 0, 480, true, true) == 0);
    assert(mic.place(0, 100100, 480, true, false) == 480);
    assert(mic.place(0, 330000, 480, false, false) == 960);
    assert(mic.place(0, 600000, 480, true, true) == 2880);
    assert(mic.discontinuities == 1);
    assert(system.place(0, 100000, 480, false, false) == 0);
    assert(system.place(0, ticksPerSecond, 480, true, false) == rate);
    // After pause, absolute frame offset survives and old packet clocks do not.
    mic.next = -1;
    assert(mic.place(rate, 100000, 480, false, false) == rate);
    constexpr Frame hour = 3600 * ticksPerSecond;
    assert(timestamp(frames(hour * 24)) == hour * 24);
    Frame total = 0;
    for (Frame start = 0; start < rate * 60; start += 1024)
        total += timestamp(std::min(start + 1024, rate * 60)) - timestamp(start);
    assert(total == ticksPerSecond * 60);
}

static void zeroOnly() {
    Timeline t;
    std::array<std::int16_t, 960> zeros{}, out{};
    assert(!t.add(0, nullptr, 480, 1));
    t.beginSegment();
    assert(t.add(-240, zeros.data(), 480, 2));
    assert(!t.add(Timeline::capacity, zeros.data(), 480, 1));
    for (int i = 0; i < 1000; ++i) {
        assert(t.add(t.cursor, zeros.data(), 480, 1));
        assert(t.add(t.cursor, i % 2 ? zeros.data() : nullptr, 480, 2));
        t.take(out.data(), 480);
        assert(out == zeros);
    }
    assert(t.cursor == rate * 10);
    t.clear();
    t.beginSegment();
    assert(t.cursor == rate * 10);
    t.take(out.data(), 480);
    assert(t.cursor == rate * 10 + 480 && out == zeros);
}

int main() {
    arguments();
    clocks();
    zeroOnly();
    std::puts("PASS audio arguments, endpoint clocks, pause offsets, bounded zero-only timeline");
}
