// Red Well audio output, Windows backend: WASAPI in shared mode. Windows converts to whatever the
// device wants. One thread feeds it, and moves over when the user picks another device.

#define INITGUID
#include "../queue.h"
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <mmreg.h>
#include <ksmedia.h>

#define LET_GO(p) do { if (p) { IUnknown_Release((IUnknown *)(p)); (p) = NULL; } } while (0)

static HANDLE thread, tick;
static int opened;   // 0 not yet, 1 playing, -1 there is no device
static bool quit;
static uint32_t wanted_ms;

typedef struct {
    IMMDevice *dev;
    IAudioClient *client;
    IAudioRenderClient *out;
    LPWSTR id;
    UINT32 size;
    uint64_t behind;    // ns from the buffer's end to the ear
    bool running;
} Line;

static void hang_up(Line *l) {
    if (l->client && l->running) IAudioClient_Stop(l->client);
    LET_GO(l->out); LET_GO(l->client); LET_GO(l->dev);
    if (l->id) CoTaskMemFree(l->id);
    *l = (Line){ 0 };
}

static bool dial(IMMDeviceEnumerator *all, Line *l) {
    WAVEFORMATEXTENSIBLE f = { 0 };
    f.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
    f.Format.nChannels = (WORD)Q.ch;
    f.Format.nSamplesPerSec = Q.rate;
    f.Format.wBitsPerSample = 32;
    f.Format.nBlockAlign = (WORD)Q.frame_bytes;
    f.Format.nAvgBytesPerSec = Q.rate * Q.frame_bytes;
    f.Format.cbSize = sizeof f - sizeof f.Format;
    f.Samples.wValidBitsPerSample = 32;
    f.dwChannelMask = Q.ch == 1 ? KSAUDIO_SPEAKER_MONO : Q.ch == 2 ? KSAUDIO_SPEAKER_STEREO : 0;
    f.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    REFERENCE_TIME late = 0;
    if (FAILED(IMMDeviceEnumerator_GetDefaultAudioEndpoint(all, eRender, eConsole, &l->dev))
        || FAILED(IMMDevice_GetId(l->dev, &l->id))
        || FAILED(IMMDevice_Activate(l->dev, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)&l->client))
        || FAILED(IAudioClient_Initialize(l->client, AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            (REFERENCE_TIME)wanted_ms * 10000, 0, &f.Format, NULL))
        || FAILED(IAudioClient_SetEventHandle(l->client, tick))
        || FAILED(IAudioClient_GetBufferSize(l->client, &l->size))
        || FAILED(IAudioClient_GetService(l->client, &IID_IAudioRenderClient, (void **)&l->out))) { hang_up(l); return false; }
    if (SUCCEEDED(IAudioClient_GetStreamLatency(l->client, &late))) l->behind = (uint64_t)late * 100u;
    return true;
}

// Whether the user has chosen another device since.
static bool elsewhere(IMMDeviceEnumerator *all, Line *l) {
    IMMDevice *dev = NULL;
    LPWSTR id = NULL;
    bool other = false;
    if (SUCCEEDED(IMMDeviceEnumerator_GetDefaultAudioEndpoint(all, eRender, eConsole, &dev)) && SUCCEEDED(IMMDevice_GetId(dev, &id))) other = wcscmp(id, l->id) != 0;
    if (id) CoTaskMemFree(id);
    LET_GO(dev);
    return other;
}

// Hands over what fits. False when the device is gone.
static bool feed(Line *l) {
    UINT32 full = 0;
    if (FAILED(IAudioClient_GetCurrentPadding(l->client, &full))) return false;
    lock(&Q.mu);
    uint32_t n = Q.paused ? 0 : (uint32_t)(Q.count / Q.frame_bytes);
    if (n == 0 && full == 0) {
        // Everything was heard: let the device rest until there is more.
        unlock(&Q.mu);
        if (l->running) { IAudioClient_Stop(l->client); l->running = false; }
        lock(&Q.mu);
        while (!quit && (Q.paused || Q.count == 0)) wait_on(&Q.more, &Q.mu);
        unlock(&Q.mu);
        SetEvent(tick);
        return true;
    }
    unlock(&Q.mu);
    if (n > l->size - full) n = l->size - full;
    if (n > 0) {
        BYTE *to = NULL;
        if (FAILED(IAudioRenderClient_GetBuffer(l->out, n, &to))) return false;
        lock(&Q.mu);
        uint32_t got = take((float *)to, n, now_ns() + (uint64_t)full * 1000000000u / Q.rate + l->behind);
        unlock(&Q.mu);
        if (FAILED(IAudioRenderClient_ReleaseBuffer(l->out, got, 0))) return false;
    }
    if (!l->running) {
        if (FAILED(IAudioClient_Start(l->client))) return false;
        l->running = true;
    }
    return true;
}

static DWORD WINAPI feeding(void *arg) {
    (void)arg;
    IMMDeviceEnumerator *all = NULL;
    Line l = { 0 };
    bool com = SUCCEEDED(CoInitializeEx(NULL, COINIT_MULTITHREADED));
    bool ok = SUCCEEDED(CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&all)) && dial(all, &l);
    lock(&Q.mu);
    opened = ok ? 1 : -1;
    ring(&Q.space);
    unlock(&Q.mu);
    uint64_t looked = now_ns();
    SetEvent(tick);
    while (ok) {
        WaitForSingleObject(tick, 200);
        lock(&Q.mu);
        bool end = quit;
        unlock(&Q.mu);
        if (end) break;
        if (l.client && now_ns() - looked > 1000000000u) { looked = now_ns(); if (elsewhere(all, &l)) hang_up(&l); }
        if (l.client && !feed(&l)) hang_up(&l);
        // Unplugged: wait for another one, with the sound that is left.
        if (!l.client && !dial(all, &l)) Sleep(300);
    }
    hang_up(&l);
    LET_GO(all);
    if (com) CoUninitialize();
    return 0;
}

void redwell_audio_close(void) {
    if (!thread) return;
    lock(&Q.mu);
    quit = true;
    ring(&Q.more);
    unlock(&Q.mu);
    SetEvent(tick);
    WaitForSingleObject(thread, INFINITE);
    CloseHandle(thread); CloseHandle(tick);
    thread = tick = NULL;
    queue_close();
}

// Returns 0, or a negative number when there is nothing to play on.
int32_t redwell_audio_open(uint32_t rate, uint32_t channels, uint32_t latency_ms) {
    redwell_audio_close();
    if (rate == 0 || channels == 0 || channels > 8) return -2;
    if (!queue_open(rate, channels)) return -4;
    quit = false; opened = 0;
    wanted_ms = latency_ms ? latency_ms : 100;
    tick = CreateEventW(NULL, FALSE, FALSE, NULL);
    thread = tick ? CreateThread(NULL, 0, feeding, NULL, 0, NULL) : NULL;
    if (!thread) { if (tick) CloseHandle(tick); tick = NULL; queue_close(); return -5; }
    lock(&Q.mu);
    while (opened == 0) wait_on(&Q.space, &Q.mu);
    bool ok = opened > 0;
    unlock(&Q.mu);
    if (!ok) { redwell_audio_close(); return -3; }
    return 0;
}

void redwell_audio_set_paused(uint32_t paused) {
    lock(&Q.mu);
    Q.paused = paused != 0;
    ring(&Q.more); ring(&Q.space);
    unlock(&Q.mu);
}
