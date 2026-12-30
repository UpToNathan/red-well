# Red Well design

An EPUB reader and M4B player that links the narration to the text. Two apps, desktop and terminal,
are thin views over shared packages. Blood only; external libraries are what Blood's own `ui` needs
on Linux, plus libpulse.

## Packages
| Package | Job |
|---|---|
| `media` | MP4 demuxer and AAC decoder |
| `core` | audiobook: open, seek, decode, chapters, tags. Memory-maps to index, then reads in 256 KiB windows |
| `audio` | `AudioSink` service; Linux backend over libpulse (PipeWire too). macOS and Windows could be added as other backends |
| `text`, `epub` | sections of headings, paragraphs and pictures, with italics, bold and links; names come from the NCX contents |
| `layout` | line breaking and pages, in any unit (points or cells) |
| `library` | finds books, pairs audio with text, progress, command-line arguments |
| `settings`, `theme` | shared reading settings and colors |
| `sync`, `syncjob` | aligner and map; the background job that builds it |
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
- **Sync** is a background job at low priority: about 20 s of audio at a time through
  `hex --transcribe-wav`, aligned to the text, resumable. Jobs for several books take turns. If Hex
  fails the job stops and says so; there is no fallback to anything else. Hex gives no timestamps, so
  word times inside a window are estimated and corrected by the alignment.
- **Audio** is gapless: encoder padding is trimmed.

## Known limits
- Long books keep their packet index in memory: opening a 41 h book peaks at about 600 MB. Packing
  the 40-byte samples (offset and size are enough for constant-duration AAC) would cut most of it.
- Of a book's style sheet, only slant, weight, alignment, raised letters, scene gaps and picture
  widths are used. Tables are shown as lines of text.
- The terminal app draws pictures with the kitty graphics protocol, or as colored blocks where the
  terminal does not have it.
- Highlight timing inside a window is approximate.

## Cleanup debt in `pkg/media` (do not lose track)
- xHE-AAC/USAC, LD/ELD and LATM/ADTS decoders are not needed for M4B.
- `hdr`, `spatial` and `color` exist only because `media.container` still depends on them.
- Video, subtitle and fragmented-file paths in `container/isobmff`.
- `blood lint` reports style warnings (mostly caught errors that are dropped on purpose).

## Checking
- Tests: `blood test pkg/{layout/layout,settings/settings,theme/theme,library/library,sync/map,sync/align}.blood`
- `redwell --shot out.png 1180x820 "open=TITLE" next half` draws off-screen; it saves nothing and
  starts no jobs. `REDWELL_SETTINGS` and `REDWELL_THEME` point it at other files.
