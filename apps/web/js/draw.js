// Draws the window on the graphics card, from the lists the app makes for each frame, with Blood's own
// shaders (`ui.wgsl`). Follows `pkg/ui/linux/wgpu_linux.c`, but text comes from the browser: each
// word is drawn once into the atlas and then placed like a letter.
import { CTL, wake } from './shared.js'
import { Fonts, canvas } from './text.js'
import { Shelf } from './shelf.js'

const NONE = 0xFFFFFFFF
const half = new Float32Array(1), halfI = new Int32Array(half.buffer)
const f16 = v => {
  half[0] = v
  const x = halfI[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff
  if (e <= 0) return e < -10 ? s : s | (((m | 0x800000) >> (1 - e)) + 0x1000 >> 13)
  if (e >= 31) return s | 0x7c00
  return s | ((e << 10) + ((m + 0x1000) >> 13))
}
const f16x2 = (a, b) => (f16(a) | (f16(b) << 16)) >>> 0
const LIN = Float32Array.from({ length: 256 }, (_, c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })

onmessage = async ({ data: start }) => {
  const { ctl, canvas: surface, app, library, fontBytes } = start
  const waiting = []
  app.onmessage = ({ data }) => waiting.push(data)

  // A browser that has only just started may not know its graphics card yet.
  const gpu = navigator.gpu
  let adapter = null
  for (let t = 0; gpu && !adapter && t < 6; t++) { if (t) await new Promise(ok => setTimeout(ok, 100 << t)); adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null) }
  const device = await adapter?.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 1 << 28) } }).catch(() => null)
  if (!device) { Atomics.store(ctl, CTL.shelf, -1); wake(ctl); postMessage({ type: 'never' }); return }
  device.lost.then(i => { console.error('the graphics card was lost:', i.message); postMessage({ type: 'never' }) })
  device.onuncapturederror = e => console.error(e.error.message)
  const ATLAS = Math.min(8192, device.limits.maxTextureDimension2D)
  const queue = device.queue, [uiCode, sceneCode] = await Promise.all(['ui.wgsl', 'scene.wgsl'].map(f => fetch(f).then(r => r.text())))

  const plain = gpu.getPreferredCanvasFormat(), format = `${plain}-srgb`
  const ctx = surface.getContext('webgpu')
  ctx.configure({ device, format: plain, viewFormats: [format], alphaMode: 'opaque' })

  // --- Pipelines
  const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT, both = V | F
  const store = { type: 'read-only-storage' }
  const frameLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: both, buffer: { type: 'uniform' } },
    ...[1, 2, 3, 4, 5, 8].map(binding => ({ binding, visibility: both, buffer: store })),
    { binding: 6, visibility: F, texture: {} }, { binding: 7, visibility: F, sampler: {} },
    { binding: 9, visibility: F, buffer: { type: 'uniform' } },
  ] })
  const imageLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: F, texture: {} }, { binding: 1, visibility: F, sampler: {} }] })
  const shader = device.createShaderModule({ code: uiCode })
  for (const m of (await shader.getCompilationInfo()).messages) if (m.type === 'error') console.error(`ui.wgsl:${m.lineNum}: ${m.message}`)
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, hole = { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha', operation: 'add' }
  const pipe = (vs, fs, image, b = over) => device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: image ? [frameLayout, imageLayout] : [frameLayout] }),
    vertex: { module: shader, entryPoint: vs }, fragment: { module: shader, entryPoint: fs, targets: [{ format, blend: { color: b, alpha: b } }] },
    primitive: { topology: 'triangle-list' },
  })
  const [quadPipe, holePipe, glyphPipe, triPipe, strokePipe, imagePipe] = await Promise.all([pipe('quad_vs', 'quad_fs'), pipe('quad_vs', 'vibrancy_fs', false, hole), pipe('glyph_vs', 'glyph_fs'), pipe('tri_vs', 'tri_fs'), pipe('stroke_vs', 'stroke_fs'), pipe('image_vs', 'image_fs', true)])

  // --- Buffers, which grow
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), target = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const atlas = device.createTexture({ size: [ATLAS, ATLAS], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
  const nearest = device.createSampler(), linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const bufs = { 1: null, 2: null, 3: null, 4: null, 5: null, 8: null }
  let group = null
  const fill = (n, data, size) => {
    if (!bufs[n] || bufs[n].size < size) { bufs[n]?.destroy(); bufs[n] = device.createBuffer({ size: Math.max(4096, 2 ** Math.ceil(Math.log2(Math.max(size, 1)))), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); group = null }
    if (size) queue.writeBuffer(bufs[n], 0, data.buffer ?? data, data.byteOffset ?? 0, size)
  }

  // --- Fonts and the atlas
  const fonts = new Fonts(library.fonts, canvas(8, 8)), stage = canvas(2048, 512)
  const given = new Map(fontBytes)
  const faceIn = async path => {
    const f = fonts.list.find(f => f.path === path)
    if (fonts.ready.has(f)) return
    await fonts.take(f, given.get(path) ?? await fetch(new URL(`../${f.url}`, import.meta.url)).then(r => r.arrayBuffer()))
  }
  for (const [path] of fontBytes) await faceIn(path)
  let sprites = new Map(), ax = 4, ay = 4, rowH = 0, stageFont = '', pend = [], sx = 0, sy = 0, srow = 0
  /** New words in this frame, how many are fine, and whether some are not quite in their place yet. */
  let made = 0, rough = false, moving = false
  const MOST = 60, LATER = {}
  /** Words of pages that will be seen soon. */
  let soon = []
  const forget = () => { sprites = new Map(); ax = ay = 4; rowH = 0; pend = []; sx = sy = srow = 0; stage.clearRect(0, 0, 2048, 512) }
  /** Brings what was drawn for the atlas to the card. */
  const flushText = () => {
    if (!pend.length) return
    const h = Math.min(512, sy + srow), px = stage.getImageData(0, 0, 2048, h).data
    for (const p of pend) {
      const row = new Uint8Array(p.w * p.h)
      for (let y = 0; y < p.h; y++) for (let x = 0, o = ((p.sy + y) * 2048 + p.sx) * 4 + 3, t = y * p.w; x < p.w; x++) row[t + x] = px[o + x * 4]
      queue.writeTexture({ texture: atlas, origin: [p.x, p.y] }, row, { bytesPerRow: p.w }, [p.w, p.h])
    }
    stage.clearRect(0, 0, 2048, h); pend = []; sx = sy = srow = 0
  }
  /** The picture of `text`, a part of a pixel (in quarters) to the right. Null when the atlas is full. */
  const sprite = (slot, px, text, sub) => {
    const key = `${slot}|${px}|${sub}|${text}`
    const had = sprites.get(key)
    if (had) return had
    // Each new one takes a while. While much is new at once, as on a page that moves, one drawn for
    // another part of a pixel does for now.
    if (++made > MOST) for (const d of [1, 3, 2]) { const near = sprites.get(`${slot}|${px}|${(sub + d) & 3}|${text}`); if (near) { rough = true; return near } }
    // And while something moves, the rest comes with the next frames rather than hold this one up.
    if (moving && made > MOST * 2) { rough = true; return LATER }
    const f = fonts.face(slot), font = `${px}px ${f.css}`
    if (stageFont !== font) stage.font = stageFont = font
    const m = stage.measureText(text)
    const left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft)) + 1, up = Math.ceil(Math.max(0, m.actualBoundingBoxAscent)) + 1
    let w = left + Math.ceil(Math.max(0, m.actualBoundingBoxRight) + 0.75) + 1, h = up + Math.ceil(Math.max(0, m.actualBoundingBoxDescent)) + 1
    // Places in the atlas go to the card as halves, which far out fall on every fourth pixel only.
    w = Math.min(2044, (w + 3) & ~3); h = Math.min(508, (h + 3) & ~3)
    if (ax + w + 4 > ATLAS) { ax = 4; ay += rowH + 4; rowH = 0 }
    if (ay + h + 4 > ATLAS) return null
    if (sx + w > 2048) { sx = 0; sy += srow; srow = 0 }
    if (sy + h > 512) flushText()
    stage.fillStyle = '#fff'
    stage.fillText(text, sx + left + sub / 4, sy + up)
    pend.push({ x: ax, y: ay, w, h, sx, sy })
    const s = { left, up, w, h, uv: f16x2(ax / ATLAS, ay / ATLAS), uvs: f16x2(w / ATLAS, h / ATLAS), size: f16x2(w, h) }
    sx += w; srow = Math.max(srow, h); ax += w + 4; rowH = Math.max(rowH, h)
    sprites.set(key, s)
    return s
  }

  // --- Images
  const images = new Map()
  const image = ({ id, b, w, h }) => {
    const t = device.createTexture({ size: [w, h], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
    queue.writeTexture({ texture: t }, b, { bytesPerRow: w * 4 }, [w, h])
    images.get(id)?.t.destroy()
    images.set(id, { t, group: device.createBindGroup({ layout: imageLayout, entries: [{ binding: 0, resource: t.createView() }, { binding: 1, resource: linear }] }) })
  }

  // --- A frame
  const byBand = (n, over, band) => {
    const order = [[], []]
    for (let i = 0; i < n; i++) order[over(i) ? 1 : 0].push(i)
    for (const o of order) { let last = 0, sorted = true; for (const i of o) { const b = band(i); if (b < last) { sorted = false; break } last = b } if (!sorted) o.sort((a, b) => band(a) - band(b) || a - b) }
    return order
  }
  /** Puts the records in the order they are drawn in. */
  const arrange = (buf, [off, len], size, over, band, ok) => {
    const src = new Uint32Array(buf, off, len / 4), words = size / 4, n = len / size
    const order = byBand(n, i => over(src, i * words), i => band(src, i * words)).map(o => o.filter(i => ok(src, i * words)))
    const flat = [...order[0], ...order[1]], same = flat.length === n && flat.every((v, i) => v === i)
    let data = src
    if (!same) { data = new Uint32Array(flat.length * words); flat.forEach((i, k) => data.set(src.subarray(i * words, (i + 1) * words), k * words)) }
    const runs = [[], []]
    let at = 0
    order.forEach((o, layer) => { for (const i of o) { const b = band(src, i * words), r = runs[layer].at(-1); if (r && r.band === b) r.n++; else runs[layer].push({ band: b, first: at, n: 1 }); at++ } })
    return { data, size: flat.length * size, runs }
  }

  let glyphBuf = new ArrayBuffer(32 * 4096), gF = new Float32Array(glyphBuf), gU = new Uint32Array(glyphBuf), glyphs = 0
  const room = () => { if ((glyphs + 1) * 32 <= glyphBuf.byteLength) return; const b = new ArrayBuffer(glyphBuf.byteLength * 2); new Uint8Array(b).set(new Uint8Array(glyphBuf)); glyphBuf = b; gF = new Float32Array(b); gU = new Uint32Array(b) }
  const dec = new TextDecoder()
  let letters = new Uint8Array(65536)
  /** The text of a frame, where it can be decoded: not in memory that is shared. */
  const lettersOf = (buf, [off, len]) => { if (letters.length < len) letters = new Uint8Array(len * 2); letters.set(new Uint8Array(buf, off, len)); return letters }

  const corner = (r, dx, dy) => { if (!(r > 0.01 && r < 1e9) || dx >= r || dy >= r) return 0; if ((r - dx) ** 2 + (r - dy) ** 2 <= r * r) return 0; return Math.max(0, r - Math.max(dx, dy)) }

  /** All text of one frame, into `glyphs`. False when the atlas ran full on the way. */
  const layText = (buf, parts, clips, clipN, sc) => {
    const [off, len] = parts[3], n = len / 64, F32 = new Float32Array(buf, off, len / 4), U32 = new Uint32Array(buf, off, len / 4), B = new Uint8Array(buf, off, len), U16 = new Uint16Array(buf, off, len / 2)
    const bytes = lettersOf(buf, parts[4]), cF = clips, frameClips = clipN
    const banded = i => (B[i * 64 + 43] & 72) === 72
    const order = byBand(n, i => B[i * 64 + 43] & 128, i => banded(i) ? U32[i * 16 + 5] & 255 : 0), runs = [[], []]
    glyphs = 0
    for (let layer = 0; layer < 2; layer++) for (const i of order[layer]) {
      const o = i * 16, align = B[i * 64 + 43], milli = U16[i * 32 + 20], alpha = B[i * 64 + 47], count = U32[o + 9]
      let [x, y, w, h] = [F32[o], F32[o + 1], F32[o + 2], F32[o + 3]]
      if (!milli || !count || !(w > 1) || !(h > 1)) continue
      if (!alpha) {
        const px = milli / 64 * sc, pen = x * sc, sub = px > 48 ? 0 : Math.floor((pen - Math.floor(pen)) * 4) & 3, slot = B[i * 64 + 42], t = dec.decode(bytes.subarray(U32[o + 8], U32[o + 8] + count))
        if (!sprites.has(`${slot}|${px}|${sub}|${t}`)) soon.push([slot, px, t, sub])
        continue
      }
      const band = banded(i) ? U32[o + 5] & 255 : 0, first = glyphs
      const shiftX = F32[o + 12] || 0, shiftY = F32[o + 13] || 0, fadeY = F32[o + 15] || 0, slot = B[i * 64 + 42]
      let loose = Math.min(1, Math.max(0, F32[o + 14] || 0))
      // What it is cut off by.
      let parent = null
      if (align & 64) {
        const c = U32[o + 4]
        if (!(banded(i) && c === NONE)) {
          if (c >= frameClips) continue
          const r = cF.subarray(c * 8, c * 8 + 8)
          if (r[0] || r[1] || r[2] || r[3]) parent = r
        }
      } else if (F32[o + 4] || F32[o + 5] || F32[o + 6] || F32[o + 7]) parent = [F32[o + 4], F32[o + 5], F32[o + 6], F32[o + 7], 0, 0, 0, 0]
      let zx = 1, zy = 1, pitch = 0, loosely = false
      if (banded(i)) { if (F32[o + 6] > 0) zx = F32[o + 6]; zy = F32[o + 7] > 0 ? F32[o + 7] : zx; const l = U32[o + 5]; pitch = ((l >>> 19) & 0xFFF) / 16; loosely = pitch > 0 && (l >>> 31) === 1 }
      let sx0 = shiftX * sc, sy0 = shiftY * sc
      const boxX = x + shiftX, boxW = w
      let boxY = y + shiftY, boxH = h
      if (zx !== 1 || zy !== 1) { x /= zx; y /= zy; w /= zx; h /= zy; loose = 1; sx0 /= zx; sy0 /= zy }
      const px = milli / 64 * sc, m = fonts.heights(slot, px), nat = Math.max(m.line, m.up + m.down), natBase = (nat + m.up - m.down) / 2
      const inset = p => { const extra = p - nat, k = natBase / nat; return extra * (extra >= 0 ? k : 1 - k) }
      const str = dec.decode(bytes.subarray(U32[o + 8], U32[o + 8] + count)), lines = []
      const trim = align & 4, side = align & 3, across = W => W < w * sc ? side === 1 ? (w * sc - W) / 2 : side === 2 ? w * sc - W : 0 : 0
      if (!trim && h > milli / 64 * 2.2) {
        const P = pitch > 0 ? pitch * sc : m.line, top = y * sc + (pitch > 0 ? (loosely ? inset(P) : 0) + natBase : P - m.down), W = w * sc
        let k = 0
        const line = t => {
          const end = pitch > 0 ? (loosely ? (k + 1) * P : k * P + nat) <= h * sc + 0.5 : top + k * P + m.down <= (y + h) * sc + 0.5
          if (end) { const s = side ? t.trimEnd() : t; lines.push([s, across(fonts.width(slot, px, s)), top + k * P]); k++ }
          return end
        }
        outer: for (const para of str.split(/\r\n|\r|\n/)) {
          let rest = para
          do {
            let cut = rest.length, next = rest.length
            if (fonts.width(slot, px, rest) > W) {
              let lo = 1, hi = rest.length
              while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fonts.width(slot, px, rest.slice(0, mid)) <= W) lo = mid; else hi = mid - 1 }
              cut = next = lo
              const at = rest[lo] === ' ' ? lo : rest.lastIndexOf(' ', lo - 1)
              if (at > 0) { cut = at; next = at + 1 }
            }
            if (!line(rest.slice(0, cut))) break outer
            rest = rest.slice(next)
          } while (rest.length)
        }
      } else {
        let t = str, W = fonts.width(slot, px, t)
        if (W > (w + 1) * sc && w > 20) {
          const dots = fonts.width(slot, px, '…')
          let lo = 0, hi = t.length
          while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fonts.width(slot, px, t.slice(0, mid)) + dots <= w * sc) lo = mid; else hi = mid - 1 }
          t = `${t.slice(0, lo)}…`; W = fonts.width(slot, px, t)
        }
        const base = trim && m.cap > 0 ? y * sc + (h * sc + m.cap) / 2 : loosely ? y * sc + (h * sc - pitch * sc) / 2 + inset(pitch * sc) + natBase : y * sc + (h * sc + m.up - m.down) / 2
        lines.push([t, across(W), base])
      }
      if (!lines.length) continue
      // Cut to its own box, which the lines may be a little higher than, and to what holds it.
      const y0 = Math.min(boxY, ((lines[0][2] - m.up - 1) * zy) / sc + shiftY), y1 = Math.max(boxY + boxH, ((lines.at(-1)[2] + m.down + 1) * zy) / sc + shiftY)
      boxY = y0; boxH = y1 - y0
      let c0 = boxX, c1 = boxY, c2 = boxX + boxW, c3 = boxY + boxH
      const fade = fadeY > 0 && parent && parent[2] > 0 && parent[3] > 0
      const r = [0, 0, 0, 0]
      if (parent) {
        const pr = parent[0] + parent[2], pb = parent[1] + parent[3]
        c0 = Math.max(c0, parent[0]); c1 = fade ? parent[1] : Math.max(c1, parent[1]); c2 = Math.min(c2, pr); c3 = fade ? pb : Math.min(c3, pb)
        if (parent[4] || parent[5] || parent[6] || parent[7]) { const dl = c0 - parent[0], dt = c1 - parent[1], dr = pr - c2, db = pb - c3; r[0] = corner(parent[4], dl, dt); r[1] = corner(parent[5], dr, dt); r[2] = corner(parent[6], dr, db); r[3] = corner(parent[7], dl, db) }
      }
      if (!(c2 - c0 > 0.5) || !(c3 - c1 > 0.5) || clipN >= 16384) continue
      const k = clipN++
      cF.set([c0, c1, c2 - c0, c3 - c1, r[0], r[1], r[2], r[3]], k * 8)
      const mark = (k | (fade ? (Math.round(Math.min(255, fadeY) * 64) & 0x3FFF) << 16 : 0) | ((align & 16 ? 1 : align & 32 ? 2 : 0) << 30)) >>> 0
      const a = alpha / 255, ink0 = f16x2(LIN[B[i * 64 + 44]] * a, LIN[B[i * 64 + 45]] * a), ink1 = f16x2(LIN[B[i * 64 + 46]] * a, a)
      for (const [t, ox, base] of lines) {
        // In pieces that fit the atlas, cut at spaces.
        let pen = x * sc + ox
        const pieces = fonts.width(slot, px, t) > 1900 ? t.split(/(?<= )/) : [t]
        for (const p of pieces) {
          const W = pieces.length > 1 ? fonts.width(slot, px, p) : 0
          if (p.trim()) {
            const fl = Math.floor(pen), sub = px > 48 ? 0 : Math.floor((pen - fl) * 4) & 3, s = sprite(slot, px, p, sub)
            if (!s) return null
            if (s === LATER) { pen += W; continue }
            room()
            const g = glyphs++ * 8, snap = Math.round(base)
            let gx = fl - s.left, gy = snap - s.up
            if (sx0 || sy0 || loose) { gx += sx0 + loose * (pen - fl - sub / 4); gy += sy0 + loose * (base - snap) }
            gF[g] = gx * zx; gF[g + 1] = gy * zy; gU[g + 2] = ink0; gU[g + 3] = ink1
            gU[g + 4] = zx === 1 && zy === 1 ? s.size : f16x2(s.w * zx, s.h * zy); gU[g + 5] = s.uv; gU[g + 6] = s.uvs; gU[g + 7] = mark
          }
          pen += W
        }
      }
      if (glyphs > first) { const last = runs[layer].at(-1); if (last && last.band === band) last.n += glyphs - first; else runs[layer].push({ band, first, n: glyphs - first }) }
    }
    return { runs, clipN }
  }

  let frameIx = 0, scaleWas = 0
  const frame = ({ buf, parts, w, h, scale, light }, onto) => {
    made = 0; rough = false
    if (surface.width !== w || surface.height !== h) { surface.width = w; surface.height = h }
    if (scale !== scaleWas) { forget(); scaleWas = scale }
    const flags = (s, o) => s[o + 9], clipN = parts[7][1] / 32
    const okFlags = f => !(f & 32) || (f >>> 16) < clipN, okClip = c => c === NONE || c < clipN
    const quads = arrange(buf, parts[0], 80, (s, o) => flags(s, o) & 4, (s, o) => (flags(s, o) >>> 8) & 255, (s, o) => okFlags(flags(s, o)))
    const tris = arrange(buf, parts[1], 64, (s, o) => s[o + 13] & 4, (s, o) => (s[o + 13] >>> 8) & 255, (s, o) => okClip(s[o + 12]))
    const strokes = arrange(buf, parts[5], 64, (s, o) => s[o + 14] & 4, (s, o) => (s[o + 14] >>> 8) & 255, (s, o) => okClip(s[o + 12]))
    const pics = arrange(buf, parts[6], 64, (s, o) => s[o + 15] & 4, (s, o) => (s[o + 15] >>> 8) & 255, (s, o) => okFlags(s[o + 15]))
    const clips = new Float32Array(8 * (clipN + parts[3][1] / 64 + 1))
    clips.set(new Float32Array(buf, parts[7][0], clipN * 8))
    let text = layText(buf, parts, clips, clipN, scale)
    if (!text) { forget(); text = layText(buf, parts, clips, clipN, scale) ?? { runs: [[], []], clipN } }
    flushText()
    fill(1, quads.data, quads.size); fill(2, glyphBuf, glyphs * 32); fill(3, clips, Math.max(1, text.clipN) * 32); fill(4, strokes.data, strokes.size); fill(5, pics.data, pics.size); fill(8, tris.data, tris.size)
    const u = new ArrayBuffer(16); new Float32Array(u).set([w / scale, h / scale, scale]); new Uint32Array(u)[3] = frameIx++
    queue.writeBuffer(uniform, 0, u); queue.writeBuffer(target, 0, new Float32Array([w, h]))
    group ??= device.createBindGroup({ layout: frameLayout, entries: [{ binding: 0, resource: { buffer: uniform } }, ...[1, 2, 3, 4, 5, 8].map(binding => ({ binding, resource: { buffer: bufs[binding] } })), { binding: 6, resource: atlas.createView() }, { binding: 7, resource: nearest }, { binding: 9, resource: { buffer: target } }] })
    const enc = device.createCommandEncoder(), c = light ? LIN[236] : 0
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: (onto ?? ctx.getCurrentTexture()).createView({ format }), loadOp: 'clear', storeOp: 'store', clearValue: light ? [c, c, c, 1] : [LIN[22], LIN[22], LIN[24], 1] }] })
    pass.setBindGroup(0, group)
    for (let layer = 0; layer < 2; layer++) {
      const lists = [quads.runs[layer], tris.runs[layer], pics.runs[layer], strokes.runs[layer], text.runs[layer]], bands = [...new Set(lists.flatMap(l => l.map(r => r.band)))].sort((a, b) => a - b)
      for (const band of bands) {
        const [q, t, m, s, g] = lists.map(l => l.find(r => r.band === band))
        if (q) for (let i = q.first, end = q.first + q.n; i < end;) { const k = quads.data[i * 20 + 8] === 1; let j = i + 1; while (j < end && (quads.data[j * 20 + 8] === 1) === k) j++; pass.setPipeline(k ? holePipe : quadPipe); pass.draw(6, j - i, 0, i); i = j }
        if (t) { pass.setPipeline(triPipe); pass.draw(3, t.n, 0, t.first) }
        if (m) { pass.setPipeline(imagePipe); for (let i = m.first, end = m.first + m.n; i < end;) { const id = pics.data[i * 16 + 14]; let j = i + 1; while (j < end && pics.data[j * 16 + 14] === id) j++; const im = images.get(id); if (im) { pass.setBindGroup(1, im.group); pass.draw(6, j - i, 0, i) } i = j } }
        if (s) { pass.setPipeline(strokePipe); pass.draw(6, s.n, 0, s.first) }
        if (g) { pass.setPipeline(glyphPipe); pass.draw(6, g.n, 0, g.first) }
      }
    }
    pass.end(); queue.submit([enc.finish()])
  }

  // --- What the app sends, in its order. Frames go to the screen one at a time, the newest first.
  const shelf = new Shelf(device, sceneCode, ctl)
  let newest = null, last = null, seen = false
  // The screen's beat. Asked for only when there is something to show, it starts anew each time, out of
  // step, and every few frames one is missed. So it goes on for as long as more may come, and starts
  // when a hand moves.
  let beating = false, until = 0, before = 0
  const keep = ms => { until = Math.max(until, performance.now() + ms); if (!beating) { beating = true; next(beat) } }
  const beat = () => {
    show()
    if (asked && !rough && !soon.length && !newest) { asked = early = false; postMessage({ type: 'rested' }) }
    if ((rough || soon.length || newest || full() || performance.now() < until) && !ctl[CTL.hidden]) next(beat)
    else beating = false
  }
  const next = globalThis.requestAnimationFrame ?? (f => setTimeout(f, 8))
  const show = () => {
    const f = newest
    newest = null
    if (!f) { if (last) rest(); return }
    // The app makes the next one while this is drawn.
    Atomics.store(ctl, CTL.taken, f.n); Atomics.notify(ctl, CTL.taken)
    const now = performance.now()
    moving = now - before < 40
    before = now
    frame(f); last = f
    Atomics.store(ctl, CTL.shown, f.n); Atomics.notify(ctl, CTL.shown)
    if (!seen) { seen = true; postMessage({ type: 'seen' }) }
    if (made < MOST / 2) learn()
  }
  let swept = -1e9, early = true, asked = false
  const full = () => ay > ATLAS * 0.6 && performance.now() - swept > 10000
  /** Draws some of the words that will be needed soon. */
  const learn = () => {
    // Few at a time once all is shown: bringing them over takes a good part of a frame.
    const most = made + (early ? MOST * 4 : MOST / 4)
    while (soon.length && made < most) { const s = sprite(...soon.shift()); if (!s) soon = []; else if (s === LATER) break }
    flushText()
  }
  /** Nothing new to show: what was left undone. */
  const rest = () => {
    made = 0; moving = false
    if (rough) frame(last)
    else if (soon.length) learn()
    else if (full() && performance.now() - before > 400) { swept = performance.now(); forget(); frame(last) }   // room for more, while nothing moves
  }
  const take = async d => {
    switch (d.type) {
      case 'frame': newest = d; keep(500); break
      case 'image': image(d); break
      case 'drop': { const im = images.get(d.id); images.delete(d.id); im?.t.destroy(); break }
      case 'face': await faceIn(d.path); break
      case 'slot': { const f = fonts.list.find(f => f.path === d.path); await faceIn(d.path); fonts.set(d.slot, f); forget(); break }
      case 'shelf': shelf.begin(); break
      case 'book': shelf.book(d); break
      case 'picture': shelf.draw(d); break
      case 'unwanted': shelf.unwanted(d.id); break
    }
  }
  // For checks: what is in the window now, as a PNG.
  onmessage = async ({ data }) => {
    if (data === 'hand') return keep(1000)
    if (data === 'ready') { asked = true; return keep(500) }
    const { w, h } = last, line = (w * 4 + 255) & ~255, t = device.createTexture({ size: [w, h], format: plain, viewFormats: [format], usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }), b = device.createBuffer({ size: line * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    frame(last, t)
    const enc = device.createCommandEncoder()
    enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: line }, [w, h]); queue.submit([enc.finish()])
    await b.mapAsync(GPUMapMode.READ)
    const from = new Uint8Array(b.getMappedRange()), im = new ImageData(w, h), swap = plain.startsWith('bgra')
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * line + x * 4, o = (y * w + x) * 4; im.data[o] = from[i + (swap ? 2 : 0)]; im.data[o + 1] = from[i + 1]; im.data[o + 2] = from[i + (swap ? 0 : 2)]; im.data[o + 3] = 255 }
    const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(im, 0, 0)
    postMessage({ type: 'picture', png: await c.convertToBlob() })
  }
  const messages = waiting
  let busy = false
  const run = async () => { if (busy) return; busy = true; while (messages.length) { const t = take(messages.shift()); await t } busy = false }
  app.onmessage = ({ data }) => { messages.push(data); run() }
  run()
}
