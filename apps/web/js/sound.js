// Plays what the app has written into the ring, and counts it.
const W = 0, R = 1, PLAYED = 2, RUN = 3, LAST = 4, PAUSED = 5, VOLUME = 6, TO = 7, SEQ = 8, FLUSHED = 9, AT = 10, NOW = 11, SIZE = 16

registerProcessor('redwell', class extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super()
    this.c = new Int32Array(o.sab, 0, SIZE); this.f = new Float32Array(o.sab, SIZE * 4); this.frames = o.frames; this.channels = o.channels
    this.gain = 0; this.on = true; this.step = o.step ?? 1; this.part = 0
    this.port.onmessage = () => { this.on = false }
  }
  process(_, [out]) {
    const c = this.c, n = out[0].length, seq = Atomics.load(c, SEQ)
    if (seq !== c[FLUSHED]) { Atomics.store(c, R, Math.max(c[R], Atomics.load(c, TO))); c[AT] = c[PLAYED]; Atomics.store(c, FLUSHED, seq) }
    if (this.step !== 1) return this.stretched(out, n)
    const r = c[R], have = c[PAUSED] ? 0 : Math.min(n, Atomics.load(c, W) - r), want = (c[VOLUME] / 100) ** 2
    for (let i = 0; i < have; i++) {
      this.gain += (want - this.gain) * 0.002
      const o = ((r + i) % this.frames) * this.channels
      for (let k = 0; k < out.length; k++) out[k][i] = this.f[o + Math.min(k, this.channels - 1)] * this.gain
    }
    Atomics.add(c, RUN, n); c[NOW] = Date.now()
    if (have) { Atomics.store(c, R, r + have); Atomics.add(c, PLAYED, have); Atomics.store(c, LAST, c[RUN]) } else this.gain = 0
    return this.on
  }
  /** Sound of another rate than the speakers': between two of its values where need be. */
  stretched(out, n) {
    const c = this.c, r = c[R], there = Atomics.load(c, W) - r, want = (c[VOLUME] / 100) ** 2, all = this.part + n * this.step, go = !c[PAUSED] && there > Math.ceil(all) + 1
    if (go) {
      for (let i = 0; i < n; i++) {
        this.gain += (want - this.gain) * 0.002
        const at = this.part + i * this.step, j = Math.floor(at), u = at - j, o = ((r + j) % this.frames) * this.channels, p = ((r + j + 1) % this.frames) * this.channels
        for (let k = 0; k < out.length; k++) { const q = Math.min(k, this.channels - 1); out[k][i] = (this.f[o + q] * (1 - u) + this.f[p + q] * u) * this.gain }
      }
      const took = Math.floor(all)
      this.part = all - took
      Atomics.add(c, RUN, took); Atomics.store(c, R, r + took); Atomics.add(c, PLAYED, took); Atomics.store(c, LAST, c[RUN])
    } else { Atomics.add(c, RUN, Math.round(n * this.step)); this.gain = 0 }
    c[NOW] = Date.now()
    return this.on
  }
})
