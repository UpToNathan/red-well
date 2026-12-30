// bun npm/wgpu.ts TARGET: puts wgpu, which draws the shelves, where a build of pkg/scene looks for it.
// Only the static library, so it ends up inside the program.
import { $ } from "bun"
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"

const VERSION = "v29.0.1.1"
const FILES: Record<string, [string, string]> = {
  "linux-x64": ["linux-x86_64", "95a4d90c071005a98d03eab348beaa6b07e16eb00d1dcdb9f8348f75eb97ec5a"],
  "linux-arm64": ["linux-aarch64", "015fcdf1dbae82e614a783cc38017e5399ae0927a889fe9b69c9b664bc61b47a"],
  "macos-x64": ["macos-x86_64", "8e2f7378548ddd0e2cf21e7d864dda46e953f0af724855a33778b85ead206d41"],
  "macos-arm64": ["macos-aarch64", "a5797a37b1adf720bcd5dcffb291edbbd5b7b14be0a3874c28e6393a655a7a3e"],
  "windows-x64": ["windows-x86_64-msvc", "7e67d7445c42aeb85e30f88930fd8d7d83ee769e3390aeb1ada75ebf3cf78132"],
}

const target = process.argv[2]
const file = FILES[target]
if (!file) throw new Error(`usage: bun npm/wgpu.ts ${Object.keys(FILES).join("|")}`)
const url = `https://github.com/gfx-rs/wgpu-native/releases/download/${VERSION}/wgpu-${file[0]}-release.zip`
const got = await fetch(url)
if (!got.ok) throw new Error(`${url}: ${got.status}`)
const zip = Buffer.from(await got.arrayBuffer())
if (new Bun.CryptoHasher("sha256").update(zip).digest("hex") !== file[1]) throw new Error(`${url} is not the file it was`)

const vendor = path.resolve(import.meta.dir, "../pkg/scene/vendor")
await rm(vendor, { recursive: true, force: true })
await mkdir(vendor, { recursive: true })
const name = path.join(vendor, "wgpu.zip")
await Bun.write(name, zip)
const lib = target.startsWith("windows") ? "lib/wgpu_native.lib" : "lib/libwgpu_native.a"
const wanted = ["include/webgpu/webgpu.h", "include/webgpu/wgpu.h", lib]
if (process.platform === "win32") await $`${process.env.SystemRoot}/System32/tar.exe -xf ${name} -C ${vendor} ${wanted}`
else await $`unzip -q ${name} ${wanted} -d ${vendor}`
await rm(name)
