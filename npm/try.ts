// bun npm/try.ts [npm|npx|bun|pnpm|yarn|berry ...]   installs the packages in npm/dist with each of these, as
// people would, and starts what they installed. A small registry on this computer hands them out, install
// scripts are off, and everything lands in one temporary folder. `KEEP=1` keeps it and says where it is.
// `SMOKE=OUT` puts what npm installed through smoke.ts.
import { existsSync } from "node:fs"
import { mkdir, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const dist = path.join(import.meta.dir, "dist")
const windows = process.platform === "win32"
const top = path.join(os.tmpdir(), `redwell-try-${process.pid}`)
await mkdir(top, { recursive: true })

const packages = new Map<string, { about: any; file: string; sum: string }>()
for (const f of (await readdir(dist)).filter((f) => f.endsWith(".tgz"))) {
  const file = path.join(dist, f)
  const bytes = await Bun.file(file).bytes()
  const about = await (await new Bun.Archive(bytes).files()).get("package/package.json")!.json()
  packages.set(about.name, { about, file, sum: "sha512-" + new Bun.CryptoHasher("sha512").update(bytes).digest("base64") })
}
const main = packages.get("redwell")!
for (const name of Object.keys(main.about.optionalDependencies)) if (!packages.has(name)) console.log(`note: ${name} is not packed here`)

const registry = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const at = decodeURIComponent(new URL(req.url).pathname).slice(1)
    if (at.startsWith("files/")) { console.log(`     fetched ${at.slice(6)}`); return new Response(Bun.file(path.join(dist, path.basename(at)))) }
    const p = packages.get(at)
    if (!p) return new Response("{}", { status: 404 })
    const v = p.about.version
    return Response.json({ name: at, "dist-tags": { latest: v }, time: { [v]: "2020-01-01T00:00:00.000Z" }, versions: { [v]: { ...p.about, _id: `${at}@${v}`, dist: { tarball: `${registry.url}files/${path.basename(p.file)}`, integrity: p.sum } } } })
  },
})
const REG = registry.url.href

const clean: Record<string, string> = {}
for (const [k, v] of Object.entries(process.env)) if (v && !/^(npm_|bun_|pnpm_|yarn_|xdg_)/i.test(k)) clean[k] = v

/** Runs one command in a folder of its own, with nothing of the user's. */
async function run(dir: string, cmd: string[], more: Record<string, string> = {}) {
  await mkdir(dir, { recursive: true })
  const env = { ...clean, HOME: dir, USERPROFILE: dir, APPDATA: path.join(dir, "appdata"), LOCALAPPDATA: path.join(dir, "local"), npm_config_cache: path.join(dir, "cache"), npm_config_update_notifier: "false", ...more }
  const p = Bun.spawn(cmd, { cwd: dir, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { stdout, stderr, code }
}

const cmd = (name: string) => (windows ? `${name}.cmd` : name)
/** pnpm and yarn, from the real registry. pnpm puts its own program in place with an install script. */
async function tool(pkg: string, bin: string) {
  const dir = path.join(top, `tool-${bin}-${pkg.replace(/\W/g, "")}`)
  const got = await run(dir, [cmd("npm"), "install", "--prefix", dir, `--ignore-scripts=${bin !== "pnpm"}`, pkg])
  if (got.code !== 0) throw new Error(got.stderr)
  return path.join(dir, "node_modules", ".bin", cmd(bin))
}

const WAYS: Record<string, (dir: string) => Promise<{ got: any; start: string[]; env?: Record<string, string> }>> = {
  async npm(dir) {
    const got = await run(dir, [cmd("npm"), "install", "-g", "redwell", "--prefix", dir, "--registry", REG, "--ignore-scripts"])
    return { got, start: [path.join(dir, windows ? "" : "bin", cmd("redwell"))] }
  },
  async npx(dir) {
    return { got: null, start: [cmd("npx"), "--yes", "--registry", REG, "--ignore-scripts", "redwell"] }
  },
  async bun(dir) {
    const env = { BUN_INSTALL: path.join(dir, "bun"), BUN_INSTALL_CACHE_DIR: path.join(dir, "cache"), BUN_CONFIG_REGISTRY: REG }
    const got = await run(dir, [process.execPath, "add", "-g", "redwell", "--ignore-scripts"], env)
    return { got, start: [path.join(dir, "bun", "bin", windows ? "redwell.exe" : "redwell")] }
  },
  async pnpm(dir) {
    const home = path.join(dir, "pnpm")
    // Its programs are in one folder or the other, by version.
    const env = { PNPM_HOME: home, PATH: [home, path.join(home, "bin"), clean.PATH ?? clean.Path].join(path.delimiter) }
    const got = await run(dir, [await tool("pnpm", "pnpm"), "add", "-g", "redwell", "--registry", REG, "--ignore-scripts", "--store-dir", path.join(dir, "store")], env)
    const bin = [home, path.join(home, "bin")].map((d) => path.join(d, cmd("redwell"))).find((f) => existsSync(f))
    return { got, start: [bin ?? "missing"], env }
  },
  async yarn(dir) {
    // Its option for the registry does not count for global installs.
    const env = { YARN_REGISTRY: REG }
    const got = await run(dir, [await tool("yarn@1", "yarn"), "global", "add", "redwell", "--prefix", dir, "--global-folder", path.join(dir, "global"), "--ignore-scripts", "--cache-folder", path.join(dir, "cache"), "--non-interactive"], env)
    return { got, start: [path.join(dir, windows ? "" : "bin", cmd("redwell"))] }
  },
  // The newer yarn, which keeps packages in archives and has no global installs.
  async berry(dir) {
    const env = { YARN_NPM_REGISTRY_SERVER: REG.replace(/\/$/, ""), YARN_UNSAFE_HTTP_WHITELIST: "127.0.0.1", YARN_ENABLE_SCRIPTS: "false", YARN_ENABLE_TELEMETRY: "false", YARN_ENABLE_IMMUTABLE_INSTALLS: "false", YARN_ENABLE_GLOBAL_CACHE: "false", YARN_NPM_MINIMAL_AGE_GATE: "0" }
    const yarn = await tool("@yarnpkg/cli-dist@4", "yarn")
    await Bun.write(path.join(dir, "package.json"), `{"name":"try","private":true}\n`)
    await Bun.write(path.join(dir, "yarn.lock"), "")
    const got = await run(dir, [yarn, "add", "redwell"], env)
    return { got, start: [yarn, "redwell"], env }
  },
}

let bad = 0
for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(WAYS)) {
  const dir = path.join(top, name)
  await mkdir(dir, { recursive: true })
  try {
    const { got, start, env } = await WAYS[name](dir)
    if (got && got.code !== 0) throw new Error(`install ended with ${got.code}\n${got.stdout}${got.stderr}`)
    const version = await run(dir, [...start, "--version"], env)
    if (version.stdout.trim() !== main.about.version) throw new Error(`--version: ${version.code} ${version.stdout}${version.stderr}`)
    // Arguments go through, and so does the code it ends with.
    const wrong = await run(dir, [...start, "connect", "one", "two words"], env)
    if (wrong.code !== 2 || !wrong.stderr.includes("not a pairing code")) throw new Error(`exit code ${wrong.code}, not 2\n${wrong.stderr}`)
    console.log(`ok   ${name}`)
    if (process.env.KEEP) console.log(`     ${start.join(" ")}`)
    if (process.env.SMOKE && name === "npm") {
      const smoke = [process.execPath, path.join(import.meta.dir, "smoke.ts"), process.env.SMOKE, ...start]
      if ((await Bun.spawn(smoke, { stdin: "ignore", stdout: "inherit", stderr: "inherit" }).exited) !== 0) throw new Error("smoke.ts found something")
    }
  } catch (e) {
    bad++
    console.log(`FAIL ${name}: ${(e as Error).message}`)
  }
}
registry.stop(true)
if (process.env.KEEP) console.log(top)
else await rm(top, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
process.exit(bad ? 1 : 0)
