// The touchscreen of a Wayland desktop. Blood's window binds the seat's keyboard and pointer only, so a
// second listener is put on the same connection here. Its events come out of the window's own loop, on
// the window's thread, and wait in a ring until the app takes them; an eventfd wakes the app.
#define _GNU_SOURCE
#include <stdint.h>
#include <string.h>
#include <unistd.h>

// In touch_x11.c, for a desktop without Wayland.
#define OURS __attribute__((visibility("hidden")))
OURS int32_t redwell_touch_x11_listen(void);
OURS uint32_t redwell_touch_x11_next(int64_t *out);

#if __has_include(<wayland-client.h>)
#include <dlfcn.h>
#include <sys/eventfd.h>
#include <wayland-client.h>

enum { DOWN = 1, MOVE = 2, UP = 3, CANCEL = 4, ROOM = 256 };
typedef struct { int64_t kind, finger, x, y, ms, pixels; } Event;   // x and y in 1/256 of a point

static struct {
    struct wl_display *shown;   // the connection the window has
    struct wl_display *heard;   // the one listened to
    struct wl_seat *seat;
    struct wl_touch *touch;
    int fd;
    Event ring[ROOM];
    uint32_t head, count;
} T = { .fd = -1 };

// These two stand before the library's own, because the window tells nobody its connection. Hidden, so
// that only this program meets them: graphics drivers open connections of their own for a moment.
OURS struct wl_display *wl_display_connect(const char *name) {
    static struct wl_display *(*real)(const char *);
    if (!real) *(void **)&real = dlsym(RTLD_NEXT, "wl_display_connect");
    struct wl_display *d = real ? real(name) : NULL;
    if (d) T.shown = d;
    return d;
}
OURS void wl_display_disconnect(struct wl_display *d) {
    static void (*real)(struct wl_display *);
    if (!real) *(void **)&real = dlsym(RTLD_NEXT, "wl_display_disconnect");
    if (d == T.shown) T.shown = NULL;
    // What was made on it goes with it.
    if (d == T.heard) { T.heard = NULL; T.seat = NULL; T.touch = NULL; }
    if (real) real(d);
}

static void put(int64_t kind, int64_t finger, int64_t x, int64_t y, int64_t ms) {
    // While the app is behind, only the newest place of a finger counts.
    if (kind == MOVE && T.count > 0) {
        Event *last = &T.ring[(T.head + T.count - 1) % ROOM];
        if (last->kind == MOVE && last->finger == finger && T.count > ROOM / 2) { last->x = x; last->y = y; last->ms = ms; return; }
    }
    // Never full of anything but fingers going down and up; the oldest goes.
    if (T.count == ROOM) { T.head = (T.head + 1) % ROOM; T.count--; }
    T.ring[(T.head + T.count++) % ROOM] = (Event){ kind, finger, x, y, ms, 0 };
    if (T.fd >= 0) (void)!write(T.fd, &(uint64_t){ 1 }, sizeof(uint64_t));
}

static void down(void *d, struct wl_touch *t, uint32_t serial, uint32_t ms, struct wl_surface *on, int32_t id, wl_fixed_t x, wl_fixed_t y) {
    (void)d; (void)t; (void)serial; (void)on;
    put(DOWN, id, x, y, ms);
}
static void up(void *d, struct wl_touch *t, uint32_t serial, uint32_t ms, int32_t id) {
    (void)d; (void)t; (void)serial;
    put(UP, id, 0, 0, ms);
}
static void motion(void *d, struct wl_touch *t, uint32_t ms, int32_t id, wl_fixed_t x, wl_fixed_t y) {
    (void)d; (void)t;
    put(MOVE, id, x, y, ms);
}
static void frame(void *d, struct wl_touch *t) { (void)d; (void)t; }
static void cancel(void *d, struct wl_touch *t) { (void)d; (void)t; put(CANCEL, 0, 0, 0, 0); }
// Asked for by none, because the seat is bound at version 5; the names are there in newer libraries.
static const struct wl_touch_listener fingers = { .down = down, .up = up, .motion = motion, .frame = frame, .cancel = cancel };

static void let_go(void) {
    if (!T.touch) return;
    if (wl_touch_get_version(T.touch) >= 3) wl_touch_release(T.touch); else wl_touch_destroy(T.touch);
    T.touch = NULL;
    // A screen that is unplugged lifts no finger.
    put(CANCEL, 0, 0, 0, 0);
}
static void can(void *d, struct wl_seat *seat, uint32_t what) {
    (void)d;
    if (!(what & WL_SEAT_CAPABILITY_TOUCH)) { let_go(); return; }
    if (T.touch) return;
    T.touch = wl_seat_get_touch(seat);
    if (T.touch) wl_touch_add_listener(T.touch, &fingers, NULL);
}
static void called(void *d, struct wl_seat *seat, const char *name) { (void)d; (void)seat; (void)name; }
static const struct wl_seat_listener abilities = { .capabilities = can, .name = called };

static void there(void *d, struct wl_registry *r, uint32_t id, const char *what, uint32_t version) {
    (void)d;
    if (T.seat || strcmp(what, wl_seat_interface.name) != 0) return;
    T.seat = wl_registry_bind(r, id, &wl_seat_interface, version < 5 ? version : 5);
    if (T.seat) wl_seat_add_listener(T.seat, &abilities, NULL);
}
static void gone(void *d, struct wl_registry *r, uint32_t id) { (void)d; (void)r; (void)id; }
static const struct wl_registry_listener things = { .global = there, .global_remove = gone };

// Listens on the window's connection, anew when the window has another. Returns what wakes the app, or -1 when there is no window or no such thing.
int32_t redwell_touch_listen(void) {
    if (!T.shown) return redwell_touch_x11_listen();
    if (T.shown == T.heard) return T.fd;
    if (T.fd < 0) T.fd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
    T.heard = T.shown;
    struct wl_registry *r = wl_display_get_registry(T.heard);
    if (r) wl_registry_add_listener(r, &things, NULL);
    return T.fd;
}

// The next thing a finger did: kind, finger, x, y, milliseconds, and whether these are pixels and not points. 0 when there is none.
uint32_t redwell_touch_next(int64_t *out, uint64_t n) {
    if (n < 6) return 0;
    if (!T.shown && T.count == 0) return redwell_touch_x11_next(out);
    if (T.count == 0) {
        uint64_t rung;
        if (T.fd >= 0) (void)!read(T.fd, &rung, sizeof rung);
        return 0;
    }
    memcpy(out, &T.ring[T.head], sizeof(Event));
    T.head = (T.head + 1) % ROOM;
    T.count--;
    return 1;
}
#else
int32_t redwell_touch_listen(void) { return redwell_touch_x11_listen(); }
uint32_t redwell_touch_next(int64_t *out, uint64_t n) { return n < 6 ? 0 : redwell_touch_x11_next(out); }
#endif
