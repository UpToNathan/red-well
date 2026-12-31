# npm packages

`redwell` is a script of a few lines. It depends on one package per system, of which npm, bun, pnpm and
yarn install only the one that fits, and starts the program in it. Nothing runs while installing, so it
also works where install scripts are blocked. Arguments, signals and exit codes go through.

| Package | Systems |
|---|---|
| `redwell` | all; needs Node 18 or newer, or Bun in its place (`bunx --bun redwell`) |
| `redwell-linux-x64`, `redwell-linux-arm64` | glibc 2.35 or newer; the desktop's libraries come from the system, and missing ones are named |
| `redwell-darwin-arm64`, `redwell-darwin-x64` | macOS 15 or newer |
| `redwell-windows-x64` | Windows 10 and 11, also on ARM |

## Making and trying them
    blood build apps/redwell -o target/redwell
    blood build apps/sync -o target/redwell-sync
    bun npm/pack.ts linux-x64 target     # or macos-arm64, macos-x64, linux-arm64, windows-x64
    bun npm/pack.ts main
    SMOKE=/tmp/pictures bun npm/try.ts   # installs them with every package manager, in a temporary folder

`.github/workflows/packages.yml` does this on every system, for tags and when started by hand. The packages
are its artifacts.

## Publishing
The version is the one in `apps/redwell/package.blood`; `VERSION` in `apps/redwell/main.blood` follows it.

The first time, by hand, because npm only trusts a workflow for a package that exists:

1. Make an npm account with two-factor login, and `npm login`.
2. Start the workflow and get its packages into an empty `npm/dist`: `gh run download RUN -p 'package-*' -D npm/dist`, then
   `mv npm/dist/package-*/*.tgz npm/dist/` and `bun npm/pack.ts main`.
3. `bun npm/publish.ts` says what it would do; `bun npm/publish.ts --really` does it.
4. For each of the six packages: `npm trust github PACKAGE --file packages.yml --repo UpToNathan/red-well --env npm
   --allow-publish` (npm 11.15 or newer).
5. On GitHub, make an environment `npm` that asks for your review, and a repository variable `NPM_PUBLISH` = `on`.

From then on: change the version, start the workflow by hand with "publish" ticked. npm shows where each
package was built. A trust that is not used within two days ends, so do step 4 right before the second release.
