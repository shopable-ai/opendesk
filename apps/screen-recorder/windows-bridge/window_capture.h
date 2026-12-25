#pragma once

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <optional>

namespace window_capture {
using Tick = std::int64_t;
constexpr Tick ticksPerSecond = 10000000;

// One active timeline for video PTS, audio pumping and stop (even on pause).
struct ActiveClock {
    std::optional<Tick> epoch, pausedAt;
    bool started() const { return epoch.has_value(); }
    void begin(Tick wall) { epoch = wall; }
    Tick pause(Tick wall) { pausedAt = wall; return elapsed(wall); }
    void resume(Tick wall) {
        if (epoch && pausedAt) *epoch += wall - *pausedAt;
        pausedAt.reset();
    }
    Tick elapsed(Tick wall) const { return epoch ? pausedAt.value_or(wall) - *epoch : 0; }
};

// Deadlines gate acquisition only. Never use a deadline as a sample timestamp.
struct Pacer {
    const int fps;
    Tick due = 0, next = 0, skipped = 0;
    explicit Pacer(int rate) : fps(rate) {}
    void submitted(Tick pts) {
        const Tick slot = pts * fps / ticksPerSecond;
        // Recover short stalls using subsequent real frames, at most twice the
        // normal cadence. Retire old slots after an outage instead of bursting.
        if (slot > next + 2) {
            skipped += slot - next;
            next = slot;
        }
        ++next;
        due = std::max((next * ticksPerSecond + fps - 1) / fps,
                       pts + ticksPerSecond / (2 * fps));
    }
};

enum class Read { failed, empty, retry, changed, unchanged };

inline bool shouldWait(Read result, Tick firstDeadline, Tick wall) {
    return result == Read::retry || (result == Read::empty && (!firstDeadline || wall < firstDeadline));
}

// The caller's raw DIB remains untouched between successful pool reads. An
// isolated repeated surface should not consume a deadline. For a truly static
// window keep accepting actual new deliveries and account for them separately.
struct FrameHistory {
    bool havePixels = false, repeated = false;
    Read copy(unsigned char *dst, const unsigned char *src, size_t pitch, size_t row, int height) {
        if (!dst || !src || pitch < row || !row || height <= 0) return Read::failed;
        int y = 0;
        if (havePixels) {
            while (y < height && !std::memcmp(dst + y*row, src + y*pitch, row)) ++y;
            if (y == height) {
                if (repeated) return Read::unchanged;
                repeated = true;
                return Read::retry;
            }
        }
        for (; y < height; ++y) std::memcpy(dst + y*row, src + y*pitch, row);
        havePixels = true;
        repeated = false;
        return Read::changed;
    }
};
} // namespace window_capture

#if defined(_WIN32) && !defined(OPENDESK_CAPTURE_CORE_ONLY)
#include <atomic>
#include <d3d11.h>
#include <new>
#include <roapi.h>
#include <winstring.h>
#include <windows.graphics.capture.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <wrl/client.h>

// No monitor or desktop capture here. The caller checks the HWND and PID
// before starting, and again before using any pixels from this frame pool.
namespace window_capture {
using Microsoft::WRL::ComPtr;
namespace capture = ABI::Windows::Graphics::Capture;
namespace dx = ABI::Windows::Graphics::DirectX;
using Size = ABI::Windows::Graphics::SizeInt32;
using Access = Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess;

template<class T> bool factory(const wchar_t *name, ComPtr<T> &out) {
    HSTRING_HEADER header{};
    HSTRING id = nullptr;
    return SUCCEEDED(WindowsCreateStringReference(name, UINT32(wcslen(name)), &header, &id)) &&
           SUCCEEDED(RoGetActivationFactory(id, IID_PPV_ARGS(out.GetAddressOf())));
}
template<class T> void close(ComPtr<T> &value) {
    ComPtr<ABI::Windows::Foundation::IClosable> resource;
    if (value && SUCCEEDED(value.As(&resource))) resource->Close();
    value.Reset();
}

// The free-threaded pool may invoke a callback during shutdown. It only owns
// its wake event, never the Session, frame, DIB or target. Read on the recorder
// thread after rechecking the control files and target identity.
using ArrivedHandler = ABI::Windows::Foundation::ITypedEventHandler<capture::Direct3D11CaptureFramePool*, IInspectable*>;
class Arrival final : public ArrivedHandler, public IAgileObject {
    std::atomic<ULONG> refs{1};
public:
    const HANDLE event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    ~Arrival() { if (event) CloseHandle(event); }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (id == __uuidof(IUnknown) || id == __uuidof(ArrivedHandler))
            *out = static_cast<ArrivedHandler *>(this);
        else if (id == __uuidof(IAgileObject)) *out = static_cast<IAgileObject *>(this);
        else return E_NOINTERFACE;
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override {
        const ULONG left = --refs;
        if (!left) delete this;
        return left;
    }
    HRESULT STDMETHODCALLTYPE Invoke(capture::IDirect3D11CaptureFramePool *, IInspectable *) override {
        SetEvent(event);
        return S_OK;
    }
};

class Session {
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    ComPtr<ID3D11Texture2D> staging;
    ComPtr<capture::IDirect3D11CaptureFramePool> pool;
    ComPtr<capture::IGraphicsCaptureSession> session;
    ComPtr<Arrival> arrival;
    EventRegistrationToken token{};
    FrameHistory history;
    bool initialized = false;
    Size size{};
public:
    ~Session() { stop(); }
    void stop() {
        if (arrival) pool->remove_FrameArrived(token);
        arrival.Reset();
        history = {};
        close(session);
        close(pool);
        staging.Reset();
        context.Reset();
        device.Reset();
        if (initialized) RoUninitialize();
        initialized = false;
    }
    bool start(HWND window, int width, int height, bool cursor) {
        if (FAILED(RoInitialize(RO_INIT_MULTITHREADED))) return false;
        initialized = true;
        ComPtr<IGraphicsCaptureItemInterop> items;
        ComPtr<capture::IGraphicsCaptureItem> item;
        ComPtr<capture::IDirect3D11CaptureFramePoolStatics2> pools;
        if (!factory(L"Windows.Graphics.Capture.GraphicsCaptureItem", items) ||
            FAILED(items->CreateForWindow(window, IID_PPV_ARGS(item.GetAddressOf()))) ||
            FAILED(item->get_Size(&size)) || size.Width <= 0 || size.Height <= 0 ||
            size.Width > width || size.Height > height ||
            !factory(L"Windows.Graphics.Capture.Direct3D11CaptureFramePool", pools)) return false;
        ComPtr<IDXGIDevice> dxgi;
        ComPtr<IInspectable> wrapped;
        ComPtr<dx::Direct3D11::IDirect3DDevice> surfaceDevice;
        ComPtr<capture::IGraphicsCaptureSession2> settings;
        if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION,
                device.GetAddressOf(), nullptr, context.GetAddressOf())) ||
            FAILED(device.As(&dxgi)) ||
            FAILED(CreateDirect3D11DeviceFromDXGIDevice(dxgi.Get(), wrapped.GetAddressOf())) ||
            FAILED(wrapped.As(&surfaceDevice)) ||
            FAILED(pools->CreateFreeThreaded(surfaceDevice.Get(), dx::DirectXPixelFormat_B8G8R8A8UIntNormalized,
                2, size, pool.GetAddressOf())) ||
            FAILED(pool->CreateCaptureSession(item.Get(), session.GetAddressOf())) ||
            FAILED(session.As(&settings)) || FAILED(settings->put_IsCursorCaptureEnabled(cursor))) return false;
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = size.Width;
        desc.Height = size.Height;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.ArraySize = desc.MipLevels = desc.SampleDesc.Count = 1;
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        arrival.Attach(new (std::nothrow) Arrival);
        if (!arrival || !arrival->event || FAILED(pool->add_FrameArrived(arrival.Get(), &token))) arrival.Reset();
        return SUCCEEDED(device->CreateTexture2D(&desc, nullptr, staging.GetAddressOf())) &&
               SUCCEEDED(session->StartCapture());
    }
    int width() const { return size.Width; }
    int height() const { return size.Height; }
    HANDLE wakeEvent() const { return arrival ? arrival->event : nullptr; }
    // Drain at most one pool. A static window can legitimately produce no frame.
    Read read(BYTE *pixels) {
        // Reset before checking the queue so an arrival after an empty poll
        // cannot be lost. The event is a hint, never proof of a new frame.
        if (arrival) ResetEvent(arrival->event);
        ComPtr<capture::IDirect3D11CaptureFrame> frame;
        struct ReturnFrame {
            ComPtr<capture::IDirect3D11CaptureFrame> &value;
            ~ReturnFrame() { close(value); }
        } release{frame};
        for (int i=0; i<2; ++i) {
            ComPtr<capture::IDirect3D11CaptureFrame> next;
            if (FAILED(pool->TryGetNextFrame(next.GetAddressOf()))) return Read::failed;
            if (!next) break;
            close(frame);
            frame = std::move(next);
        }
        if (!frame) return Read::empty;
        Size actual{};
        ComPtr<dx::Direct3D11::IDirect3DSurface> surface;
        ComPtr<Access> access;
        ComPtr<ID3D11Texture2D> texture;
        if (FAILED(frame->get_ContentSize(&actual)) || actual.Width != size.Width || actual.Height != size.Height ||
            FAILED(frame->get_Surface(surface.GetAddressOf())) || FAILED(surface.As(&access)) ||
            FAILED(access->GetInterface(IID_PPV_ARGS(texture.GetAddressOf())))) return Read::failed;
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        if (desc.Width < UINT(size.Width) || desc.Height < UINT(size.Height) ||
            desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM || desc.SampleDesc.Count != 1) return Read::failed;
        D3D11_BOX region{0, 0, 0, UINT(size.Width), UINT(size.Height), 1};
        context->CopySubresourceRegion(staging.Get(), 0, 0, 0, 0, texture.Get(), 0, &region);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        if (FAILED(context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped))) return Read::failed;
        const Read result = history.copy(pixels, static_cast<const BYTE *>(mapped.pData), mapped.RowPitch,
                                         4*size.Width, size.Height);
        context->Unmap(staging.Get(), 0);
        return result;
    }
};
} // namespace window_capture
#endif
