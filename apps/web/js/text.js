// Fonts, and how wide and how high text is. The app and the one that draws both use this, so what is
// measured is what is drawn.
const be16 = (b, i) => (b[i] << 8) | b[i + 1]
const s16 = (b, i) => (be16(b, i) << 16) >> 16

/** Heights in parts of the font's size, as FreeType takes them from the file. */
const heights = b => {
  const t = {}
  for (let i = 0, n = be16(b, 4); i < n; i++) { const o = 12 + i * 16; t[String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])] = (b[o + 8] * 16777216) + (b[o + 9] << 16) + be16(b, o + 10) }
  const em = be16(b, t.head + 18), h = t.hhea, os = t['OS/2']
  const r = { up: s16(b, h + 4) / em, down: -s16(b, h + 6) / em, gap: s16(b, h + 8) / em, cap: 0.7 }
  if (os && be16(b, os) >= 2) r.cap = s16(b, os + 88) / em || r.cap
  return r
}

const WEIGHTS = [400, 500, 600, 700]

export class Fonts {
  /** `list` has one entry for each file: { path, url, family, weight, italic, size }. */
  constructor(list, ctx) {
    this.list = list; this.ctx = ctx; this.ready = new Map(); this.slots = new Map(); this.widths = new Map()
  }
  /** The face in `bytes`, for use by its own name so that no other is ever taken instead. */
  take(f, bytes) {
    const name = `rw${this.list.indexOf(f)}`
    const face = new FontFace(name, bytes, { weight: '400', style: 'normal' })
    self.fonts.add(face)
    const r = { name, css: `${name}, ${f.family.includes('Serif') ? 'serif' : 'sans-serif'}`, ...heights(new Uint8Array(bytes)) }
    this.ready.set(f, r)
    // A browser takes long over the first words in a face, so they are measured now and not in the middle
    // of something that moves.
    return face.load().then(() => { this.font = ''; this.ctx.font = `20px ${r.css}`; this.ctx.measureText('The quick brown fox, “jumps” over—the lazy dog’s 0123456789?!') })
  }
  /** The file for a family's name, or for a path. `weight` from 0 to 3. */
  find(spec, weight) {
    if (spec.includes('/')) return this.list.find(f => f.path === spec)
    let of = this.list.filter(f => f.family === spec && !f.italic)
    if (!of.length) of = this.list.filter(f => f.family === (spec === 'serif' ? 'Bellona Serif' : 'Bellona Sans') && !f.italic)
    const w = WEIGHTS[Math.min(weight, 3)]
    return of.sort((a, b) => Math.abs(a.weight - w) - Math.abs(b.weight - w))[0]
  }
  set(slot, f) { this.slots.set(slot, f); this.widths.clear() }
  face(slot) { return this.ready.get(this.slots.get(slot)) ?? this.ready.get(this.slots.get(0)) }

  use(slot, px) { const f = this.face(slot), font = `${px}px ${f.css}`; if (this.font !== font) { this.ctx.font = this.font = font } return f }

  /** In pixels. */
  width(slot, px, text) {
    const key = `${slot}|${px}|${text}`
    let w = this.widths.get(key)
    if (w === undefined) {
      if (this.widths.size > 60000) this.widths.clear()
      this.use(slot, px)
      this.widths.set(key, w = this.ctx.measureText(text).width)
    }
    return w
  }
  /** Whole pixels, as FreeType has them. */
  heights(slot, px) {
    const f = this.face(slot), up = Math.ceil(f.up * px - 0.01), down = Math.ceil(f.down * px - 0.01)
    return { up, down, line: Math.max(Math.round((f.up + f.down + f.gap) * px), up + down), cap: f.cap * px }
  }
}

export const canvas = (w, h) => {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  ctx.textRendering = 'geometricPrecision'; ctx.fontKerning = 'normal'; ctx.textBaseline = 'alphabetic'
  return ctx
}
