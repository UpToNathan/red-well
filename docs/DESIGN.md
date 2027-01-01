# Red Well design

An EPUB reader and M4B player that links the narration to the text. Two apps, desktop and terminal,
are thin views over shared packages. Blood only; external libraries are what Blood's own `ui` needs
on Linux, plus libpulse. macOS and Windows need nothing but the system; wgpu is linked in.

## Packages
| Package | Job |
|---|---|
| `media` | MP4 demuxer and AAC decoder |
| `core` | audiobook: open, seek, decode, chapters, tags. Memory-maps to index, then reads in 256 KiB windows |
| `audio` | `AudioSink` service; libpulse on Linux (PipeWire too), CoreAudio on macOS, WASAPI on Windows. The last two share `queue.h` |
| `text`, `epub` | sections of headings, paragraphs and pictures, with italics, bold and links; names come from the NCX contents |
| `layout` | line breaking and pages, in any unit (points or cells) |
| `library` | finds books and pairs audio with text: a folder with one of each, else titles and authors that agree. A book is known by its contents, so it keeps its place and links when files are renamed, moved or tagged anew. Progress, command-line arguments |
| `settings`, `theme` | shared reading settings and colors |
| `sync`, `syncjob` | aligner and map; the background job that builds it for one book |
| `far` | `redwell --far`: the way between paired computers on different networks |
| `linker` | which book is linked next, shared with the other servers; `redwell map` |
| `bus` | a small D-Bus client: calls, answers, signals and names |
| `scene` | the bookcase and its books as solid things: how a book looks from its cover and names, and the drawing, on the graphics card |
| `remote` | media keys and player controls, and the tray icon with its menu: over D-Bus (MPRIS) on Linux, through `system` elsewhere |
| `system` | what macOS and Windows do through their own calls: Now Playing or the media controls, the menu bar or tray icon, one window for all starts, dark mode |
| `touch` | fingers on a touchscreen, which Blood's window does not hear: what they do becomes what a pointer would do |
| `wire`, `pairing` | what server and apps say to each other; the one-time code and the certificates made from it |
| `server` | `redwell serve` and `pair`: keys, paired devices, and the answers |
| `link` | the other side: `connect`, and the helper process that fetches a server's books into the cache |
| `session` | one open book: playback, place, following the voice, contents |

Apps: `redwell` (one program for the `desktop` and `tui` views), `sync` (`redwell-sync`, started by it),
`check` (`redwell-check FILE...` says why a file will not open; `--library` lists what is found).

## Decisions
- **Line breaking** is Knuth and Plass: all breaks of a paragraph are chosen together. Breaks are
  allowed after dashes; no paragraph leaves one line alone on a page. No hyphenation inside words
  yet: it needs a pattern file, which is outside data to be reviewed first.
- **Themes**: Red Well reads its own file and knows nothing of any desktop. A desktop theme manager may write that file.
- **Following the voice**: the page turns itself about a third of a second ahead. Turning by hand
  stops that until play is pressed again or the reader returns to the voice.
- **Linking** belongs to the server, which runs `redwell-sync --serve` beside itself at low priority. It needs
  nothing but the book's text and its sound (`pkg/voice`): the narrator's pauses, held against the punctuation, say
  roughly where the reading is; from the best ten minutes it learns how this narrator says each letter; with
  that it finds the best way through the letters of the whole book, learns once more from all over it, and
  looks again. No speech recognition, no model to download, no language built in beyond the letters `a` to `z`. Ten hours take
  under a minute on a fast desktop, and a word's start is usually right to a hundredth of a second or two. What is said but not written,
  and written but not said, is left out. Places worth a look are listed beside the map (`KEY.doubts.txt`).
  Servers tell each other what they are at every few seconds; two that begin the same book at once notice, and one of them,
  the same one from both sides, leaves it. A map says which text it is for, and is used for no other, and which
  way of linking made it; older ones are made again.
- **One window**: starting the desktop app while it is open, or only in the tray, brings that one up.
- **Server** ([SERVER.md](SERVER.md)): ordinary HTTPS, so other kinds of clients can follow. The apps never
  touch the network: a helper process for each server does (`redwell --helper ID`, started by them or by the
  server on this computer, gone a minute after them), and they read what it puts in the cache folder. A slow or broken network cannot stall or crash reading.
  `library/away.blood` describes that folder. A half-fetched M4B has its full length from the start and a
  list of the blocks that are there, so the same code opens it; playback waits at a missing block.
- **Blood** moves with `nix/update-blood.sh`: `nix/blood.json` has the version, and everything that
  builds Red Well reads it there.
- **Files** are where each system has them: `~/.config`, `~/.local/state` and `~/.cache` on Linux and macOS,
  `%APPDATA%` and `%LOCALAPPDATA%` on Windows.
- **Version**: `apps/redwell/package.blood` has it; Nix and npm read it there, and packing stops when
  `redwell --version` says something else.
- **npm** ([NPM.md](NPM.md)): one package per system with the programs, and a small one that starts the right one.
- **Audio** is gapless: encoder padding is trimmed.

## Known limits
- Long books keep their packet index in memory: opening a 41 h book peaks at about 600 MB. Packing
  the 40-byte samples (offset and size are enough for constant-duration AAC) would cut most of it.
- Of a book's style sheet, only slant, weight, alignment, raised letters, scene gaps and picture
  widths are used. Tables are shown as lines of text.
- On macOS and Windows the terminal app has no media keys, and the player controls do not get the sentence being read.
- On Windows the shelves are drawn through Vulkan. Without it they use Direct3D, whose shader compiler takes
  about half a minute for them at each start; pages are there at once. A Windows without a graphics card
  shows the covers flat, as does any system where the shelves cannot be drawn.
- The terminal app draws pictures with the kitty graphics protocol, or as colored blocks where the
  terminal does not have it.
- Voice is linked to text only where the text is in the Latin alphabet.

## Cleanup debt in `pkg/media` (do not lose track)
- xHE-AAC/USAC, LD/ELD and LATM/ADTS decoders are not needed for M4B.
- `hdr`, `spatial` and `color` exist only because `media.container` still depends on them.
- Video, subtitle and fragmented-file paths in `container/isobmff`.
- `blood lint` reports style warnings (mostly caught errors that are dropped on purpose).

## Checking
- Tests: `blood test pkg/{bus,epub,far,layout,library,link,linker,pairing,remote,secure,server,settings,sync,theme,touch,wire}`
- `redwell --shot out.png 1180x820 "open=TITLE" next half` draws off-screen; it saves nothing and
  starts no jobs. `REDWELL_SETTINGS` and `REDWELL_THEME` point it at other files.
