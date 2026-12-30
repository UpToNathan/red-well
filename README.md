# Red Well

Reads EPUBs, plays M4B audiobooks, and when you have both, highlights each word as it is read aloud
and turns the pages for you. Written in Blood.

    target/redwell          desktop app
    target/redwell-tui      terminal app

Give either one a folder to add it to the library, or a book to open it. Press `?` for the keys.
Settings and file locations: [docs/SETTINGS.md](docs/SETTINGS.md). Themes: [docs/THEMES.md](docs/THEMES.md).
How it is built: [docs/DESIGN.md](docs/DESIGN.md).

## Status
Early, and Linux only for now. Reading, listening, the shelf, themes and both apps work. Linking voice
to text works but is still being tuned.

## Building
Everything comes from `devenv` (Blood itself is installed into `.blood`, not globally):

    devenv shell
    install-blood                                   # once
    blood pkg lock                                  # after changing dependencies
    blood build apps/desktop -o target/redwell
    blood build apps/tui -o target/redwell-tui
    blood build apps/sync -o target/redwell-sync    # links voice to text; must sit beside the apps

`target/redwell-sync --library` links every book that has audio and text, in the order of
`~/.config/redwell/sync-order.txt`. Stopping and restarting it is safe.

Uses [Hex](https://github.com/anomalyco/hex) for transcription (`hex` on the PATH).

## License
[MIT](LICENSE)
