// Red Well audio output, Linux backend (PulseAudio "simple" API).
// Works on PulseAudio and on PipeWire via pipewire-pulse.
//
// Model: one output stream per process. Blood pushes interleaved float32 PCM into a ring
// buffer; a writer thread owned by this file feeds the server. Blood is never called back,
// so only `allow_ffi` is needed (no callback grant).
//
// Clock: redwell_audio_frames_played() = frames handed to the server minus the server's
// reported latency, refreshed after every ~20 ms chunk.
//
// Nothing outside this directory depends on Pulse; macOS and Windows have `../mac` and `../win`.

#include <pulse/error.h>
#include <pulse/simple.h>

#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define CHUNK_MS 20

static struct {
    bool open;
    pa_simple *s;
    pthread_t th;
    pthread_mutex_t mu;
    pthread_cond_t cv;      // wakes the writer (data / pause / flush / quit)
    pthread_cond_t space;   // wakes Blood-side callers (space / flush done / drained)
    uint8_t *ring;
    size_t cap, rd, count;  // ring capacity, read index, bytes queued
    uint32_t rate, ch;
    size_t frame_bytes;
    bool paused, quit, flush_req, drained;
    uint64_t written;       // frames handed to the server
    uint64_t played;        // frames estimated as audibly played
} G;

// Loudness wanted, 0 to 1. Outside G because it outlives a stream.
static _Atomic float want_gain = 1.0f;

// Scales `n` frames, sliding from the last gain to the wanted one so changes make no clicks.
static float apply_gain(float *x, size_t n, uint32_t ch, float from) {
    float to = want_gain;
    if (from == 1.0f && to == 1.0f) return to;
    for (size_t i = 0; i < n; i++) {
        float g = from + (to - from) * (float)(i + 1) / (float)n;
        for (uint32_t c = 0; c < ch; c++) x[i * ch + c] *= g;
    }
    return to;
}

static void update_played(void) {
    // Called from the writer thread only (pa_simple is not thread-safe).
    int err = 0;
    pa_usec_t lat = pa_simple_get_latency(G.s, &err);
    if (err != 0) lat = 0;
    uint64_t lat_frames = (uint64_t)lat * G.rate / 1000000ull;
    pthread_mutex_lock(&G.mu);
    // Never back: the page follows this clock, and one wrong answer would take the reader with it.
    uint64_t heard = G.written > lat_frames ? G.written - lat_frames : 0;
    if (heard > G.played) G.played = heard;
    pthread_mutex_unlock(&G.mu);
}

static void *writer(void *arg) {
    (void)arg;
    size_t chunk = (size_t)G.rate * CHUNK_MS / 1000 * G.frame_bytes;
    uint8_t *buf = malloc(chunk);
    if (!buf) return NULL;
    float gain = want_gain;
    for (;;) {
        pthread_mutex_lock(&G.mu);
        while (!G.quit && !G.flush_req && (G.paused ? G.drained : G.count == 0))
            pthread_cond_wait(&G.cv, &G.mu);
        if (G.quit) { pthread_mutex_unlock(&G.mu); break; }

        if (G.flush_req) {
            // Discard everything not yet audible; position stays exact.
            pthread_mutex_unlock(&G.mu);
            update_played();
            int err = 0;
            pa_simple_flush(G.s, &err);
            pthread_mutex_lock(&G.mu);
            G.written = G.played;
            G.count = 0; G.rd = 0;
            G.flush_req = false;
            G.drained = false;
            pthread_cond_broadcast(&G.space);
            pthread_mutex_unlock(&G.mu);
            continue;
        }
        if (G.paused) {
            // Let what the server already holds play out so the clock is exact while paused.
            pthread_mutex_unlock(&G.mu);
            int err = 0;
            pa_simple_drain(G.s, &err);
            pthread_mutex_lock(&G.mu);
            G.played = G.written;
            G.drained = true;
            pthread_cond_broadcast(&G.space);
            pthread_mutex_unlock(&G.mu);
            continue;
        }

        size_t n = G.count < chunk ? G.count : chunk;
        n -= n % G.frame_bytes;
        if (n == 0) { pthread_mutex_unlock(&G.mu); continue; }
        size_t first = G.cap - G.rd < n ? G.cap - G.rd : n;
        memcpy(buf, G.ring + G.rd, first);
        memcpy(buf + first, G.ring, n - first);
        G.rd = (G.rd + n) % G.cap;
        G.count -= n;
        pthread_cond_broadcast(&G.space);
        pthread_mutex_unlock(&G.mu);

        gain = apply_gain((float *)buf, n / G.frame_bytes, G.ch, gain);
        int err = 0;
        if (pa_simple_write(G.s, buf, n, &err) < 0) {
            pthread_mutex_lock(&G.mu);
            G.quit = true;                      // server went away; unblock everyone
            pthread_cond_broadcast(&G.space);
            pthread_mutex_unlock(&G.mu);
            break;
        }
        pthread_mutex_lock(&G.mu);
        G.written += n / G.frame_bytes;
        G.drained = false;
        pthread_mutex_unlock(&G.mu);
        update_played();
    }
    free(buf);
    return NULL;
}

// Returns 0 on success, a negative PulseAudio error code otherwise.
void redwell_audio_close(void);

int32_t redwell_audio_open(uint32_t rate, uint32_t channels, uint32_t latency_ms) {
    if (G.open) redwell_audio_close();   // another book: reopen in its format
    if (rate == 0 || channels == 0 || channels > 8) return -2;
    memset(&G, 0, sizeof G);
    pthread_mutex_init(&G.mu, NULL);
    pthread_cond_init(&G.cv, NULL);
    pthread_cond_init(&G.space, NULL);

    pa_sample_spec ss = { .format = PA_SAMPLE_FLOAT32LE, .rate = rate, .channels = (uint8_t)channels };
    pa_buffer_attr ba = {
        .maxlength = (uint32_t)-1,
        .tlength = (uint32_t)((uint64_t)rate * channels * 4 * (latency_ms ? latency_ms : 100) / 1000),
        .prebuf = (uint32_t)-1,
        .minreq = (uint32_t)-1,
        .fragsize = (uint32_t)-1,
    };
    int err = 0;
    G.s = pa_simple_new(NULL, "Red Well", PA_STREAM_PLAYBACK, NULL, "audiobook", &ss, NULL, &ba, &err);
    if (!G.s) return err > 0 ? -err : -3;

    G.rate = rate; G.ch = channels; G.frame_bytes = (size_t)channels * 4;
    G.cap = (size_t)rate * G.frame_bytes * 6;   // six seconds of audio
    G.ring = malloc(G.cap);
    if (!G.ring) { pa_simple_free(G.s); return -4; }
    G.drained = true;
    if (pthread_create(&G.th, NULL, writer, NULL) != 0) { free(G.ring); pa_simple_free(G.s); return -5; }
    G.open = true;
    return 0;
}

// Blocks until all of `bytes` fit (back-pressure). Returns bytes accepted, which is less
// than requested only if the stream was closed or the server went away.
uint64_t redwell_audio_write(const uint8_t *bytes, size_t len) {
    if (!G.open) return 0;
    len -= len % G.frame_bytes;
    size_t done = 0;
    pthread_mutex_lock(&G.mu);
    while (done < len) {
        while (!G.quit && G.count == G.cap) pthread_cond_wait(&G.space, &G.mu);
        if (G.quit) break;
        size_t room = G.cap - G.count;
        size_t n = len - done < room ? len - done : room;
        size_t wr = (G.rd + G.count) % G.cap;
        size_t first = G.cap - wr < n ? G.cap - wr : n;
        memcpy(G.ring + wr, bytes + done, first);
        memcpy(G.ring, bytes + done + first, n - first);
        G.count += n;
        done += n;
        G.drained = false;
        pthread_cond_signal(&G.cv);
    }
    pthread_mutex_unlock(&G.mu);
    return done;
}

void redwell_audio_set_paused(uint32_t paused) {
    if (!G.open) return;
    pthread_mutex_lock(&G.mu);
    G.paused = paused != 0;
    pthread_cond_broadcast(&G.cv);
    pthread_mutex_unlock(&G.mu);
}

void redwell_audio_set_volume(uint32_t percent) {
    // Squared, so equal steps sound about equal.
    float v = (float)(percent > 100 ? 100 : percent) / 100.0f;
    want_gain = v * v;
}

// Drops everything queued but not yet audible (use on seek). Synchronous.
void redwell_audio_flush(void) {
    if (!G.open) return;
    pthread_mutex_lock(&G.mu);
    G.flush_req = true;
    pthread_cond_broadcast(&G.cv);
    while (!G.quit && G.flush_req) pthread_cond_wait(&G.space, &G.mu);
    pthread_mutex_unlock(&G.mu);
}

// Blocks until everything written so far has been played.
void redwell_audio_drain(void) {
    if (!G.open) return;
    pthread_mutex_lock(&G.mu);
    while (!G.quit && G.count > 0) pthread_cond_wait(&G.space, &G.mu);
    pthread_mutex_unlock(&G.mu);
    if (G.quit) return;
    // Ring is empty; ask the writer to play out the server-side buffer.
    pthread_mutex_lock(&G.mu);
    bool was_paused = G.paused;
    G.paused = true; G.drained = false;
    pthread_cond_broadcast(&G.cv);
    while (!G.quit && !G.drained) pthread_cond_wait(&G.space, &G.mu);
    G.paused = was_paused;
    pthread_cond_broadcast(&G.cv);
    pthread_mutex_unlock(&G.mu);
}

// Frames audibly played since open (or since the last flush rewound the unplayed part).
uint64_t redwell_audio_frames_played(void) {
    if (!G.open) return 0;
    pthread_mutex_lock(&G.mu);
    uint64_t p = G.played;
    pthread_mutex_unlock(&G.mu);
    return p;
}

// Bytes queued in the ring (not yet handed to the server); lets the caller pump without blocking.
uint64_t redwell_audio_queued_bytes(void) {
    if (!G.open) return 0;
    pthread_mutex_lock(&G.mu);
    uint64_t n = G.count;
    pthread_mutex_unlock(&G.mu);
    return n;
}

void redwell_audio_close(void) {
    if (!G.open) return;
    pthread_mutex_lock(&G.mu);
    G.quit = true;
    pthread_cond_broadcast(&G.cv);
    pthread_cond_broadcast(&G.space);
    pthread_mutex_unlock(&G.mu);
    pthread_join(G.th, NULL);
    pa_simple_free(G.s);
    free(G.ring);
    G.open = false;
}
