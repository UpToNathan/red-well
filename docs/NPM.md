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

`.github/workflows/packages.yml` does this on every system, for a release and when started by hand. The packages
are its artifacts.

## Making a release
On GitHub: Actions, Release, Run workflow, and the new version. Or `gh workflow run release.yml -f version=0.2.0`.

It writes the version into the sources, tags that commit as `v0.2.0` and starts Packages on the tag. When every
system has been built and tried, GitHub asks for your review; then the packages go to npm, which shows where
each was built, and the programs to the Releases page. When a runner was missing, "Re-run failed jobs" in
that run goes on from there; what npm already has is skipped.

### How it was set up
npm only trusts a workflow for a package that exists, so a new package is first sent by hand: `npm login`, its
`.tgz` in `npm/dist` (`gh run download RUN -p 'package-*' -D npm/dist`, then `mv npm/dist/package-*/*.tgz npm/dist/`),
`bun npm/pack.ts main`, and `bun npm/publish.ts --really`. Then, for each package, `npm trust github PACKAGE
--file packages.yml --repo UpToNathan/red-well --env npm --allow-publish`. A trust that is not used within two
days ends. On GitHub, the environment `npm` asks for the review, and the repository variable `NPM_PUBLISH` is `on`.
