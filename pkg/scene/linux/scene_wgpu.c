// Draws the bookcase on the graphics card through wgpu: Vulkan on Linux, where Blood's window uses
// the same library, Metal on macOS, Vulkan or else Direct3D 12 on Windows. One thread of its own does
// all of it, so the window never waits: Blood asks for a picture, goes on, and takes it when it is ready.
//
// A picture is drawn in parts, each its own piece of work for the card, and a more urgent picture
// goes in between. That keeps the window and the animation smooth while shelves are drawn.

#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <webgpu/webgpu.h>
#include <webgpu/wgpu.h>

#ifdef _WIN32
#include <windows.h>
// Direct3D works everywhere, but Windows' own shader compiler takes many seconds for the shelves.
#define CARDS WGPUBackendType_Vulkan, WGPUBackendType_D3D12
// As much of pthread as is used here.
typedef SRWLOCK pthread_mutex_t;
typedef CONDITION_VARIABLE pthread_cond_t;
typedef HANDLE pthread_t;
#define PTHREAD_MUTEX_INITIALIZER SRWLOCK_INIT
#define PTHREAD_COND_INITIALIZER CONDITION_VARIABLE_INIT
#define pthread_mutex_lock AcquireSRWLockExclusive
#define pthread_mutex_unlock ReleaseSRWLockExclusive
#define pthread_cond_wait(c, m) SleepConditionVariableSRW(c, m, INFINITE, 0)
#define pthread_cond_signal WakeConditionVariable
static void *drawing(void *arg);
static DWORD WINAPI begin(void *arg) { drawing(arg); return 0; }
static int pthread_create(pthread_t *t, void *a, void *(*f)(void *), void *arg) { (void)a; (void)f; return (*t = CreateThread(NULL, 0, begin, arg, 0, NULL)) ? 0 : 1; }
static void pthread_join(pthread_t t, void **r) { (void)r; WaitForSingleObject(t, INFINITE); CloseHandle(t); }
static void rest(void) { Sleep(1); }
#else
#include <pthread.h>
#include <time.h>
#ifdef __APPLE__
#define CARDS WGPUBackendType_Metal
#else
#define CARDS WGPUBackendType_Vulkan
#endif
static void rest(void) { nanosleep(&(struct timespec){ 0, 1000000 }, NULL); }
#endif

static const char SHADER[] = {
#embed "scene.wgsl"
    , 0
};

enum { LAYERS = 64, LARGE = 1000, COVER_W = 320, COVER_H = 480, STAMP_W = 272, STAMP_H = 968, GROUND = 140 };
// A part of a picture: where it is (x, y, w, h), then the shader's `Scene`.
enum { SCENE_FLOATS = 352, PART_FLOATS = SCENE_FLOATS + 4, STRIDE = 1536 };

typedef struct Job {
    struct Job *next;
    uint32_t id, urgent, w, h, parts, at;
    float *scene;
    uint8_t *px;
    int state;  // 0 waiting, 1 done, -1 failed
    bool dropped;
    WGPUTexture tex;
    WGPUTextureView view;
} Job;

typedef struct Art {
    struct Art *next;
    uint32_t layer, w, h;
    uint8_t *cover, *ground, *stamp;
} Art;

static struct {
    pthread_mutex_t mu;
    pthread_cond_t cv;
    pthread_t th;
    bool started, quit;
    int state;  // 0 starting, 1 ready, -1 no use
    uint32_t last_id;
    Job *jobs;
    Art *art;
} G = { .mu = PTHREAD_MUTEX_INITIALIZER, .cv = PTHREAD_COND_INITIALIZER };

// Used by the drawing thread only.
static struct {
    WGPUInstance inst;
    WGPUAdapter adapter;
    WGPUDevice dev;
    WGPUQueue queue;
    WGPURenderPipeline pipe;
    WGPUBindGroupLayout scene_bgl, art_bgl;
    WGPUBindGroup scene_bg, art_bg;
    WGPUBuffer scene;
    WGPUTexture covers, stamps, grounds, large;
    WGPUTextureView covers_v, stamps_v, grounds_v, large_v;
    WGPUSampler smp;
    atomic_bool broken;
} D;

static WGPUStringView text(const char *s) { return (WGPUStringView){ s, strlen(s) }; }

static void on_adapter(WGPURequestAdapterStatus st, WGPUAdapter a, WGPUStringView m, void *done, void *u) {
    (void)m; (void)u;
    if (st == WGPURequestAdapterStatus_Success) D.adapter = a;
    atomic_store((atomic_bool *)done, true);
}
static void on_device(WGPURequestDeviceStatus st, WGPUDevice d, WGPUStringView m, void *done, void *u) {
    (void)u;
    if (st == WGPURequestDeviceStatus_Success) D.dev = d;
    else fprintf(stderr, "redwell: shelves: %.*s\n", (int)m.length, m.data ? m.data : "");
    atomic_store((atomic_bool *)done, true);
}
static void on_lost(WGPUDevice const *d, WGPUDeviceLostReason r, WGPUStringView m, void *u1, void *u2) {
    (void)d; (void)r; (void)m; (void)u1; (void)u2;
    atomic_store(&D.broken, true);
}
static void on_error(WGPUDevice const *d, WGPUErrorType t, WGPUStringView m, void *u1, void *u2) {
    (void)d; (void)t; (void)u1; (void)u2;
    fprintf(stderr, "redwell: shelves: %.*s\n", (int)m.length, m.data ? m.data : "");
    atomic_store(&D.broken, true);
}
static bool wait_for(atomic_bool *done) {
    for (int i = 0; i < 5000 && !atomic_load(done); i++) {
        wgpuInstanceProcessEvents(D.inst);
        if (!atomic_load(done)) rest();
    }
    return atomic_load(done);
}

static WGPUTexture texture(uint32_t w, uint32_t h, uint32_t layers, uint32_t mips, WGPUTextureFormat f) {
    WGPUTextureDescriptor t = WGPU_TEXTURE_DESCRIPTOR_INIT;
    t.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    t.size = (WGPUExtent3D){ w, h, layers };
    t.mipLevelCount = mips;
    t.format = f;
    return wgpuDeviceCreateTexture(D.dev, &t);
}
static WGPUTextureView view_of(WGPUTexture t, bool layers) {
    WGPUTextureViewDescriptor v = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    v.dimension = layers ? WGPUTextureViewDimension_2DArray : WGPUTextureViewDimension_2D;
    return wgpuTextureCreateView(t, &v);
}
static uint32_t mips_of(uint32_t w, uint32_t h) { uint32_t n = 1; while ((w > 1 || h > 1) && n < 6) { w = w > 1 ? w / 2 : 1; h = h > 1 ? h / 2 : 1; n++; } return n; }

static void put(WGPUTexture t, uint32_t x, uint32_t layer, uint32_t mip, const uint8_t *px, uint32_t w, uint32_t h, uint32_t bytes) {
    WGPUTexelCopyTextureInfo to = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    to.texture = t; to.mipLevel = mip; to.origin = (WGPUOrigin3D){ x, 0, layer };
    WGPUTexelCopyBufferLayout l = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    l.bytesPerRow = w * bytes; l.rowsPerImage = h;
    WGPUExtent3D e = { w, h, 1 };
    wgpuQueueWriteTexture(D.queue, &to, px, (size_t)w * h * bytes, &l, &e);
}
// The picture and ever smaller copies of it, for smooth reading at any size.
static void put_all(WGPUTexture t, uint32_t layer, const uint8_t *px, uint32_t w, uint32_t h, uint32_t bytes) {
    uint32_t n = mips_of(w, h);
    put(t, 0, layer, 0, px, w, h, bytes);
    uint8_t *have = malloc((size_t)w * h * bytes);
    if (!have) return;
    memcpy(have, px, (size_t)w * h * bytes);
    for (uint32_t m = 1; m < n; m++) {
        uint32_t nw = w > 1 ? w / 2 : 1, nh = h > 1 ? h / 2 : 1;
        for (uint32_t y = 0; y < nh; y++) for (uint32_t x = 0; x < nw; x++) for (uint32_t b = 0; b < bytes; b++) {
            uint32_t x1 = 2 * x + 1 < w ? 2 * x + 1 : w - 1, y1 = 2 * y + 1 < h ? 2 * y + 1 : h - 1;
            uint32_t s = have[((size_t)2 * y * w + 2 * x) * bytes + b] + have[((size_t)2 * y * w + x1) * bytes + b]
                       + have[((size_t)y1 * w + 2 * x) * bytes + b] + have[((size_t)y1 * w + x1) * bytes + b];
            have[((size_t)y * nw + x) * bytes + b] = (uint8_t)((s + 2) / 4);
        }
        w = nw; h = nh;
        put(t, 0, layer, m, have, w, h, bytes);
    }
    free(have);
}
// All covers on the shelves share one size here; the shader gives them back their own shape.
static uint8_t *resized(const uint8_t *px, uint32_t w, uint32_t h) {
    uint8_t *out = malloc((size_t)COVER_W * COVER_H * 4);
    if (!out) return NULL;
    for (uint32_t y = 0; y < COVER_H; y++) {
        float fy = ((float)y + .5f) * (float)h / COVER_H - .5f; if (fy < 0) fy = 0;
        uint32_t y0 = (uint32_t)fy, y1 = y0 + 1 < h ? y0 + 1 : h - 1; float v = fy - (float)y0; if (y0 >= h) y0 = h - 1;
        for (uint32_t x = 0; x < COVER_W; x++) {
            float fx = ((float)x + .5f) * (float)w / COVER_W - .5f; if (fx < 0) fx = 0;
            uint32_t x0 = (uint32_t)fx, x1 = x0 + 1 < w ? x0 + 1 : w - 1; float u = fx - (float)x0; if (x0 >= w) x0 = w - 1;
            for (int b = 0; b < 4; b++) {
                float p = px[((size_t)y0 * w + x0) * 4 + b] * (1 - u) + px[((size_t)y0 * w + x1) * 4 + b] * u;
                float q = px[((size_t)y1 * w + x0) * 4 + b] * (1 - u) + px[((size_t)y1 * w + x1) * 4 + b] * u;
                out[((size_t)y * COVER_W + x) * 4 + b] = (uint8_t)(p * (1 - v) + q * v + .5f);
            }
        }
    }
    return out;
}

static void bind_art(void) {
    if (D.art_bg) wgpuBindGroupRelease(D.art_bg);
    WGPUBindGroupEntry e[5];
    for (int i = 0; i < 5; i++) e[i] = (WGPUBindGroupEntry)WGPU_BIND_GROUP_ENTRY_INIT, e[i].binding = (uint32_t)i;
    e[0].textureView = D.covers_v; e[1].textureView = D.stamps_v; e[2].textureView = D.grounds_v; e[3].textureView = D.large_v; e[4].sampler = D.smp;
    WGPUBindGroupDescriptor d = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    d.layout = D.art_bgl; d.entryCount = 5; d.entries = e;
    D.art_bg = wgpuDeviceCreateBindGroup(D.dev, &d);
}

static bool start(void) {
    WGPUInstanceDescriptor id = WGPU_INSTANCE_DESCRIPTOR_INIT;
#ifdef _WIN32
    // This flag is how wgpu tells that compiler not to optimize, which takes longest and which the
    // card's driver does anyway.
    WGPUInstanceExtras quick = { .chain.sType = (WGPUSType)WGPUSType_InstanceExtras, .flags = WGPUInstanceFlag_Debug, .backends = WGPUInstanceBackend_Vulkan | WGPUInstanceBackend_DX12 };
    id.nextInChain = &quick.chain;
#endif
    // Never let go again: NVIDIA's driver breaks other windows when an instance goes away.
    D.inst = wgpuCreateInstance(&id);
    if (!D.inst) return false;
    atomic_bool done = false;
    const WGPUBackendType cards[] = { CARDS };
    for (size_t i = 0; i < sizeof cards / sizeof *cards && !D.adapter; i++) {
        WGPURequestAdapterOptions ao = WGPU_REQUEST_ADAPTER_OPTIONS_INIT;
        ao.backendType = cards[i];
        WGPURequestAdapterCallbackInfo ac = WGPU_REQUEST_ADAPTER_CALLBACK_INFO_INIT;
        ac.mode = WGPUCallbackMode_AllowSpontaneous; ac.callback = on_adapter; ac.userdata1 = &done;
        done = false;
        wgpuInstanceRequestAdapter(D.inst, &ao, ac);
        if (!wait_for(&done)) return false;
    }
    if (!D.adapter) return false;
    done = false;
    WGPUDeviceDescriptor dd = WGPU_DEVICE_DESCRIPTOR_INIT;
    dd.deviceLostCallbackInfo.mode = WGPUCallbackMode_AllowSpontaneous;
    dd.deviceLostCallbackInfo.callback = on_lost;
    dd.uncapturedErrorCallbackInfo.callback = on_error;
    WGPURequestDeviceCallbackInfo dc = WGPU_REQUEST_DEVICE_CALLBACK_INFO_INIT;
    dc.mode = WGPUCallbackMode_AllowSpontaneous; dc.callback = on_device; dc.userdata1 = &done;
    wgpuAdapterRequestDevice(D.adapter, &dd, dc);
    if (!wait_for(&done) || !D.dev) return false;
    D.queue = wgpuDeviceGetQueue(D.dev);

    WGPUShaderSourceWGSL src = WGPU_SHADER_SOURCE_WGSL_INIT;
    src.code = text(SHADER);
    WGPUShaderModuleDescriptor md = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    md.nextInChain = &src.chain;
    WGPUShaderModule mod = wgpuDeviceCreateShaderModule(D.dev, &md);

    WGPUBindGroupLayoutEntry se = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    se.visibility = WGPUShaderStage_Fragment;
    se.buffer.type = WGPUBufferBindingType_Uniform; se.buffer.hasDynamicOffset = true; se.buffer.minBindingSize = SCENE_FLOATS * 4;
    WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
    ld.entryCount = 1; ld.entries = &se;
    D.scene_bgl = wgpuDeviceCreateBindGroupLayout(D.dev, &ld);
    WGPUBindGroupLayoutEntry ae[5];
    for (int i = 0; i < 5; i++) {
        ae[i] = (WGPUBindGroupLayoutEntry)WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
        ae[i].binding = (uint32_t)i; ae[i].visibility = WGPUShaderStage_Fragment;
        if (i == 4) { ae[i].sampler.type = WGPUSamplerBindingType_Filtering; continue; }
        ae[i].texture.sampleType = WGPUTextureSampleType_Float;
        ae[i].texture.viewDimension = i < 2 ? WGPUTextureViewDimension_2DArray : WGPUTextureViewDimension_2D;
    }
    ld.entryCount = 5; ld.entries = ae;
    D.art_bgl = wgpuDeviceCreateBindGroupLayout(D.dev, &ld);
    WGPUPipelineLayoutDescriptor pl = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    WGPUBindGroupLayout both[2] = { D.scene_bgl, D.art_bgl };
    pl.bindGroupLayoutCount = 2; pl.bindGroupLayouts = both;
    WGPUPipelineLayout layout = wgpuDeviceCreatePipelineLayout(D.dev, &pl);
    WGPUColorTargetState ct = WGPU_COLOR_TARGET_STATE_INIT;
    ct.format = WGPUTextureFormat_RGBA8Unorm;
    WGPUFragmentState fs = WGPU_FRAGMENT_STATE_INIT;
    fs.module = mod; fs.entryPoint = text("picture"); fs.targetCount = 1; fs.targets = &ct;
    WGPURenderPipelineDescriptor pd = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    pd.layout = layout; pd.vertex.module = mod; pd.vertex.entryPoint = text("whole"); pd.fragment = &fs;
    pd.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    D.pipe = wgpuDeviceCreateRenderPipeline(D.dev, &pd);
    wgpuPipelineLayoutRelease(layout);
    wgpuShaderModuleRelease(mod);

    WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
    bd.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst; bd.size = STRIDE;
    D.scene = wgpuDeviceCreateBuffer(D.dev, &bd);
    WGPUBindGroupEntry be = WGPU_BIND_GROUP_ENTRY_INIT;
    be.buffer = D.scene; be.size = SCENE_FLOATS * 4;
    WGPUBindGroupDescriptor gd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    gd.layout = D.scene_bgl; gd.entryCount = 1; gd.entries = &be;
    D.scene_bg = wgpuDeviceCreateBindGroup(D.dev, &gd);

    WGPUSamplerDescriptor sd = WGPU_SAMPLER_DESCRIPTOR_INIT;
    sd.magFilter = sd.minFilter = WGPUFilterMode_Linear; sd.mipmapFilter = WGPUMipmapFilterMode_Linear;
    D.smp = wgpuDeviceCreateSampler(D.dev, &sd);
    D.covers = texture(COVER_W, COVER_H, LAYERS, mips_of(COVER_W, COVER_H), WGPUTextureFormat_RGBA8Unorm);
    D.stamps = texture(STAMP_W, STAMP_H, LAYERS, mips_of(STAMP_W, STAMP_H), WGPUTextureFormat_R8Unorm);
    D.grounds = texture(LAYERS, GROUND, 1, 1, WGPUTextureFormat_RGBA8Unorm);
    D.large = texture(4, 4, 1, 1, WGPUTextureFormat_RGBA8Unorm);
    D.covers_v = view_of(D.covers, true); D.stamps_v = view_of(D.stamps, true); D.grounds_v = view_of(D.grounds, false); D.large_v = view_of(D.large, false);
    bind_art();
    return D.pipe && D.art_bg && D.scene_bg && !atomic_load(&D.broken);
}

static void take_art(Art *a) {
    if (a->layer >= LARGE) {
        WGPUTexture t = texture(a->w, a->h, 1, mips_of(a->w, a->h), WGPUTextureFormat_RGBA8Unorm);
        if (t) {
            put_all(t, 0, a->cover, a->w, a->h, 4);
            wgpuTextureViewRelease(D.large_v); wgpuTextureRelease(D.large);
            D.large = t; D.large_v = view_of(t, false);
            bind_art();
        }
    } else {
        uint8_t *c = resized(a->cover, a->w, a->h);
        if (c) { put_all(D.covers, a->layer, c, COVER_W, COVER_H, 4); free(c); }
        put_all(D.stamps, a->layer, a->stamp, STAMP_W, STAMP_H, 1);
        put(D.grounds, a->layer, 0, 0, a->ground, 1, GROUND, 4);
    }
    free(a->cover); free(a->ground); free(a->stamp); free(a);
}

static void put_away(Job *j) {
    if (j->view) wgpuTextureViewRelease(j->view);
    if (j->tex) wgpuTextureRelease(j->tex);
    j->view = NULL; j->tex = NULL;
}

// Draws the next part and waits for the card, so there is never more than one part ahead of anything urgent.
static void draw_part(Job *j) {
    if (!j->tex) {
        WGPUTextureDescriptor t = WGPU_TEXTURE_DESCRIPTOR_INIT;
        t.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc;
        t.size = (WGPUExtent3D){ j->w, j->h, 1 };
        t.format = WGPUTextureFormat_RGBA8Unorm;
        j->tex = wgpuDeviceCreateTexture(D.dev, &t);
        j->view = wgpuTextureCreateView(j->tex, NULL);
    }
    const float *p = j->scene + (size_t)j->at * PART_FLOATS;
    wgpuQueueWriteBuffer(D.queue, D.scene, 0, p + 4, SCENE_FLOATS * 4);
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(D.dev, NULL);
    WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
    ca.view = j->view; ca.loadOp = j->at ? WGPULoadOp_Load : WGPULoadOp_Clear; ca.storeOp = WGPUStoreOp_Store;
    ca.clearValue = (WGPUColor){ 0, 0, 0, 0 };
    WGPURenderPassDescriptor rd = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
    rd.colorAttachmentCount = 1; rd.colorAttachments = &ca;
    WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &rd);
    uint32_t x = (uint32_t)p[0], y = (uint32_t)p[1], w = (uint32_t)p[2], h = (uint32_t)p[3], zero = 0;
    if (x < j->w && y < j->h && w && h) {
        if (w > j->w - x) w = j->w - x;
        if (h > j->h - y) h = j->h - y;
        wgpuRenderPassEncoderSetPipeline(rp, D.pipe);
        wgpuRenderPassEncoderSetBindGroup(rp, 0, D.scene_bg, 1, &zero);
        wgpuRenderPassEncoderSetBindGroup(rp, 1, D.art_bg, 0, NULL);
        wgpuRenderPassEncoderSetScissorRect(rp, x, y, w, h);
        wgpuRenderPassEncoderDraw(rp, 3, 1, 0, 0);
    }
    wgpuRenderPassEncoderEnd(rp);
    wgpuRenderPassEncoderRelease(rp);
    WGPUCommandBuffer cb = wgpuCommandEncoderFinish(enc, NULL);
    wgpuCommandEncoderRelease(enc);
    wgpuQueueSubmit(D.queue, 1, &cb);
    wgpuCommandBufferRelease(cb);
    wgpuDevicePoll(D.dev, true, NULL);
    j->at++;
}

static void on_map(WGPUMapAsyncStatus st, WGPUStringView m, void *ok, void *done) {
    (void)m;
    *(bool *)ok = st == WGPUMapAsyncStatus_Success;
    atomic_store((atomic_bool *)done, true);
}

static uint8_t *read_back(Job *j) {
    uint32_t row = (j->w * 4 + 255) & ~255u;
    size_t size = (size_t)row * j->h;
    WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
    bd.usage = WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead; bd.size = size;
    WGPUBuffer b = wgpuDeviceCreateBuffer(D.dev, &bd);
    if (!b) return NULL;
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(D.dev, NULL);
    WGPUTexelCopyTextureInfo from = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    from.texture = j->tex;
    WGPUTexelCopyBufferInfo to = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    to.buffer = b; to.layout.bytesPerRow = row; to.layout.rowsPerImage = j->h;
    WGPUExtent3D e = { j->w, j->h, 1 };
    wgpuCommandEncoderCopyTextureToBuffer(enc, &from, &to, &e);
    WGPUCommandBuffer cb = wgpuCommandEncoderFinish(enc, NULL);
    wgpuCommandEncoderRelease(enc);
    wgpuQueueSubmit(D.queue, 1, &cb);
    wgpuCommandBufferRelease(cb);
    bool ok = false;
    atomic_bool done = false;
    WGPUBufferMapCallbackInfo ci = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
    ci.mode = WGPUCallbackMode_AllowSpontaneous; ci.callback = on_map; ci.userdata1 = &ok; ci.userdata2 = &done;
    wgpuBufferMapAsync(b, WGPUMapMode_Read, 0, size, ci);
    for (int i = 0; i < 1000 && !atomic_load(&done); i++) wgpuDevicePoll(D.dev, true, NULL);
    uint8_t *out = NULL;
    const uint8_t *in = ok ? wgpuBufferGetConstMappedRange(b, 0, size) : NULL;
    if (in && (out = malloc((size_t)j->w * j->h * 4)))
        for (uint32_t y = 0; y < j->h; y++) memcpy(out + (size_t)y * j->w * 4, in + (size_t)y * row, (size_t)j->w * 4);
    if (ok) wgpuBufferUnmap(b);
    wgpuBufferRelease(b);
    return out;
}

static void unlink_job(Job *j) { for (Job **p = &G.jobs; *p; p = &(*p)->next) if (*p == j) { *p = j->next; return; } }
static void free_job(Job *j) { free(j->scene); free(j->px); free(j); }

static void *drawing(void *arg) {
    (void)arg;
    bool ok = start();
    if (!ok) fprintf(stderr, "redwell: the shelves cannot be drawn on this graphics card\n");
    pthread_mutex_lock(&G.mu);
    G.state = ok ? 1 : -1;
    while (!G.quit) {
        if (atomic_load(&D.broken)) G.state = -1;
        if (G.state < 0) { for (Job *j = G.jobs; j; j = j->next) j->state = -1; pthread_cond_wait(&G.cv, &G.mu); continue; }
        if (G.art) {
            Art *a = G.art;
            G.art = a->next;
            pthread_mutex_unlock(&G.mu);
            take_art(a);
            pthread_mutex_lock(&G.mu);
            continue;
        }
        Job *best = NULL;
        for (Job *j = G.jobs, *n; j; j = n) {
            n = j->next;
            if (j->dropped) { unlink_job(j); put_away(j); free_job(j); continue; }
            if (j->state == 0 && (!best || j->urgent > best->urgent)) best = j;
        }
        if (!best) { pthread_cond_wait(&G.cv, &G.mu); continue; }
        pthread_mutex_unlock(&G.mu);
        draw_part(best);
        bool last = best->at >= best->parts;
        uint8_t *px = last ? read_back(best) : NULL;
        if (last) put_away(best);
        pthread_mutex_lock(&G.mu);
        if (last) { best->px = px; best->state = px ? 1 : -1; }
    }
    pthread_mutex_unlock(&G.mu);
    return NULL;
}

// 0 while the card is being made ready, 1 when it draws, -1 when it cannot.
int32_t redwell_scene_state(void) {
    pthread_mutex_lock(&G.mu);
    if (!G.started) {
        G.started = true;
        if (pthread_create(&G.th, NULL, drawing, NULL) != 0) { G.state = -1; G.started = false; }
    }
    int32_t s = G.state;
    pthread_mutex_unlock(&G.mu);
    return s;
}

// The pictures of one book: its cover (RGBA), the colors down its spine and the lettering on it.
// Layer 1000 is one large cover, for the book in hand.
void redwell_scene_book(uint32_t layer, uint32_t w, uint32_t h, const uint8_t *cover, size_t cover_n, const uint8_t *ground, size_t ground_n, const uint8_t *stamp, size_t stamp_n) {
    bool large = layer == LARGE;
    if ((!large && layer >= LAYERS) || !w || !h || w > 4096 || h > 4096 || cover_n < (size_t)w * h * 4) return;
    if (!large && (ground_n < GROUND * 4 || stamp_n < STAMP_W * STAMP_H)) return;
    Art *a = calloc(1, sizeof *a);
    if (!a) return;
    a->layer = layer; a->w = w; a->h = h;
    a->cover = malloc((size_t)w * h * 4);
    a->ground = large ? NULL : malloc(GROUND * 4);
    a->stamp = large ? NULL : malloc(STAMP_W * STAMP_H);
    if (!a->cover || (!large && (!a->ground || !a->stamp))) { free(a->cover); free(a->ground); free(a->stamp); free(a); return; }
    memcpy(a->cover, cover, (size_t)w * h * 4);
    if (!large) { memcpy(a->ground, ground, GROUND * 4); memcpy(a->stamp, stamp, STAMP_W * STAMP_H); }
    pthread_mutex_lock(&G.mu);
    Art **p = &G.art;
    while (*p) p = &(*p)->next;
    *p = a;
    pthread_cond_signal(&G.cv);
    pthread_mutex_unlock(&G.mu);
}

// Asks for a picture; higher `urgent` goes first. Returns its number, or 0.
uint32_t redwell_scene_draw(uint32_t urgent, uint32_t w, uint32_t h, const float *parts, size_t n) {
    if (!w || !h || w > 8192 || h > 8192 || n < PART_FLOATS) return 0;
    Job *j = calloc(1, sizeof *j);
    if (!j) return 0;
    j->parts = (uint32_t)(n / PART_FLOATS);
    j->scene = malloc((size_t)j->parts * PART_FLOATS * 4);
    if (!j->scene) { free(j); return 0; }
    memcpy(j->scene, parts, (size_t)j->parts * PART_FLOATS * 4);
    j->urgent = urgent; j->w = w; j->h = h;
    pthread_mutex_lock(&G.mu);
    if (++G.last_id == 0) G.last_id = 1;
    j->id = G.last_id;
    // Behind those that are as urgent, so they are drawn in the order they were asked for.
    Job **p = &G.jobs;
    while (*p) p = &(*p)->next;
    *p = j;
    uint32_t id = j->id;
    pthread_cond_signal(&G.cv);
    pthread_mutex_unlock(&G.mu);
    return id;
}

// 1 when the picture was ready and is now in `out`, 0 when it is not yet, -1 when there is none.
int32_t redwell_scene_take(uint32_t id, uint8_t *out, size_t n) {
    int32_t r = -1;
    pthread_mutex_lock(&G.mu);
    Job *j = G.jobs;
    while (j && j->id != id) j = j->next;
    if (j) r = j->state;
    if (r == 1) {
        size_t size = (size_t)j->w * j->h * 4;
        if (n >= size) memcpy(out, j->px, size); else r = -1;
    }
    if (j && r != 0) { unlink_job(j); if (!j->tex) free_job(j); }
    pthread_mutex_unlock(&G.mu);
    return r;
}

// A picture that is no longer wanted.
void redwell_scene_drop(uint32_t id) {
    pthread_mutex_lock(&G.mu);
    for (Job *j = G.jobs; j; j = j->next) if (j->id == id) j->dropped = true;
    pthread_cond_signal(&G.cv);
    pthread_mutex_unlock(&G.mu);
}

void redwell_scene_stop(void) {
    pthread_mutex_lock(&G.mu);
    bool on = G.started;
    G.quit = true;
    pthread_cond_signal(&G.cv);
    pthread_mutex_unlock(&G.mu);
    if (on) pthread_join(G.th, NULL);
}
