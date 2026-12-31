# Red Well

Reads EPUBs, plays M4B audiobooks, and when you have both, highlights each word as it is read aloud
and turns the pages for you. Written in Blood.

    redwell            desktop app, or the terminal app where there is no display
    redwell --tui      terminal app
    redwell serve      share this computer's library with your other computers

Give it a folder to add it to the library, or a book to open it. Press `?` for the keys.
Settings and file locations: [docs/SETTINGS.md](docs/SETTINGS.md). Themes: [docs/THEMES.md](docs/THEMES.md).
How it is built: [docs/DESIGN.md](docs/DESIGN.md).

## Reading on another computer
The computer with the books runs `redwell serve`. Then, once for each other computer:

    redwell pair                    # on the server: shows a code, good once and for ten minutes
    redwell connect HOST CODE       # on the other computer

From then on Red Well there shows the server's books beside its own. Sound plays where you are and is
fetched as you listen; `D` keeps a whole book for when the server is out of reach. Your place in a
book goes both ways. Any number of computers can be servers and readers at once. All of it is in [docs/SERVER.md](docs/SERVER.md), with what keeps it safe.

## Status
Early. Reading, listening, the shelf, themes and both apps work. Linking voice to text works but is
still being tuned. Linux is where it is used every day; macOS (15 or newer) and Windows are new. Windows
cannot link voices to texts yet, but shows the links a server with Linux or macOS made.

## Installing with Nix
    nix run https://github.com/UpToNathan/red-well/archive/main.tar.gz

The same address works as a flake input. The short `github:` form does not: Nix cannot read this
repository's SHA-256 commit ids.

## Installing with npm
    npm install -g redwell

Or the same with bun, pnpm or yarn. For Linux, macOS 15 or newer, and Windows 10 and 11; macOS and Windows are
new and little tried. [docs/NPM.md](docs/NPM.md) has how the packages are made and published.

## Building
Everything comes from `devenv` (Blood itself is installed into `.blood`, not globally).
`nix/update-blood.sh` moves the project to the newest Blood:

    devenv shell
    install-blood                                   # once
    blood pkg lock                                  # after changing dependencies
    blood build apps/redwell -o target/redwell
    blood build apps/sync -o target/redwell-sync    # links voice to text; must sit beside redwell

On macOS and Windows, install Blood and Bun, run `bun npm/wgpu.ts macos-arm64` (or `windows-x64`) once, then
the same two builds.

## Linking voice to text
`redwell serve` does this by itself, one book after the other, with
[Hex](https://github.com/anomalyco/hex) (`hex` on the PATH); servers that know each other share the work.
`redwell map` shows how far it is. On a single computer `redwell serve --local` is enough.

## License
[MIT](LICENSE)
