# Files Red Well uses

| What | Where |
|---|---|
| Book folders, one per line | `~/.config/redwell/library.txt` |
| Reading settings, both apps | `~/.config/redwell/settings.txt` |
| Theme colors | `~/.config/redwell/theme.json` (see THEMES.md) |
| Your place in each book | `~/.local/state/redwell/progress/` |
| Voice-to-text links | `~/.local/state/redwell/sync/` |
| Order books are linked in (an author or start of a title per line) | `~/.config/redwell/sync-order.txt` |
| Covers, their thumbnails and page counts | `~/.cache/redwell/covers/` |
| On the server: its certificate, key and paired devices | `~/.local/state/redwell/server/` |
| The servers this computer is connected to: how to reach them, and a token for each | `~/.local/state/redwell/links/` |
| Books you asked to have linked next | `~/.local/state/redwell/sync/asked.txt` |
| Other servers' books, as far as they are here | `~/.cache/redwell/server/` |

On Windows, `~/.config/redwell` is `%APPDATA%\redwell`, `~/.local/state/redwell` is `%LOCALAPPDATA%\redwell`,
and `~/.cache/redwell` is `%LOCALAPPDATA%\redwell\cache`.

Book folders are only ever read. `redwell FOLDER` adds a folder to the library; `redwell BOOK` opens
one book; to remove a folder, edit `library.txt`.

## settings.txt
`key = value` lines. Edits apply while an app is open. Changing something in an app rewrites only
that line, so comments stay.

| Key | Values (default first) |
|---|---|
| `font` | `Bellona Serif`, or any installed family; when it is not installed, another book font that is |
| `text_size` | `14`, from 9 to 40 |
| `interface_font` | `system` (the desktop's own font), or any installed family |
| `interface_size` | `100`, a percentage from 80 to 200: buttons, lists, shelves, everything but the book text |
| `speed` | `1`, from 0.5 to 3 in steps of 0.05: how fast the voice plays, at the same pitch |
| `volume` | `100`, from 0 |
| `skip` | `15`, `5`, `10`, `30`, `60`: seconds back or forward |
| `theme` | `system` (whatever the desktop is in, light or dark), `light`, `dark` |
| `highlight` | `theme`, `yellow`, `green`, `blue`, `pink`, `purple`, or `#rrggbb` |
| `pages` | `auto`, `one`, `two` |
| `page_turn` | `curl`, `slide`, `none` |
| `line_spacing` | `normal`, `tight`, `loose` |
| `margins` | `normal`, `narrow`, `wide` |
| `justify` | `on`, `off` |
| `sort` | `author` (a series stays in reading order), `title`, `recent`, `added` |
| `group` | `none`, `author`, `series`, `format` |
| `view` | `covers`, `spines`: which side of the books on the shelves faces you |
| `shelf` | `wood`, `plain` |
| `close` | `quit`, `tray`: what closing the window does. In the tray the book plays on; where there is no tray, closing always quits |

## Media keys and the tray
Play, next and previous buttons on keyboards and headphones, a desktop's player widget and its lock
screen control the open book in both apps (over MPRIS). Next and previous go by chapter. On macOS the same is in
Now Playing, on Windows in the media controls, for the desktop app; the tray icon is in the menu bar or the tray.
In a book whose voice and text are linked, the sentence being read goes along as the track's lyrics
(`xesam:asText`), for player widgets that show them.

`W` puts the desktop app's window away in the tray. Clicking the icon, or starting `redwell` again,
brings it back; its menu also plays, pauses and quits.

The terminal app uses `speed`, `volume`, `skip`, `theme`, `highlight`, `sort` and `group`; the rest are the terminal's own business.
