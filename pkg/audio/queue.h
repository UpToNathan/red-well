// What the macOS and Windows backends share: the sound waiting to be played, its loudness, and the
// clock. Blood fills the queue; the backend's own thread empties it with `take`.
//
// Clock: `take` is told when the first of its frames will be heard. From there time runs by
// itself, up to the last frame handed over.

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <windows.h>
typedef SRWLOCK Lock;
typedef CONDITION_VARIABLE Bell;
#define LOCK_NEW SRWLOCK_INIT
#define BELL_NEW CONDITION_VARIABLE_INIT
static void lock(Lock *l) { AcquireSRWLockExclusive(l); }
static void unlock(Lock *l) { ReleaseSRWLockExclusive(l); }
static void wait_on(Bell *b, Lock *l) { SleepConditionVariableSRW(b, l, INFINITE, 0); }
static void ring(Bell *b) { WakeAllConditionVariable(b); }
static void nap_ns(uint64_t ns) { Sleep((DWORD)(ns / 1000000u) + 1u); }
static uint64_t now_ns(void) {
    LARGE_INTEGER t, f;
    QueryPerformanceCounter(&t);
    QueryPerformanceFrequency(&f);
    uint64_t whole = (uint64_t)t.QuadPart / (uint64_t)f.QuadPart, rest = (uint64_t)t.QuadPart % (uint64_t)f.QuadPart;
    return whole * 1000000000u + rest * 1000000000u / (uint64_t)f.QuadPart;
}
#else
#include <pthread.h>
#include <time.h>
typedef pthread_mutex_t Lock;
typedef pthread_cond_t Bell;
#define LOCK_NEW PTHREAD_MUTEX_INITIALIZER
#define BELL_NEW PTHREAD_COND_INITIALIZER
static void lock(Lock *l) { pthread_mutex_lock(l); }
static void unlock(Lock *l) { pthread_mutex_unlock(l); }
static void wait_on(Bell *b, Lock *l) { pthread_cond_wait(b, l); }
static void ring(Bell *b) { pthread_cond_broadcast(b); }
static void nap_ns(uint64_t ns) { nanosleep(&(struct timespec){ (time_t)(ns / 1000000000u), (long)(ns % 1000000000u) }, NULL); }
// Counts like the times CoreAudio gives.
static uint64_t now_ns(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW); }
#endif

static struct {
    Lock mu;
    Bell more, space;       // for the backend's thread; for Blood
    bool open, paused, gone;
    uint8_t *data;
    size_t cap, rd, count;  // in bytes
    uint32_t rate, ch, frame_bytes;
    uint64_t given;         // frames handed to the system
    uint64_t from, due;     // frame `from` is heard at `due` (ns)
    uint64_t told;          // the clock never runs backwards
    float gain;
} Q = { .mu = LOCK_NEW, .more = BELL_NEW, .space = BELL_NEW };

// Loudness wanted, 0 to 1. Outside Q because it outlives a stream.
static _Atomic float want_gain = 1.0f;

static bool queue_open(uint32_t rate, uint32_t ch) {
    uint8_t *data = malloc((size_t)rate * ch * 4 * 6);   // six seconds of audio
    if (!data) return false;
    lock(&Q.mu);
    free(Q.data);
    Q.data = data; Q.cap = (size_t)rate * ch * 4 * 6;
    Q.rate = rate; Q.ch = ch; Q.frame_bytes = ch * 4;
    Q.rd = Q.count = 0;
    Q.given = Q.from = Q.due = Q.told = 0;
    Q.paused = Q.gone = false;
    Q.gain = want_gain;
    Q.open = true;
    unlock(&Q.mu);
    return true;
}

static void queue_close(void) {
    lock(&Q.mu);
    Q.open = false; Q.gone = true;
    ring(&Q.more); ring(&Q.space);
    free(Q.data);
    Q.data = NULL; Q.count = 0;
    unlock(&Q.mu);
}

// Moves up to `n` frames into `out` and returns how many there were. `due` is when the first of them
// will be heard. Call with the lock held.
static uint32_t take(float *out, uint32_t n, uint64_t due) {
    size_t bytes = (size_t)n * Q.frame_bytes;
    if (Q.paused || !Q.open) return 0;
    if (bytes > Q.count) bytes = Q.count;
    n = (uint32_t)(bytes / Q.frame_bytes);
    if (n == 0) return 0;
    size_t first = Q.cap - Q.rd < bytes ? Q.cap - Q.rd : bytes;
    memcpy(out, Q.data + Q.rd, first);
    memcpy((uint8_t *)out + first, Q.data, bytes - first);
    Q.rd = (Q.rd + bytes) % Q.cap;
    Q.count -= bytes;
    // Slides from the last loudness to the wanted one, so changes make no clicks.
    float to = want_gain, was = Q.gain;
    if (was != 1.0f || to != 1.0f)
        for (uint32_t i = 0; i < n; i++) {
            float g = was + (to - was) * (float)(i + 1) / (float)n;
            for (uint32_t c = 0; c < Q.ch; c++) out[i * Q.ch + c] *= g;
        }
    Q.gain = to;
    Q.from = Q.given; Q.due = due;
    Q.given += n;
    ring(&Q.space);
    return n;
}

// Frames heard by now. Call with the lock held.
static uint64_t heard(void) {
    uint64_t t = now_ns(), at;
    if (t >= Q.due) {
        uint64_t gone = (t - Q.due) / 1000u * Q.rate / 1000000u;
        at = Q.given - Q.from < gone ? Q.given : Q.from + gone;
    } else {
        uint64_t left = (Q.due - t) / 1000u * Q.rate / 1000000u;
        at = Q.from > left ? Q.from - left : 0;
    }
    if (at > Q.told) Q.told = at;
    return Q.told;
}

// Blocks until all of `bytes` fit. Returns the bytes accepted, fewer only if the stream was closed.
uint64_t redwell_audio_write(const uint8_t *bytes, size_t len) {
    size_t done = 0;
    lock(&Q.mu);
    if (Q.open) len -= len % Q.frame_bytes;
    while (Q.open && !Q.gone && done < len) {
        if (Q.count == Q.cap) { wait_on(&Q.space, &Q.mu); continue; }
        size_t room = Q.cap - Q.count, n = len - done < room ? len - done : room;
        size_t wr = (Q.rd + Q.count) % Q.cap, first = Q.cap - wr < n ? Q.cap - wr : n;
        memcpy(Q.data + wr, bytes + done, first);
        memcpy(Q.data, bytes + done + first, n - first);
        Q.count += n;
        done += n;
        ring(&Q.more);
    }
    unlock(&Q.mu);
    return done;
}

void redwell_audio_set_volume(uint32_t percent) {
    // Squared, so equal steps sound about equal.
    float v = (float)(percent > 100 ? 100 : percent) / 100.0f;
    want_gain = v * v;
}

// Drops everything not yet audible (use on seek).
void redwell_audio_flush(void) {
    lock(&Q.mu);
    Q.given = Q.from = heard();
    Q.due = now_ns();
    Q.count = 0; Q.rd = 0;
    ring(&Q.space);
    unlock(&Q.mu);
}

// Blocks until everything written so far has been played.
void redwell_audio_drain(void) {
    lock(&Q.mu);
    while (Q.open && !Q.gone && !Q.paused && Q.count > 0) wait_on(&Q.space, &Q.mu);
    while (Q.open && !Q.gone && heard() < Q.given) { unlock(&Q.mu); nap_ns(5000000u); lock(&Q.mu); }
    unlock(&Q.mu);
}

uint64_t redwell_audio_frames_played(void) {
    lock(&Q.mu);
    uint64_t n = Q.open ? heard() : 0;
    unlock(&Q.mu);
    return n;
}

uint64_t redwell_audio_queued_bytes(void) {
    lock(&Q.mu);
    uint64_t n = Q.open ? Q.count : 0;
    unlock(&Q.mu);
    return n;
}
