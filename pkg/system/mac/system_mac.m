// macOS: Now Playing with its media keys, and an icon in the menu bar. AppKit runs on the main
// thread, inside Blood's event loop.

#include "../ask.h"
#import <AppKit/AppKit.h>
#import <MediaPlayer/MediaPlayer.h>

@interface RedWellMenu : NSObject
@end
@implementation RedWellMenu
- (void)toggle:(id)sender { (void)sender; want(ASK_TOGGLE, 0); }
- (void)play:(id)sender { (void)sender; want(ASK_PLAY_PAUSE, 0); }
- (void)quit:(id)sender { (void)sender; want(ASK_QUIT, 0); }
@end

static RedWellMenu *target;
static NSStatusItem *item;
static NSMenuItem *show_entry, *play_entry;
static NSImage *picture;
static CFMessagePortRef port;
static NSString *art_path;
static MPMediaItemArtwork *art;
static bool keys;

#define PORT CFSTR("io.github.uptonathan.red-well")

uint32_t redwell_system_dark(void) {
    @autoreleasepool {
        return [[[NSUserDefaults standardUserDefaults] stringForKey:@"AppleInterfaceStyle"] isEqualToString:@"Dark"] ? 1 : 0;
    }
}

static CFDataRef called(CFMessagePortRef p, SInt32 id, CFDataRef data, void *me) {
    (void)p; (void)id; (void)data; (void)me;
    want(ASK_SHOW, 0);
    [NSApp activateIgnoringOtherApps:YES];
    return NULL;
}

uint32_t redwell_system_begin(void) {
    CFMessagePortRef other = CFMessagePortCreateRemote(NULL, PORT);
    if (other) {
        SInt32 r = CFMessagePortSendRequest(other, 1, NULL, 2, 0, NULL, NULL);
        CFRelease(other);
        if (r == kCFMessagePortSuccess) return 0;
    }
    port = CFMessagePortCreateLocal(NULL, PORT, called, NULL, NULL);
    if (port) {
        CFRunLoopSourceRef s = CFMessagePortCreateRunLoopSource(NULL, port, 0);
        if (s) { CFRunLoopAddSource(CFRunLoopGetMain(), s, kCFRunLoopCommonModes); CFRelease(s); }
    }
    return 1;
}

void redwell_system_icon(const uint8_t *png, size_t n) {
    @autoreleasepool {
        picture = [[NSImage alloc] initWithData:[NSData dataWithBytes:png length:n]];
        picture.size = NSMakeSize(18, 18);
    }
}

static void listen_for_keys(void) {
    if (keys) return;
    keys = true;
    MPRemoteCommandCenter *c = [MPRemoteCommandCenter sharedCommandCenter];
    void (^on)(MPRemoteCommand *, uint32_t) = ^(MPRemoteCommand *k, uint32_t what) {
        [k addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *e) { (void)e; want(what, 0); return MPRemoteCommandHandlerStatusSuccess; }];
    };
    on(c.playCommand, ASK_PLAY);
    on(c.pauseCommand, ASK_PAUSE);
    on(c.stopCommand, ASK_PAUSE);
    on(c.togglePlayPauseCommand, ASK_PLAY_PAUSE);
    on(c.nextTrackCommand, ASK_NEXT);
    on(c.previousTrackCommand, ASK_PREVIOUS);
    [c.changePlaybackPositionCommand addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *e) {
        want(ASK_GO_TO, (int64_t)(((MPChangePlaybackPositionCommandEvent *)e).positionTime * 1000));
        return MPRemoteCommandHandlerStatusSuccess;
    }];
    [c.changePlaybackRateCommand addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *e) {
        want(ASK_SPEED, (int64_t)(((MPChangePlaybackRateCommandEvent *)e).playbackRate * 100 + 0.5f));
        return MPRemoteCommandHandlerStatusSuccess;
    }];
}

static NSMenuItem *entry(NSMenu *menu, NSString *title, SEL what) {
    NSMenuItem *i = [menu addItemWithTitle:title action:what keyEquivalent:@""];
    i.target = target;
    return i;
}

static void show_icon(bool on) {
    if (!on) {
        if (item) [[NSStatusBar systemStatusBar] removeStatusItem:item];
        item = nil;
        return;
    }
    if (item) return;
    if (!target) target = [RedWellMenu new];
    item = [[NSStatusBar systemStatusBar] statusItemWithLength:NSSquareStatusItemLength];
    item.button.image = picture;
    item.button.toolTip = @"Red Well";
    NSMenu *menu = [NSMenu new];
    menu.autoenablesItems = NO;
    show_entry = entry(menu, @"", @selector(toggle:));
    play_entry = entry(menu, @"", @selector(play:));
    [menu addItem:[NSMenuItem separatorItem]];
    entry(menu, @"Quit", @selector(quit:));
    item.menu = menu;
}

static NSString *string(const uint8_t *s, size_t n) {
    NSString *t = [[NSString alloc] initWithBytes:s length:n encoding:NSUTF8StringEncoding];
    return t ? t : @"";
}

void redwell_system_tell(uint32_t flags, const uint8_t *title, size_t title_n, const uint8_t *author, size_t author_n, const uint8_t *book, size_t book_n,
                         const uint8_t *cover, size_t cover_n, uint64_t at_ms, uint64_t length_ms, uint32_t speed) {
    if (!NSApp) return;
    @autoreleasepool {
        show_icon(flags & NOW_TRAY);
        show_entry.title = flags & NOW_SHOWN ? @"Hide Red Well" : @"Show Red Well";
        play_entry.title = flags & NOW_PLAYING ? @"Pause" : @"Play";
        play_entry.enabled = (flags & NOW_OPEN) != 0;
        MPNowPlayingInfoCenter *c = [MPNowPlayingInfoCenter defaultCenter];
        if (!(flags & NOW_OPEN)) {
            if (keys) { c.nowPlayingInfo = nil; c.playbackState = MPNowPlayingPlaybackStateStopped; }
            return;
        }
        listen_for_keys();
        NSString *path = string(cover, cover_n);
        if (![path isEqualToString:art_path]) {
            art_path = path;
            NSImage *i = path.length ? [[NSImage alloc] initWithContentsOfFile:path] : nil;
            art = i && i.size.width > 0 ? [[MPMediaItemArtwork alloc] initWithBoundsSize:i.size requestHandler:^NSImage *(CGSize s) { (void)s; return i; }] : nil;
        }
        double rate = speed / 100.0;
        NSMutableDictionary *now = [@{
            MPMediaItemPropertyTitle: string(title, title_n),
            MPMediaItemPropertyArtist: string(author, author_n),
            MPMediaItemPropertyAlbumTitle: string(book, book_n),
            MPMediaItemPropertyPlaybackDuration: @(length_ms / 1000.0),
            MPNowPlayingInfoPropertyElapsedPlaybackTime: @(at_ms / 1000.0),
            MPNowPlayingInfoPropertyDefaultPlaybackRate: @(rate),
            MPNowPlayingInfoPropertyPlaybackRate: @(flags & NOW_PLAYING ? rate : 0.0),
            MPNowPlayingInfoPropertyMediaType: @(MPNowPlayingInfoMediaTypeAudio),
        } mutableCopy];
        if (art) now[MPMediaItemPropertyArtwork] = art;
        c.nowPlayingInfo = now;
        c.playbackState = flags & NOW_PLAYING ? MPNowPlayingPlaybackStatePlaying : MPNowPlayingPlaybackStatePaused;
    }
}

void redwell_system_end(void) {
    @autoreleasepool {
        show_icon(false);
        if (keys) [MPNowPlayingInfoCenter defaultCenter].nowPlayingInfo = nil;
        if (port) { CFMessagePortInvalidate(port); CFRelease(port); port = NULL; }
    }
}
