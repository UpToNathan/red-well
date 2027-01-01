// The pictures of books on the shelf, drawn with `scene.wgsl` as `pkg/scene/linux/scene_wgpu.c` does:
// the most urgent first, in slices short enough that the window stays smooth.
import { CTL, wake } from './shared.js'

const LAYERS = 64, LARGE = 1000, LARGES = 16, COVER = [320, 480], STAMP = [272, 968], GROUND = 140
const SCENE = 352, PART = 356, SLICE = 3, NOW = 9

const mipsOf = (w, h) => { let n = 1; while ((w > 1 || h > 1) && n < 6) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); n++ } return n }

export class Shelf {
  constructor(device, code, ctl) { Object.assign(this, { device, code, ctl, jobs: [], art: [], last: 0, air: 0, perMs: 40000, spare: [], trays: [] }) }

  async begin() {
    const d = this.device, F = GPUShaderStage.FRAGMENT
    try {
      const shader = d.createShaderModule({ code: this.code })
      this.sceneLayout = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: F, buffer: { type: 'uniform' } }] })
      this.artLayout = d.createBindGroupLayout({ entries: [0, 1, 2, 3].map(binding => ({ binding, visibility: F, texture: { viewDimension: binding < 2 ? '2d-array' : '2d' } })).concat({ binding: 4, visibility: F, sampler: {} }) })
      this.pipe = await d.createRenderPipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [this.sceneLayout, this.artLayout] }),
        vertex: { module: shader, entryPoint: 'whole' }, fragment: { module: shader, entryPoint: 'picture', targets: [{ format: 'rgba8unorm' }] }, primitive: { topology: 'triangle-list' },
      })
    } catch (e) { console.error('the shelves cannot be drawn:', e.message); return this.tell(-1) }
    this.scene = d.createBuffer({ size: SCENE * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    this.sceneGroup = d.createBindGroup({ layout: this.sceneLayout, entries: [{ binding: 0, resource: { buffer: this.scene } }] })
    this.smp = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' })
    this.covers = this.texture(...COVER, LAYERS, mipsOf(...COVER), 'rgba8unorm'); this.stamps = this.texture(...STAMP, LAYERS, mipsOf(...STAMP), 'r8unorm'); this.grounds = this.texture(LAYERS, GROUND, 1, 1, 'rgba8unorm')
    this.large = []; this.groups = []
    for (let i = 0; i < LARGES; i++) { this.large[i] = this.texture(4, 4, 1, 1, 'rgba8unorm'); this.bind(i) }
    this.ready = true
    this.tell(1); this.run()
  }
  tell(state) { Atomics.store(this.ctl, CTL.shelf, state); Atomics.store(this.ctl, CTL.bell, 1); wake(this.ctl) }

  texture(w, h, layers, mipLevelCount, format) { return this.device.createTexture({ size: [w, h, layers], mipLevelCount, format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }) }
  bind(i) {
    const array = { dimension: '2d-array' }
    this.groups[i] = this.device.createBindGroup({ layout: this.artLayout, entries: [{ binding: 0, resource: this.covers.createView(array) }, { binding: 1, resource: this.stamps.createView(array) }, { binding: 2, resource: this.grounds.createView() }, { binding: 3, resource: this.large[i].createView() }, { binding: 4, resource: this.smp }] })
  }
  put(texture, x, layer, mipLevel, px, w, h, bytes) { this.device.queue.writeTexture({ texture, mipLevel, origin: [x, 0, layer] }, px, { bytesPerRow: w * bytes, rowsPerImage: h }, [w, h]) }
  putAll(t, layer, px, w, h, bytes) {
    this.put(t, 0, layer, 0, px, w, h, bytes)
    for (let m = 1, n = mipsOf(w, h); m < n; m++) {
      const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), out = new Uint8Array(nw * nh * bytes)
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
        const x0 = 2 * x, x1 = Math.min(w - 1, x0 + 1), y0 = 2 * y * w, y1 = Math.min(h - 1, 2 * y + 1) * w
        for (let b = 0; b < bytes; b++) out[(y * nw + x) * bytes + b] = (px[(y0 + x0) * bytes + b] + px[(y0 + x1) * bytes + b] + px[(y1 + x0) * bytes + b] + px[(y1 + x1) * bytes + b] + 2) >> 2
      }
      px = out; w = nw; h = nh
      this.put(t, 0, layer, m, px, w, h, bytes)
    }
  }
  resized(px, w, h) {
    const [W, H] = COVER, out = new Uint8Array(W * H * 4)
    for (let y = 0; y < H; y++) {
      const fy = Math.max(0, (y + 0.5) * h / H - 0.5), y0 = Math.min(h - 1, Math.floor(fy)), y1 = Math.min(h - 1, y0 + 1), v = fy - y0
      for (let x = 0; x < W; x++) {
        const fx = Math.max(0, (x + 0.5) * w / W - 0.5), x0 = Math.min(w - 1, Math.floor(fx)), x1 = Math.min(w - 1, x0 + 1), u = fx - x0
        const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, e = (y1 * w + x1) * 4, o = (y * W + x) * 4
        for (let k = 0; k < 4; k++) out[o + k] = (px[a + k] * (1 - u) + px[b + k] * u) * (1 - v) + (px[c + k] * (1 - u) + px[e + k] * u) * v + 0.5
      }
    }
    return out
  }

  book(a) { a.order = this.last; this.art.push(a); this.run() }
  takeArt(a) {
    const cover = new Uint8Array(a.cover)
    if (a.layer >= LARGE) {
      const i = a.layer / LARGE - 1
      this.large[i].destroy()
      this.large[i] = this.texture(a.w, a.h, 1, mipsOf(a.w, a.h), 'rgba8unorm')
      this.putAll(this.large[i], 0, cover, a.w, a.h, 4)
      this.bind(i)
    } else {
      this.putAll(this.covers, a.layer, this.resized(cover, a.w, a.h), ...COVER, 4)
      this.putAll(this.stamps, a.layer, new Uint8Array(a.stamp), ...STAMP, 1)
      this.put(this.grounds, a.layer, 0, 0, new Uint8Array(a.ground), 1, GROUND, 4)
    }
  }
  draw({ id, urgent, w, h, parts, sab }) {
    const scene = new Float32Array(parts), n = scene.length / PART, layers = new Set()
    for (let i = 0; i < n; i++) for (let q = i * PART + 4, b = 0; b < Math.min(12, scene[q + 15]); b++) layers.add(scene[q + 64 + b * 24 + 3] % LARGE)
    this.last = id
    this.jobs.push({ id, urgent, w, h, parts: n, scene, layers, large: Math.floor(scene[4 + 64 + 3] / LARGE), flag: new Int32Array(sab, 0, 1), bytes: new Uint8Array(sab, 8), at: 0, row: 0, flying: 0 })
    this.run()
  }
  unwanted(id) { const j = this.jobs.find(j => j.id === id); if (j) j.dropped = true }

  /** A book's pictures replace another's only when everything asked for before has been drawn. */
  used(a) { return this.jobs.some(j => !j.dropped && j.at < j.parts && j.id <= a.after && (a.layer >= LARGE ? j.large === a.layer / LARGE : j.layers.has(a.layer))) }

  canvas(w, h) {
    w = (w + 63) & ~63; h = (h + 63) & ~63
    const i = this.spare.findIndex(t => t.width >= w && t.height >= h && t.width * t.height <= w * h * 2)
    if (i >= 0) return this.spare.splice(i, 1)[0]
    return this.device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC })
  }
  tray(size) {
    size = (size + 0x3ffff) & ~0x3ffff
    const i = this.trays.findIndex(b => b.size >= size && b.size <= size * 3)
    if (i >= 0) return this.trays.splice(i, 1)[0]
    return this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
  }
  keep(list, x) { list.push(x); if (list.length > 4) list.shift().destroy() }

  run() {
    while (this.ready) {
      if (this.art.length && !this.used(this.art[0])) { this.takeArt(this.art.shift()); continue }
      this.jobs = this.jobs.filter(j => { if (j.dropped && !j.flying) { if (j.on) this.keep(this.spare, j.on); return false } return true })
      if (this.air >= 2) return
      let best = null
      for (const j of this.jobs) if (!j.dropped && j.at < j.parts && !(this.art.length && j.id > this.art[0].after) && (!best || j.urgent > best.urgent)) best = j
      if (!best) return
      this.slice(best)
    }
  }
  async slice(j) {
    const d = this.device, q = d.queue, p = j.at * PART
    q.writeBuffer(this.scene, 0, j.scene, p + 4, SCENE)
    j.on ??= this.canvas(j.w, j.h)
    const enc = d.createCommandEncoder(), pass = enc.beginRenderPass({ colorAttachments: [{ view: j.on.createView(), loadOp: j.begun ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] })
    j.begun = true
    const [x, y] = [j.scene[p], j.scene[p + 1]], w = Math.min(j.scene[p + 2], j.w - x), h = Math.min(j.scene[p + 3], j.h - y)
    let whole = true, dots = 0
    if (w > 0 && h > 0) {
      let rows = h - j.row
      if (j.urgent < NOW) { const most = Math.max(8, Math.min(8192, Math.floor(this.perMs * SLICE / w))); if (rows > most + most / 4) rows = most }
      const slot = Math.floor(j.scene[p + 4 + 64 + 3] / LARGE) - 1
      pass.setPipeline(this.pipe); pass.setBindGroup(0, this.sceneGroup); pass.setBindGroup(1, this.groups[slot > 0 && slot < LARGES ? slot : 0])
      pass.setScissorRect(x, y + j.row, w, rows); pass.draw(3)
      j.row += rows; dots = w * rows; whole = j.row >= h
    }
    pass.end()
    if (whole) { j.at++; j.row = 0 }
    const line = (j.w * 4 + 255) & ~255, done = j.at >= j.parts
    let tray = null
    if (done) { tray = this.tray(line * j.h); enc.copyTextureToBuffer({ texture: j.on }, { buffer: tray, bytesPerRow: line, rowsPerImage: j.h }, [j.w, j.h]) }
    const sent = performance.now()
    q.submit([enc.finish()])
    j.flying++; this.air++
    try {
      await (done ? tray.mapAsync(GPUMapMode.READ, 0, line * j.h) : q.onSubmittedWorkDone())
      const now = performance.now(), ms = now - Math.max(sent, this.landed ?? 0)
      if (dots > 20000 && ms > 0.2) this.perMs = this.perMs * 0.7 + Math.min(4e6, Math.max(8000, dots / ms)) * 0.3
      this.landed = now
      if (done) {
        if (!j.dropped) {
          const from = new Uint8Array(tray.getMappedRange(0, line * j.h))
          if (line === j.w * 4) j.bytes.set(from); else for (let r = 0; r < j.h; r++) j.bytes.set(from.subarray(r * line, r * line + j.w * 4), r * j.w * 4)
          Atomics.store(j.flag, 0, 1)
        }
        tray.unmap(); this.keep(this.trays, tray); this.keep(this.spare, j.on); j.on = null
        this.jobs.splice(this.jobs.indexOf(j), 1)
        Atomics.store(this.ctl, CTL.bell, 1); wake(this.ctl)
      }
    } catch (e) { Atomics.store(j.flag, 0, -1); j.dropped = true; console.error(e.message) }
    j.flying--; this.air--
    this.run()
  }
}
