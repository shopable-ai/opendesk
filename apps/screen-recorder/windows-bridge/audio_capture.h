#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cwchar>
#include <string>
#include <vector>

namespace recorder_audio {
using Frame = std::int64_t;
constexpr Frame rate = 48000, ticksPerSecond = 10000000;
constexpr Frame frames(Frame ticks) { return ticks * rate / ticksPerSecond; }
constexpr Frame timestamp(Frame index) { return index * ticksPerSecond / rate; }

// One clock per endpoint. Re-anchor to QPC on discontinuities, but don't
// introduce gaps for sub-2 ms driver timestamp jitter on contiguous packets.
struct PacketClock {
    Frame next = -1, discontinuities = 0;
    Frame place(Frame base, Frame relativeTicks, Frame n, bool validStamp, bool gap) {
        Frame first = base + frames(relativeTicks);
        if (gap && next >= 0) ++discontinuities;
        if (!validStamp) first -= n; // fallback time marks the end of the packet
        if (next >= 0 && !gap && (!validStamp || std::abs(first-next) < rate/500)) first = next;
        next = first + n;
        return first;
    }
};

struct Options {
    std::wstring mode = L"none", microphone = L"default";
    double gain = 1;
    bool system() const { return mode == L"system" || mode == L"mixed"; }
    bool mic() const { return mode == L"microphone" || mode == L"mixed"; }
    bool enabled() const { return system() || mic(); }

    // Consume precisely one named option. The caller rejects duplicate/unknown groups.
    bool parse(int remaining, const wchar_t *const *args) {
        if (remaining < 4 || enabled() || std::wcscmp(args[0], L"audio")) return false;
        Options value;
        value.mode = args[1];
        value.microphone = args[2];
        if (!value.enabled() || value.microphone.empty() || value.microphone.size() > 256) return false;
        const std::wstring text = args[3];
        if (text.empty() || text.find_first_not_of(L"0123456789.") != std::wstring::npos) return false;
        wchar_t *end = nullptr;
        value.gain = std::wcstod(text.c_str(), &end);
        if (*end || !std::isfinite(value.gain) || value.gain < 0 || value.gain > 2) return false;
        *this = value;
        return true;
    }
};

// Both endpoints deliver interleaved signed PCM16. The bounded ring holds only
// uncommitted samples. Times are absolute sample indices on the unpaused clock.
struct Timeline {
    static constexpr Frame capacity = 2 * rate;
    std::vector<int> samples;
    Frame cursor = 0;
    void beginSegment() { samples.assign(capacity * 2, 0); }
    void clear() { std::fill(samples.begin(), samples.end(), 0); }
    bool add(Frame first, const std::int16_t *data, Frame count, double gain) {
        if (count < 0 || first + count > cursor + capacity || samples.empty()) return false;
        if (data && gain != 0) {
            for (Frame i = std::max<Frame>(0, cursor - first); i < count; ++i) {
                const auto offset = 2 * ((first + i) % capacity);
                samples[offset] += int(data[2*i] * gain);
                samples[offset+1] += int(data[2*i+1] * gain);
            }
        }
        return true;
    }
    void take(std::int16_t *out, Frame count) {
        for (Frame i = 0; i < count; ++i) {
            const auto offset = 2 * ((cursor + i) % capacity);
            for (int c = 0; c < 2; ++c) {
                out[2*i+c] = std::int16_t(std::clamp(samples[offset+c], -32768, 32767));
                samples[offset+c] = 0;
            }
        }
        cursor += count;
    }
};
} // namespace recorder_audio

#if defined(_WIN32) && !defined(OPENDESK_AUDIO_CORE_ONLY)
// Included after the recorder's Com, check, require and jsonText helpers.
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <functiondiscoverykeys_devpkey.h>
#include <mferror.h>

namespace recorder_audio {
using std::string;
using std::wstring;
using std::to_string;

inline void enumerate(Com<IMMDeviceEnumerator> &devices) {
    check(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_INPROC_SERVER,
                           IID_PPV_ARGS(&devices.p)), "AUDIO_SERVICE_UNAVAILABLE");
}

inline string microphones() {
    Com<IMMDeviceEnumerator> devices;
    enumerate(devices);
    Com<IMMDeviceCollection> list;
    const char *err = "MICROPHONE_ENUM_FAILED";
    check(devices->EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, &list.p), err);
    UINT count = 0;
    check(list->GetCount(&count), err);
    string result = "[";
    for (UINT i = 0; i < count; ++i) {
        Com<IMMDevice> device;
        Com<IPropertyStore> properties;
        LPWSTR raw = nullptr;
        if (FAILED(list->Item(i, &device.p)) || FAILED(device->GetId(&raw))) continue;
        wstring id(raw), label = L"Microphone " + std::to_wstring(i+1);
        CoTaskMemFree(raw);
        PROPVARIANT name{};
        if (SUCCEEDED(device->OpenPropertyStore(STGM_READ, &properties.p)) &&
            SUCCEEDED(properties->GetValue(PKEY_Device_FriendlyName, &name)) &&
            name.vt == VT_LPWSTR && name.pwszVal && *name.pwszVal) label = name.pwszVal;
        PropVariantClear(&name);
        if (result.size() > 1) result += ',';
        result += "{\"id\":" + jsonText(id) + ",\"label\":" + jsonText(label) + "}";
    }
    return result + "]";
}

// Metadata only. Do not Activate, initialize a client, or test permissions here.
inline string modes() {
    string result = "[\"none\"";
    MFT_REGISTER_TYPE_INFO out{MFMediaType_Audio, MFAudioFormat_AAC};
    IMFActivate **codecs = nullptr;
    UINT32 count = 0;
    if (FAILED(MFTEnumEx(MFT_CATEGORY_AUDIO_ENCODER, MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER,
                         nullptr, &out, &codecs, &count))) return result + "]";
    for (UINT32 i = 0; i < count; ++i) codecs[i]->Release();
    CoTaskMemFree(codecs);
    if (!count) return result + "]";
    Com<IMMDeviceEnumerator> devices;
    try { enumerate(devices); } catch (const BridgeError &) { return result + "]"; }
    Com<IMMDevice> render;
    Com<IMMDeviceCollection> inputs;
    UINT active = 0;
    const bool system = SUCCEEDED(devices->GetDefaultAudioEndpoint(eRender, eConsole, &render.p));
    const bool mic = SUCCEEDED(devices->EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, &inputs.p)) &&
                     SUCCEEDED(inputs->GetCount(&active)) && active;
    if (system) result += ",\"system\"";
    if (mic) result += ",\"microphone\"";
    if (system && mic) result += ",\"mixed\"";
    return result + "]";
}

// GetBuffer's QPC timestamp is already expressed in 100 ns units. Avoid mixing
// its epoch with the implementation-defined epoch of std::steady_clock.
inline Frame qpcTime() {
    LARGE_INTEGER q{}, freq{};
    QueryPerformanceFrequency(&freq);
    QueryPerformanceCounter(&q);
    return (q.QuadPart / freq.QuadPart) * ticksPerSecond +
           (q.QuadPart % freq.QuadPart) * ticksPerSecond / freq.QuadPart;
}

struct Endpoint {
    Com<IAudioClient> client;
    Com<IAudioCaptureClient> input;
    bool loopback = false, running = false;
    double gain = 1;
    Frame packets = 0;
    PacketClock clock;
    ~Endpoint() { close(); }
    void close() {
        if (running) client->Stop();
        running = false;
        input.reset();
        client.reset();
        clock.next = -1;
    }
    void test(HRESULT hr) const {
        if (hr == E_ACCESSDENIED) throw BridgeError{loopback ? "SYSTEM_AUDIO_ACCESS_DENIED" : "MICROPHONE_ACCESS_DENIED"};
        if (hr == AUDCLNT_E_DEVICE_INVALIDATED) throw BridgeError{"AUDIO_DEVICE_LOST"};
        check(hr, loopback ? "SYSTEM_AUDIO_UNAVAILABLE" : "MICROPHONE_UNAVAILABLE");
    }
    void prepare(IMMDeviceEnumerator *devices, bool system, const Options &options) {
        loopback = system;
        gain = system ? 1 : options.gain;
        Com<IMMDevice> device;
        if (system || options.microphone == L"default") {
            test(devices->GetDefaultAudioEndpoint(system ? eRender : eCapture, eConsole, &device.p));
        } else {
            // Never substitute the default device for a missing explicit ID.
            test(devices->GetDevice(options.microphone.c_str(), &device.p));
            Com<IMMEndpoint> endpoint;
            test(device->QueryInterface(IID_PPV_ARGS(&endpoint.p)));
            EDataFlow flow = eAll;
            test(endpoint->GetDataFlow(&flow));
            require(flow == eCapture, "INVALID_MICROPHONE");
        }
        test(device->Activate(__uuidof(IAudioClient), CLSCTX_INPROC_SERVER, nullptr,
                              reinterpret_cast<void **>(&client.p)));
        // Shared mode delegates sample rate conversion and channel mapping to
        // Windows, including mono microphones and 44.1 kHz render endpoints.
        WAVEFORMATEX pcm{WAVE_FORMAT_PCM, 2, DWORD(rate), DWORD(rate*4), 4, 16, 0};
        DWORD flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        if (system) flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
        test(client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, ticksPerSecond, 0, &pcm, nullptr));
        test(client->GetService(IID_PPV_ARGS(&input.p)));
    }
    void start() {
        if (!client.p) return;
        test(client->Start());
        running = true;
    }
    void drain(Timeline &timeline, Frame epoch, Frame base) {
        if (!running) return;
        for (;;) {
            UINT32 n = 0;
            test(input->GetNextPacketSize(&n));
            if (!n) return;
            BYTE *data = nullptr;
            DWORD flags = 0;
            UINT64 stamp = 0;
            const auto hr = input->GetBuffer(&data, &n, &flags, nullptr, &stamp);
            if (hr == AUDCLNT_S_BUFFER_EMPTY) return;
            test(hr);
            const bool gap = flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY;
            const bool validStamp = stamp && !(flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR);
            const auto relative = (validStamp ? Frame(stamp) : qpcTime()) - epoch;
            const auto first = clock.place(base, relative, n, validStamp, gap);
            const bool silent = flags & AUDCLNT_BUFFERFLAGS_SILENT;
            bool valid = (silent || data) && timeline.add(first, silent ? nullptr :
                reinterpret_cast<const std::int16_t *>(data), n, gain);
            test(input->ReleaseBuffer(n));
            require(valid, "AUDIO_CLOCK_ERROR");
            ++packets;
        }
    }
};

inline void addAAC(IMFSinkWriter *writer, DWORD &stream) {
    const char *err = "AAC_ENCODER_UNAVAILABLE";
    Com<IMFMediaType> aac, pcm;
    auto format = [err](Com<IMFMediaType> &t, const GUID &subtype, UINT32 bytes) {
        check(MFCreateMediaType(&t.p), err);
        check(t->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio), err);
        check(t->SetGUID(MF_MT_SUBTYPE, subtype), err);
        check(t->SetUINT32(MF_MT_AUDIO_NUM_CHANNELS, 2), err);
        check(t->SetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, UINT32(rate)), err);
        check(t->SetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, 16), err);
        check(t->SetUINT32(MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bytes), err);
    };
    format(aac, MFAudioFormat_AAC, 16000); // 128 kbit/s AAC-LC, raw access units for MP4
    check(aac->SetUINT32(MF_MT_AAC_PAYLOAD_TYPE, 0), err);
    check(aac->SetUINT32(MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, 0x29), err);
    check(writer->AddStream(aac.p, &stream), err);
    format(pcm, MFAudioFormat_PCM, DWORD(rate*4));
    check(pcm->SetUINT32(MF_MT_AUDIO_BLOCK_ALIGNMENT, 4), err);
    check(pcm->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE), err);
    check(writer->SetInputMediaType(stream, pcm.p, nullptr), err);
}

// Only the recorder thread uses WASAPI and the sink writer. The video loop
// wakes at least every 20 ms while waiting for a frame, even on a static window.
struct Track {
    Options options;
    DWORD stream = 0;
    Timeline timeline;
    Endpoint system, microphone;
    Frame epoch = 0, base = 0, encodedStart = 0, encodedEnd = 0;
    unsigned tracks = 0;
    bool active = false;

    void start() {
        if (!options.enabled()) return;
        Com<IMMDeviceEnumerator> devices;
        enumerate(devices);
        timeline.beginSegment();
        if (options.system()) system.prepare(devices.p, true, options);
        if (options.mic()) microphone.prepare(devices.p, false, options);
        system.start();
        microphone.start();
        epoch = qpcTime();
        base = timeline.cursor;
        active = true;
    }
    void close() {
        system.close();
        microphone.close();
        timeline.clear();
        active = false;
    }
    void submit(IMFSinkWriter *writer, Frame end, bool flush) {
        constexpr Frame chunk = 1024;
        const char *err = "AUDIO_ENCODE_FAILED";
        while (end - timeline.cursor >= (flush ? 1 : chunk)) {
            const Frame first = timeline.cursor;
            const auto n = std::min(chunk, end-first);
            Com<IMFSample> sample;
            Com<IMFMediaBuffer> buffer;
            check(MFCreateMemoryBuffer(DWORD(n*4), &buffer.p), err);
            BYTE *data = nullptr;
            check(buffer->Lock(&data, nullptr, nullptr), err);
            timeline.take(reinterpret_cast<std::int16_t *>(data), n);
            check(buffer->Unlock(), err);
            check(buffer->SetCurrentLength(DWORD(n*4)), err);
            check(MFCreateSample(&sample.p), err);
            check(sample->AddBuffer(buffer.p), err);
            check(sample->SetSampleTime(timestamp(first)), err);
            check(sample->SetSampleDuration(timestamp(first+n)-timestamp(first)), err);
            check(writer->WriteSample(stream, sample.p), err);
        }
    }
    void pump(IMFSinkWriter *writer, Frame pts, bool finish = false) {
        if (!active) return;
        system.drain(timeline, epoch, base);
        microphone.drain(timeline, epoch, base);
        const Frame end = frames(pts);
        // Idle loopback can have no packets. A running capture endpoint must
        // still supply packets, including explicitly flagged silent packets.
        if (options.mic() && end - std::max(base, microphone.clock.next) > rate/2)
            throw BridgeError{"MICROPHONE_NO_DATA"};
        if (finish) {
            system.close();
            microphone.close();
        }
        // Small lookbehind lets the two devices arrive on different periods.
        submit(writer, finish ? end : end - rate/15, finish);
        if (finish) {
            timeline.clear();
            active = false;
        }
    }
    void stop(IMFSinkWriter *writer, Frame elapsed, Frame videoEnd) {
        if (!options.enabled()) return;
        // Drain only to the requested stop time, never into the final video's
        // frame duration. Pad that tail with zeros even when stopped on pause.
        if (active) pump(writer, elapsed, true);
        submit(writer, std::max<Frame>(1024, frames(videoEnd)), true);
    }

    // Check actual muxed AAC, including an access unit near the end. The
    // container's presentation duration alone cannot prove an audio track.
    void verify(const wstring &path, Frame movieTicks) {
        if (!options.enabled()) return;
        const char *err = "AAC_VERIFICATION_FAILED";
        Com<IMFSourceReader> reader;
        check(MFCreateSourceReaderFromURL(path.c_str(), nullptr, &reader.p), err);
        for (DWORD i = 0; ; ++i) {
            Com<IMFMediaType> type;
            const auto hr = reader->GetNativeMediaType(i, 0, &type.p);
            if (hr == MF_E_INVALIDSTREAMNUMBER) break;
            check(hr, err);
            GUID major{};
            check(type->GetGUID(MF_MT_MAJOR_TYPE, &major), err);
            if (IsEqualGUID(major, MFMediaType_Audio)) ++tracks;
        }
        require(tracks == 1, err);
        constexpr DWORD audio = MF_SOURCE_READER_FIRST_AUDIO_STREAM;
        Com<IMFMediaType> native;
        check(reader->GetNativeMediaType(audio, 0, &native.p), err);
        GUID format{};
        UINT32 channels = 0, hz = 0;
        check(native->GetGUID(MF_MT_SUBTYPE, &format), err);
        check(native->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &channels), err);
        check(native->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &hz), err);
        require(IsEqualGUID(format, MFAudioFormat_AAC) && channels == 2 && hz == rate, err);
        check(reader->SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS, FALSE), err);
        check(reader->SetStreamSelection(audio, TRUE), err);
        const auto expected = timestamp(timeline.cursor);
        bool first = true;
        for (;;) {
            DWORD flags = 0;
            LONGLONG pts = 0;
            Com<IMFSample> sample;
            check(reader->ReadSample(audio, 0, nullptr, &flags, &pts, &sample.p), err);
            require(!(flags & MF_SOURCE_READERF_ERROR), err);
            if (sample.p) {
                DWORD bytes = 0;
                LONGLONG duration = 0;
                check(sample->GetTotalLength(&bytes), err);
                check(sample->GetSampleDuration(&duration), err);
                require(bytes && duration > 0, err);
                encodedEnd = std::max<Frame>(encodedEnd, pts + duration);
                if (first) {
                    first = false;
                    encodedStart = pts;
                    require(std::abs(encodedStart) <= ticksPerSecond/8, "AUDIO_START_MISMATCH");
                    if (expected > 3*ticksPerSecond) {
                        sample.reset();
                        PROPVARIANT pos{};
                        pos.vt = VT_I8;
                        pos.hVal.QuadPart = expected - ticksPerSecond;
                        check(reader->SetCurrentPosition(GUID_NULL, pos), err);
                    }
                }
            }
            if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
        }
        require(encodedEnd > 0 && std::abs(encodedEnd - expected) <= ticksPerSecond/8 &&
                std::abs(movieTicks - encodedEnd) <= ticksPerSecond/8, "AUDIO_DURATION_MISMATCH");
    }
    string receipt() const {
        return ",\"audioMode\":" + jsonText(options.mode) +
               ",\"audioTracks\":" + to_string(tracks) +
               ",\"audioCodec\":" + (encodedEnd ? "\"AAC\"" : "null") +
               ",\"audioStartMs\":" + to_string(encodedStart/10000) +
               ",\"audioDurationMs\":" + to_string((encodedEnd - encodedStart + 5000)/10000) +
               ",\"audioFrames\":" + to_string(timeline.cursor) +
               ",\"systemPackets\":" + to_string(system.packets) +
               ",\"microphonePackets\":" + to_string(microphone.packets) +
               ",\"audioDiscontinuities\":" + to_string(system.clock.discontinuities + microphone.clock.discontinuities);
    }
};
} // namespace recorder_audio
#endif
