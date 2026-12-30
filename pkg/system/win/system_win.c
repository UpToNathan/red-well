// Windows: the media controls of the volume flyout and the lock screen, with their keys, and an
// icon in the tray. All of it hangs on a window nobody sees, on the main thread, whose messages
// Blood's event loop passes on.

#include "../ask.h"
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#include <shellapi.h>
#include <objbase.h>
#include <roapi.h>
#include <winstring.h>
#include <shcore.h>
#include <windows.media.h>
#include <windows.storage.streams.h>
#include <systemmediatransportcontrolsinterop.h>

#define KIND L"RedWellSystem"
enum { FROM_ICON = WM_APP + 1, COME_UP = WM_APP + 2 };
enum { SHOW_ID = 1, PLAY_ID, QUIT_ID };

typedef __x_ABI_CWindows_CMedia_CISystemMediaTransportControls Controls;
typedef __x_ABI_CWindows_CMedia_CISystemMediaTransportControls2 Controls2;
typedef __x_ABI_CWindows_CMedia_CISystemMediaTransportControlsDisplayUpdater Display;
typedef __x_ABI_CWindows_CMedia_CISystemMediaTransportControlsTimelineProperties Timeline;
typedef __x_ABI_CWindows_CMedia_CIMusicDisplayProperties Music;
typedef __x_ABI_CWindows_CMedia_CIMusicDisplayProperties2 Music2;
typedef __x_ABI_CWindows_CStorage_CStreams_CIRandomAccessStream Stream;
typedef __x_ABI_CWindows_CStorage_CStreams_CIRandomAccessStreamReference StreamRef;
typedef __x_ABI_CWindows_CStorage_CStreams_CIRandomAccessStreamReferenceStatics StreamRefs;
typedef __FITypedEventHandler_2_Windows__CMedia__CSystemMediaTransportControls_Windows__CMedia__CSystemMediaTransportControlsButtonPressedEventArgs OnButton;
typedef __FITypedEventHandler_2_Windows__CMedia__CSystemMediaTransportControls_Windows__CMedia__CSystemMediaTransportControlsButtonPressedEventArgsVtbl OnButtonVtbl;
typedef __FITypedEventHandler_2_Windows__CMedia__CSystemMediaTransportControls_Windows__CMedia__CPlaybackPositionChangeRequestedEventArgs OnMove;
typedef __FITypedEventHandler_2_Windows__CMedia__CSystemMediaTransportControls_Windows__CMedia__CPlaybackPositionChangeRequestedEventArgsVtbl OnMoveVtbl;

static const IID ID_CONTROLS = { 0x99fa3ff4, 0x1742, 0x42a6, { 0x90, 0x2e, 0x08, 0x7d, 0x41, 0xf9, 0x65, 0xec } };
static const IID ID_CONTROLS2 = { 0xea98d2f6, 0x7f3c, 0x4af2, { 0xa5, 0x86, 0x72, 0x88, 0x98, 0x08, 0xef, 0xb1 } };
static const IID ID_INTEROP = { 0xddb0472d, 0xc911, 0x4a1f, { 0x86, 0xd9, 0xdc, 0x3d, 0x71, 0xa9, 0x5f, 0x5a } };
static const IID ID_TIMELINE = { 0x5125316a, 0xc3a2, 0x475b, { 0x85, 0x07, 0x93, 0x53, 0x4d, 0xc8, 0x8f, 0x15 } };
static const IID ID_MUSIC2 = { 0x00368462, 0x97d3, 0x44b9, { 0xb0, 0x0f, 0x00, 0x8a, 0xfc, 0xef, 0xaf, 0x18 } };
static const IID ID_STREAM = { 0x905a0fe1, 0xbc53, 0x11df, { 0x8c, 0x49, 0x00, 0x1e, 0x4f, 0xc6, 0x86, 0xda } };
static const IID ID_STREAM_REFS = { 0x857309dc, 0x3fbf, 0x4e7d, { 0x98, 0x6f, 0xef, 0x3b, 0x1a, 0x07, 0xa9, 0x64 } };
static const IID ID_ON_BUTTON = { 0x0557e996, 0x7b23, 0x5bae, { 0xaa, 0x81, 0xea, 0x0d, 0x67, 0x11, 0x43, 0xa4 } };
static const IID ID_ON_MOVE = { 0x44e34f15, 0xbdc0, 0x50a7, { 0xac, 0xe4, 0x39, 0xe9, 0x1f, 0xb7, 0x53, 0xf1 } };
static const IID ID_UNKNOWN = { 0, 0, 0, { 0xc0, 0, 0, 0, 0, 0, 0, 0x46 } };
static const IID ID_AGILE = { 0x94ea2b94, 0xe9cc, 0x49e0, { 0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90 } };

static HWND window;
static HICON picture;
static bool in_tray;
static UINT tray_is_new;
static uint32_t now;
static Controls *controls;
static Controls2 *controls2;
static bool tried;
static wchar_t *art;

uint32_t redwell_system_dark(void) {
    DWORD light = 1, n = sizeof light;
    RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", RRF_RT_REG_DWORD, NULL, &light, &n);
    return light ? 0 : 1;
}

static void show_icon(bool on) {
    NOTIFYICONDATAW i = { .cbSize = sizeof i, .hWnd = window, .uID = 1, .uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP, .uCallbackMessage = FROM_ICON, .hIcon = picture };
    if (on == in_tray) return;
    in_tray = on;
    if (!on) { Shell_NotifyIconW(NIM_DELETE, &i); return; }
    wcscpy(i.szTip, L"Red Well");
    Shell_NotifyIconW(NIM_ADD, &i);
    i.uVersion = NOTIFYICON_VERSION_4;
    Shell_NotifyIconW(NIM_SETVERSION, &i);
}

static void show_menu(int x, int y) {
    HMENU m = CreatePopupMenu();
    if (!m) return;
    AppendMenuW(m, MF_STRING, SHOW_ID, now & NOW_SHOWN ? L"Hide Red Well" : L"Show Red Well");
    AppendMenuW(m, now & NOW_OPEN ? MF_STRING : MF_STRING | MF_GRAYED, PLAY_ID, now & NOW_PLAYING ? L"Pause" : L"Play");
    AppendMenuW(m, MF_SEPARATOR, 0, NULL);
    AppendMenuW(m, MF_STRING, QUIT_ID, L"Quit");
    // Without this the menu would stay when the user clicks elsewhere.
    SetForegroundWindow(window);
    UINT id = (UINT)TrackPopupMenu(m, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, x, y, 0, window, NULL);
    DestroyMenu(m);
    if (id == SHOW_ID) want(ASK_TOGGLE, 0);
    if (id == PLAY_ID) want(ASK_PLAY_PAUSE, 0);
    if (id == QUIT_ID) want(ASK_QUIT, 0);
}

static LRESULT CALLBACK heard(HWND w, UINT m, WPARAM a, LPARAM b) {
    if (m == FROM_ICON) {
        if (LOWORD(b) == NIN_SELECT || LOWORD(b) == NIN_KEYSELECT) want(ASK_TOGGLE, 0);
        if (LOWORD(b) == WM_CONTEXTMENU) show_menu((short)LOWORD(a), (short)HIWORD(a));
        return 0;
    }
    if (m == COME_UP) { want(ASK_SHOW, 0); return 0; }
    // The taskbar was started anew and has forgotten all icons.
    if (m == tray_is_new && tray_is_new && in_tray) { in_tray = false; show_icon(true); return 0; }
    return DefWindowProcW(w, m, a, b);
}

uint32_t redwell_system_begin(void) {
    HWND other = FindWindowW(KIND, NULL);
    if (other) {
        DWORD who = 0;
        GetWindowThreadProcessId(other, &who);
        AllowSetForegroundWindow(who);
        PostMessageW(other, COME_UP, 0, 0);
        return 0;
    }
    WNDCLASSW k = { .lpfnWndProc = heard, .hInstance = GetModuleHandleW(NULL), .lpszClassName = KIND };
    RegisterClassW(&k);
    tray_is_new = RegisterWindowMessageW(L"TaskbarCreated");
    window = CreateWindowExW(WS_EX_TOOLWINDOW, KIND, L"Red Well", WS_POPUP, 0, 0, 0, 0, NULL, NULL, k.hInstance, NULL);
    return 1;
}

void redwell_system_icon(const uint8_t *png, size_t n) {
    picture = CreateIconFromResourceEx((PBYTE)png, (DWORD)n, TRUE, 0x00030000, 0, 0, LR_DEFAULTCOLOR);
}

// The two kinds of event are told apart by their table; both live as long as the program.
static HRESULT STDMETHODCALLTYPE same(void *me, REFIID id, void **out) {
    if (!out) return E_POINTER;
    bool known = IsEqualGUID(id, &ID_UNKNOWN) || IsEqualGUID(id, &ID_AGILE) || IsEqualGUID(id, &ID_ON_BUTTON) || IsEqualGUID(id, &ID_ON_MOVE);
    *out = known ? me : NULL;
    return known ? S_OK : E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE count(void *me) { (void)me; return 1; }

static HRESULT STDMETHODCALLTYPE pressed(OnButton *me, __x_ABI_CWindows_CMedia_CISystemMediaTransportControls *c, __x_ABI_CWindows_CMedia_CISystemMediaTransportControlsButtonPressedEventArgs *e) {
    (void)me; (void)c;
    enum __x_ABI_CWindows_CMedia_CSystemMediaTransportControlsButton b;
    if (FAILED(e->lpVtbl->get_Button(e, &b))) return S_OK;
    switch (b) {
        case SystemMediaTransportControlsButton_Play: want(ASK_PLAY, 0); break;
        case SystemMediaTransportControlsButton_Pause:
        case SystemMediaTransportControlsButton_Stop: want(ASK_PAUSE, 0); break;
        case SystemMediaTransportControlsButton_Next: want(ASK_NEXT, 0); break;
        case SystemMediaTransportControlsButton_Previous: want(ASK_PREVIOUS, 0); break;
        case SystemMediaTransportControlsButton_FastForward: want(ASK_SKIP, 30000); break;
        case SystemMediaTransportControlsButton_Rewind: want(ASK_SKIP, -30000); break;
        default: break;
    }
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE moved(OnMove *me, __x_ABI_CWindows_CMedia_CISystemMediaTransportControls *c, __x_ABI_CWindows_CMedia_CIPlaybackPositionChangeRequestedEventArgs *e) {
    (void)me; (void)c;
    __x_ABI_CWindows_CFoundation_CTimeSpan t;
    if (SUCCEEDED(e->lpVtbl->get_RequestedPlaybackPosition(e, &t)) && t.Duration >= 0) want(ASK_GO_TO, t.Duration / 10000);
    return S_OK;
}

static OnButtonVtbl button_table = { (void *)same, (void *)count, (void *)count, pressed };
static OnMoveVtbl move_table = { (void *)same, (void *)count, (void *)count, moved };
static OnButton on_button = { &button_table };
static OnMove on_move = { &move_table };

static HRESULT factory(const wchar_t *name, REFIID id, void **out) {
    HSTRING_HEADER h;
    HSTRING s;
    HRESULT r = WindowsCreateStringReference(name, (UINT32)wcslen(name), &h, &s);
    return FAILED(r) ? r : RoGetActivationFactory(s, id, out);
}

static bool have_controls(void) {
    if (tried) return controls != NULL;
    tried = true;
    RoInitialize(RO_INIT_SINGLETHREADED);
    ISystemMediaTransportControlsInterop *make = NULL;
    if (FAILED(factory(L"Windows.Media.SystemMediaTransportControls", &ID_INTEROP, (void **)&make))) return false;
    HRESULT r = make->lpVtbl->GetForWindow(make, window, &ID_CONTROLS, (void **)&controls);
    make->lpVtbl->Release(make);
    if (FAILED(r) || !controls) { controls = NULL; return false; }
    EventRegistrationToken t;
    controls->lpVtbl->put_IsPlayEnabled(controls, true);
    controls->lpVtbl->put_IsPauseEnabled(controls, true);
    controls->lpVtbl->put_IsStopEnabled(controls, true);
    controls->lpVtbl->put_IsNextEnabled(controls, true);
    controls->lpVtbl->put_IsPreviousEnabled(controls, true);
    controls->lpVtbl->put_IsFastForwardEnabled(controls, true);
    controls->lpVtbl->put_IsRewindEnabled(controls, true);
    controls->lpVtbl->add_ButtonPressed(controls, &on_button, &t);
    if (SUCCEEDED(controls->lpVtbl->QueryInterface(controls, &ID_CONTROLS2, (void **)&controls2))) controls2->lpVtbl->add_PlaybackPositionChangeRequested(controls2, &on_move, &t);
    else controls2 = NULL;
    return true;
}

static wchar_t *wide(const uint8_t *s, size_t n) {
    int k = n ? MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, NULL, 0) : 0;
    wchar_t *w = calloc((size_t)k + 1, sizeof *w);
    if (w && k) MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, w, k);
    return w;
}

static HSTRING string(const uint8_t *s, size_t n) {
    HSTRING h = NULL;
    wchar_t *w = wide(s, n);
    if (w) WindowsCreateString(w, (UINT32)wcslen(w), &h);
    free(w);
    return h;
}

static void show_cover(Display *d) {
    Stream *file = NULL;
    StreamRefs *refs = NULL;
    StreamRef *ref = NULL;
    if (art && *art && SUCCEEDED(CreateRandomAccessStreamOnFile(art, 0, &ID_STREAM, (void **)&file))
        && SUCCEEDED(factory(L"Windows.Storage.Streams.RandomAccessStreamReference", &ID_STREAM_REFS, (void **)&refs)))
        refs->lpVtbl->CreateFromStream(refs, file, &ref);
    d->lpVtbl->put_Thumbnail(d, ref);
    if (ref) ref->lpVtbl->Release(ref);
    if (refs) refs->lpVtbl->Release(refs);
    if (file) file->lpVtbl->Release(file);
}

static void show_time(uint64_t at_ms, uint64_t length_ms, uint32_t speed) {
    if (!controls2) return;
    controls2->lpVtbl->put_PlaybackRate(controls2, speed / 100.0);
    IInspectable *made = NULL;
    Timeline *t = NULL;
    HSTRING_HEADER h;
    HSTRING s;
    static const wchar_t name[] = L"Windows.Media.SystemMediaTransportControlsTimelineProperties";
    if (FAILED(WindowsCreateStringReference(name, sizeof name / sizeof *name - 1, &h, &s)) || FAILED(RoActivateInstance(s, &made))) return;
    if (SUCCEEDED(made->lpVtbl->QueryInterface(made, &ID_TIMELINE, (void **)&t))) {
        __x_ABI_CWindows_CFoundation_CTimeSpan zero = { 0 }, at = { (INT64)at_ms * 10000 }, end = { (INT64)length_ms * 10000 };
        t->lpVtbl->put_StartTime(t, zero);
        t->lpVtbl->put_MinSeekTime(t, zero);
        t->lpVtbl->put_Position(t, at);
        t->lpVtbl->put_MaxSeekTime(t, end);
        t->lpVtbl->put_EndTime(t, end);
        controls2->lpVtbl->UpdateTimelineProperties(controls2, t);
        t->lpVtbl->Release(t);
    }
    made->lpVtbl->Release(made);
}

void redwell_system_tell(uint32_t flags, const uint8_t *title, size_t title_n, const uint8_t *author, size_t author_n, const uint8_t *book, size_t book_n,
                         const uint8_t *cover, size_t cover_n, uint64_t at_ms, uint64_t length_ms, uint32_t speed) {
    if (!window) return;
    now = flags;
    show_icon(flags & NOW_TRAY);
    if (!(flags & NOW_OPEN)) {
        if (controls) { controls->lpVtbl->put_PlaybackStatus(controls, MediaPlaybackStatus_Closed); controls->lpVtbl->put_IsEnabled(controls, false); }
        return;
    }
    if (!have_controls()) return;
    controls->lpVtbl->put_IsEnabled(controls, true);
    controls->lpVtbl->put_PlaybackStatus(controls, flags & NOW_PLAYING ? MediaPlaybackStatus_Playing : MediaPlaybackStatus_Paused);
    Display *d = NULL;
    if (SUCCEEDED(controls->lpVtbl->get_DisplayUpdater(controls, &d)) && d) {
        d->lpVtbl->put_Type(d, MediaPlaybackType_Music);
        Music *m = NULL;
        if (SUCCEEDED(d->lpVtbl->get_MusicProperties(d, &m)) && m) {
            HSTRING t = string(title, title_n), a = string(author, author_n), b = string(book, book_n);
            m->lpVtbl->put_Title(m, t);
            m->lpVtbl->put_Artist(m, a);
            Music2 *m2 = NULL;
            if (SUCCEEDED(m->lpVtbl->QueryInterface(m, &ID_MUSIC2, (void **)&m2))) { m2->lpVtbl->put_AlbumTitle(m2, b); m2->lpVtbl->Release(m2); }
            WindowsDeleteString(t); WindowsDeleteString(a); WindowsDeleteString(b);
            m->lpVtbl->Release(m);
        }
        wchar_t *path = wide(cover, cover_n);
        if (path && (!art || wcscmp(path, art) != 0)) { free(art); art = path; show_cover(d); } else free(path);
        d->lpVtbl->Update(d);
        d->lpVtbl->Release(d);
    }
    show_time(at_ms, length_ms, speed);
}

void redwell_system_end(void) {
    show_icon(false);
    if (controls) controls->lpVtbl->put_IsEnabled(controls, false);
    if (window) DestroyWindow(window);
    window = NULL;
}
