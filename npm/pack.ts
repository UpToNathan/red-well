// bun npm/pack.ts TARGET FOLDER   packs the redwell and redwell-sync in FOLDER for one system
// bun npm/pack.ts main            packs what people install, which starts the one for their system
// Both leave a .tgz in npm/dist. The version is the one in apps/redwell/package.blood.
import { $ } from "bun"
import { chmod, copyFile, mkdir, readdir, rm } from "node:fs/promises"
import path from "node:path"

// A scope would go here: "@scope/redwell".
const NAME = "redwell"
// Named as Node names them, so that redwell.cjs finds its package without a table; but npm takes names
// that end in win32-x64 for spam.
const TARGETS: Record<string, { name: string; os: string; cpu: string[]; libc?: string[] }> = {
  "linux-x64": { name: "linux-x64", os: "linux", cpu: ["x64"], libc: ["glibc"] },
  "linux-arm64": { name: "linux-arm64", os: "linux", cpu: ["arm64"], libc: ["glibc"] },
  "macos-x64": { name: "darwin-x64", os: "darwin", cpu: ["x64"] },
  "macos-arm64": { name: "darwin-arm64", os: "darwin", cpu: ["arm64"] },
  "windows-x64": { name: "windows-x64", os: "win32", cpu: ["x64", "arm64"] },
}

const here = import.meta.dir
const root = path.resolve(here, "..")
const version = /version: "([^"]+)"/.exec(await Bun.file(path.join(root, "apps/redwell/package.blood")).text())![1]
const shared = {
  version,
  license: "MIT",
  homepage: "https://github.com/UpToNathan/red-well",
  repository: { type: "git", url: "git+https://github.com/UpToNathan/red-well.git" },
}

const [what, from] = process.argv.slice(2)
if (what === "main") {
  const others = Object.values(TARGETS).map((t) => [`${NAME}-${t.name}`, version])
  await pack(NAME, ["npm/redwell.cjs", "npm/README.md"], {
    description: "Reads EPUBs, plays M4B audiobooks, and highlights each word as it is read aloud",
    keywords: ["epub", "ebook", "reader", "audiobook", "m4b", "tui"],
    bin: { redwell: "redwell.cjs" },
    engines: { node: ">=18" },
    optionalDependencies: Object.fromEntries(others),
  })
} else {
  const t = TARGETS[what]
  if (!t || !from) throw new Error(`usage: bun npm/pack.ts main, or ${Object.keys(TARGETS).join("|")} FOLDER`)
  const end = t.os === "win32" ? ".exe" : ""
  const programs = ["redwell", "redwell-sync"].map((p) => path.join(path.resolve(from), p + end))
  if (t.os === process.platform && t.cpu.includes(process.arch)) {
    const own = (await $`${programs[0]} --version`.text()).trim()
    if (own !== version) throw new Error(`redwell says it is ${own}, package.blood says ${version}`)
  }
  await pack(`${NAME}-${t.name}`, [], {
    description: `Red Well for ${what}. Install ${NAME} instead.`,
    os: [t.os],
    cpu: t.cpu,
    libc: t.libc,
    // Yarn would leave the programs inside an archive.
    preferUnplugged: true,
  }, programs)
}

async function pack(name: string, files: string[], about: object, programs: string[] = []) {
  const dir = path.join(here, "dist", name.replace("/", "-"))
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  for (const f of [...files, "LICENSE", ...(programs.length ? ["npm/NOTICES.md"] : [])]) await copyFile(path.join(root, f), path.join(dir, path.basename(f)))
  if (programs.length) await mkdir(path.join(dir, "bin"))
  for (const p of programs) {
    const to = path.join(dir, "bin", path.basename(p))
    await copyFile(p, to)
    // Downloads between GitHub's jobs lose this.
    await chmod(to, 0o755)
  }
  await Bun.write(path.join(dir, "package.json"), JSON.stringify({ name, ...shared, ...about }, null, 2) + "\n")
  await $`bun pm pack --destination ${path.join(here, "dist")}`.cwd(dir).quiet()
  const made = (await readdir(path.join(here, "dist"))).filter((f) => f.endsWith(`-${version}.tgz`) && f.startsWith(name.replace("@", "").replace("/", "-") + "-" + version))
  const size = (n: number) => (n / 1e6).toFixed(1) + " MB"
  const big = (await Promise.all(programs.map((p) => Bun.file(p).size))).reduce((a, b) => a + b, 0)
  console.log(`${made[0]}: ${size(Bun.file(path.join(here, "dist", made[0])).size)}${big ? `, unpacked ${size(big)}` : ""}`)
}
