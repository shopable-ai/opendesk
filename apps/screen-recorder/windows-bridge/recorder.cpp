// OpenDesk Screen Recorder, Windows helper. See README.md for the CLI contract.
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define NOMINMAX
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <windowsx.h>
#include <dwmapi.h>
#include <wincodec.h>
#include <shlwapi.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <string>
#include "window_capture.h"
#include "camera_capture.h"

namespace {
using std::string;
using std::wstring;
using std::to_string;
constexpr LONGLONG second = window_capture::ticksPerSecond; // MF timestamps in 100 ns units
constexpr int minSide = 24;

struct BridgeError { const char *code; };
void require(bool condition, const char *code) {
    if (!condition) throw BridgeError{code};
}
void check(HRESULT hr, const char *code) { require(SUCCEEDED(hr), code); }

string jsonText(const wstring &s) {
    const int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0, nullptr, nullptr);
    string bytes(n, '\0');
    if (n) WideCharToMultiByte(CP_UTF8, 0, s.data(), int(s.size()), bytes.data(), n, nullptr, nullptr);
    string result = "\"";
    for (unsigned char c : bytes) {
        if (c < 32) {
            char escape[7];
            std::snprintf(escape, sizeof escape, "\\u%04x", unsigned(c));
            result += escape;
        } else {
            if (c == '"' || c == '\\') result += '\\';
            result += char(c);
        }
    }
    return result + "\"";
}

long long number(const wchar_t *text, long long lo, long long hi) {
    wchar_t *end = nullptr;
    errno = 0;
    const auto value = std::wcstoll(text, &end, 10);
    require(end != text && !*end && !errno && value >= lo && value <= hi, "INVALID_ARGUMENT");
    return value;
}

struct Box {
    int x, y, w, h;
    string json() const {
        return "{\"x\":" + to_string(x) + ",\"y\":" + to_string(y) +
               ",\"width\":" + to_string(w) + ",\"height\":" + to_string(h) + "}";
    }
    bool contains(POINT p) const { return p.x >= x && p.x < x+w && p.y >= y && p.y < y+h; }
    void checkSize() const {
        require(w >= minSide && h >= minSide && w <= 32768 && h <= 32768 &&
                1LL*w*h <= 64000000, "INVALID_SOURCE_SIZE");
    }
};
Box desktop() {
    return {GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN)};
}
MONITORINFOEXW monitorInfo(HMONITOR monitor) {
    MONITORINFOEXW m{};
    m.cbSize = sizeof m;
    require(monitor && GetMonitorInfoW(monitor, &m), "DISPLAY_UNAVAILABLE");
    return m;
}
void checkRect(Box b) {
    b.checkSize();
    const RECT r = monitorInfo(MonitorFromPoint({b.x,b.y}, MONITOR_DEFAULTTONULL)).rcMonitor;
    require(b.x+b.w <= r.right && b.y+b.h <= r.bottom, "REGION_OUTSIDE_DISPLAY");
}
Box parseRect(wchar_t **values) {
    return {int(number(values[0],-1000000,1000000)), int(number(values[1],-1000000,1000000)),
            int(number(values[2],minSide,32768)), int(number(values[3],minSide,32768))};
}

DWORD owner(HWND hwnd) {
    DWORD pid = 0;
    if (hwnd) GetWindowThreadProcessId(hwnd, &pid);
    return pid;
}
bool selectable(HWND hwnd) {
    if (!hwnd || hwnd == GetDesktopWindow() || hwnd == GetShellWindow() ||
        hwnd != GetAncestor(hwnd, GA_ROOT) || !IsWindowVisible(hwnd) || IsIconic(hwnd) ||
        owner(hwnd) == GetCurrentProcessId()) return false;
    wchar_t cls[256]{};
    if (!GetClassNameW(hwnd, cls, 256) || !wcscmp(cls,L"Progman") || !wcscmp(cls,L"WorkerW") ||
        !wcscmp(cls,L"Shell_TrayWnd") || !wcscmp(cls,L"Shell_SecondaryTrayWnd")) return false;
    DWORD cloaked = 0;
    return FAILED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof cloaked)) || !cloaked;
}
struct Window {
    HWND hwnd = nullptr;
    DWORD pid = 0;
    bool same() const { return hwnd && pid && owner(hwnd) == pid; }
    bool bounds(Box &b) const {
        RECT r{};
        if (!same() || !selectable(hwnd) || !GetWindowRect(hwnd, &r)) return false;
        b = {int(r.left), int(r.top), int(r.right-r.left), int(r.bottom-r.top)};
        return b.w >= minSide && b.h >= minSide && same();
    }
    string json() const {
        Box b{};
        require(bounds(b), "WINDOW_UNAVAILABLE");
        wchar_t title[4096]{};
        GetWindowTextW(hwnd, title, 4096);
        require(same(), "WINDOW_UNAVAILABLE");
        return "{\"windowId\":" + to_string(HandleToULong(hwnd)) +
               ",\"windowOwnerPid\":" + to_string(pid) + ",\"title\":" + jsonText(title) +
               ",\"bounds\":" + b.json() + "}";
    }
};

// Only an explicit rect target may acquire a desktop DC.
struct Bitmap {
    int w = 0, h = 0;
    HDC dc = nullptr;
    HBITMAP bitmap = nullptr;
    HGDIOBJ old = nullptr;
    BYTE *pixels = nullptr;
    Bitmap() = default;
    Bitmap(const Bitmap &) = delete;
    ~Bitmap() { reset(); }
    void reset() {
        if (old) SelectObject(dc, old);
        if (bitmap) DeleteObject(bitmap);
        if (dc) DeleteDC(dc);
        dc = nullptr; bitmap = nullptr; old = nullptr; pixels = nullptr;
    }
    void resize(int width, int height) {
        if (dc && w == width && h == height) return;
        reset();
        w = width; h = height;
        BITMAPINFO info{};
        info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h; // top-down BGRA, same row order as NV12
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        dc = CreateCompatibleDC(nullptr);
        void *bits = nullptr;
        bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
        require(dc && bitmap && bits && (old = SelectObject(dc, bitmap)), "GDI_SURFACE_FAILED");
        pixels = static_cast<BYTE *>(bits);
    }
    void drawCursor(Box b, Window target) {
        CURSORINFO c{};
        c.cbSize = sizeof c;
        if (!GetCursorInfo(&c) || !(c.flags & CURSOR_SHOWING) || !b.contains(c.ptScreenPos)) return;
        if (target.hwnd && GetAncestor(WindowFromPoint(c.ptScreenPos), GA_ROOT) != target.hwnd) return;
        ICONINFO icon{};
        if (!GetIconInfo(c.hCursor, &icon)) return;
        DrawIconEx(dc, c.ptScreenPos.x-b.x-int(icon.xHotspot), c.ptScreenPos.y-b.y-int(icon.yHotspot),
                   c.hCursor, 0, 0, 0, nullptr, DI_NORMAL);
        if (icon.hbmMask) DeleteObject(icon.hbmMask);
        if (icon.hbmColor) DeleteObject(icon.hbmColor);
    }
};

LONGLONG now() {
    using namespace std::chrono;
    return duration_cast<duration<LONGLONG, std::ratio<1,10000000>>>(steady_clock::now().time_since_epoch()).count();
}
struct Stage {
    LONGLONG total = 0, maximum = 0, calls = 0;
    void add(LONGLONG start) {
        const auto dt = now() - start;
        total += dt;
        maximum = std::max(maximum,dt);
        ++calls;
    }
    string json() const {
        return "{\"calls\":" + to_string(calls) + ",\"totalUs\":" + to_string(total/10) +
               ",\"maxUs\":" + to_string(maximum/10) + "}";
    }
};

struct Capture {
    Window target{};
    Box box{};
    bool cursor = false;
    Bitmap raw, scaled;
    window_capture::Session session;
    bool accelerated = false, fallback = false;
    LONGLONG firstDeadline = 0, graphicsFrames = 0, printFrames = 0;
    LONGLONG emptyPolls = 0, skippedRepeats = 0, unchangedGraphics = 0, arrivals = 0;
    Stage sampling, waitingForFrame;
    void resume() {
        if (!target.hwnd || fallback || !target.bounds(box)) return;
        box.checkSize();
        accelerated = session.start(target.hwnd, box.w, box.h, cursor);
        if (!accelerated) {
            session.stop();
            fallback = true;
        }
        firstDeadline = now() + second * 3/4;
    }
    void suspend() {
        session.stop();
        accelerated = false;
    }
    int width = 0, height = 0;
    void configure(int maxHeight) {
        if (target.hwnd) {
            require(target.same(), "WINDOW_UNAVAILABLE");
            require(!IsIconic(target.hwnd), "WINDOW_MINIMIZED");
            require(target.bounds(box), "WINDOW_UNAVAILABLE");
            box.checkSize();
        } else checkRect(box);
        const double scale = std::min({1.0, double(maxHeight)/box.h, 4096.0/box.w});
        width = int(box.w*scale + 0.5) & ~1;
        height = int(box.h*scale + 0.5) & ~1;
        require(width >= 2 && height >= 2, "INVALID_SOURCE_SIZE");
    }
    bool closed() const {
        if (!target.hwnd) return false;
        if (!target.same()) return true;
        require(!IsIconic(target.hwnd), "WINDOW_MINIMIZED");
        return !IsWindowVisible(target.hwnd);
    }
    const BYTE *frame(bool &waiting) {
        waiting = false;
        bool fromPool = false;
        if (target.hwnd) {
            if (closed()) return nullptr;
            if (!target.bounds(box)) {
                if (closed()) return nullptr;
                throw BridgeError{"WINDOW_UNAVAILABLE"};
            }
            box.checkSize();
            if (accelerated) {
                raw.resize(session.width(), session.height());
                using window_capture::Read;
                const auto result = session.read(raw.pixels);
                if (closed()) return nullptr;
                if (result == Read::changed || result == Read::unchanged) {
                    fromPool = true;
                    ++graphicsFrames;
                    if (result == Read::unchanged) ++unchangedGraphics;
                    firstDeadline = 0;
                    box.w = raw.w;
                    box.h = raw.h;
                } else if (window_capture::shouldWait(result, firstDeadline, now())) {
                    if (result == Read::retry) ++skippedRepeats;
                    else ++emptyPolls;
                    waiting = true;
                    return nullptr;
                } else {
                    // Unsupported surface, changed size or no initial frame.
                    suspend();
                    fallback = true;
                }
            }
            if (!fromPool) {
                raw.resize(box.w, box.h);
                require(!IsHungAppWindow(target.hwnd), "WINDOW_HUNG");
                // Some windows return success without drawing. Clear stale pixels
                // and use the ignored alpha byte to distinguish untouched black.
                auto *begin = reinterpret_cast<DWORD *>(raw.pixels);
                auto *end = begin + box.w*box.h;
                constexpr DWORD untouched = 0x5a000000;
                std::fill(begin, end, untouched);
                if (!target.same()) return nullptr;
                const BOOL ok = PrintWindow(target.hwnd, raw.dc, PW_RENDERFULLCONTENT);
                GdiFlush();
                if (closed()) return nullptr;
                require(ok, "PRINT_WINDOW_FAILED");
                require(std::any_of(begin, end, [](DWORD p){ return p != untouched; }), "WINDOW_FRAME_EMPTY");
                ++printFrames;
            }
        } else {
            checkRect(box);
            raw.resize(box.w, box.h);
            HDC screen = GetDC(nullptr);
            require(screen != nullptr, "SCREEN_UNAVAILABLE");
            const BOOL ok = BitBlt(raw.dc, 0, 0, box.w, box.h, screen, box.x, box.y, SRCCOPY | CAPTUREBLT);
            ReleaseDC(nullptr, screen);
            require(ok, "BITBLT_FAILED");
        }
        if (cursor && !fromPool) raw.drawCursor(box, target);
        if (box.w == width && box.h == height) {
            GdiFlush();
            return raw.pixels;
        }
        scaled.resize(width, height);
        SetStretchBltMode(scaled.dc, HALFTONE);
        SetBrushOrgEx(scaled.dc, 0, 0, nullptr);
        require(StretchBlt(scaled.dc, 0, 0, width, height, raw.dc, 0, 0, box.w, box.h, SRCCOPY), "SCALE_FAILED");
        GdiFlush();
        return scaled.pixels;
    }
};

// BT.601 limited range. One interleaved UV pair per 2x2 block.
void nv12(const BYTE *src, BYTE *y, int w, int h) {
    BYTE *uv = y + w*h;
    for (int row = 0; row < h; row += 2) {
        for (int x = 0; x < w; x += 2) {
            int r=0, g=0, b=0;
            for (int dy=0; dy<2; ++dy) {
                for (int dx=0; dx<2; ++dx) {
                    int i = (row+dy)*w + x+dx;
                    const BYTE *p = src + 4*i;
                    y[i] = BYTE(16 + ((66*p[2] + 129*p[1] + 25*p[0] + 128) >> 8));
                    r += p[2]; g += p[1]; b += p[0];
                }
            }
            *uv++ = BYTE((128*1024 + 512 - 38*r - 74*g + 112*b) >> 10);
            *uv++ = BYTE((128*1024 + 512 + 112*r - 94*g - 18*b) >> 10);
        }
    }
}

template<class T> struct Com {
    T *p = nullptr;
    Com() = default;
    Com(const Com &) = delete;
    ~Com() { reset(); }
    void reset() { if (p) p->Release(); p = nullptr; }
    T *operator->() const { return p; }
};
struct Media {
    Media() { check(MFStartup(MF_VERSION), "MEDIA_FOUNDATION_UNAVAILABLE"); }
    ~Media() { MFShutdown(); }
};
UINT64 pair32(UINT32 a, UINT32 b) { return (UINT64(a)<<32) | b; }
} // namespace

#include "audio_capture.h"

namespace {

struct Encoder {
    int w, h, fps;
    window_capture::Pacer pacer;
    Com<IMFByteStream> file;
    Com<IMFSinkWriter> writer;
    recorder_audio::Track audio;
    DWORD stream = 0;
    bool begun = false;
    Stage convert, submit, finalize;
    LONGLONG lastPts = 0, maxGap = 0;
    string stats(const Capture &source, LONGLONG duration) const {
        return "{\"graphicsFrames\":" + to_string(source.graphicsFrames) +
            ",\"printFrames\":" + to_string(source.printFrames) +
            ",\"emptyPolls\":" + to_string(source.emptyPolls) +
            ",\"arrivalWakes\":" + to_string(source.arrivals) +
            ",\"skippedRepeats\":" + to_string(source.skippedRepeats) +
            ",\"unchangedGraphics\":" + to_string(source.unchangedGraphics) +
            ",\"skippedSlots\":" + to_string(pacer.skipped) +
            ",\"waitForFrame\":" + source.waitingForFrame.json() +
            ",\"submittedFps\":" + to_string(double(submit.calls)*second/duration) +
            ",\"maxGapMs\":" + to_string(maxGap/10000) +
            ",\"capture\":" + source.sampling.json() + ",\"nv12\":" + convert.json() +
            ",\"writeSample\":" + submit.json() + ",\"finalize\":" + finalize.json() + "}";
    }
    Encoder(int width, int height, int rate): w(width), h(height), fps(rate), pacer(rate) {}
    void type(Com<IMFMediaType> &t, const GUID &format) {
        const char *err = "MEDIA_TYPE_FAILED";
        check(MFCreateMediaType(&t.p), err);
        check(t->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video), err);
        check(t->SetGUID(MF_MT_SUBTYPE, format), err);
        check(t->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive), err);
        check(t->SetUINT64(MF_MT_FRAME_SIZE, pair32(w,h)), err);
        check(t->SetUINT64(MF_MT_FRAME_RATE, pair32(fps,1)), err);
        check(t->SetUINT64(MF_MT_PIXEL_ASPECT_RATIO, pair32(1,1)), err);
    }
    void begin(const wstring &path) {
        // Keep the writer's bounded backpressure for long recordings.
        check(MFCreateSinkWriterFromURL(path.c_str(), file.p, nullptr, &writer.p), "MP4_WRITER_UNAVAILABLE");
        Com<IMFMediaType> out, in;
        type(out, MFVideoFormat_H264);
        UINT32 rate = std::clamp(w*h*fps/7, 1000000, 50000000);
        check(out->SetUINT32(MF_MT_AVG_BITRATE, rate), "MEDIA_TYPE_FAILED");
        check(writer->AddStream(out.p, &stream), "H264_STREAM_FAILED");
        if (audio.options.enabled()) recorder_audio::addAAC(writer.p, audio.stream);
        type(in, MFVideoFormat_NV12);
        check(in->SetUINT32(MF_MT_DEFAULT_STRIDE, w), "MEDIA_TYPE_FAILED");
        check(writer->SetInputMediaType(stream, in.p, nullptr), "H264_ENCODER_UNAVAILABLE");
        check(writer->BeginWriting(), "ENCODER_START_FAILED");
        begun = true;
    }
    void write(const BYTE *pixels, LONGLONG pts) {
        Com<IMFMediaBuffer> buffer;
        Com<IMFSample> sample;
        const char *err = "FRAME_BUFFER_FAILED";
        const DWORD size = w*h*3/2;
        check(MFCreateMemoryBuffer(size, &buffer.p), err);
        BYTE *data = nullptr;
        check(buffer->Lock(&data, nullptr, nullptr), err);
        const auto before = now();
        nv12(pixels, data, w, h);
        convert.add(before);
        check(buffer->Unlock(), err);
        check(buffer->SetCurrentLength(size), err);
        check(MFCreateSample(&sample.p), err);
        check(sample->AddBuffer(buffer.p), err);
        check(sample->SetSampleTime(pts), err);
        check(sample->SetSampleDuration(second/fps), err);
        const auto writing = now();
        check(writer->WriteSample(stream, sample.p), "ENCODE_FAILED");
        submit.add(writing);
        maxGap = std::max(maxGap, pts-lastPts);
        lastPts = pts;
        pacer.submitted(pts);
    }
    HRESULT finish() {
        const auto before = now();
        const HRESULT hr = begun ? writer->Finalize() : E_FAIL;
        begun = false;
        writer.reset();
        if (file.p) file->Close();
        file.reset();
        finalize.add(before);
        return hr;
    }
};

// Reopen the finalized MP4, inspect the encoded track and actually decode a frame.
LONGLONG presentationDuration(IMFSourceReader *reader, const char *err) {
    PROPVARIANT duration{};
    check(reader->GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE, MF_PD_DURATION, &duration), err);
    LONGLONG ticks = duration.vt == VT_UI8 ? LONGLONG(duration.uhVal.QuadPart) : 0;
    PropVariantClear(&duration);
    require(ticks > 0, err);
    return ticks;
}

LONGLONG verify(const wstring &path, int width, int height) {
    const char *err = "MP4_VERIFICATION_FAILED";
    Com<IMFSourceReader> reader;
    check(MFCreateSourceReaderFromURL(path.c_str(), nullptr, &reader.p), err);
    const DWORD video = MF_SOURCE_READER_FIRST_VIDEO_STREAM;
    Com<IMFMediaType> native, decoded;
    check(reader->GetNativeMediaType(video, 0, &native.p), err);
    GUID subtype{};
    UINT64 dimensions = 0;
    check(native->GetGUID(MF_MT_SUBTYPE, &subtype), err);
    check(native->GetUINT64(MF_MT_FRAME_SIZE, &dimensions), err);
    require(IsEqualGUID(subtype, MFVideoFormat_H264) && dimensions == pair32(width,height), err);
    const LONGLONG ticks = presentationDuration(reader.p, err);
    check(MFCreateMediaType(&decoded.p), err);
    check(decoded->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video), err);
    check(decoded->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12), err);
    check(reader->SetCurrentMediaType(video, nullptr, decoded.p), "H264_DECODER_UNAVAILABLE");
    for (int i=0; i<8; ++i) {
        Com<IMFSample> frame;
        DWORD flags = 0, bytes = 0;
        check(reader->ReadSample(video, 0, nullptr, &flags, nullptr, &frame.p), err);
        require(!(flags & MF_SOURCE_READERF_ERROR), err);
        if (frame.p) {
            check(frame->GetTotalLength(&bytes), err);
            require(bytes >= DWORD(width*height*3/2), err);
            return ticks;
        }
        if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
    }
    throw BridgeError{err};
}

wstring localPath(wstring path) {
    std::replace(path.begin(),path.end(),L'/',L'\\');
    require(path.size() > 6 && path[1] == L':' && path[2] == L'\\' &&
            path.find_first_of(L":*?\"<>|", 2) == wstring::npos, "INVALID_PATH");
    wchar_t absolute[32768];
    const DWORD n = GetFullPathNameW(path.c_str(), 32768, absolute, nullptr);
    require(n && n < 32768, "INVALID_PATH");
    return absolute;
}
bool exists(const wstring &path) {
    DWORD attr = GetFileAttributesW(path.c_str());
    if (attr != INVALID_FILE_ATTRIBUTES) return true;
    require(GetLastError() == ERROR_FILE_NOT_FOUND, "PATH_UNAVAILABLE");
    return false;
}
UINT64 fileSize(const wstring &path) {
    WIN32_FILE_ATTRIBUTE_DATA data{};
    require(GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &data) &&
            !(data.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)),
            "FILE_UNAVAILABLE");
    return pair32(data.nFileSizeHigh, data.nFileSizeLow);
}
struct Marker {
    wstring path;
    bool mine = false;
    void create() {
        HANDLE f = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_NEW, 0, nullptr);
        require(f != INVALID_HANDLE_VALUE, "SIGNAL_CREATE_FAILED");
        CloseHandle(f);
        mine = true;
    }
    void remove() {
        if (mine) require(DeleteFileW(path.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND, "SIGNAL_REMOVE_FAILED");
        mine = false;
    }
    ~Marker() { if (mine) DeleteFileW(path.c_str()); }
};
struct Signals {
    Marker ready, paused;
    wstring pause, stop;
    HANDLE lock;
    explicit Signals(const wstring &path): ready{path+L".ready"}, paused{path+L".paused"},
            pause(path+L".pause"), stop(path+L".stop") {
        require(!exists(path), "OUTPUT_EXISTS");
        require(!exists(ready.path) && !exists(paused.path), "STALE_SIGNALS");
        require(!exists(stop), "CANCELED");
        lock = CreateFileW((path+L".lock").c_str(), GENERIC_WRITE | DELETE, 0, nullptr,
                           CREATE_NEW, FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE, nullptr);
        require(lock != INVALID_HANDLE_VALUE, "OUTPUT_LOCK_FAILED");
    }
    ~Signals() { CloseHandle(lock); }
};

const char *captureLoop(Capture &capture, Encoder &encoder, Signals &signals, const camera_capture::Options &pip) {
    require(!exists(signals.stop), "CANCELED");
    camera_capture::Session camera;
    std::vector<BYTE> clean, composed;
    const auto bytes = size_t(capture.width)*capture.height*4;
    auto resumeCamera = [&]() {
        if (pip.enabled && !camera.start(pip)) throw BridgeError{camera.error()};
    };
    resumeCamera();
    capture.resume();
    window_capture::ActiveClock clock;
    const LONGLONG period = second / encoder.fps;
    auto stop = [&](const char *reason) {
        if (clock.started() && encoder.audio.options.enabled()) {
            encoder.audio.stop(encoder.writer.p, clock.elapsed(now()), encoder.lastPts + period);
        }
        return reason;
    };
    HANDLE timer = CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
    struct TimerCloser { HANDLE h; ~TimerCloser() { if (h) CloseHandle(h); } } closer{timer};
    auto wait = [timer, &capture](LONGLONG ticks, HANDLE arrival = nullptr) {
        LARGE_INTEGER delay{};
        delay.QuadPart = -std::min<LONGLONG>(ticks, second/50);
        if (timer && SetWaitableTimer(timer, &delay, 0, nullptr, nullptr, FALSE)) {
            const HANDLE handles[] = {timer, arrival};
            if (WaitForMultipleObjects(arrival ? 2 : 1, handles, FALSE, 25) == WAIT_OBJECT_0 + 1)
                ++capture.arrivals;
        } else {
            const DWORD timeout = DWORD((-delay.QuadPart+9999)/10000);
            if (!arrival) Sleep(timeout);
            else if (WaitForSingleObject(arrival, timeout) == WAIT_OBJECT_0) ++capture.arrivals;
        }
    };
    for (;;) {
        if (exists(signals.stop)) return stop("manual");
        if (capture.closed()) return stop("window-closed");
        if (exists(signals.pause)) {
            if (!signals.paused.mine) {
                const auto pausePts = clock.pause(now());
                if (clock.started()) encoder.audio.pump(encoder.writer.p, pausePts, true);
                capture.suspend(); // discard queued frames before acknowledging pause
                if (pip.enabled) {
                    camera.stop();
                    clean.clear();
                }
                signals.paused.create();
            }
            Sleep(10);
            continue;
        }
        if (signals.paused.mine) {
            resumeCamera();
            capture.resume();
            if (clock.started()) encoder.audio.start();
            clock.resume(now());
            signals.paused.remove();
        }
        if (encoder.audio.active) encoder.audio.pump(encoder.writer.p, clock.elapsed(now()));
        // Audio draining can block. Re-read the active clock before sleeping
        // or sampling; a late acquisition always keeps its actual timestamp.
        const auto sampleStart = now();
        const auto pts = clock.elapsed(sampleStart);
        if (pts < encoder.pacer.due) {
            wait(encoder.pacer.due-pts);
            continue;
        }
        bool waiting = false;
        const BYTE *frame = capture.frame(waiting);
        if (pip.enabled) {
            // WGC can stop delivering frames while the target window is static.
            // Only a new camera sample can trigger a composite in that case.
            bool fresh = false;
            if (!camera.poll(fresh)) throw BridgeError{camera.error()};
            if (frame) clean.assign(frame, frame+bytes);
            if (frame || (waiting && fresh && !clean.empty())) {
                composed = clean;
                if (!camera.composite(composed.data(), capture.width, capture.height)) throw BridgeError{camera.error()};
                frame = composed.data();
                waiting = false;
            }
        }
        if (waiting) {
            // Keep polling the camera independently, and retain the short
            // timer fallback on systems without the pool event.
            const HANDLE arrival = capture.session.wakeEvent();
            wait(arrival && !pip.enabled ? second/50 : second/500, arrival);
            capture.waitingForFrame.add(sampleStart);
            continue;
        }
        if (!frame) return stop("window-closed");
        capture.sampling.add(sampleStart);
        if (!clock.started() && exists(signals.stop)) throw BridgeError{"CANCELED"};
        encoder.write(frame, pts);
        if (!clock.started()) {
            require(!exists(signals.stop), "CANCELED");
            encoder.audio.start();
            if (encoder.audio.active) clock.begin(now()); // before signal file I/O
            signals.ready.create();
            if (!clock.started()) clock.begin(now());
        }
    }
}

wstring stagingPath(const wstring &path) {
    GUID id{};
    wchar_t uuid[40]{};
    check(CoCreateGuid(&id), "TEMP_NAME_FAILED");
    require(StringFromGUID2(id, uuid, 40) != 0, "TEMP_NAME_FAILED");
    return path.substr(0, path.rfind(L'\\')+1) + L".opendesk-" + uuid + L".mp4";
}
void encodePNG(IStream *file, BYTE *pixels, UINT w, UINT h) {
    const char *err = "PNG_ENCODING_FAILED";
    Com<IWICImagingFactory> factory;
    Com<IWICBitmapEncoder> encoder;
    Com<IWICBitmapFrameEncode> frame;
    check(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory.p)),err);
    check(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder.p),err);
    check(encoder->Initialize(file, WICBitmapEncoderNoCache),err);
    check(encoder->CreateNewFrame(&frame.p, nullptr),err);
    check(frame->Initialize(nullptr),err);
    check(frame->SetSize(w,h),err);
    WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
    check(frame->SetPixelFormat(&fmt),err);
    require(IsEqualGUID(fmt,GUID_WICPixelFormat32bppBGRA),err);
    // GDI does not define the alpha channel. Screenshots must be opaque.
    for (UINT i=3; i<w*h*4; i+=4) pixels[i] = 255;
    check(frame->WritePixels(h,4*w,4*w*h,pixels),err);
    check(frame->Commit(),err);
    check(encoder->Commit(),err);
}

string screenshot(int argc, wchar_t **argv) {
    require(argc == 6 || argc == 8, "INVALID_ARGUMENT");
    const wstring path = localPath(argv[2]);
    require(!_wcsicmp(path.c_str()+path.size()-4,L".png"),"INVALID_OUTPUT");
    Capture capture;
    if (argc == 6 && !wcscmp(argv[3],L"window")) {
        capture.target = {reinterpret_cast<HWND>(UINT_PTR(number(argv[4],1,0xffffffffLL))),
                          DWORD(number(argv[5],1,0x7fffffff))};
    } else if (argc == 8 && !wcscmp(argv[3],L"rect")) capture.box = parseRect(argv+4);
    else throw BridgeError{"INVALID_TARGET"};
    capture.configure(2160);
    capture.width = capture.box.w;
    capture.height = capture.box.h;
    bool waiting = false;
    require(capture.frame(waiting) && !capture.closed(), "TARGET_UNAVAILABLE");
    const wstring temp = stagingPath(path) + L".png";
    Com<IStream> file;
    check(SHCreateStreamOnFileEx(temp.c_str(), STGM_WRITE | STGM_SHARE_EXCLUSIVE | STGM_FAILIFTHERE,
          FILE_ATTRIBUTE_NORMAL, TRUE, nullptr, &file.p), "OUTPUT_CREATE_FAILED");
    try {
        encodePNG(file.p, capture.raw.pixels, capture.raw.w, capture.raw.h);
        file.reset();
        const auto bytes = fileSize(temp);
        const string result = "{\"width\":" + to_string(capture.raw.w) + ",\"height\":" + to_string(capture.raw.h) +
            ",\"sizeBytes\":" + to_string(bytes) + ",\"path\":" + jsonText(argv[2]) + "}";
        require(bytes > 0 && MoveFileExW(temp.c_str(), path.c_str(), MOVEFILE_WRITE_THROUGH),"OUTPUT_PUBLISH_FAILED");
        return result;
    } catch (...) {
        file.reset();
        DeleteFileW(temp.c_str());
        throw;
    }
}

string record(int argc, wchar_t **argv, string &recovery) {
    require(argc >= 9, "INVALID_ARGUMENT");
    const wstring output = argv[2], path = localPath(output);
    require(path.size() > 4 && !_wcsicmp(path.c_str()+path.size()-4, L".mp4"), "INVALID_OUTPUT");
    const int fps = int(number(argv[3], 1, 60));
    const int maxHeight = int(number(argv[4], minSide, 2160));
    Capture capture;
    capture.cursor = number(argv[5], 0, 1) != 0;
    int next = 9;
    if (!wcscmp(argv[6], L"window")) {
        capture.target = {reinterpret_cast<HWND>(UINT_PTR(number(argv[7],1,0xffffffffLL))),
                          DWORD(number(argv[8],1,0x7fffffff))};
        require(capture.target.hwnd != nullptr, "WINDOW_UNAVAILABLE");
    } else if (argc >= 11 && !wcscmp(argv[6], L"rect")) {
        capture.box = parseRect(argv+7);
        next = 11;
    } else throw BridgeError{"INVALID_TARGET"};
    recorder_audio::Options audio;
    camera_capture::Options pip;
    while (next < argc) {
        if (!wcscmp(argv[next], L"audio")) {
            require(audio.parse(argc-next, argv+next), "INVALID_AUDIO_ARGUMENT");
            next += 4;
        } else if (!wcscmp(argv[next], L"camera")) {
            require(!pip.enabled && argc-next >= 5, "CAMERA_PIP_INVALID");
            pip.enabled = true;
            pip.deviceId = argv[next+1];
            pip.shape = argv[next+2];
            pip.position = argv[next+3];
            pip.widthPercent = int(number(argv[next+4],15,45));
            require(pip.valid(), "CAMERA_PIP_INVALID");
            next += 5;
        } else throw BridgeError{"INVALID_ARGUMENT"};
    }
    capture.configure(maxHeight);
    Signals signals(path);
    Media media;
    const wstring temp = stagingPath(path);
    Encoder encoder(capture.width, capture.height, fps);
    encoder.audio.options = audio;
    check(MFCreateFile(MF_ACCESSMODE_READWRITE, MF_OPENMODE_FAIL_IF_EXIST, MF_FILEFLAGS_NONE,
                       temp.c_str(), &encoder.file.p), "OUTPUT_CREATE_FAILED");
    const char *reason = nullptr, *failure = nullptr;
    try {
        encoder.begin(temp);
        reason = captureLoop(capture, encoder, signals, pip);
    } catch (const BridgeError &e) { failure = e.code; }
    encoder.audio.close();
    capture.suspend();
    const HRESULT result = encoder.finish();
    if (!signals.ready.mine) {
        DeleteFileW(temp.c_str());
        throw BridgeError{failure ? failure : reason && !strcmp(reason,"manual") ? "CANCELED" : "WINDOW_UNAVAILABLE"};
    }
    LONGLONG ticks;
    UINT64 size;
    try {
        ticks = verify(temp, encoder.w, encoder.h);
        size = fileSize(temp);
        require(size > 0, "EMPTY_RECORDING");
    } catch (...) {
        DeleteFileW(temp.c_str());
        throw;
    }
    recovery = ",\"recovery\":{\"path\":" + jsonText(temp) + ",\"sizeBytes\":" + to_string(size) + "}";
    if (failure) throw BridgeError{failure};
    check(result, "MP4_FINALIZE_FAILED");
    encoder.audio.verify(temp, ticks);
    const string receipt = "{\"durationMs\":" + to_string(std::max<LONGLONG>(1,(ticks+5000)/10000)) +
        ",\"sizeBytes\":" + to_string(size) + ",\"pixelWidth\":" + to_string(encoder.w) +
        ",\"pixelHeight\":" + to_string(encoder.h) + ",\"fps\":" + to_string(fps) +
        encoder.audio.receipt() + (pip.enabled ? ",\"cameraPiP\":true,\"cameraShape\":" + jsonText(pip.shape) : "") +
        ",\"timing\":" + encoder.stats(capture, ticks) +
        ",\"codec\":\"H.264\",\"finalized\":true,\"output\":" + jsonText(output) + ",\"stopReason\":\"" + reason + "\"}";
    // No REPLACE_EXISTING or COPY_ALLOWED. A concurrent destination wins the race.
    for (int attempt = 0; !MoveFileExW(temp.c_str(), path.c_str(), MOVEFILE_WRITE_THROUGH); ++attempt) {
        const DWORD error = GetLastError();
        require(attempt < 10 && (error == ERROR_SHARING_VIOLATION || error == ERROR_ACCESS_DENIED),
                "OUTPUT_PUBLISH_FAILED");
        Sleep(50);
    }
    recovery.clear();
    return receipt;
}

BOOL CALLBACK addMonitor(HMONITOR handle, HDC, LPRECT, LPARAM user) {
    auto &out = *reinterpret_cast<string *>(user);
    try {
        const auto m = monitorInfo(handle);
        const auto r = m.rcMonitor;
        if (out.size() > 1) out += ',';
        out += "{\"id\":" + jsonText(m.szDevice) + ",\"x\":" + to_string(r.left) + ",\"y\":" + to_string(r.top) +
               ",\"width\":" + to_string(r.right-r.left) + ",\"height\":" + to_string(r.bottom-r.top) + "}";
        return TRUE;
    } catch (...) { return FALSE; }
}
string probe() {
    Media media;
    MFT_REGISTER_TYPE_INFO in{MFMediaType_Video, MFVideoFormat_NV12};
    MFT_REGISTER_TYPE_INFO out{MFMediaType_Video, MFVideoFormat_H264};
    IMFActivate **encoders = nullptr;
    UINT32 count = 0;
    check(MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER,
                    &in, &out, &encoders, &count), "H264_ENCODER_UNAVAILABLE");
    for (UINT32 i=0; i<count; ++i) encoders[i]->Release();
    CoTaskMemFree(encoders);
    require(count != 0, "H264_ENCODER_UNAVAILABLE");
    string monitors = "[";
    require(EnumDisplayMonitors(nullptr, nullptr, addMonitor, reinterpret_cast<LPARAM>(&monitors)) &&
            monitors.size() > 1, "DISPLAY_UNAVAILABLE");
    return "{\"ok\":true,\"screenshot\":true,\"cameraPiP\":true,\"audioModes\":" + recorder_audio::modes() +
           ",\"monitors\":" + monitors + "]}";
}
BOOL CALLBACK addWindow(HWND hwnd, LPARAM user) {
    auto &out = *reinterpret_cast<string *>(user);
    if (!GetWindowTextLengthW(hwnd)) return TRUE;
    try {
        const string item = Window{hwnd, owner(hwnd)}.json();
        if (out.size() > 1) out += ',';
        out += item;
    } catch (const BridgeError &) { /* Not eligible, or disappeared during enumeration. */ }
      catch (...) { return FALSE; }
    return TRUE;
}

// A layered overlay consumes the click. No input is forwarded to the target.
struct Picker {
    bool region = false, dragging = false, accepted = false;
    Box screen = desktop(), box{}, original{};
    POINT anchor{}, pointer{};
    Window chosen{};
    enum Edge { left = 1, right = 2, top = 4, bottom = 8, move = 16 };
    int action = 0;
    int hitRegion() const {
        constexpr int margin = 7;
        int x = pointer.x-box.x, y = pointer.y-box.y;
        if (!box.w || !box.h || x < -margin || y < -margin ||
            x > box.w+margin || y > box.h+margin) return 0;
        int edge = (x <= margin ? left : x >= box.w-margin ? right : 0) |
                   (y <= margin ? top : y >= box.h-margin ? bottom : 0);
        return edge ? edge : move;
    }
    void adjust() {
        int dx = pointer.x-anchor.x, dy = pointer.y-anchor.y;
        if (!action) {
            box = {int(std::min(anchor.x,pointer.x)), int(std::min(anchor.y,pointer.y)),
                   std::abs(dx), std::abs(dy)};
        } else if (action == move) {
            box.x = original.x+dx;
            box.y = original.y+dy;
        } else {
            int x1 = original.x, x2 = x1+original.w, y1 = original.y, y2 = y1+original.h;
            if (action & left) x1 = std::min(x1+dx,x2-minSide);
            if (action & right) x2 = std::max(x2+dx,x1+minSide);
            if (action & top) y1 = std::min(y1+dy,y2-minSide);
            if (action & bottom) y2 = std::max(y2+dy,y1+minSide);
            box = {x1,y1,x2-x1,y2-y1};
        }
    }
    static BOOL CALLBACK hit(HWND hwnd, LPARAM user) {
        auto &p = *reinterpret_cast<Picker *>(user);
        Window candidate{hwnd,owner(hwnd)};
        Box b{};
        if (!candidate.bounds(b) || !b.contains(p.pointer)) return TRUE;
        p.chosen = candidate;
        p.box = b;
        return FALSE;
    }
    void update(HWND hwnd, LPARAM position) {
        pointer = {GET_X_LPARAM(position)+screen.x, GET_Y_LPARAM(position)+screen.y};
        if (!region) {
            chosen = {};
            box = {};
            EnumWindows(hit, reinterpret_cast<LPARAM>(this));
        } else {
            if (dragging) adjust();
            const int mode = dragging ? action : hitRegion();
            LPCWSTR cursor = IDC_CROSS;
            if (mode == move) cursor = IDC_SIZEALL;
            else if (mode == left || mode == right) cursor = IDC_SIZEWE;
            else if (mode == top || mode == bottom) cursor = IDC_SIZENS;
            else if (mode) cursor = mode == (top|left) || mode == (bottom|right) ? IDC_SIZENWSE : IDC_SIZENESW;
            SetCursor(LoadCursorW(nullptr, cursor));
        }
        InvalidateRect(hwnd, nullptr, FALSE);
    }
    void paint(HWND hwnd) const {
        PAINTSTRUCT ps{};
        HDC dc = BeginPaint(hwnd, &ps);
        FillRect(dc, &ps.rcPaint, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
        if (box.w && box.h) {
            RECT r{box.x-screen.x,box.y-screen.y,box.x-screen.x+box.w,box.y-screen.y+box.h};
            HBRUSH border = CreateSolidBrush(RGB(0,210,255));
            for (int i=0; i<5; ++i) {
                FrameRect(dc, &r, border);
                InflateRect(&r, -1, -1);
            }
            DeleteObject(border);
        }
        EndPaint(hwnd, &ps);
    }
    static LRESULT CALLBACK proc(HWND hwnd, UINT msg, WPARAM key, LPARAM data) {
        if (msg == WM_NCCREATE) {
            auto *create = reinterpret_cast<CREATESTRUCTW *>(data);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(create->lpCreateParams));
        }
        auto *p = reinterpret_cast<Picker *>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (!p) return DefWindowProcW(hwnd, msg, key, data);
        switch (msg) {
        case WM_MOUSEMOVE: p->update(hwnd, data); return 0;
        case WM_LBUTTONDOWN:
            p->update(hwnd, data);
            p->anchor = p->pointer;
            p->original = p->box;
            p->action = p->region ? p->hitRegion() : 0;
            p->dragging = true;
            SetCapture(hwnd);
            return 0;
        case WM_LBUTTONUP: {
            if (!p->dragging) return 0;
            const Window down = p->chosen;
            p->update(hwnd, data);
            p->dragging = false;
            ReleaseCapture();
            if (p->region) p->accepted = p->box.w >= minSide && p->box.h >= minSide;
            else p->accepted = down.same() && down.hwnd == p->chosen.hwnd && down.pid == p->chosen.pid;
            if (p->accepted) DestroyWindow(hwnd);
            return 0;
        }
        case WM_ERASEBKGND: return 1;
        case WM_PAINT: p->paint(hwnd); return 0;
        case WM_HOTKEY:
            if (key == 1) DestroyWindow(hwnd);
            return 0;
        case WM_KEYDOWN:
            if (key == VK_RETURN && p->region && p->box.w >= minSide && p->box.h >= minSide) {
                p->accepted = true;
                DestroyWindow(hwnd);
                return 0;
            }
            if (key != VK_ESCAPE) break;
            [[fallthrough]];
        case WM_RBUTTONDOWN: case WM_CANCELMODE: case WM_CLOSE: case WM_DISPLAYCHANGE:
            DestroyWindow(hwnd); return 0;
        case WM_ACTIVATEAPP: if (!key) DestroyWindow(hwnd); return 0;
        case WM_DESTROY: UnregisterHotKey(hwnd, 1); PostQuitMessage(0); return 0;
        }
        return DefWindowProcW(hwnd, msg, key, data);
    }
    string run() {
        WNDCLASSW cls{};
        cls.lpfnWndProc = proc;
        cls.hInstance = GetModuleHandleW(nullptr);
        cls.hCursor = LoadCursorW(nullptr, region ? IDC_CROSS : IDC_ARROW);
        cls.lpszClassName = L"OpenDeskRecorderPicker";
        require(RegisterClassW(&cls), "SELECTOR_UNAVAILABLE");
        HWND hwnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW, cls.lpszClassName,
            L"OpenDesk", WS_POPUP, screen.x, screen.y, screen.w, screen.h, nullptr, nullptr, cls.hInstance, this);
        require(hwnd && SetLayeredWindowAttributes(hwnd, 0, 92, LWA_ALPHA), "SELECTOR_UNAVAILABLE");
        // The host hides the console using STARTUPINFO. That can override the
        // first ShowWindow call, so explicitly show the picker with SetWindowPos.
        require(SetWindowPos(hwnd, HWND_TOPMOST, screen.x, screen.y, screen.w, screen.h, SWP_SHOWWINDOW),
                "SELECTOR_UNAVAILABLE");
        // A child of the hidden console may be denied foreground activation.
        // Scope Escape to this overlay, including while the pointer is idle.
        RegisterHotKey(hwnd, 1, MOD_NOREPEAT, VK_ESCAPE);
        SetForegroundWindow(hwnd);
        UpdateWindow(hwnd);
        MSG msg{};
        while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        require(accepted, "CANCELED");
        if (!region) return chosen.json();
        checkRect(box);
        return box.json();
    }
};

// Use file activation for the Windows 11 Media Player. A stale association
// can otherwise return ShellExecute success and strand the user in Open With.
DWORD playVideo(const wstring &path) {
    Com<IApplicationActivationManager> manager;
    if (FAILED(CoCreateInstance(CLSID_ApplicationActivationManager, nullptr, CLSCTX_LOCAL_SERVER,
                                IID_PPV_ARGS(&manager.p)))) return 0;
    PIDLIST_ABSOLUTE file = ILCreateFromPathW(path.c_str());
    if (!file) return 0;
    Com<IShellItemArray> items;
    PCIDLIST_ABSOLUTE list[] = {file};
    HRESULT hr = SHCreateShellItemArrayFromIDLists(1, list, &items.p);
    CoTaskMemFree(file);
    if (FAILED(hr)) return 0;
    DWORD pid = 0;
    hr = manager->ActivateForFile(L"Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic", items.p, L"open", &pid);
    return SUCCEEDED(hr) ? pid : 0;
}

string shell(const wstring &original, bool reveal) {
    const wstring path = localPath(original);
    const bool png = !_wcsicmp(path.c_str()+path.size()-4, L".png");
    require(png || (!_wcsicmp(path.c_str()+path.size()-4, L".mp4") ||
            !_wcsicmp(path.c_str()+path.size()-4, L".mov")), "INVALID_VIDEO_PATH");
    require(fileSize(path) > 0, "FILE_UNAVAILABLE");
    if (reveal) {
        PIDLIST_ABSOLUTE item = ILCreateFromPathW(path.c_str());
        require(item != nullptr, "REVEAL_FAILED");
        HRESULT result = SHOpenFolderAndSelectItems(item, 0, nullptr, 0);
        CoTaskMemFree(item);
        check(result, "REVEAL_FAILED");
    } else {
        if (DWORD pid = png ? 0 : playVideo(path)) return "{\"ok\":true,\"playerPid\":" + to_string(pid) + "}";
        SHELLEXECUTEINFOW info{};
        info.cbSize = sizeof info;
        info.fMask = SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
        info.lpVerb = L"open";
        info.lpFile = path.c_str();
        info.nShow = SW_SHOWNORMAL;
        require(ShellExecuteExW(&info), "OPEN_FAILED");
    }
    return "{\"ok\":true}";
}
// Read a local byte stream without launching a player or resolving a URL.
string videoDuration(const wstring &original) {
    const wstring path = localPath(original);
    const wchar_t *extension = PathFindExtensionW(path.c_str());
    require(!_wcsicmp(extension, L".mp4") || !_wcsicmp(extension, L".mov"), "INVALID_VIDEO_PATH");
    const UINT drive = GetDriveTypeW(path.substr(0, 3).c_str());
    require(drive == DRIVE_FIXED || drive == DRIVE_REMOVABLE || drive == DRIVE_RAMDISK, "INVALID_VIDEO_PATH");
    require(fileSize(path) > 0, "FILE_UNAVAILABLE");
    Media media;
    Com<IMFByteStream> stream;
    Com<IMFSourceReader> reader;
    const char *err = "VIDEO_METADATA_UNAVAILABLE";
    check(MFCreateFile(MF_ACCESSMODE_READ, MF_OPENMODE_FAIL_IF_NOT_EXIST, MF_FILEFLAGS_NONE,
                       path.c_str(), &stream.p), err);
    check(MFCreateSourceReaderFromByteStream(stream.p, nullptr, &reader.p), err);
    Com<IMFMediaType> video;
    check(reader->GetNativeMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM, 0, &video.p), err);
    const LONGLONG ticks = presentationDuration(reader.p, err);
    const LONGLONG ms = ticks / 10000 + (ticks % 10000 >= 5000);
    return "{\"durationMs\":" + to_string(std::max<LONGLONG>(ms, 1)) + "}";
}

string dispatch(int argc, wchar_t **argv, string &recovery) {
    require(argc >= 2, "INVALID_ARGUMENT");
    const wstring cmd = argv[1];
    if (cmd == L"duration" && argc == 3) return videoDuration(argv[2]);
    if ((cmd == L"open" || cmd == L"reveal") && argc == 3) return shell(argv[2], cmd == L"reveal");
    if (cmd == L"screenshot") return screenshot(argc, argv);
    if (cmd == L"record") return record(argc, argv, recovery);
    if (cmd == L"region" && argc == 6) {
        Picker picker;
        picker.region = true;
        picker.box = parseRect(argv+2);
        checkRect(picker.box);
        return picker.run();
    }
    require(argc == 2, "INVALID_ARGUMENT");
    if (cmd == L"probe") return probe();
    if (cmd == L"microphones") return recorder_audio::microphones();
    if (cmd == L"cameras") {
        Media media;
        const auto list = camera_capture::devices();
        require(!list.empty(), "CAMERA_PIP_HELPER_UNAVAILABLE");
        return list;
    }
    if (cmd == L"windows") {
        string out = "[";
        require(EnumWindows(addWindow, reinterpret_cast<LPARAM>(&out)), "WINDOW_ENUM_FAILED");
        return out + "]";
    }
    if (cmd == L"pick" || cmd == L"region") {
        Picker picker;
        picker.region = cmd == L"region";
        return picker.run();
    }
    throw BridgeError{"INVALID_COMMAND"};
}
} // namespace

int wmain(int argc, wchar_t **argv) {
    string recovery;
    int status = 1;
    bool com = false;
    try {
        const bool metadataOnly = argc == 3 && !wcscmp(argv[1], L"duration");
        require(metadataOnly || SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) ||
            AreDpiAwarenessContextsEqual(GetThreadDpiAwarenessContext(), DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2),
            "PHYSICAL_COORDINATES_UNAVAILABLE");
        const bool shellCommand = argc >= 2 && (!wcscmp(argv[1],L"open") || !wcscmp(argv[1],L"reveal"));
        check(CoInitializeEx(nullptr, shellCommand ? COINIT_APARTMENTTHREADED : COINIT_MULTITHREADED), "COM_UNAVAILABLE");
        com = true;
        const string out = dispatch(argc, argv, recovery);
        std::puts(out.c_str());
        status = 0;
    } catch (const BridgeError &e) {
        std::printf("{\"error\":\"%s\"%s}\n", e.code, recovery.c_str());
    } catch (...) {
        std::printf("{\"error\":\"INTERNAL_ERROR\"%s}\n", recovery.c_str());
    }
    if (com) CoUninitialize();
    return status;
}
