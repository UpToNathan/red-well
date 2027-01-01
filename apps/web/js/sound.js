// Plays what the app has written into the ring, and counts it.
const W = 0, R = 1, PLAYED = 2, RUN = 3, LAST = 4, PAUSED = 5, VOLUME = 6, TO = 7, SEQ = 8, FLUSHED = 9, AT = 10, NOW = 11, SIZE = 16

registerProcessor('redwell', class extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super()
    this.c = new Int32Array(o.sab, 0, SIZE); this.f = new Float32Array(o.sab, SIZE * 4); this.frames = o.frames; this.channels = o.channels
    this.gain = 0; this.on = true
    this.port.onmessage = () => { this.on = false }
  }
  process(_, [out]) {
    const c = this.c, n = out[0].length, seq = Atomics.load(c, SEQ)
    if (seq !== c[FLUSHED]) { Atomics.store(c, R, Math.max(c[R], Atomics.load(c, TO))); c[AT] = c[PLAYED]; Atomics.store(c, FLUSHED, seq) }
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
})
