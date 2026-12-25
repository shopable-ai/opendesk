#pragma once

// Caller owns COM (MTA) and MFStartup. Link mf, mfplat, mfreadwrite, mfuuid,
// bcrypt and ole32. Call devices() for the camera picker only. A Session is
// single-owner: start after consent, stop before pause acknowledgement and
// finalization, start with the same options on resume. Never reuse old pixels.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <algorithm>
#include <climits>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace camera_capture {
struct Options {
    bool enabled = false;
    std::wstring deviceId, position;
    int widthPercent = 0;
    std::wstring shape = L"rectangle";

    bool valid() const {
        return enabled && deviceId.size() == 67 && deviceId.compare(0, 3, L"mf-") == 0 &&
            deviceId.find_first_not_of(L"0123456789abcdef", 3) == std::wstring::npos &&
            (position == L"top-left" || position == L"top-right" ||
             position == L"bottom-left" || position == L"bottom-right") &&
            widthPercent >= 15 && widthPercent <= 45 && (shape == L"circle" || shape == L"rectangle");
    }
};

namespace detail {
using Byte = unsigned char;
struct Box { int x, y, w, h; };

// Match native-camera.html, including integer rounding and the short-side inset.
inline Box bounds(const Options &o, int w, int h) {
    if (!o.valid() || w <= 0 || h <= 0 || w > 4096 || h > 2160) return {};
    const int margin = std::min(w,h) * 3 / 100;
    const int room = h - 2 * margin;
    const bool round = o.shape == L"circle";
    const int width = std::min(w * o.widthPercent / 100, round ? room : room * 4 / 3);
    const int height = round ? width : width * 3 / 4;
    return {o.position.find(L"right") != std::wstring::npos ? w - margin - width : margin,
            o.position.find(L"bottom") == 0 ? h - margin - height : margin, width, height};
}

// Scanline zero can be at either end of a padded Media Foundation buffer.
struct Image {
    const Byte *data;
    size_t bytes, top;
    int w, h, stride;
    bool valid() const {
        if (!data || w <= 0 || h <= 0 || w > 4096 || h > 4096 || top > bytes ||
            std::abs(int64_t(stride)) < 4*w || bytes - top < size_t(4*w)) return false;
        const int64_t last = int64_t(h-1) * stride;
        return last < 0 ? uint64_t(-last) <= top : uint64_t(last) <= bytes - top - 4*w;
    }
    const Byte *row(int y) const { return data + top + int64_t(y) * stride; }
};

// A single fitted overlay, reused between camera frames. The source is BGRX:
// its undefined high byte is never used as opacity. Alpha here is mask coverage.
class Overlay {
    Box box{};
    int width = 0, height = 0;
    std::vector<Byte> pixels;
    struct Tap { int first, second, weight; };
    std::vector<Tap> columns;
    static Tap tap(int index, int output, int input, double scale) {
        const double p = std::clamp((index + .5 - output * .5) * scale + (input - 1) * .5,
                                    0., double(input - 1));
        const int i = int(p);
        return {i, std::min(i+1, input-1), int((p-i)*256 + .5)};
    }
    static int coverage(int x, int y, int side) {
        const int a = 2*x + 1 - side, b = 2*y + 1 - side;
        const int dist = a*a + b*b;
        if (dist <= (side-1)*(side-1)) return 255;
        if (dist >= (side+1)*(side+1)) return 0;
        return int((side + 1 - std::sqrt(double(dist))) * 127.5 + .5);
    }
public:
    bool fit(const Options &o, int w, int h, const Image &src) {
        const auto b = bounds(o,w,h);
        if (!src.valid() || b.w <= 0 || b.h <= 0) return false;
        const bool circle = o.shape == L"circle";
        const double scale = std::min(double(src.w)/b.w, double(src.h)/b.h);
        pixels.resize(size_t(b.w)*b.h*4);
        columns.resize(b.w);
        for (int x=0; x<b.w; ++x) columns[x] = tap(x,b.w,src.w,scale);
        for (int y=0; y<b.h; ++y) {
            const auto v = tap(y,b.h,src.h,scale);
            const Byte *a = src.row(v.first), *c = src.row(v.second);
            Byte *dst = pixels.data() + 4*b.w*y;
            for (int x=0; x<b.w; ++x, dst+=4) {
                dst[3] = Byte(circle ? coverage(x,y,b.w) : 255);
                if (!dst[3]) continue;
                const auto u = columns[x];
                for (int k=0; k<3; ++k) {
                    const int i = 4*u.first+k, j = 4*u.second+k;
                    const int hi = a[i]*(256-u.weight) + a[j]*u.weight;
                    const int lo = c[i]*(256-u.weight) + c[j]*u.weight;
                    dst[k] = Byte((hi*(256-v.weight) + lo*v.weight + 32768) >> 16);
                }
            }
        }
        width = w; height = h; box = b;
        return true;
    }
    bool blend(Byte *bgra, int w, int h) const {
        if (!bgra || pixels.empty() || width != w || height != h) return false;
        for (int y=0; y<box.h; ++y) {
            const Byte *src = pixels.data() + 4*box.w*y;
            Byte *dst = bgra + 4*((box.y+y)*w + box.x);
            for (int x=0; x<box.w; ++x, src+=4, dst+=4) {
                const int alpha = src[3];
                if (alpha == 255) std::memcpy(dst,src,4);
                else if (alpha) {
                    for (int k=0; k<3; ++k) dst[k] = Byte((src[k]*alpha + dst[k]*(255-alpha) + 127)/255);
                    dst[3] = 255;
                }
            }
        }
        return true;
    }
};
} // namespace detail
} // namespace camera_capture

#ifdef _WIN32
#include <windows.h>
#include <bcrypt.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <wrl/client.h>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <mutex>

namespace camera_capture {
namespace detail {
using Microsoft::WRL::ComPtr;

inline std::wstring attribute(IMFActivate *item, REFGUID key) {
    UINT32 n = 0;
    if (FAILED(item->GetStringLength(key,&n)) || !n || n > 32767) return {};
    std::wstring result(n+1, L'\0');
    if (FAILED(item->GetString(key,result.data(),n+1,nullptr))) return {};
    result.resize(n);
    return result;
}

// Keep device paths and serial numbers out of command lines and preferences.
inline std::wstring deviceId(IMFActivate *item) {
    auto link = attribute(item, MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK);
    BYTE digest[32];
    if (link.empty() || BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0,
            reinterpret_cast<BYTE *>(link.data()), ULONG(link.size()*sizeof(wchar_t)), digest, sizeof digest) < 0) return {};
    std::wstring id = L"mf-";
    constexpr wchar_t digits[] = L"0123456789abcdef";
    for (BYTE b: digest) { id += digits[b >> 4]; id += digits[b & 15]; }
    return id;
}

struct Sources {
    IMFActivate **items = nullptr;
    UINT32 count = 0;
    Sources() = default;
    Sources(const Sources &) = delete;
    ~Sources() {
        for (UINT32 i=0; i<count; ++i) items[i]->Release();
        CoTaskMemFree(items);
    }
    bool enumerate() {
        ComPtr<IMFAttributes> attrs;
        return SUCCEEDED(MFCreateAttributes(attrs.GetAddressOf(),1)) &&
            SUCCEEDED(attrs->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE,MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID)) &&
            SUCCEEDED(MFEnumDeviceSources(attrs.Get(),&items,&count));
    }
};

inline std::string quoted(const std::wstring &s) {
    // Escape UTF-16 code units, including both halves of supplementary characters.
    std::string out = "\"";
    constexpr char digits[] = "0123456789abcdef";
    for (wchar_t ch: s) {
        if (ch >= 32 && ch < 127 && ch != '"' && ch != '\\') out += char(ch);
        else {
            out += "\\u";
            for (int shift=12; shift>=0; shift-=4) out += digits[(ch >> shift) & 15];
        }
    }
    return out + '"';
}
} // namespace detail

// Array of {id,label}; empty string means enumeration failed. No ActivateObject,
// permission request, default device selection or sample read on this path.
inline std::string devices() {
    detail::Sources sources;
    if (!sources.enumerate()) return {};
    std::string out = "[";
    for (UINT32 i=0; i<sources.count; ++i) {
        auto *item = sources.items[i];
        const auto id = detail::deviceId(item);
        if (id.empty()) continue;
        const auto label = detail::attribute(item,MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME);
        if (out.size() > 1) out += ',';
        out += "{\"id\":" + detail::quoted(id) + ",\"label\":" + detail::quoted(label.empty() ? L"Camera" : label) + "}";
    }
    return out + "]";
}

namespace detail {
// Exactly one asynchronous read in flight. No raw Session pointer in callbacks:
// late notifications belong to the old reader even after an immediate resume.
class Samples final : public IMFSourceReaderCallback {
    using Clock = std::chrono::steady_clock;
    std::atomic<ULONG> refs{1};
    std::mutex mutex;
    std::condition_variable ready;
    ComPtr<IMFSourceReader> reader;
    ComPtr<IMFSample> latest;
    Clock::time_point received{};
    HRESULT status = S_OK;
    unsigned submitting = 0;

    void request(std::unique_lock<std::mutex> &lock) {
        // Never call the driver under our callback mutex. close() disconnects
        // the reader and waits for submissions, not for a camera frame.
        if (reader && SUCCEEDED(status)) {
            auto current = reader;
            ++submitting;
            lock.unlock();
            const HRESULT hr = current->ReadSample(MF_SOURCE_READER_FIRST_VIDEO_STREAM,0,nullptr,nullptr,nullptr,nullptr);
            current.Reset();
            lock.lock();
            --submitting;
            if (FAILED(hr)) status = hr;
        }
        ready.notify_all();
    }
public:
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (id != __uuidof(IUnknown) && id != __uuidof(IMFSourceReaderCallback)) return E_NOINTERFACE;
        *out = static_cast<IMFSourceReaderCallback *>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override {
        const ULONG left = --refs;
        if (!left) delete this;
        return left;
    }
    HRESULT STDMETHODCALLTYPE OnFlush(DWORD) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnEvent(DWORD, IMFMediaEvent *event) override {
        HRESULT hr = S_OK;
        if (event && SUCCEEDED(event->GetStatus(&hr)) && FAILED(hr)) {
            std::lock_guard<std::mutex> lock(mutex);
            status = hr;
            ready.notify_one();
        }
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE OnReadSample(HRESULT hr, DWORD, DWORD flags, LONGLONG, IMFSample *sample) override {
        ComPtr<IMFSample> discard;
        std::unique_lock<std::mutex> lock(mutex);
        if (!reader || FAILED(status)) return S_OK;
        if (FAILED(hr)) status = hr;
        else if (flags & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_ENDOFSTREAM |
                          MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED | MF_SOURCE_READERF_NATIVEMEDIATYPECHANGED)) status = E_FAIL;
        else if (sample) {
            latest.Swap(discard);
            latest = sample;
            received = Clock::now();
        }
        request(lock);
        return S_OK;
    }
    HRESULT begin(IMFSourceReader *source) {
        std::unique_lock<std::mutex> lock(mutex);
        reader = source;
        request(lock);
        if (!ready.wait_for(lock,std::chrono::seconds(4),[this]{return FAILED(status) || latest.Get();}))
            return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        return status;
    }
    HRESULT inspect(ComPtr<IMFSample> *sample = nullptr) {
        std::lock_guard<std::mutex> lock(mutex);
        if (FAILED(status)) return status;
        if (Clock::now() - received > std::chrono::seconds(2)) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        if (!latest) return S_FALSE;
        if (sample) latest.Swap(*sample);
        return S_OK;
    }
    void close() {
        ComPtr<IMFSourceReader> old;
        ComPtr<IMFSample> discard;
        std::unique_lock<std::mutex> lock(mutex);
        reader.Swap(old);
        latest.Swap(discard);
        ready.wait(lock,[this]{return submitting == 0;});
    }
};

// Prefer the existing 640x480/30 camera contract. Select a native camera mode
// before asking the system video processor for BGRX. No software codec bundle.
inline HRESULT configure(IMFSourceReader *reader, int &width, int &height, LONG &stride) {
    constexpr DWORD video = MF_SOURCE_READER_FIRST_VIDEO_STREAM;
    ComPtr<IMFMediaType> preferred;
    int best = INT_MAX;
    for (DWORD i=0; i<512; ++i) {
        ComPtr<IMFMediaType> type;
        if (FAILED(reader->GetNativeMediaType(video,i,type.GetAddressOf()))) break;
        UINT32 w=0,h=0,n=0,d=0;
        if (FAILED(MFGetAttributeSize(type.Get(),MF_MT_FRAME_SIZE,&w,&h)) || !w || !h || w>4096 || h>4096) continue;
        MFGetAttributeRatio(type.Get(),MF_MT_FRAME_RATE,&n,&d);
        const int fps = d ? int(std::min<UINT32>(n/d,120)) : 0;
        GUID subtype{};
        if (FAILED(type->GetGUID(MF_MT_SUBTYPE,&subtype))) continue;
        const bool raw = subtype == MFVideoFormat_NV12 || subtype == MFVideoFormat_YUY2 || subtype == MFVideoFormat_RGB32;
        const int score = std::abs(int(w)-640) + std::abs(int(h)-480) + std::abs(fps-30)*16 + (raw ? 0 : 8);
        if (score < best) { best = score; preferred = type; }
    }
    if (preferred) reader->SetCurrentMediaType(video,nullptr,preferred.Get());
    ComPtr<IMFMediaType> rgb, current;
    HRESULT hr = MFCreateMediaType(rgb.GetAddressOf());
    if (SUCCEEDED(hr)) hr = rgb->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video);
    if (SUCCEEDED(hr)) hr = rgb->SetGUID(MF_MT_SUBTYPE,MFVideoFormat_RGB32);
    if (SUCCEEDED(hr)) hr = reader->SetCurrentMediaType(video,nullptr,rgb.Get());
    if (SUCCEEDED(hr)) hr = reader->GetCurrentMediaType(video,current.GetAddressOf());
    if (FAILED(hr)) return hr;
    GUID format{};
    UINT32 w=0,h=0,pitch=0;
    if (FAILED(current->GetGUID(MF_MT_SUBTYPE,&format)) || format != MFVideoFormat_RGB32 ||
        FAILED(MFGetAttributeSize(current.Get(),MF_MT_FRAME_SIZE,&w,&h)) || !w || !h || w>4096 || h>4096) return E_FAIL;
    width = int(w); height = int(h);
    if (SUCCEEDED(current->GetUINT32(MF_MT_DEFAULT_STRIDE,&pitch))) stride = LONG(pitch);
    else if (FAILED(MFGetStrideForBitmapInfoHeader(format.Data1,w,&stride))) return E_FAIL;
    return S_OK;
}

struct LockedImage {
    ComPtr<IMFMediaBuffer> buffer;
    ComPtr<IMF2DBuffer2> surface;
    bool locked = false;
    ~LockedImage() {
        if (locked) {
            if (surface) surface->Unlock2D();
            else buffer->Unlock();
        }
    }
    bool read(IMFSample *sample, int w, int h, LONG stride, Image &image) {
        if (FAILED(sample->ConvertToContiguousBuffer(buffer.GetAddressOf()))) return false;
        BYTE *first=nullptr, *base=nullptr;
        DWORD length=0;
        if (SUCCEEDED(buffer.As(&surface))) {
            if (FAILED(surface->Lock2DSize(MF2DBuffer_LockFlags_Read,&first,&stride,&base,&length))) return false;
            locked = true;
            if (!base || !first || uintptr_t(first) < uintptr_t(base)) return false;
            image = {base,length,uintptr_t(first)-uintptr_t(base),w,h,int(stride)};
        } else {
            if (FAILED(buffer->Lock(&base,nullptr,&length))) return false;
            locked = true;
            const size_t offset = stride < 0 ? size_t(-int64_t(stride))*(h-1) : 0;
            image = {base,length,offset,w,h,int(stride)};
        }
        return image.valid();
    }
};
} // namespace detail

class Session {
    Options options;
    detail::ComPtr<IMFMediaSource> source;
    detail::ComPtr<IMFSourceReader> reader;
    detail::ComPtr<detail::Samples> samples;
    detail::Overlay overlay;
    int width = 0, height = 0;
    LONG stride = 0;
    const char *failure = nullptr;

    bool fail(const char *code, HRESULT hr = E_FAIL) {
        failure = hr == E_ACCESSDENIED ? "CAMERA_PERMISSION_REQUIRED" : code;
        stop();
        return false;
    }
    bool open(const Options &o) {
        if (!o.valid()) return fail("CAMERA_PIP_INVALID");
        options = o;
        detail::Sources sources;
        if (!sources.enumerate()) return fail("CAMERA_PIP_HELPER_UNAVAILABLE");
        IMFActivate *chosen = nullptr;
        for (UINT32 i=0; i<sources.count; ++i) {
            if (detail::deviceId(sources.items[i]) != o.deviceId) continue;
            if (chosen) return fail("CAMERA_DEVICE_UNAVAILABLE");
            chosen = sources.items[i];
        }
        if (!chosen) return fail("CAMERA_DEVICE_UNAVAILABLE");
        HRESULT hr = chosen->ActivateObject(IID_PPV_ARGS(source.GetAddressOf()));
        if (FAILED(hr)) return fail("CAMERA_DEVICE_UNAVAILABLE",hr);
        samples.Attach(new detail::Samples());
        detail::ComPtr<IMFAttributes> attrs;
        hr = MFCreateAttributes(attrs.GetAddressOf(),3);
        if (SUCCEEDED(hr)) hr = attrs->SetUINT32(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING,TRUE);
        if (SUCCEEDED(hr)) hr = attrs->SetUINT32(MF_SOURCE_READER_DISCONNECT_MEDIASOURCE_ON_SHUTDOWN,TRUE);
        if (SUCCEEDED(hr)) hr = attrs->SetUnknown(MF_SOURCE_READER_ASYNC_CALLBACK,samples.Get());
        if (SUCCEEDED(hr)) hr = MFCreateSourceReaderFromMediaSource(source.Get(),attrs.Get(),reader.GetAddressOf());
        if (SUCCEEDED(hr)) hr = detail::configure(reader.Get(),width,height,stride);
        if (FAILED(hr)) return fail("CAMERA_START_FAILED",hr);
        hr = samples->begin(reader.Get());
        return SUCCEEDED(hr) || fail("CAMERA_FRAMES_UNAVAILABLE",hr);
    }
public:
    Session() = default;
    Session(const Session &) = delete;
    Session &operator=(const Session &) = delete;
    ~Session() { stop(); }
    const char *error() const { return failure; }
    bool start(const Options &o) {
        stop();
        failure = nullptr;
        try { return open(o); }
        catch (...) { return fail("CAMERA_START_FAILED"); }
    }
    void stop() {
        if (samples) samples->close();
        if (reader) reader->Flush(MF_SOURCE_READER_FIRST_VIDEO_STREAM);
        if (source) source->Shutdown();
        reader.Reset();
        source.Reset();
        samples.Reset();
        overlay = {};
    }
    // WGC can be idle while the camera is moving. On success fresh indicates
    // whether to composite over a clean copy of the last screen in THIS segment.
    // This does not consume the sample or advance the presentation clock.
    bool poll(bool &fresh) {
        const HRESULT hr = samples ? samples->inspect() : E_FAIL;
        fresh = hr == S_OK;
        return SUCCEEDED(hr) || fail("CAMERA_FRAMES_UNAVAILABLE",hr);
    }
    // Mutates only the fitted area of a freshly acquired top-down BGRA screen.
    // A false return is terminal for this take, never publish as camera success.
    bool composite(BYTE *bgra, int w, int h) {
        if (!samples) return fail("CAMERA_FRAMES_UNAVAILABLE");
        detail::ComPtr<IMFSample> sample;
        const HRESULT hr = samples->inspect(&sample);
        if (FAILED(hr)) return fail("CAMERA_FRAMES_UNAVAILABLE", hr);
        try {
            if (sample) {
                detail::LockedImage lock;
                detail::Image image{};
                if (!lock.read(sample.Get(),width,height,stride,image) || !overlay.fit(options,w,h,image)) {
                    failure = "CAMERA_COMPOSITION_FAILED";
                }
            }
            if (!failure && overlay.blend(bgra,w,h)) return true;
        } catch (...) { /* release the sample before shutting down */ }
        sample.Reset();
        return fail("CAMERA_COMPOSITION_FAILED");
    }
};
} // namespace camera_capture
#endif
