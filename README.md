# Red Well

Reads EPUBs, plays M4B audiobooks, and when you have both, highlights each word as it is read aloud
and turns the pages for you. Written in [Blood](https://github.com/anomalyco/blood).

Your books stand on wooden shelves, covers or spines facing you, drawn from the files themselves. There
is a desktop app and a terminal app, both driven by keyboard, and your other computers can read from
the same library. The desktop app also takes a mouse, a touchpad or a finger on a touchscreen.

    redwell            desktop app, or the terminal app where there is no display
    redwell --tui      terminal app
    redwell serve      share this computer's library with your other computers

Give it a folder to add it to the library, or a book to open it. Press `?` for the keys; `redwell --help`
has the other commands.
Settings and file locations: [docs/SETTINGS.md](docs/SETTINGS.md). Themes: [docs/THEMES.md](docs/THEMES.md).
How it is built: [docs/DESIGN.md](docs/DESIGN.md).

## Reading on another computer
The computer with the books runs `redwell serve`. Then, once for each other computer:

    redwell pair                    # on the server: shows a code, good once and for ten minutes
    redwell connect HOST CODE       # on the other computer

With `redwell serve --anywhere` the two need not be on one network: `redwell connect CODE` finds the server
wherever it is, with no port open and no other program.

From then on Red Well there shows the server's books beside its own. Sound plays where you are and is
fetched as you listen; `D` keeps a whole book for when the server is out of reach. Your place in a
book goes both ways. Any number of computers can be servers and readers at once. All of it is in
[docs/SERVER.md](docs/SERVER.md), with what keeps it safe.

## Status
Early. Reading, listening, the shelf, themes and both apps work. Linking voice to text works but is
still being tuned. Linux is where it is used every day; macOS and Windows are new and little tried.

## Installing
### npm
    npm install -g redwell

Or the same with bun, pnpm or yarn. For Linux (glibc 2.35 or newer, Wayland or X11, Vulkan), macOS 15 or newer, and
Windows 10 and 11.

### Download
The same programs are on the [Releases page](https://github.com/UpToNathan/red-well/releases/latest), for
x64 and arm64 on Linux and macOS, and x64 on Windows. Keep `redwell` and `redwell-sync` in one folder.
They are not signed by a known developer, so macOS and Windows may warn about them.

### Nix
    nix run https://github.com/UpToNathan/red-well/archive/main.tar.gz

The same address works as a flake input. The short `github:` form does not: Nix cannot read this
repository's SHA-256 commit ids. On NixOS there is also a module that runs the server:
[docs/SERVER.md](docs/SERVER.md).

## Building
Everything comes from `devenv` (Blood itself is installed into `.blood`, not globally).
`nix/update-blood.sh` moves the project to the newest Blood:

    devenv shell
    install-blood                                   # once
    blood pkg lock                                  # after changing dependencies
    blood build apps/redwell -o target/redwell
    blood build apps/sync -o target/redwell-sync    # links voice to text; must sit beside redwell

On macOS and Windows, install Blood and Bun, run `bun npm/wgpu.ts macos-arm64` (or `windows-x64`) once, then
the same two builds. How the packages and releases are made: [docs/NPM.md](docs/NPM.md).

## Linking voice to text
`redwell serve` does this by itself, one book after the other, from the text and the sound alone: no speech
recognition and nothing to download. Ten hours of sound take a few minutes at most. Servers that know each other share the work.
`redwell map` shows how far it is. On a single computer `redwell serve --local` is enough.

Before 0.1.9 this needed [Hex](https://github.com/anomalyco/hex). It no longer does, on any system.

## License
[MIT](LICENSE)
