// Puts the web version together: node site.mjs OUT WASM BOOKS FONTS [STATE] [KEPT]
//   BOOKS  a folder of books, as the app has them; what is in a folder named _something stays out
//   FONTS  a folder with the .ttf files named in `FACES`
//   STATE  the app's state folder for those books, for the links between voice and text; or -
//   KEPT   what `redwell.kept()` gave in a browser that showed this site with nothing kept: what the
//          app found out about the books. With it, no book is fetched before it is opened.
// Audiobooks are copied so that their index comes first, with their chapters beside them. Their sound is
// cut into pieces of the size the app asks for, each a small file of its own: any static host can serve
// those, without ranges and below its limit for one file. The whole copies stay in OUT.sound.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync as run } from 'node:child_process'
import { PART } from './js/files.js'

const [out, wasm, books, fontDir, state, kept] = process.argv.slice(2), here = import.meta.dirname
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to) }

for (const f of fs.readdirSync(path.join(here, 'js'))) copy(path.join(here, 'js', f), path.join(out, 'js', f))
copy(path.join(here, '../../pkg/scene/linux/scene.wgsl'), path.join(out, 'js/scene.wgsl'))
copy(path.join(here, 'index.html'), path.join(out, 'index.html'))
copy(path.join(here, '../../assets/red-well.svg'), path.join(out, 'red-well.svg'))
// What the page needs its server to send, as Cloudflare and Netlify read it; serve.mjs does too.
copy(path.join(here, '_headers'), path.join(out, '_headers'))
if (path.resolve(wasm) !== path.resolve(out, 'redwell.wasm')) copy(wasm, path.join(out, 'redwell.wasm'))

// --- Fonts. Those marked `first` are there before the first frame.
const FACES = [
  ['Bellona Sans', 'BellonaSans', [['Regular', 400], ['Medium', 500], ['SemiBold', 600]], true],
  ['Bellona Serif', 'BellonaSerif', [['Regular', 400], ['Italic', 400, true], ['SemiBold', 600], ['Bold', 700], ['BoldItalic', 700, true]], true],
]
const fonts = []
for (const [family, file, styles, first] of FACES) for (const [style, weight, italic] of styles) {
  const from = path.join(fontDir, `${file}-${style}.ttf`)
  copy(from, path.join(out, 'fonts', path.basename(from)))
  fonts.push({ path: `/fonts/${path.basename(from)}`, url: `fonts/${path.basename(from)}`, family, weight, italic: !!italic, first: !!first, size: fs.statSync(from).size })
}

// --- Books
/** Where the sound of an M4B starts, when its index is before it; 0 when it is not. */
const front = file => {
  const fd = fs.openSync(file), b = Buffer.alloc(16), size = fs.fstatSync(fd).size
  let index = false, at = 0
  while (at < size) {
    fs.readSync(fd, b, 0, 16, at)
    const kind = b.toString('latin1', 4, 8), n = b.readUInt32BE(0), len = n === 1 ? Number(b.readBigUInt64BE(8)) : n || size - at
    if (kind === 'moov') index = true
    if (kind === 'mdat') break
    at += len
  }
  fs.closeSync(fd)
  return index ? at : 0
}
const files = [{ path: '/home/config/redwell/library.txt', text: '/books\n', ms: 0 }]
for (const e of fs.readdirSync(books, { recursive: true, withFileTypes: true })) {
  if (!e.isFile() || !/\.(epub|m4b)$/.test(e.name)) continue
  const from = path.join(e.parentPath, e.name), rel = path.relative(books, from)
  if (rel.startsWith('_')) continue
  const epub = rel.endsWith('.epub'), to = path.join(epub ? out : `${out}.sound`, 'books', rel), at = `/books/${rel}`, url = `books/${rel.split('/').map(encodeURIComponent).join('/')}`
  const ms = Math.floor(fs.statSync(from).mtimeMs)
  const fresh = !fs.existsSync(to) || fs.statSync(to).mtimeMs < ms
  if (fresh) {
    if (epub) copy(from, to)
    else { fs.mkdirSync(path.dirname(to), { recursive: true }); run('ffmpeg', ['-v', 'error', '-y', '-i', from, '-map', '0:a:0', '-c', 'copy', '-map_chapters', '-1', '-movflags', '+faststart', '-f', 'mp4', `${to}.part`]); fs.renameSync(`${to}.part`, to) }
  }
  const size = fs.statSync(to).size
  if (epub) { files.push({ path: at, url, size, ms }); continue }
  const start = front(to)
  if (!start) throw new Error(`${rel}: the index is not at the start`)
  // The index is large and packs well: it goes beside the sound, gzipped.
  const head = Buffer.alloc(start), fd = fs.openSync(to)
  const beside = path.join(out, 'books', rel), cut = `${beside}.parts`, last = Math.ceil(size / PART)
  fs.readSync(fd, head, 0, start, 0)
  if (fresh || !fs.existsSync(path.join(cut, `${last - 1}`))) {
    fs.rmSync(cut, { recursive: true, force: true }); fs.mkdirSync(cut, { recursive: true })
    fs.writeFileSync(`${beside}.index`, zlib.gzipSync(head, { level: 9 }))
    for (let i = Math.floor(start / PART); i < last; i++) {
      const b = Buffer.alloc(Math.min(PART, size - i * PART))
      fs.readSync(fd, b, 0, b.length, i * PART); fs.writeFileSync(path.join(cut, `${i}`), b)
    }
  }
  fs.closeSync(fd)
  files.push({ path: at, url: `${url}.parts`, size, ms, front: start, index: `${url}.index` })
  const { chapters } = JSON.parse(run('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', from]))
  const list = chapters.map((c, i) => ({ title: c.tags?.title || `Chapter ${i + 1}`, start_ms: Math.round(c.start_time * 1000), end_ms: Math.round(c.end_time * 1000) }))
  if (list.length) files.push({ path: `${at}.chapters`, text: JSON.stringify(list), ms })
}
if (state && fs.existsSync(path.join(state, 'sync'))) for (const f of fs.readdirSync(path.join(state, 'sync'))) if (f.endsWith('.map.json')) {
  // The real time: the app takes a file from time 0 for one it has read already.
  const from = path.join(state, 'sync', f), { size, mtimeMs } = fs.statSync(from)
  copy(from, path.join(out, 'maps', f))
  files.push({ path: `/home/state/redwell/sync/${f}`, url: `maps/${f}`, size, ms: Math.round(mtimeMs) })
}
if (kept && fs.existsSync(kept)) {
  fs.rmSync(path.join(out, 'covers'), { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'covers'))
  for (const { path: at, ms, bytes } of JSON.parse(fs.readFileSync(kept))) {
    if (!at.startsWith('/home/cache/')) continue
    const b = Buffer.from(bytes, 'base64')
    if (!at.endsWith('.rgba')) { files.push({ path: at, text: b.toString(), ms }); continue }
    // A cover, in pixels behind its size. It travels as a WebP.
    const w = b.readUInt32LE(0), h = b.readUInt32LE(4), name = `${path.basename(at, '.rgba')}.webp`
    if (b.length !== 8 + w * h * 4) throw new Error(`${at}: ${w}x${h} does not fit`)
    run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', '-c:v', 'libwebp', '-quality', '93', '-preset', 'picture', path.join(out, 'covers', name)], { input: b.subarray(8) })
    files.push({ path: at, cover: `covers/${name}`, size: b.length, ms })
  }
}
fs.writeFileSync(path.join(out, 'library.json'), JSON.stringify({ fonts, files }))
console.log(`${files.length} files, ${fonts.length} fonts`)
