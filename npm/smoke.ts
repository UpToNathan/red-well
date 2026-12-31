// bun npm/smoke.ts OUT PROGRAM...   tries a redwell in folders of its own: the help, pictures of shelves
// and pages drawn off-screen, listening, a server and a second computer that pairs with it, and how it
// ends. Pictures go to OUT. With SMOKE_WINDOW=1 it also opens a real window and photographs the screen;
// that is for machines nobody sits at.
import { existsSync } from "node:fs"
import { copyFile, mkdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { deflateSync } from "node:zlib"

const [outName, ...program] = process.argv.slice(2)
if (!program.length) throw new Error("usage: bun npm/smoke.ts OUT PROGRAM...")
const out = path.resolve(outName)
const windows = process.platform === "win32"
const top = path.join(os.tmpdir(), `redwell-smoke-${process.pid}`)
const books = path.join(top, "Books")
await mkdir(out, { recursive: true })
await mkdir(books, { recursive: true })

// Books nobody wrote.
const TITLES: [string, string, number, number][] = [
  ["Three Lamps", "Ann Example", 0x7a2e2a, 9], ["The Long Shelf", "Ann Example", 0x2c4a63, 30],
  ["A Quiet Harbour", "Bo Sample", 0x3f5b3a, 14], ["Winter Orchard", "Cleo Test", 0xb08a3c, 5], ["Paper Boats", "Bo Sample", 0x5b3a63, 21],
]
for (const [title, author, color, chapters] of TITLES) await Bun.write(path.join(books, `${title}.epub`), epub(title, author, color, chapters))
await copyFile(path.join(import.meta.dir, "tone.m4b"), path.join(books, "Three Lamps.m4b"))

/** What one computer's Red Well sees. No display, bus or sound server of the machine it runs on. */
async function computer(name: string, folders: string[]) {
  const home = path.join(top, name)
  const config = path.join(home, "config")
  await mkdir(path.join(config, "redwell"), { recursive: true })
  await mkdir(path.join(home, "run"), { recursive: true, mode: 0o700 })
  await Bun.write(path.join(config, "redwell", "library.txt"), folders.map((f) => f + "\n").join(""))
  await Bun.write(path.join(config, "redwell", "settings.txt"), "theme = light\n")
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v && !/^(WAYLAND_DISPLAY|DISPLAY|DBUS_SESSION_BUS_ADDRESS|PULSE_SERVER|XDG_.*)$/.test(k)) env[k] = v
  return Object.assign(env, windows
    ? { APPDATA: config, LOCALAPPDATA: path.join(home, "local") }
    : { HOME: home, XDG_CONFIG_HOME: config, XDG_STATE_HOME: path.join(home, "state"), XDG_CACHE_HOME: path.join(home, "cache"), XDG_RUNTIME_DIR: path.join(home, "run") })
}

let bad = 0
function report(what: string, good: boolean, more = "") {
  if (!good) bad++
  console.log(`${good ? "ok  " : "FAIL"} ${what}${more ? `: ${more.trim()}` : ""}`)
}

async function run(env: Record<string, string>, args: string[], ms = 60000) {
  const p = Bun.spawn([...program, ...args], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  // On Windows only the wrapper would end, and what it started would keep this waiting.
  const late = setTimeout(() => { if (windows) Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(p.pid)]); else p.kill("SIGKILL") }, ms)
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  clearTimeout(late)
  return { stdout, stderr, code }
}

/** Reads what a running program says until it says this. */
async function hear(p: { stdout: ReadableStream<Uint8Array> }, wanted: RegExp, ms = 20000) {
  let said = ""
  const late = Bun.sleep(ms).then(() => null)
  const reader = p.stdout.getReader()
  for (;;) {
    const part = await Promise.race([reader.read(), late])
    if (!part || part.done) break
    said += new TextDecoder().decode(part.value)
    if (wanted.test(said)) break
  }
  reader.releaseLock()
  return wanted.exec(said)
}

const here = await computer("here", [books])
const help = await run(here, ["--help"])
report("--help", help.code === 0 && help.stdout.includes("redwell serve"), help.stderr)
const version = await run(here, ["--version"])
report("--version", version.code === 0 && /^\d+\.\d+\.\d+/.test(version.stdout), version.stdout + version.stderr)
report("a wrong use ends with its own code", (await run(here, ["connect"])).code === 2)

const SHOTS: [string, string[]][] = [
  // Each "covers" waits 20 s at most, which is short for a machine without a graphics card.
  ["covers", Array(6).fill("covers")],
  ["spines", ["covers", "view", ...Array(6).fill("covers")]],
  ["page", ["covers", "open=Long Shelf", "section=2"]],
  ["turn", ["covers", "open=Long Shelf", "section=2", "half"]],
  ["voice", ["covers", "open=Three Lamps", "play=3"]],
]
// Each has its own window and card, so two at a time are enough; one where Windows has no card and
// draws everything itself.
const together = windows ? 1 : 2
for (let i = 0; i < SHOTS.length; i += together) {
  await Promise.all(SHOTS.slice(i, i + together).map(async ([name, steps]) => {
    const file = path.join(out, `${name}.png`)
    await rm(file, { force: true })
    const began = Date.now()
    // Switching between covers and spines is remembered, so each has settings of its own.
    const settings = path.join(top, `${name}.txt`)
    await Bun.write(settings, "theme = light\n")
    const got = await run({ ...here, REDWELL_SETTINGS: settings }, ["--shot", file, "900x640@2", ...steps], 240000)
    // Wood and books make a large file; without them it is only the window's own things. Windows
    // machines without a card show the covers flat.
    const flat = windows && got.stderr.includes("cannot be drawn")
    const least = (name === "covers" || name === "spines") && !flat ? 1000000 : 100000
    report(`picture of ${name}`, got.code === 0 && existsSync(file) && Bun.file(file).size > least, `${((Date.now() - began) / 1000).toFixed(1)} s ${got.stderr || `code ${got.code}`}`)
  }))
}

// The terminal app, in a terminal that only this script reads.
let screen = ""
const terminal = { cols: 100, rows: 30, data: (_: unknown, part: Uint8Array) => { screen += new TextDecoder().decode(part) } }
const tui = Bun.spawn([...program, "--tui"], { env: { ...here, TERM: "xterm-256color" }, terminal } as any) as any
for (let i = 0; i < 40 && !screen.includes("Paper Boats"); i++) await Bun.sleep(200)
report("the terminal app lists the books", screen.includes("Paper Boats"), screen.includes("Paper Boats") ? "" : JSON.stringify(screen.slice(0, 300)))
tui.terminal.write("q")
const quit = await Promise.race([tui.exited, Bun.sleep(5000).then(() => "still running")])
report("the terminal app quits", quit === 0, String(quit))
if (quit === "still running") tui.kill("SIGKILL")
screen = ""
const book = Bun.spawn([...program, "--tui", path.join(books, "Paper Boats.epub")], { env: { ...here, TERM: "xterm-256color" }, terminal } as any)
for (let i = 0; i < 40 && !screen.includes("burned"); i++) await Bun.sleep(200)
report("a book given to it is opened", screen.includes("burned"))
book.kill()
await book.exited

// A server and another computer, both on this one.
const PORT = "17390"
const server = Bun.spawn([...program, "serve", "--local", "--port", PORT, books], { env: here, stdin: "ignore", stdout: "pipe", stderr: "inherit" })
report("a server starts", !!(await hear(server, /Only paired devices/)))
const there = await computer("there", [])
const ask = () => Bun.spawn([...program, "pair"], { env: here, stdin: "ignore", stdout: "pipe", stderr: "inherit" })
let pair = ask()
let code = (await hear(pair, /connect (\S+) (\S+)/))?.slice(1)
// The server says it starts a moment before it does.
for (let i = 0; i < 5 && !code; i++) { await Bun.sleep(1000); pair = ask(); code = (await hear(pair, /connect (\S+) (\S+)/))?.slice(1) }
if (code) {
  const met = await run(there, ["connect", code[0], code[1]])
  report("another computer pairs with it", met.code === 0, met.stdout + met.stderr)
  const known = await run(here, ["devices"])
  report("the server knows it", known.code === 0 && known.stdout.trim().length > 0, known.stderr)
} else report("another computer pairs with it", false, "no code was shown")
await Promise.race([pair.exited, Bun.sleep(5000)])
pair.kill()

if (process.env.SMOKE_FAR === "1") {
  // One that is told no address has to find it over the public meeting point.
  const open = Bun.spawn([...program, "serve", "--local", "--anywhere", "--port", "17490", books], { env: await computer("open", [books]), stdin: "ignore", stdout: "pipe", stderr: "inherit" })
  await hear(open, /Only paired devices/)
  await Bun.sleep(2000)
  const asked = Bun.spawn([...program, "pair"], { env: await computer("open", [books]), stdin: "ignore", stdout: "pipe", stderr: "inherit" })
  const far = (await hear(asked, /connect ([0-9A-Z-]{19})\s/))?.[1]
  const met = far ? await run(await computer("away", []), ["connect", far], 90000) : null
  report("another computer pairs with it from anywhere", met?.code === 0, met ? met.stdout + met.stderr : "no code was shown")
  asked.kill()
  open.kill("SIGTERM")
  await Promise.race([open.exited, Bun.sleep(5000)])
}
server.kill("SIGTERM")
const ended = await Promise.race([server.exited, Bun.sleep(10000).then(() => "still running")])
report("the server stops when asked", windows ? ended !== "still running" : ended === 0, String(ended))
if (ended === "still running") server.kill("SIGKILL")

if (process.env.SMOKE_WINDOW === "1") {
  // So that the icon in the menu bar or the tray is there.
  await Bun.write(path.join(top, "here", "config", "redwell", "settings.txt"), "theme = light\nclose = tray\n")
  const app = Bun.spawn([...program, path.join(books, "Three Lamps.epub")], { env: here, stdin: "ignore", stdout: "inherit", stderr: "inherit" })
  const early = await Promise.race([app.exited, Bun.sleep(windows ? 30000 : 12000).then(() => null)])
  report("a window stays open", early === null, String(early ?? ""))
  const file = path.join(out, "screen.png")
  const photo = windows
    ? ["powershell", "-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $p=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size); $p.Save('${file}')`]
    : ["screencapture", "-x", file]
  await Bun.spawn(photo, { stdout: "inherit", stderr: "inherit" }).exited
  if (windows) {
    // What the volume flyout and the media keys are given.
    const ask = `Add-Type -AssemblyName System.Runtime.WindowsRuntime
$as = [WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | select -First 1
function Get-Now($op, $t) { $k = $as.MakeGenericMethod($t).Invoke($null, @($op)); [void]$k.Wait(5000); $k.Result }
$m = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
foreach ($s in (Get-Now ($m::RequestAsync()) $m).GetSessions()) { (Get-Now ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime])) | select Title, Artist, AlbumTitle | Out-String }`
    const got = Bun.spawn(["powershell", "-NoProfile", "-Command", ask], { stdout: "pipe", stderr: "pipe" })
    const said = (await new Response(got.stdout).text()) + (await new Response(got.stderr).text())
    report("Windows knows what is open", said.includes("Three Lamps"), said.replace(/\s+/g, " ").slice(0, 400))
  }
  if (windows && early === null) await fingers(path.join(top, "here"), out)
  // A second one only brings up the first.
  const second = await run(here, [], 15000)
  report("a second start leaves it to the first", early !== null || second.code === 0, `code ${second.code}`)
  app.kill("SIGTERM")
  await Promise.race([app.exited, Bun.sleep(5000).then(() => app.kill("SIGKILL"))])
}

await Bun.sleep(500)
await rm(top, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
console.log(bad ? `${bad} failed` : "all good")
process.exit(bad ? 1 : 0)

/** A made-up touchscreen: turns a page of the open book, goes back to the shelf and scrolls it. */
async function fingers(home: string, out: string) {
  const { dlopen, ptr } = await import("bun:ffi")
  const { symbols: user32 } = dlopen("user32.dll", {
    InitializeTouchInjection: { args: ["u32", "u32"], returns: "i32" },
    InjectTouchInput: { args: ["u32", "ptr"], returns: "i32" },
    FindWindowW: { args: ["ptr", "ptr"], returns: "u64" },
    GetClientRect: { args: ["u64", "ptr"], returns: "i32" },
    ClientToScreen: { args: ["u64", "ptr"], returns: "i32" },
    SetForegroundWindow: { args: ["u64"], returns: "i32" },
    WindowFromPoint: { args: ["i64"], returns: "u64" },
    GetDpiForWindow: { args: ["u64"], returns: "u32" },
  })
  const window = user32.FindWindowW(ptr(Buffer.from("BloodUiWindowClass\0", "utf16le")), null)
  const size = new Int32Array(4), corner = new Int32Array(2)
  user32.GetClientRect(window, ptr(size))
  user32.ClientToScreen(window, ptr(corner))
  const [w, h] = [size[2], size[3]]
  const point = user32.GetDpiForWindow(window) / 96
  if (!user32.InitializeTouchInjection(1, 3)) return report("Windows takes a made-up finger", false)
  user32.SetForegroundWindow(window)
  await Bun.sleep(500)
  // A new Windows may still show its own first questions over everything.
  const middle = (BigInt(corner[1] + (h >> 1)) << 32n) | BigInt(corner[0] + (w >> 1))
  if (BigInt(user32.WindowFromPoint(middle)) !== BigInt(window)) return console.log("note a finger was not tried: something else lies over the window")
  let taken = true
  // POINTER_TOUCH_INFO. The flags: in range, in contact, and going down, moving or up.
  const touch = (flags: number, x: number, y: number) => {
    const b = Buffer.alloc(144), px = Math.round(corner[0] + x), py = Math.round(corner[1] + y)
    b.writeUInt32LE(2, 0); b.writeUInt32LE(flags, 12); b.writeInt32LE(px, 32); b.writeInt32LE(py, 36)
    b.writeUInt32LE(7, 100); b.writeInt32LE(px - 2, 104); b.writeInt32LE(py - 2, 108); b.writeInt32LE(px + 2, 112); b.writeInt32LE(py + 2, 116)
    b.writeUInt32LE(90, 136); b.writeUInt32LE(512, 140)
    if (!user32.InjectTouchInput(1, ptr(b))) taken = false
  }
  const drag = async (x: number, y: number, tx: number, ty: number, steps = 12) => {
    touch(0x10006, x, y)
    for (let i = 1; i <= steps; i++) { await Bun.sleep(16); touch(0x20006, x + ((tx - x) * i) / steps, y + ((ty - y) * i) / steps) }
    await Bun.sleep(16)
    touch(0x40000, tx, ty)
  }
  const photo = async (name: string) => {
    const file = path.join(out, `${name}.png`)
    await Bun.spawn(["powershell", "-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $p=New-Object Drawing.Bitmap ${w},${h}; [Drawing.Graphics]::FromImage($p).CopyFromScreen(${corner[0]},${corner[1]},0,0,$p.Size); $p.Save('${file}')`], { stdout: "inherit", stderr: "inherit" }).exited
    return Bun.hash(await Bun.file(file).bytes())
  }
  // The book is closed, in the middle.
  const seen = [await photo("touch-0-before")]
  const step = async (what: string, name: string) => { await Bun.sleep(4000); seen.push(await photo(name)); report(what, taken && seen.at(-1) !== seen.at(-2), `${w}x${h}`) }
  await drag(w * 0.6, h * 0.5, w * 0.2, h * 0.5); await step("a finger turns a page", "touch-1-page")
  await drag(24 * point, 20 * point, 24 * point, 20 * point, 1); await step("a finger presses a button", "touch-2-shelf")
  await drag(w * 0.5, h * 0.8, w * 0.5, h * 0.4); await step("a finger scrolls the shelf", "touch-3-scrolled")
}

function epub(title: string, author: string, color: number, chapters: number) {
  const page = (head: string, body: string) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${head}</h1>${body}</body></html>`
  const line = "The lamp burned low over the table, and somebody turned another page to see what came next. "
  const names = Array.from({ length: chapters }, (_, i) => `c${i + 1}`)
  return zip([
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ["OEBPS/book.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language><meta name="cover" content="cover"/></metadata><manifest><item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/><item id="nav" href="text/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${names.map((n) => `<item id="${n}" href="text/${n}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${names.map((n) => `<itemref idref="${n}"/>`).join("")}</spine></package>`],
    ["OEBPS/text/nav.xhtml", `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${names.map((n, i) => `<li><a href="${n}.xhtml">Chapter ${i + 1}</a></li>`).join("")}</ol></nav></body></html>`],
    ["OEBPS/images/cover.png", cover(color)],
    ...names.map((n, i): [string, string] => [`OEBPS/text/${n}.xhtml`, page(`Chapter ${i + 1}`, Array.from({ length: 24 }, (_, k) => `<p>${line.repeat(1 + ((k + i) % 4))}<i>It was late.</i> It was <b>very</b> late.</p>`).join(""))]),
  ])
}

// A frame and a disc on one color.
function cover(color: number) {
  const w = 400, h = 600
  const rows = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const edge = Math.min(x, y, w - 1 - x, h - 1 - y)
    const light = (edge > 18 && edge < 24) || Math.hypot(x - 200, y - 230) < 90
    for (let c = 0; c < 3; c++) rows[y * (1 + w * 3) + 1 + x * 3 + c] = light ? [236, 214, 160][c] : ((color >> (16 - 8 * c)) & 255)
  }
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data])
    const b = Buffer.alloc(body.length + 8)
    b.writeUInt32BE(data.length, 0); body.copy(b, 4); b.writeUInt32BE(Bun.hash.crc32(body), body.length + 4)
    return b
  }
  const head = Buffer.from([0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255, 8, 2, 0, 0, 0])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))])
}

function zip(files: [string, string | Buffer][]) {
  const parts: Buffer[] = [], list: Buffer[] = []
  let at = 0
  for (const [name, content] of files) {
    const data = Buffer.from(content as string), n = Buffer.from(name), sum = Bun.hash.crc32(data)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(sum, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt32LE(sum, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42)
    parts.push(head, n, data); list.push(entry, n)
    at += head.length + n.length + data.length
  }
  const size = list.reduce((a, b) => a + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...list, end])
}
