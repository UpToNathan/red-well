# Red Well

Reads EPUBs, plays M4B audiobooks, and when you have both, highlights each word as it is read aloud
and turns the pages for you. Written in Blood.

    redwell            desktop app, or the terminal app where there is no display
    redwell --tui      terminal app

Give it a folder to add it to the library, or a book to open it. Press `?` for the keys.
Settings and file locations: [docs/SETTINGS.md](docs/SETTINGS.md). Themes: [docs/THEMES.md](docs/THEMES.md).
How it is built: [docs/DESIGN.md](docs/DESIGN.md).

## Status
Early, and Linux only for now. Reading, listening, the shelf, themes and both apps work. Linking voice
to text works but is still being tuned.

## Installing with Nix
    nix run https://github.com/UpToNathan/red-well/archive/main.tar.gz

The same address works as a flake input. The short `github:` form does not: Nix cannot read this
repository's SHA-256 commit ids.

## Building
Everything comes from `devenv` (Blood itself is installed into `.blood`, not globally).
`nix/update-blood.sh` moves the project to the newest Blood:

    devenv shell
    install-blood                                   # once
    blood pkg lock                                  # after changing dependencies
    blood build apps/redwell -o target/redwell
    blood build apps/sync -o target/redwell-sync    # links voice to text; must sit beside redwell

`target/redwell-sync --library` links every book that has audio and text, in the order of
`~/.config/redwell/sync-order.txt`. Stopping and restarting it is safe.

Uses [Hex](https://github.com/anomalyco/hex) for transcription (`hex` on the PATH).

## License
[MIT](LICENSE)
