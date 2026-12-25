// Offline. Drive the production clock, pacer and mapped-row comparison with
// synthetic times and pixels. No recording, devices or platform libraries.
#define OPENDESK_CAPTURE_CORE_ONLY
#define OPENDESK_AUDIO_CORE_ONLY
#include "../../apps/screen-recorder/windows-bridge/window_capture.h"
#include "../../apps/screen-recorder/windows-bridge/audio_capture.h"
#include <array>
#include <cassert>
#include <cstdio>
#include <vector>

namespace {
using namespace window_capture;
constexpr Tick ms = ticksPerSecond / 1000;

void deadlines() {
    for (int fps : {1, 24, 30, 60}) {
        Pacer p(fps);
        for (int i = 0; i < fps * 60; ++i) {
            const Tick now = p.due;
            assert(now * fps >= i * ticksPerSecond);
            assert(now * fps - i * ticksPerSecond < fps);
            p.submitted(now);
        }
        assert(p.due == 60 * ticksPerSecond && p.skipped == 0);
    }
    Pacer p(30);
    p.submitted(0);
    // A late sample crossed 66.67 ms. The old floor(pts/period)+1
    // would unnecessarily wait until 100 ms even if fresh pixels arrive.
    p.submitted(68 * ms);
    assert(p.due >= 84 * ms && p.due < 85 * ms);
    p.submitted(85 * ms);
    assert(p.due >= 101 * ms && p.due < 102 * ms);
    p.submitted(102 * ms);
    assert(p.due == 1333334 && !p.skipped);
    // No advancing the deadline for a failed acquisition / empty pool.
    assert(p.due < ticksPerSecond);
    p.submitted(ticksPerSecond);
    assert(p.skipped == 26 && p.due == ticksPerSecond + 333334);
}

void pauses() {
    ActiveClock zero;
    zero.begin(0);
    assert(zero.started() && zero.pause(0) == 0 && zero.elapsed(10 * ms) == 0);
    zero.resume(20 * ms);
    assert(zero.elapsed(21 * ms) == ms);
    ActiveClock clock;
    assert(!clock.started() && clock.elapsed(800 * ms) == 0);
    clock.pause(900 * ms);
    clock.resume(1200 * ms);
    assert(!clock.started());
    clock.begin(1300 * ms);
    Pacer p(30);
    p.submitted(0);
    clock.pause(1320 * ms);
    assert(clock.elapsed(3460 * ms) == 20 * ms); // stop while paused
    clock.resume(3560 * ms);
    assert(clock.elapsed(3561 * ms) < p.due);
    assert(clock.elapsed(3574 * ms) == 34 * ms);
    p.submitted(clock.elapsed(3574 * ms));
    for (int i = 0; i < 500; ++i) {
        const Tick at = (3600 + i * 2600LL) * ms;
        const Tick elapsed = clock.elapsed(at);
        assert(elapsed == (60 + i * 100LL) * ms);
        clock.pause(at);
        clock.resume(at + 2500 * ms);
        const auto samples = recorder_audio::frames(clock.elapsed(at + 2500 * ms));
        assert(recorder_audio::timestamp(samples) == elapsed);
    }
}

void pixels() {
    assert(shouldWait(Read::empty, 750 * ms, 749 * ms));
    assert(!shouldWait(Read::empty, 750 * ms, 750 * ms));
    assert(shouldWait(Read::empty, 0, 7500 * ms)); // a static window after startup
    assert(!shouldWait(Read::failed, 0, 0));
    assert(!shouldWait(Read::failed, 750 * ms, ms));
    assert(shouldWait(Read::retry, 0, ms));
    std::array<unsigned char, 24> src{}; // two BGRA rows, four bytes padding each
    std::array<unsigned char, 16> dst{};
    FrameHistory history;
    auto read = [&] { return history.copy(dst.data(), src.data(), 12, 8, 2); };
    assert(read() == Read::changed); // even a black first frame is real
    src[8] = 1;
    assert(read() == Read::retry); // row padding is not visual content
    assert(read() == Read::unchanged); // real sustained static input is classified
    src[18] = 1;
    assert(read() == Read::changed && dst[14] == 1);
    assert(read() == Read::retry);
    history = {};
    assert(read() == Read::changed); // no history across pause / new session
    assert(history.copy(dst.data(), src.data(), 7, 8, 2) == Read::failed);
    assert(history.copy(dst.data(), nullptr, 12, 8, 2) == Read::failed);
    assert(history.copy(nullptr, src.data(), 12, 8, 2) == Read::failed);
}

// A controlled delivery trace, not a prediction of Windows throughput. The two
// schedulers see exactly the same times, outages and repeated source numbers.
void deliveries(int hz) {
    constexpr int seconds = 10;
    constexpr Tick period = ticksPerSecond / 30;
    Pacer p(30);
    FrameHistory history;
    int legacy = 0, legacyChanges = 0, legacyLast = -1;
    int writes = 0, changes = 0, last = -1, retries = 0;
    Tick oldDue = 0, lastPts = -period;
    // FastFixture's 16-bit paint number on a 960x540 synthetic BGRA surface.
    // The staging row has padding and the destination DIB is tightly packed.
    constexpr int row = 960 * 4, pitch = row + 64, height = 540;
    std::vector<unsigned char> src(pitch * height), dst(row * height);
    for (int i = 0; i < hz * seconds; ++i) {
        const int phase = i % hz;
        if (hz == 60 && phase >= 16 && phase < 20) continue; // four missed deliveries
        const int id = hz == 60 && phase >= 40 && phase <= 42 ? i - phase + 40 : i;
        const Tick pts = (i * ticksPerSecond + hz - 1) / hz;
        if (pts >= oldDue) {
            ++legacy;
            if (id != legacyLast) ++legacyChanges;
            legacyLast = id;
            oldDue = (pts / period + 1) * period;
        }
        if (pts < p.due) continue;
        for (int bit = 0; bit < 16; ++bit)
            src[473 * pitch + 4 * (71 + 30 * bit) + 1] = (id >> bit) & 1 ? 223 : 55;
        const auto result = history.copy(dst.data(), src.data(), pitch, row, height);
        if (result == Read::retry) { ++retries; continue; }
        int decoded = 0;
        for (int bit = 0; bit < 16; ++bit)
            if (dst[473 * row + 4 * (71 + 30 * bit) + 1] == 223) decoded |= 1 << bit;
        assert(result == Read::changed && decoded == id && decoded > last);
        assert(pts - lastPts >= period / 2);
        assert(pts * 30 >= writes * ticksPerSecond); // never borrow a future deadline
        lastPts = pts;
        ++writes;
        if (decoded != last) ++changes;
        last = decoded;
        p.submitted(pts);
    }
    std::printf("Synthetic %d Hz over %d s: legacy changes/writes=%d/%d, new=%d/%d, retries=%d\n",
                hz, seconds, legacyChanges, legacy, changes, writes, retries);
    assert(changes == writes && writes == seconds * std::min(30, hz));
    if (hz == 60) assert(changes > legacyChanges && retries == seconds && !p.skipped);
    if (hz == 15) assert(changes == legacyChanges && p.skipped > 0);
}
} // namespace

int main() {
    deadlines();
    pauses();
    pixels();
    deliveries(60);
    deliveries(30);
    deliveries(15);
    std::puts("Windows capture pacing, active clock and row checks passed");
}
