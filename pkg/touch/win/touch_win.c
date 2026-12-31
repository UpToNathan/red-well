// The touchscreen of Windows, which makes a slow mouse of a finger unless the window answers for it.
// Blood's window does not, so this answers first. Pens stay what Windows makes of them. All of it is on
// the window's own thread, whose loop wakes the app by itself.
#include <windows.h>
#include <windowsx.h>
#include <stdint.h>
#include <string.h>

enum { DOWN = 1, MOVE = 2, UP = 3, CANCEL = 4, ROOM = 256 };
typedef struct { int64_t kind, finger, x, y, ms, pixels; } Event;   // x and y in 1/256 of a pixel

static struct {
    HWND window;
    WNDPROC before;
    Event ring[ROOM];
    uint32_t head, count;
} T;

static void put(int64_t kind, int64_t finger, POINT p) {
    Event e = { kind, finger, (int64_t)p.x * 256, (int64_t)p.y * 256, (int64_t)(uint32_t)GetMessageTime(), 1 };
    // While the app is behind, only the newest place of a finger counts.
    if (kind == MOVE && T.count > ROOM / 2) {
        Event *last = &T.ring[(T.head + T.count - 1) % ROOM];
        if (last->kind == MOVE && last->finger == finger) { *last = e; return; }
    }
    // Never full of anything but fingers going down and up; the oldest goes.
    if (T.count == ROOM) { T.head = (T.head + 1) % ROOM; T.count--; }
    T.ring[(T.head + T.count++) % ROOM] = e;
}

static LRESULT CALLBACK answer(HWND w, UINT m, WPARAM wp, LPARAM lp) {
    WNDPROC before = T.before;
    switch (m) {
        case WM_POINTERDOWN:
        case WM_POINTERUPDATE:
        case WM_POINTERUP:
        case WM_POINTERCAPTURECHANGED: {
            UINT32 finger = GET_POINTERID_WPARAM(wp);
            POINTER_INPUT_TYPE kind = PT_POINTER;
            if (!GetPointerType(finger, &kind) || kind != PT_TOUCH) break;
            POINT p = { GET_X_LPARAM(lp), GET_Y_LPARAM(lp) };
            ScreenToClient(w, &p);
            if (m == WM_POINTERCAPTURECHANGED || (m == WM_POINTERUP && IS_POINTER_CANCELED_WPARAM(wp))) put(CANCEL, finger, p);
            else if (m == WM_POINTERDOWN) put(DOWN, finger, p);
            else if (m == WM_POINTERUP) put(UP, finger, p);
            else if (IS_POINTER_INCONTACT_WPARAM(wp)) put(MOVE, finger, p);
            return 0;
        }
        case WM_NCDESTROY:
            SetWindowLongPtrW(w, GWLP_WNDPROC, (LONG_PTR)before);
            T.window = NULL;
            break;
    }
    return CallWindowProcW(before, w, m, wp, lp);
}

static BOOL CALLBACK look(HWND w, LPARAM found) {
    wchar_t name[32];
    if (!IsWindowVisible(w) || !GetClassNameW(w, name, 32) || wcscmp(name, L"BloodUiWindowClass") != 0) return TRUE;
    *(HWND *)found = w;
    return FALSE;
}

// Answers for the window this thread has open, if it does not yet. There is nothing to wait on.
int32_t redwell_touch_listen(void) {
    if (T.window) return -1;
    HWND w = NULL;
    EnumThreadWindows(GetCurrentThreadId(), look, (LPARAM)&w);
    if (!w) return -1;
    T.before = (WNDPROC)GetWindowLongPtrW(w, GWLP_WNDPROC);
    T.window = w;
    if (!SetWindowLongPtrW(w, GWLP_WNDPROC, (LONG_PTR)answer)) T.window = NULL;
    return -1;
}

// The next thing a finger did: kind, finger, x, y, milliseconds, and that these are pixels. 0 when there is none.
uint32_t redwell_touch_next(int64_t *out, uint64_t n) {
    if (n < 6 || T.count == 0) return 0;
    memcpy(out, &T.ring[T.head], sizeof(Event));
    T.head = (T.head + 1) % ROOM;
    T.count--;
    return 1;
}
