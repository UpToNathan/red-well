// bun npm/publish.ts [--really]   sends the packages in npm/dist to npm, the one people install last, so
// that it never asks for something that is not there yet. Without --really it only says what it would do.
// What npm already has is skipped, so a run that broke off can be started again.
import { $ } from "bun"
import { existsSync } from "node:fs"
import path from "node:path"

const dist = path.join(import.meta.dir, "dist")
const really = process.argv.includes("--really")
const main = await Bun.file(path.join(dist, "redwell/package.json")).json()
  .catch(() => { throw new Error("run `bun npm/pack.ts main` first") })
const file = (name: string) => path.join(dist, `${name.replace("@", "").replace("/", "-")}-${main.version}.tgz`)
const all = [...Object.keys(main.optionalDependencies), main.name]
const missing = all.filter((n) => !existsSync(file(n)))
if (missing.length) throw new Error(`not packed: ${missing.join(", ")}`)

for (const name of all) {
  const there = await $`npm view ${name}@${main.version} version`.nothrow().quiet()
  if (there.stdout.toString().trim() === main.version) { console.log(`${name} ${main.version} is there already`); continue }
  if (!really) { console.log(`would publish ${path.basename(file(name))}`); continue }
  // With the terminal itself: npm asks for the second factor only when it sees one.
  const sent = Bun.spawnSync(["npm", "publish", file(name), "--access", "public"], { stdio: ["inherit", "inherit", "inherit"] })
  if (!sent.success) throw new Error(`${name} was not published; the ones before it were`)
}
