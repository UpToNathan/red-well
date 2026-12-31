#!/usr/bin/env node
// Starts the Red Well made for this system. It comes in a package of its own, which npm, bun, pnpm
// and yarn pick by system and processor; nothing has to run while installing.
const { spawn, spawnSync } = require("node:child_process")
const path = require("node:path")

// Windows on ARM runs programs for x64.
const cpu = process.platform === "win32" ? "x64" : process.arch
const system = `${process.platform}-${cpu}`
const name = `${require("./package.json").name}-${system}`
const exe = process.platform === "win32" ? "redwell.exe" : "redwell"

function stop(text) {
  console.error(`redwell: ${text}`)
  process.exit(1)
}

let program
try {
  program = path.join(path.dirname(require.resolve(`${name}/package.json`)), "bin", exe)
} catch {
  const made = Object.keys(require("./package.json").optionalDependencies)
  if (!made.includes(name)) stop(`there is no Red Well for ${system} yet`)
  if (process.platform === "linux" && !process.report?.getReport().header.glibcVersionRuntime)
    stop("this Linux uses musl, and Red Well needs glibc. In a glibc container, or with Nix, it works.")
  stop(`the package ${name} is missing. Install again without leaving out optional dependencies.`)
}

const env = { ...process.env }
// glibc copies pictures into memory shared with the graphics card byte by byte, which can take a
// second for each; this keeps it to plain loops. nix/package.nix does the same.
if (system === "linux-x64") env.GLIBC_TUNABLES ??= "glibc.cpu.x86_rep_movsb_threshold=0x7fffffffffff:glibc.cpu.x86_rep_stosb_threshold=0x7fffffffffff"

const child = spawn(program, process.argv.slice(2), { stdio: "inherit", env })
child.on("error", (e) => stop(e.message))

const signals = ["SIGINT", "SIGTERM", "SIGHUP"]
if (process.platform !== "win32") signals.push("SIGUSR1", "SIGUSR2", "SIGQUIT")
for (const s of signals) process.on(s, () => child.kill(s))

child.on("exit", (code, signal) => {
  if (code === 127 && process.platform === "linux") name_missing()
  for (const s of signals) process.removeAllListeners(s)
  if (signal) process.kill(process.pid, signal)
  else process.exit(code)
})

// The system's loader names only the first library it cannot find.
function name_missing() {
  const seen = spawnSync("ldd", [program], { encoding: "utf8" }).stdout || ""
  const gone = [...seen.matchAll(/^\s*(\S+) => not found/gm)].map((m) => m[1])
  if (!gone.length) return
  console.error(`redwell: this system lacks ${gone.join(", ")}.
  Debian, Ubuntu:  sudo apt install fontconfig libharfbuzz0b libpulse0 libvulkan1 libwayland-client0 libxcb-randr0 libxkbcommon0
  Fedora:          sudo dnf install fontconfig harfbuzz libwayland-client libxcb libxkbcommon pulseaudio-libs vulkan-loader
  Arch:            sudo pacman -S fontconfig harfbuzz libpulse libxcb libxkbcommon vulkan-icd-loader wayland`)
}
