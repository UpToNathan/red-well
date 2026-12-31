// The touchscreen of an X11 desktop. A finger is only a mouse there until somebody asks for touches, and
// Blood's window does not. This asks for them on that window over a connection of its own, whose socket
// wakes the app; the server then sends the window no mouse for a finger any more.
#define _GNU_SOURCE
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define OURS __attribute__((visibility("hidden")))

#if __has_include(<xcb/xcb.h>)
#include <dlfcn.h>
#include <xcb/xcb.h>
#include <xcb/xcbext.h>

enum { DOWN = 1, MOVE = 2, UP = 3 };
// The X Input extension, version 2.2, by its numbers, so that no library more is needed.
enum { SELECT = 46, VERSION = 47, MASTERS = 1, BEGIN = 18, UPDATE = 19, END = 20 };

static xcb_extension_t input = { "XInputExtension", 0 };
static struct {
    xcb_window_t shown, heard;   // the window there is, and the one listened to
    xcb_connection_t *c;
    uint8_t opcode;
} X;

// Stands before the library's own, because the window tells nobody its number.
OURS xcb_void_cookie_t xcb_map_window(xcb_connection_t *c, xcb_window_t w) {
    static xcb_void_cookie_t (*real)(xcb_connection_t *, xcb_window_t);
    if (!real) *(void **)&real = dlsym(RTLD_NEXT, "xcb_map_window");
    X.shown = w;
    return real ? real(c, w) : (xcb_void_cookie_t){ 0 };
}

static unsigned ask(uint8_t minor, void *body, size_t n, int flags, bool answers) {
    struct iovec v[4] = { { 0 }, { 0 }, { .iov_base = body, .iov_len = n }, { .iov_base = NULL, .iov_len = -n & 3 } };
    const xcb_protocol_request_t r = { .count = 2, .ext = &input, .opcode = minor, .isvoid = !answers };
    return xcb_send_request(X.c, flags, v + 2, &r);
}

static bool open_input(void) {
    X.c = xcb_connect(NULL, NULL);
    if (xcb_connection_has_error(X.c)) return false;
    const xcb_query_extension_reply_t *there = xcb_get_extension_data(X.c, &input);
    if (!there || !there->present) return false;
    X.opcode = there->major_opcode;
    // Each request starts with four bytes that xcb fills in.
    struct { uint32_t head; uint16_t major, minor; } want = { 0, 2, 2 };
    xcb_generic_error_t *e = NULL;
    uint8_t *got = xcb_wait_for_reply(X.c, ask(VERSION, &want, sizeof want, XCB_REQUEST_CHECKED, true), &e);
    free(e);
    uint16_t have[2] = { 0, 0 };
    if (got) memcpy(have, got + 8, sizeof have);
    free(got);
    return have[0] > 2 || (have[0] == 2 && have[1] >= 2);
}

static void give_up(void) {
    if (X.c) xcb_disconnect(X.c);
    X.c = NULL;
}

// What wakes the app, or -1 when this is not an X11 window or its server knows no fingers.
OURS int32_t redwell_touch_x11_listen(void) {
    if (!X.shown) return -1;
    if (X.shown != X.heard) {
        X.heard = X.shown;
        if (!X.c && !open_input()) { give_up(); return -1; }
        struct { uint32_t head, window; uint16_t masks, pad, device, words; uint32_t mask; } want =
            { 0, X.shown, 1, 0, MASTERS, 1, 1u << BEGIN | 1u << UPDATE | 1u << END };
        ask(SELECT, &want, sizeof want, 0, false);
        xcb_flush(X.c);
    }
    return X.c ? xcb_get_file_descriptor(X.c) : -1;
}

// The next thing a finger did, in 1/256 of a pixel. 0 when there is none.
OURS uint32_t redwell_touch_x11_next(int64_t *out) {
    for (xcb_generic_event_t *e; X.c;) {
        e = xcb_poll_for_event(X.c);
        if (!e) {
            if (xcb_connection_has_error(X.c)) give_up();
            return 0;
        }
        const uint8_t *b = (const uint8_t *)e;
        uint32_t length, ms, finger, window;
        int32_t x, y;
        uint16_t what;
        memcpy(&length, b + 4, 4);
        memcpy(&what, b + 8, 2);
        bool ours = (b[0] & 0x7f) == XCB_GE_GENERIC && b[1] == X.opcode && what >= BEGIN && what <= END && length >= 4;
        if (ours) {
            memcpy(&ms, b + 12, 4);
            memcpy(&finger, b + 16, 4);
            memcpy(&window, b + 24, 4);
            // xcb puts four bytes of its own after the first 32.
            memcpy(&x, b + 44, 4);
            memcpy(&y, b + 48, 4);
        }
        free(e);
        if (!ours || window != X.shown) continue;
        out[0] = what == BEGIN ? DOWN : what == UPDATE ? MOVE : UP;
        out[1] = finger;
        out[2] = x >> 8;
        out[3] = y >> 8;
        out[4] = ms;
        out[5] = 1;
        return 1;
    }
    return 0;
}
#else
OURS int32_t redwell_touch_x11_listen(void) { return -1; }
OURS uint32_t redwell_touch_x11_next(int64_t *out) { (void)out; return 0; }
#endif
