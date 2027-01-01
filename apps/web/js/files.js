// The app's files. Books are on the site and come when they are read: a small one whole, an audiobook
// in parts. What the app writes is kept in memory and given to the page, which keeps it in the browser.
import { CTL } from './shared.js'

const NOENT = -2, EXIST = -17, NOTDIR = -20, ISDIR = -21, INVAL = -22, NOTEMPTY = -39, IO = -5
export const PART = 1048576   // what the app counts an arriving audiobook in

export class Files {
  constructor({ ctl, library, kept, fonts, keep, want }) {
    this.ctl = ctl; this.keep = keep; this.want = want
    this.at = new Map()       // path: { bytes, size, ms, url, front, parts }
    this.folders = new Set(['/', '/home', '/books', '/fonts'])
    this.fds = new Map(); this.next = 3
    const add = (path, f) => { this.at.set(path, f); this.folder(path.slice(0, path.lastIndexOf('/')) || '/') }
    for (const f of library.files) {
      add(f.path, { path: f.path, size: f.size, ms: f.ms ?? 0, url: f.url, room: f.room, front: f.front ?? 0, parts: f.front ? [] : null })
      // The app sees from this which parts of an audiobook are here. Looking at one brings it.
      if (f.front) add(`${f.path}.have`, { size: Math.ceil(f.size / PART), ms: f.ms ?? 0, have: f.path })
    }
    for (const f of library.files) if (f.text !== undefined) { const b = new TextEncoder().encode(f.text); Object.assign(this.at.get(f.path), { bytes: b, size: b.length }) }
    let c = null
    for (const f of library.files) if (f.picture) {
      const { width: w, height: h } = f.picture, b = new Uint8Array(8 + w * h * 4)
      c ??= new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
      if (c.canvas.width < w || c.canvas.height < h) { c.canvas.width = Math.max(w, c.canvas.width); c.canvas.height = Math.max(h, c.canvas.height) }
      c.drawImage(f.picture, 0, 0)
      new Uint32Array(b.buffer, 0, 2).set([w, h]); b.set(c.getImageData(0, 0, w, h).data, 8)
      f.picture.close(); this.at.get(f.path).bytes = b
    }
    for (const f of fonts) add(f.path, { path: f.path, size: f.size, ms: 0, room: f.room })
    // What the site says about its books is newer than what this browser noted down about them.
    for (const [path, v] of kept) if (!path.startsWith('/home/cache/') || !this.at.has(path)) add(path, { bytes: v.bytes, size: v.bytes.length, ms: v.ms, mine: true })
  }

  folder(path) {
    if (this.at.has(path)) return NOTDIR
    for (let p = path; p && p !== '/'; p = p.slice(0, p.lastIndexOf('/'))) this.folders.add(p)
    return 0
  }

  /** All of a file that the page brings, or the start of an audiobook. Waits for it. */
  bytes(f) {
    if (f.bytes) return f.bytes
    if (!f.room) return null
    const flag = new Int32Array(f.room, 0, 1)
    for (let t = 0; t < 3; t++) {
      if (Atomics.load(flag, 0) !== 1) { Atomics.compareExchange(flag, 0, -1, 0); this.want({ path: f.path }); while (Atomics.load(flag, 0) === 0) Atomics.wait(flag, 0, 0, 1000) }
      if (Atomics.load(flag, 0) === 1) return f.bytes = new Uint8Array(f.room, 8)
    }
    return null
  }

  /** Whether a file is still on its way, for those who would rather not wait for it. Asking brings it. */
  coming(f) {
    if (!f?.room || f.bytes) return false
    const flag = new Int32Array(f.room, 0, 1), n = Atomics.load(flag, 0)
    if (n === 1) return false
    if (!f.asked || n < 0) { f.asked = true; Atomics.compareExchange(flag, 0, -1, 0); this.want({ path: f.path }) }
    return true
  }

  /** Whether part `n` of an audiobook is here. If not it is asked for, and so are the ones after it. */
  have(f, n) {
    const last = Math.ceil(f.size / PART)
    for (let i = n; i < n + 3 && i < last; i++) {
      const p = f.parts[i]
      // Asked for again when it did not come.
      if (p && Atomics.load(p.flag, 0) >= 0) continue
      const size = Math.min(PART, f.size - i * PART), sab = new SharedArrayBuffer(size + 8)
      f.parts[i] = { flag: new Int32Array(sab, 0, 1), bytes: new Uint8Array(sab, 8, size) }
      this.want({ url: `${f.url}/${i}`, size, sab })
    }
    // About a quarter of an hour of sound stays.
    for (let i = 0; i < f.parts.length; i++) if (f.parts[i] && (i < n - 2 || i > n + 12)) f.parts[i] = undefined
    return Atomics.load(f.parts[n].flag, 0) === 1
  }

  stat(path, out) {
    const p = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
    if (p.endsWith('.coming')) return this.coming(this.at.get(p.slice(0, -7))) ? (out.fill(0n), 1) : NOENT
    const f = this.at.get(p)
    if (f) { out[0] = BigInt(f.size); out[1] = BigInt(f.ms) * 1000000n; out[2] = BigInt(f.front || f.size); return 1 }
    if (this.folders.has(p)) { out[0] = 0n; out[1] = 0n; out[2] = 0n; return 2 }
    return NOENT
  }

  open(path, bits) {
    if (this.folders.has(path)) return ISDIR
    let f = this.at.get(path)
    if (f && bits & 2) return EXIST
    if (!f) {
      if (!(bits & 1)) return NOENT
      if (!this.folders.has(path.slice(0, path.lastIndexOf('/')) || '/')) return NOENT
      this.at.set(path, f = { bytes: new Uint8Array(0), size: 0, ms: Date.now(), mine: true })
      this.changed(path)
    } else if (bits & 4) { f.bytes = new Uint8Array(0); f.size = 0; f.ms = Date.now(); f.mine = true; this.changed(path) }
    const fd = this.next++
    this.fds.set(fd, { f, path, at: bits & 8 ? f.size : 0 })
    return fd
  }
  close(fd) { return this.fds.delete(fd) ? 0 : INVAL }
  size(fd) { const o = this.fds.get(fd); return o ? o.f.size : INVAL }

  read(fd, at, out) {
    const o = this.fds.get(fd)
    if (!o) return INVAL
    const f = o.f, from = at < 0 ? o.at : at
    const n = Math.max(0, Math.min(out.length, f.size - from))
    if (n === 0) return 0
    if (f.have) { const b = this.at.get(f.have); for (let i = 0; i < n; i++) out[i] = this.have(b, from + i) ? 1 : 0 }
    else if (f.parts) {
      if (from + n <= f.front) { const s = this.bytes(f); if (!s) return IO; out.set(s.subarray(from, from + n)) }
      else for (let k = 0; k < n;) {
        const i = Math.floor((from + k) / PART), a = from + k - i * PART, take = Math.min(n - k, PART - a)
        for (let t = 0; !this.have(f, i); t++) { if (t > 100) return IO; Atomics.wait(f.parts[i].flag, 0, 0, 200) }
        out.set(f.parts[i].bytes.subarray(a, a + take), k); k += take
      }
    } else { const b = this.bytes(f); if (!b) return IO; out.set(b.subarray(from, from + n)) }
    if (at < 0) o.at += n
    return n
  }

  write(fd, at, bytes) {
    const o = this.fds.get(fd)
    if (!o) return INVAL
    const f = o.f, from = at < 0 ? o.at : at, end = from + bytes.length
    const had = this.bytes(f) ?? new Uint8Array(0)
    if (end > had.length) { const b = new Uint8Array(end); b.set(had); f.bytes = b }
    f.bytes.set(bytes, from); f.size = f.bytes.length; f.ms = Date.now(); f.mine = true
    if (at < 0) o.at = end
    this.changed(o.path)
    return bytes.length
  }
  cut(fd, len) {
    const o = this.fds.get(fd)
    if (!o) return INVAL
    const b = new Uint8Array(len); b.set((this.bytes(o.f) ?? b).subarray(0, len))
    o.f.bytes = b; o.f.size = len; this.changed(o.path)
    return 0
  }

  remove(path, tree) {
    if (this.at.delete(path)) { this.keep(path, null); return 0 }
    if (!this.folders.has(path)) return NOENT
    const inside = [...this.at.keys()].filter(p => p.startsWith(`${path}/`))
    if (!tree && inside.length) return NOTEMPTY
    for (const p of inside) { this.at.delete(p); this.keep(p, null) }
    for (const d of [...this.folders]) if (d === path || d.startsWith(`${path}/`)) this.folders.delete(d)
    return 0
  }
  rename(from, to) {
    const f = this.at.get(from)
    if (!f) return NOENT
    this.at.delete(from); this.at.set(to, f); f.mine = true
    this.keep(from, null); this.changed(to)
    return 0
  }
  list(path) {
    const dir = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
    if (!this.folders.has(dir)) return null
    const start = dir === '/' ? '/' : `${dir}/`, names = []
    for (const d of this.folders) if (d !== '/' && d.startsWith(start) && !d.slice(start.length).includes('/')) names.push(`${d.slice(start.length)}/`)
    for (const p of this.at.keys()) if (p.startsWith(start) && !p.slice(start.length).includes('/')) names.push(p.slice(start.length))
    return names.join('\n')
  }
  touch(path, ms) { const f = this.at.get(path); if (!f) return NOENT; f.ms = ms; if (f.mine) this.changed(path); return 0 }

  changed(path) { const f = this.at.get(path); if (f?.bytes) this.keep(path, { bytes: f.bytes, ms: f.ms }) }
}
