# Red Well

Reads EPUBs, plays M4B audiobooks, and when you have both, highlights each word as it is read aloud
and turns the pages for you.

    npm install -g redwell     # or: bun add -g redwell, pnpm add -g redwell, npx redwell
    redwell                    # the desktop app; give it a folder to add it to the library
    redwell --tui              # the terminal app
    redwell --help

| System | |
|---|---|
| Linux, x64 and arm64 | glibc 2.35 or newer (Ubuntu 22.04, Debian 12, Fedora 36), Wayland or X11, Vulkan |
| macOS 15 and newer, Apple silicon and Intel | |
| Windows 10 and 11 | no linking of voices to texts |

With Nix, use the flake instead. Everything else is in the [repository](https://github.com/UpToNathan/red-well).
