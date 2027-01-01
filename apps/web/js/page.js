// The page: a canvas as large as the window, and what only a page may do. It starts the app in one
// worker and the drawing in another, tells the app what is pressed, plays its sound and keeps its places.
import { CTL, EV, MOD, EVENTS, EVENT, TOUCHES, TOUCH, wake } from './shared.js'

const canvas = document.querySelector('canvas'), note = document.querySelector('p')
const stop = text => { note.textContent = text; note.hidden = false; document.body.classList.add('told') }

const ctl = new Int32Array(new SharedArrayBuffer(CTL.SIZE * 4))
const events = new SharedArrayBuffer(EVENTS * EVENT * 4), evI = new Int32Array(events)
const touches = new SharedArrayBuffer(TOUCHES * TOUCH * 4), tI = new Int32Array(touches)

const tell = (kind, mods = 0, a = 0, b = 0) => {
  const i = ctl[CTL.evEnd], next = (i + 1) % (EVENTS * 1024)
  if ((i - Atomics.load(ctl, CTL.evAt) + EVENTS * 1024) % (EVENTS * 1024) >= EVENTS - 1) return
  evI.set([kind, mods, a, b, Math.floor(performance.now())], (i % EVENTS) * EVENT)
  Atomics.store(ctl, CTL.evEnd, next); wake(ctl)
}

// --- What the app wrote earlier. A browser that keeps nothing still reads.
const store = await new Promise(ok => { try { const r = indexedDB.open('redwell', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null) } catch { ok(null) } })
const kept = await new Promise(ok => {
  if (!store) return ok([])
  const all = [], r = store.transaction('files').objectStore('files').openCursor()
  r.onsuccess = () => { const c = r.result; if (!c) return ok(all); all.push([c.key, c.value]); c.continue() }
  r.onerror = () => ok([])
})
const waiting = new Map()
let saving = 0
const save = () => {
  saving = 0
  if (!store || !waiting.size) return
  const s = store.transaction('files', 'readwrite').objectStore('files')
  for (const [path, v] of waiting) v ? s.put(v, path) : s.delete(path)
  waiting.clear()
}

const size = () => { ctl[CTL.w] = innerWidth; ctl[CTL.h] = innerHeight; ctl[CTL.dots] = Math.round(devicePixelRatio * 1000); wake(ctl) }
ctl[CTL.quiet] = 100   // about what most say, until this one does
size()
addEventListener('resize', size)
const dark = matchMedia('(prefers-color-scheme: dark)')
const look = () => { Atomics.store(ctl, CTL.dark, dark.matches ? 1 : 0); wake(ctl) }
look(); dark.addEventListener('change', look)
const seen = () => { Atomics.store(ctl, CTL.hidden, document.hidden ? 1 : 0); if (document.hidden) save(); wake(ctl) }
seen(); document.addEventListener('visibilitychange', seen); addEventListener('pagehide', save)

// --- Everything at once: the program, the list of books, and the fonts the first frame needs.
const get = async (url, as) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r[as]() }
const [module, library] = await Promise.all([
  WebAssembly.compileStreaming(fetch('redwell.wasm')),
  get('library.json', 'json').then(async l => { 
        await Promise.all([
      ...l.fonts.filter(f => f.first).map(async f => { f.bytes = await get(f.url, 'arrayBuffer') }),
      ...l.files.filter(f => f.cover).map(async f => { f.picture = await createImageBitmap(await get(f.cover, 'blob')) }),
    ])
    // A place for everything else, which the app waits at when it needs what is not there yet.
    for (const f of [...l.fonts, ...l.files]) if (f.url && !f.bytes) f.room = new SharedArrayBuffer(8 + (f.front || f.size))
    l.fontBytes = l.fonts.filter(f => f.bytes).map(f => { const b = f.bytes; delete f.bytes; return [f.path, b] })
    return l
  }),
])

const draw = new Worker('js/draw.js', { type: 'module' }), app = new Worker('js/app.js', { type: 'module' }), pipe = new MessageChannel()
const surface = canvas.transferControlToOffscreen()
draw.postMessage({ ctl, canvas: surface, app: pipe.port1, library: { fonts: library.fonts }, fontBytes: library.fontBytes }, [surface, pipe.port1])
app.postMessage({ zero: performance.timeOrigin, ctl, events, touches, draw: pipe.port2, library, kept, module, fontBytes: library.fontBytes }, [pipe.port2, ...library.files.flatMap(f => f.picture ?? [])])
for (const w of [draw, app]) w.onerror = e => { console.error(e.message, e.filename, e.lineno); stop('Red Well stopped. Reload the page to go on where you were.') }
draw.onmessage = ({ data }) => { if (data.type === 'never') stop('This browser cannot draw Red Well: it needs WebGPU. A recent Chrome, Edge, Safari or Firefox has it.'); else if (data.type === 'rested') show() }

// For checks: a PNG of the window, as a data address.
globalThis.redwell = { picture: () => new Promise(ok => { draw.addEventListener('message', function got({ data }) { if (data.type !== 'picture') return; draw.removeEventListener('message', got); const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(data.png) }); draw.postMessage({}) }) }

globalThis.redwell.frames = () => ctl[CTL.shown]
// What the app has written in this browser, for `site.mjs`.
globalThis.redwell.kept = () => new Promise(ok => {
  save()
  const all = [], r = store.transaction('files').objectStore('files').openCursor()
  r.onsuccess = () => { const c = r.result; if (!c) return ok(all); let s = ''; for (const x of c.value.bytes) s += String.fromCharCode(x); all.push({ path: c.key, ms: c.value.ms, bytes: btoa(s) }); c.continue() }
})

// --- Sound. A browser lets a page make any only once it has been touched, and some only from within the
// touch itself: so what plays is made then, whatever was touched, and used for every book.
let audio = null, loaded = null, node = null, ring = null
const RATE = 44100
globalThis.redwell.sound = () => ring && { state: audio?.state, ...Object.fromEntries(['written', 'read', 'played', 'run', 'last', 'paused'].map((k, i) => [k, ring[i]])), quiet: ctl[CTL.quiet] }
const allow = () => {
  if (!audio) {
    // Else a phone that is set to ring silently plays nothing.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback' } catch { /* as it was */ }
    audio = new AudioContext({ sampleRate: RATE, latencyHint: 'playback' })
    loaded = audio.audioWorklet.addModule('js/sound.js')
    audio.resume().then(() => setTimeout(() => { if (!ring) audio.suspend() }, 200)).catch(() => {})
  } else if (ring && audio.state !== 'running') audio.resume().catch(() => {})
}
const sound = async ({ sab, frames, channels, rate }) => {
  node?.port.postMessage(0); node?.disconnect(); node = null
  const mine = ring = new Int32Array(sab, 0, 16)
  allow(); await loaded
  if (ring !== mine) return
  node = new AudioWorkletNode(audio, 'redwell', { numberOfInputs: 0, outputChannelCount: [Math.min(2, channels)], processorOptions: { sab, frames, channels, step: rate / audio.sampleRate } })
  node.connect(audio.destination)
  audio.resume().catch(() => {})
}
const silence = () => { node?.port.postMessage(0); node?.disconnect(); node = ring = null; audio?.suspend() }
setInterval(() => { if (audio) Atomics.store(ctl, CTL.quiet, audio.outputLatency ? Math.round((audio.outputLatency + (audio.baseLatency || 0)) * 1000) : 100) }, 500)

// --- Books and the indexes of audiobooks: at once when one is opened, else quietly, one by one.
const places = new Map([...library.fonts, ...library.files].filter(f => f.room).map(f => [f.path, f])), coming = new Map()
const bring = path => {
  if (coming.has(path)) return coming.get(path)
  const f = places.get(path), flag = new Int32Array(f.room, 0, 1), to = new Uint8Array(f.room, 8)
  const p = (async () => {
    for (let t = 0; t < 4; t++) {
      try {
        const r = await fetch(f.index ?? f.url)
        if (!r.ok) throw r.status
        const from = (f.index ? r.body.pipeThrough(new DecompressionStream('gzip')) : r.body).getReader()
        let n = 0
        for (;;) { const { done, value: b } = await from.read(); if (done) break; if (n + b.length > to.length) throw n; to.set(b, n); n += b.length; here += b.length; tellLoad() }
        if (n !== to.length) { here -= n; throw n }
        Atomics.store(flag, 0, 1); Atomics.notify(flag, 0); wake(ctl)
        return
      } catch { await new Promise(ok => setTimeout(ok, 300 << t)) }
    }
    coming.delete(path); Atomics.store(flag, 0, -1); Atomics.notify(flag, 0)
  })()
  coming.set(path, p)
  return p
}
// Everything but the sound itself is here, and made ready, before the shelf is shown: nothing that is
// read or drawn for the first time holds up what moves after that.
const all = [...places.values()].reduce((n, f) => n + f.room.byteLength - 8, 0), bar = document.querySelector('progress')
let here = 0, made = 0
const tellLoad = () => { bar.value = Math.max(bar.value, 0.6 * here / (all || 1) + 0.4 * made) }
const ahead = async () => { const left = [...places.values()].sort((a, b) => a.room.byteLength - b.room.byteLength); await Promise.all(Array.from({ length: 6 }, async () => { while (left.length) await bring(left.shift().path) })) }
ahead()
const show = () => document.body.classList.add('on')

// --- Parts of audiobooks, which the app goes on without until they are here.
const fetchPart = async ({ url, size, sab }) => {
  const flag = new Int32Array(sab, 0, 1)
  let n = -1
  for (let t = 0; t < 4 && n < 0; t++) {
    try {
      const r = await fetch(url)
      if (r.ok) { const b = new Uint8Array(await r.arrayBuffer()); if (b.length === size) { new Uint8Array(sab, 8).set(b); n = 1 } }
    } catch { /* asked for again */ }
    if (n < 0) await new Promise(ok => setTimeout(ok, 500 << t))
  }
  Atomics.store(flag, 0, n); Atomics.notify(flag, 0); wake(ctl)
}

const CURSORS = ['default', 'pointer', 'text', 'ew-resize', 'ns-resize']
app.onmessage = ({ data: d }) => {
  switch (d.type) {
    case 'title': document.title = d.text; break
    case 'cursor': canvas.style.cursor = CURSORS[d.k] ?? 'default'; break
    case 'theme': document.documentElement.style.colorScheme = d.light ? 'light' : 'dark'; break
    case 'fullscreen': document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); break
    case 'copy': navigator.clipboard?.writeText(d.text); break
    case 'keep': waiting.set(d.path, d.v); if (!saving) saving = setTimeout(save, 300); break
    case 'want': d.path ? bring(d.path) : fetchPart(d); break
    case 'ready': if (d.text === 'ready') draw.postMessage('ready'); else { const [n, of] = d.text.split(' '); made = n / of; tellLoad() } break
    case 'sound': sound(d); break
    case 'silence': silence(); break
    case 'ended': save(); stop('Red Well is closed. Reload the page to open it again.'); break
  }
}

// --- Keys, pointer and fingers
// Where there is a hand, something may move soon.
let handed = 0
const hand = () => { const t = performance.now(); if (t - handed > 250) { handed = t; draw.postMessage('hand') } }
for (const e of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(e, hand, { passive: true, capture: true })
const mods = e => (e.ctrlKey ? MOD.ctrl : 0) | (e.shiftKey ? MOD.shift : 0) | (e.altKey ? MOD.alt : 0) | (e.metaKey ? MOD.meta : 0)
const KEYS = { Tab: 9, Enter: 13, Escape: 27, Backspace: 127, ' ': 32, ArrowUp: 0xF700, ArrowDown: 0xF701, ArrowLeft: 0xF702, ArrowRight: 0xF703, Insert: 0xF727, Delete: 0xF728, Home: 0xF729, End: 0xF72B, PageUp: 0xF72C, PageDown: 0xF72D }
for (let i = 1; i <= 12; i++) KEYS[`F${i}`] = 0xF703 + i
addEventListener('keydown', e => {
  allow()
  // Reloading, finding, its tools and its tabs stay the browser's.
  if (e.isComposing || ['F5', 'F11', 'F12'].includes(e.key) || ((e.ctrlKey || e.metaKey) && /^[a-z0-9]$/i.test(e.key) && !'+-=0'.includes(e.key))) return
  const m = mods(e) | (e.repeat ? MOD.repeat : 0), named = KEYS[e.key]
  if (named) tell(EV.key, m, named)
  else if ([...e.key].length === 1) { if (e.ctrlKey || e.metaKey) tell(EV.key, m, e.key.toLowerCase().codePointAt(0)); else tell(EV.text, m, 0, e.key.codePointAt(0)) }
  else return
  e.preventDefault()
})
const spot = e => [Math.round(e.clientX * 16), Math.round(e.clientY * 16)]
const finger = (did, e) => {
  const i = ctl[CTL.touchEnd]
  tI.set([did, e.pointerId, Math.round(e.clientX * 256), Math.round(e.clientY * 256), Math.round(e.timeStamp), 0], (i % TOUCHES) * TOUCH)
  Atomics.store(ctl, CTL.touchEnd, (i + 1) % (TOUCHES * 1024)); wake(ctl)
}
canvas.addEventListener('pointerdown', e => { allow(); canvas.setPointerCapture(e.pointerId); if (e.pointerType === 'touch') return finger(1, e); if (e.button === 0) { tell(EV.move, mods(e), ...spot(e)); tell(EV.down, mods(e), ...spot(e)) } })
canvas.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return finger(2, e); tell(EV.move, mods(e), ...spot(e)) })
canvas.addEventListener('pointerup', e => { allow(); if (e.pointerType === 'touch') return finger(3, e); if (e.button === 0) tell(EV.up, mods(e), ...spot(e)) })
canvas.addEventListener('pointercancel', e => { if (e.pointerType === 'touch') finger(4, e); else tell(EV.up, mods(e), ...spot(e)) })
canvas.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') tell(EV.move, 0, -16, -16) })
canvas.addEventListener('wheel', e => {
  e.preventDefault()
  if (e.ctrlKey) return
  // A wheel turns in steps; a touchpad says how far it went.
  const notch = e.deltaMode === 1 || (Math.abs(e.wheelDeltaY ?? 0) >= 120 && e.wheelDeltaY % 120 === 0)
  const k = e.deltaMode === 2 ? innerHeight : 1
  const steps = notch ? (e.deltaMode === 1 ? e.deltaY / 3 : -e.wheelDeltaY / 120) * 120 : e.deltaY * k
  tell(EV.scroll, notch ? 0x800000 : 0x400000, Math.round(-e.deltaX * k * 16), Math.round(-steps * 16))
}, { passive: false })
canvas.addEventListener('contextmenu', e => e.preventDefault())
addEventListener('focus', () => tell(EV.focus)); addEventListener('blur', () => tell(EV.blur))
