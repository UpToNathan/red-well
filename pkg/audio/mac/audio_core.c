// Red Well audio output, macOS backend: CoreAudio's default output, which follows the user from
// the loudspeakers to headphones by itself and takes any sample rate.

#include "../queue.h"
#include <AudioToolbox/AudioToolbox.h>
#include <CoreAudio/CoreAudio.h>

static AudioUnit unit;
static _Atomic uint64_t behind;   // ns from a buffer's time to the ear, as the device says

static OSStatus fill(void *me, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *at, UInt32 bus, UInt32 n, AudioBufferList *io) {
    (void)me; (void)bus;
    float *out = io->mBuffers[0].mData;
    uint64_t due = (at->mFlags & kAudioTimeStampHostTimeValid ? AudioConvertHostTimeToNanos(at->mHostTime) : now_ns()) + behind;
    lock(&Q.mu);
    uint32_t bytes = Q.frame_bytes, got = take(out, n, due);
    unlock(&Q.mu);
    memset((uint8_t *)out + (size_t)got * bytes, 0, (size_t)(n - got) * bytes);
    if (got == 0) *flags |= kAudioUnitRenderAction_OutputIsSilence;
    return noErr;
}

static uint32_t asked(AudioObjectID who, AudioObjectPropertySelector what) {
    AudioObjectPropertyAddress a = { what, kAudioDevicePropertyScopeOutput, kAudioObjectPropertyElementMain };
    UInt32 v = 0, size = sizeof v;
    return AudioObjectGetPropertyData(who, &a, 0, NULL, &size, &v) == noErr ? v : 0;
}

// Wireless headphones are heard much later than loudspeakers.
static void measure(void) {
    AudioDeviceID dev = 0;
    UInt32 size = sizeof dev;
    if (AudioUnitGetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &dev, &size) != noErr || !dev) return;
    AudioObjectPropertyAddress ra = { kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    Float64 rate = 0;
    size = sizeof rate;
    if (AudioObjectGetPropertyData(dev, &ra, 0, NULL, &size, &rate) != noErr || rate < 1) return;
    uint32_t frames = asked(dev, kAudioDevicePropertyLatency);
    AudioObjectPropertyAddress sa = { kAudioDevicePropertyStreams, kAudioDevicePropertyScopeOutput, kAudioObjectPropertyElementMain };
    AudioStreamID streams[16];
    size = sizeof streams;
    if (AudioObjectGetPropertyData(dev, &sa, 0, NULL, &size, streams) == noErr && size >= sizeof streams[0]) frames += asked(streams[0], kAudioStreamPropertyLatency);
    behind = (uint64_t)((double)frames / rate * 1e9);
}

static void moved(void *me, AudioUnit u, AudioUnitPropertyID id, AudioUnitScope scope, AudioUnitElement el) {
    (void)me; (void)u; (void)id; (void)scope; (void)el;
    measure();
}

void redwell_audio_close(void) {
    if (!unit) return;
    AudioOutputUnitStop(unit);
    AudioUnitUninitialize(unit);
    AudioComponentInstanceDispose(unit);
    unit = NULL;
    queue_close();
}

// Returns 0, or a negative number when there is nothing to play on.
int32_t redwell_audio_open(uint32_t rate, uint32_t channels, uint32_t latency_ms) {
    (void)latency_ms;   // CoreAudio's own is far shorter than anyone asks for
    redwell_audio_close();
    if (rate == 0 || channels == 0 || channels > 8) return -2;
    AudioComponentDescription want = { .componentType = kAudioUnitType_Output, .componentSubType = kAudioUnitSubType_DefaultOutput, .componentManufacturer = kAudioUnitManufacturer_Apple };
    AudioComponent c = AudioComponentFindNext(NULL, &want);
    if (!c || AudioComponentInstanceNew(c, &unit) != noErr) { unit = NULL; return -3; }
    AudioStreamBasicDescription f = {
        .mSampleRate = rate, .mFormatID = kAudioFormatLinearPCM, .mFormatFlags = kAudioFormatFlagsNativeFloatPacked,
        .mBytesPerPacket = channels * 4, .mFramesPerPacket = 1, .mBytesPerFrame = channels * 4, .mChannelsPerFrame = channels, .mBitsPerChannel = 32,
    };
    AURenderCallbackStruct cb = { fill, NULL };
    if (!queue_open(rate, channels)) { AudioComponentInstanceDispose(unit); unit = NULL; return -4; }
    if (AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &f, sizeof f) != noErr
        || AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &cb, sizeof cb) != noErr
        || AudioUnitInitialize(unit) != noErr) { redwell_audio_close(); return -5; }
    AudioUnitAddPropertyListener(unit, kAudioOutputUnitProperty_CurrentDevice, moved, NULL);
    measure();
    if (AudioOutputUnitStart(unit) != noErr) { redwell_audio_close(); return -6; }
    return 0;
}

void redwell_audio_set_paused(uint32_t paused) {
    if (!unit) return;
    lock(&Q.mu);
    bool same = Q.paused == (paused != 0);
    Q.paused = paused != 0;
    ring(&Q.space);
    unlock(&Q.mu);
    if (same) return;
    // Stopped, the sound hardware can sleep.
    if (paused) AudioOutputUnitStop(unit); else AudioOutputUnitStart(unit);
}
