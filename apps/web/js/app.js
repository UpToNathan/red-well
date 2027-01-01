// The app's own worker: runs `redwell.wasm`, and is the system it asks things of.
import { CTL, EV, EVENTS, EVENT, TOUCHES, TOUCH, SND, wake } from './shared.js'
import { Files } from './files.js'
import { Fonts, canvas } from './text.js'

const dec = new TextDecoder(), enc = new TextEncoder()
const HOST = 1n
const FD_TOUCH = 101, FD_BELL = 102

onmessage = async ({ data: start }) => {
  const { ctl, events, touches, draw, library, kept, module, fontBytes, zero } = start
  const evI = new Int32Array(events), tI = new Int32Array(touches)
  const say = (type, more, list) => postMessage({ type, ...more }, list ?? [])

  let mem, m8, m32, mf, m64
  const view = () => { if (!m8 || m8.buffer !== mem.buffer) { m8 = new Uint8Array(mem.buffer); m32 = new Int32Array(mem.buffer); mf = new Float32Array(mem.buffer); m64 = new BigInt64Array(mem.buffer) } return m8 }
  const at = (p, n) => view().subarray(p >>> 0, (p >>> 0) + n)
  const text = (p, n) => dec.decode(at(p, n))

  // --- Files and time
  const files = new Files({
    ctl, library, kept, fonts: library.fonts,
    // How far it is with making everything ready is for the page alone.
    keep: (path, v) => { if (!path.startsWith('/home/ready')) say('keep', { path, v }); else if (v?.bytes.length) say('ready', { text: dec.decode(v.bytes) }) },
    want: w => say('want', w),
  })
  for (const [path, b] of fontBytes) { const f = files.at.get(path); if (f) f.bytes = new Uint8Array(b) }
  // Counted from when the page began, as its clicks and keys are. This worker began later: by its own
  // clock they would come from the future, and all that moves would wait until then.
  const late = performance.timeOrigin - zero
  const nowNs = () => BigInt(Math.round((performance.now() + late) * 1e6))

  // --- Fonts
  // The last picture sent, and a way to tell that the next is no different.
  const was = { key: '', bytes: new Uint8Array(0) }
  const fonts = new Fonts(library.fonts, canvas(8, 8))
  const faceIn = f => { if (fonts.ready.has(f)) return; const b = files.bytes(files.at.get(f.path)); if (b) { fonts.take(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); draw.postMessage({ type: 'face', path: f.path }) } }
  const loads = []
  for (const f of library.fonts) if (files.at.get(f.path).bytes) loads.push(fonts.take(f, files.at.get(f.path).bytes.slice().buffer))
  await Promise.all(loads)
  const setFace = (slot, spec, weight) => { was.key = ''; const f = fonts.find(spec, weight); if (!f) return 0n; faceIn(f); fonts.set(slot, f); draw.postMessage({ type: 'slot', slot, path: f.path }); return 1n }
  for (let w = 0; w < 4; w++) setFace(w, 'sans-serif', w)
  for (const s of [4, 5, 6]) setFace(s, 'sans-serif', 0)

  // --- The window
  const slots = [null, null, null, null]
  let ui = 1, light = 1, sent = 0, stuck = 0, images = 0n, own = [], watches = new Map(), nextWatch = 1n, opened = false, lastSize = ''
  const scale = () => ctl[CTL.dots] / 1000 * ui
  const points = () => [Math.max(1, ctl[CTL.w] / ui), Math.max(1, ctl[CTL.h] / ui)]
  const push = (kind, mods, a, b, t) => own.push([kind, mods, a | 0, b | 0, t ?? nowNs()])
  const sized = () => {
    const key = `${ctl[CTL.w]}x${ctl[CTL.h]}@${ctl[CTL.dots]}/${ui}`
    if (key === lastSize) return
    lastSize = key
    const [w, h] = points()
    push(EV.resize, 0, Math.round(w) * 16, Math.round(h) * 16)
  }
  const level = fd => fd === FD_TOUCH ? ctl[CTL.touchAt] !== Atomics.load(ctl, CTL.touchEnd) : fd === FD_BELL ? Atomics.load(ctl, CTL.bell) !== 0 : false
  const poll = (host, wait, out, cap) => {
    const until = performance.now() + Math.min(Number(wait), 2000)
    for (;;) {
      const seen = Atomics.load(ctl, CTL.wake)
      if (opened) sized()
      for (const w of watches.values()) if (w.armed && level(w.fd)) { w.armed = false; push(w.kind, 0, w.fd, 0) }
      let n = 0
      view()
      const now = nowNs()
      const put = (kind, mods, a, b, t) => { const o = (out >>> 2) + n * 6; m32[o] = kind; m32[o + 1] = mods; m32[o + 2] = a; m32[o + 3] = b; m64[(out >>> 3) + n * 3 + 2] = t; n++ }
      while (n < cap && own.length) put(...own.shift())
      let i = ctl[CTL.evAt]
      const end = Atomics.load(ctl, CTL.evEnd)
      while (n < cap && i !== end) {
        const o = (i % EVENTS) * EVENT
        let [kind, mods, a, b] = [evI[o], evI[o + 1], evI[o + 2], evI[o + 3]]
        // The pointer and the wheel are in CSS pixels; the app counts in points, which may be larger.
        if (ui !== 1 && (kind === EV.move || kind === EV.down || kind === EV.up || kind === EV.scroll)) { a = Math.round(a / ui); b = Math.round(b / ui) }
        const t = BigInt(evI[o + 4]) * 1000000n
        put(kind, mods, a, b, t < now ? t : now)
        i = (i + 1) % (EVENTS * 1024)
      }
      Atomics.store(ctl, CTL.evAt, i)
      if (n) return BigInt(n)
      const left = until - performance.now()
      if (left <= 0) return 0n
      Atomics.wait(ctl, CTL.wake, seen, left)
    }
  }

  // --- Sound
  // What is lit now is seen later: it takes a while until it is next looked what is said, and until the
  // screen has it. An eye also finds a word late that lights up just as it is said.
  const SEEN_MS = 120
  let snd = null, heard = 0, base = 0, flush = 0, volume = 100
  const played = () => {
    if (!snd) return 0
    const c = snd.c
    if (Atomics.load(c, SND.flushed) !== flush) return base
    // What left for the speakers a moment ago is heard now.
    const late = Math.round((ctl[CTL.quiet] - SEEN_MS) / 1000 * snd.rate), since = Atomics.load(c, SND.run) - Atomics.load(c, SND.last)
    // It is counted in lumps of twenty milliseconds or more.
    const lump = since ? 0 : Math.round(Math.min(30, Math.max(0, (Date.now() | 0) - c[SND.at])) / 1000 * snd.rate)
    const n = base + Atomics.load(c, SND.played) - Atomics.load(c, SND.flushedAt) - (since ? Math.max(0, late - since) : late - lump)
    return heard = Math.max(heard, n, base)
  }
  const room = () => snd.frames - (Atomics.load(snd.c, SND.write) - Math.max(Atomics.load(snd.c, SND.read), snd.c[SND.flushTo]))

  const same = (p, b, o, n) => {
    const x = new Uint32Array(mem.buffer, p, n >>> 2), y = new Uint32Array(b.buffer, o, n >>> 2)
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
    for (let i = n & ~3; i < n; i++) if (m8[p + i] !== b[o + i]) return false
    return true
  }

  const code = e => BigInt(e)
  const env = {
    close: () => 0,
    // --- blood_ui_*
    blood_ui_capabilities: () => 128n,
    blood_ui_now_ns: nowNs,
    blood_ui_open: (w, h, p, n) => { opened = true; say('title', { text: text(p, n) }); lastSize = ''; sized(); push(EV.focus, 0, 0, 0); return HOST },
    blood_ui_close: () => { opened = false; return 0n },
    blood_ui_set_visible: () => 1n,
    blood_ui_set_title: (h, p, n) => { say('title', { text: text(p, n) }); return 1n },
    blood_ui_set_theme: (h, l) => { light = Number(l); say('theme', { light }); return 1n },
    blood_ui_set_window_level: () => 0n,
    blood_ui_set_logical_size: () => {},
    blood_ui_set_min_size: () => 1n,
    blood_ui_set_cursor: (h, k) => { say('cursor', { k }); return 1n },
    blood_ui_set_overlay_hits: () => 1n,
    blood_ui_toggle_fullscreen: () => { say('fullscreen'); return 1n },
    blood_ui_post_event: (h, kind, mods, a, b) => { push(Number(kind), Number(mods), Number(a), Number(b)); return 1n },
    blood_ui_poll: poll,
    blood_ui_poll_live: poll,
    blood_ui_wait: ms => { Atomics.wait(ctl, CTL.wake, Atomics.load(ctl, CTL.wake), Math.min(Number(ms), 2000)) },
    blood_ui_present_frame: (h, ...a) => {
      view()
      const sizes = [80, 64, 48, 64, 1, 64, 64, 32], parts = []
      let all = 0
      for (let i = 0; i < 8; i++) { const n = (a[i * 2 + 1] >>> 0) * sizes[i]; parts.push([all, n]); all += (n + 15) & ~15 }
      const s = scale(), key = `${parts.flat()} ${ctl[CTL.w]} ${ctl[CTL.h]} ${s} ${light}`
      // The same picture again is not drawn again.
      if (key === was.key && parts.every(([o, n], i) => same(a[i * 2] >>> 0, was.bytes, o, n))) return 1n
      // Each goes where the app and the one that draws both see it, so nothing is made anew for it. Four take
      // turns: the last one shown, the next, and the one being made are never the same.
      const turn = (sent + 1) % slots.length
      if (!(slots[turn]?.byteLength >= all) || sent - Atomics.load(ctl, CTL.taken) > 1) slots[turn] = new SharedArrayBuffer(Math.max(65536, 2 ** Math.ceil(Math.log2(all + 1))))
      const to = new Uint8Array(slots[turn])
      for (let i = 0; i < 8; i++) if (parts[i][1]) to.set(at(a[i * 2], parts[i][1]), parts[i][0])
      was.key = key; was.bytes = to
      draw.postMessage({ type: 'frame', n: ++sent, buf: slots[turn], parts, w: Math.round(ctl[CTL.w] * ctl[CTL.dots] / 1000), h: Math.round(ctl[CTL.h] * ctl[CTL.dots] / 1000), scale: s, light })
      // One for each time the screen asks, so that what moves does so evenly. A page that is not looked
      // at draws nothing, and is not waited for a second time.
      const t = performance.now()
      let n
      while ((n = Atomics.load(ctl, CTL.taken)) < sent && !ctl[CTL.hidden] && !(stuck && n === stuck) && performance.now() - t < 100) Atomics.wait(ctl, CTL.taken, n, 20)
      stuck = n < sent ? n : 0
      return 1n
    },
    blood_ui_gpu_fence: () => 0n,
    blood_ui_font: (h, slot, p, n, weight) => setFace(Number(slot), text(p, n), Number(weight)),
    blood_ui_field_offsets: () => 0n,
    blood_ui_clipboard_read: () => 0n,
    blood_ui_clipboard_write: (h, p, n) => { say('copy', { text: text(p, n) }); return 1n },
    blood_ui_measure_text: (h, p, n, size, weight, fp, fn) => {
      const s = scale(), slot = fn ? -1 : Number(weight & 255n)
      if (fn) { const f = fonts.find(text(fp, fn), Number(weight & 3n)); faceIn(f); fonts.slots.set(-1, f) }
      const px = Math.round(size * 64) / 64 * s
      return slot < 0 ? (fonts.use(-1, px), fonts.ctx.measureText(text(p, n)).width / s) : fonts.width(slot, px, text(p, n)) / s
    },
    blood_ui_font_metrics: (h, size, slot, p, n) => {
      if (n < 4) return 0n
      const s = scale(), m = fonts.heights(Number(slot & 255n), Math.round(size * 64) / 64 * s), o = p >>> 2
      view(); mf[o] = m.up / s; mf[o + 1] = m.down / s; mf[o + 2] = (m.line - m.up - m.down) / s; mf[o + 3] = m.cap / s
      return 4n
    },
    blood_ui_image: (h, old, p, n, w, hh) => { was.key = ''; const id = old || ++images, b = at(p, n).slice().buffer; draw.postMessage({ type: 'image', id: Number(id), b, w: Number(w), h: Number(hh) }, [b]); return id },
    blood_ui_image_release: (h, id) => { was.key = ''; draw.postMessage({ type: 'drop', id: Number(id) }); return 1n },
    blood_ui_screenshot: () => 0n,
    blood_ui_window_display: (h, p, n) => {
      if (!n) return 0n
      view(); const o = p >>> 2, [w, hh] = points()
      m32.fill(0, o, o + 16); mf[o + 2] = w; mf[o + 3] = hh; mf[o + 6] = w; mf[o + 7] = hh; mf[o + 14] = ctl[CTL.dots] / 1000
      return 1n
    },
    blood_ui_set_ui_scale: (h, milli) => { ui = Math.min(4, Math.max(0.25, Number(milli) / 1000)); return 1n },
    blood_ui_set_screen_share_private: () => 0n,
    blood_ui_set_panel_origin: () => 0n,
    blood_ui_a11y_update: () => 0n,
    blood_ui_set_ime_cursor: () => 0n, blood_ui_ime_preedit: () => 0n, blood_ui_ime_commit: () => 0n,
    blood_ui_watch_fd: (h, fd, kind) => { const w = nextWatch++; watches.set(w, { fd, kind, armed: true }); return w },
    blood_ui_rearm_fd: w => { const x = watches.get(w); if (!x) return 0n; x.armed = true; return 1n },
    blood_ui_unwatch_fd: w => watches.delete(w) ? 1n : 0n,
    blood_ui_set_traffic_light_inset: () => 0n,
    // --- Fingers
    redwell_touch_listen: () => FD_TOUCH,
    redwell_touch_next: (p, n) => {
      const i = ctl[CTL.touchAt]
      if (i === Atomics.load(ctl, CTL.touchEnd) || n < 6) return 0
      view(); const o = (i % TOUCHES) * TOUCH
      for (let k = 0; k < 6; k++) m64[(p >>> 3) + k] = BigInt(tI[o + k])
      Atomics.store(ctl, CTL.touchAt, (i + 1) % (TOUCHES * 1024))
      return 1
    },
    redwell_system_dark: () => Atomics.load(ctl, CTL.dark),
    // --- Sound
    redwell_audio_open: (rate, channels) => {
      const frames = rate * 6
      const sab = new SharedArrayBuffer(SND.SIZE * 4 + frames * channels * 4)
      snd = { c: new Int32Array(sab, 0, SND.SIZE), f: new Float32Array(sab, SND.SIZE * 4), frames, channels, rate }
      snd.c[SND.volume] = volume; heard = base = flush = 0
      say('sound', { sab, frames, channels, rate })
      return 0
    },
    redwell_audio_write: (p, n) => {
      if (!snd) return 0n
      const count = Math.floor(n / 4 / snd.channels)
      let done = 0
      while (done < count) {
        const take = Math.min(room(), count - done)
        if (take <= 0) { Atomics.wait(ctl, CTL.wake, Atomics.load(ctl, CTL.wake), 20); if (snd.c[SND.paused]) break; continue }
        view(); const w = snd.c[SND.write], src = mf.subarray((p >>> 2) + done * snd.channels, (p >>> 2) + (done + take) * snd.channels)
        const o = (w % snd.frames), first = Math.min(take, snd.frames - o)
        snd.f.set(src.subarray(0, first * snd.channels), o * snd.channels)
        if (first < take) snd.f.set(src.subarray(first * snd.channels), 0)
        Atomics.store(snd.c, SND.write, w + take); done += take
      }
      return BigInt(done * snd.channels * 4)
    },
    redwell_audio_set_paused: p => { if (snd) Atomics.store(snd.c, SND.paused, p); say('paused', { paused: !!p }) },
    redwell_audio_set_volume: v => { volume = v; if (snd) Atomics.store(snd.c, SND.volume, v) },
    redwell_audio_flush: () => {
      if (!snd) return
      base = heard = played()
      Atomics.store(snd.c, SND.flushTo, snd.c[SND.write])
      Atomics.store(snd.c, SND.flushSeq, ++flush)
    },
    redwell_audio_drain: () => {},
    redwell_audio_frames_played: () => BigInt(Math.max(0, played())),
    redwell_audio_queued_bytes: () => snd ? BigInt((snd.frames - room()) * snd.channels * 4) : 0n,
    redwell_audio_close: () => { snd = null; say('silence') },
    // --- The shelf's pictures, drawn where the window is drawn
    redwell_scene_state: () => { Atomics.store(ctl, CTL.bell, 0); if (!shelf.begun) { shelf.begun = true; draw.postMessage({ type: 'shelf' }) } return Atomics.load(ctl, CTL.shelf) },
    redwell_scene_fd: () => FD_BELL,
    redwell_scene_done: id => { const j = shelf.jobs.get(id); return j ? Atomics.load(j.flag, 0) : -1 },
    redwell_scene_book: (layer, w, h, cp, cn, gp, gn, sp, sn) => {
      const cover = at(cp, cn).slice().buffer, ground = at(gp, gn).slice().buffer, stamp = at(sp, sn).slice().buffer
      draw.postMessage({ type: 'book', layer, w, h, cover, ground, stamp, after: shelf.last }, [cover, ground, stamp])
    },
    redwell_scene_draw: (urgent, w, h, p, n) => {
      if (!w || !h || w > 8192 || h > 8192 || n < 356) return 0
      const id = ++shelf.last, sab = new SharedArrayBuffer(8 + w * h * 4)
      const parts = at(p, Math.floor(n / 356) * 356 * 4).slice().buffer
      shelf.jobs.set(id, { flag: new Int32Array(sab, 0, 1), bytes: new Uint8Array(sab, 8) })
      draw.postMessage({ type: 'picture', id, urgent, w, h, parts, sab }, [parts])
      return id
    },
    redwell_scene_take: (id, p, n) => {
      const j = shelf.jobs.get(id)
      if (!j) return -1
      const s = Atomics.load(j.flag, 0)
      if (s === 1) { if (n < j.bytes.length) return -1; at(p, n).set(j.bytes) }
      if (s !== 0) shelf.jobs.delete(id)
      return s
    },
    redwell_scene_drop: id => { if (shelf.jobs.delete(id)) draw.postMessage({ type: 'unwanted', id }) },
    redwell_scene_stop: () => {},
    // --- redwell_web_*
    redwell_web_now: nowNs,
    redwell_web_wall: () => BigInt(Date.now()) * 1000000n,
    redwell_web_zone: s => BigInt(-60 * new Date(Number(s) * 1000).getTimezoneOffset()),
    redwell_web_sleep: ms => { const c = new Int32Array(new SharedArrayBuffer(4)); Atomics.wait(c, 0, 0, Number(ms)) },
    redwell_web_say: (p, n) => console.log(text(p, n)),
    redwell_web_run: (p, n, op, on) => { const b = enc.encode(answer(text(p, n))); if (b.length <= on) at(op, on).set(b); return BigInt(b.length) },
    redwell_web_stat: (p, n, op) => { view(); return files.stat(text(p, n), m64.subarray(op >>> 3, (op >>> 3) + 3)) },
    redwell_web_open: (p, n, bits) => files.open(text(p, n), bits),
    redwell_web_close: fd => files.close(fd),
    redwell_web_size: fd => code(files.size(fd)),
    redwell_web_read: (fd, from, p, n) => code(files.read(fd, Number(from), at(p, n))),
    redwell_web_write: (fd, from, p, n) => code(files.write(fd, Number(from), at(p, n))),
    redwell_web_cut: (fd, len) => files.cut(fd, Number(len)),
    redwell_web_remove: (p, n, tree) => files.remove(text(p, n), tree),
    redwell_web_rename: (p, n, tp, tn) => files.rename(text(p, n), text(tp, tn)),
    redwell_web_folder: (p, n) => files.folder(text(p, n)),
    redwell_web_list: (p, n, op, on) => { const l = files.list(text(p, n)); if (l === null) return -2n; const b = enc.encode(l); if (b.length <= on) at(op, on).set(b); return code(b.length) },
    redwell_web_touch: (p, n, ns) => files.touch(text(p, n), Number(ns / 1000000n)),
  }
  const shelf = { begun: false, last: 0, jobs: new Map() }

  // The programs a Linux desktop answers questions about fonts with.
  const answer = line => {
    const [name, ...args] = line.split('\n'), list = library.fonts
    if (name === 'fc-list') return [...new Set(list.map(f => f.family))].join('\n')
    if (name !== 'fc-match') return ''
    const [family, ...style] = args[2].split(':'), slanted = style.includes('italic'), weight = style.includes('bold') ? 3 : style.includes('semibold') ? 2 : 0
    const named = list.filter(f => f.family === family)
    const f = slanted ? named.filter(f => f.italic).sort((a, b) => Math.abs(a.weight - [400, 500, 600, 700][weight]) - Math.abs(b.weight - [400, 500, 600, 700][weight]))[0] : fonts.find(family, weight)
    if (!f) return 'none|'
    return args[1] === '%{file}|%{index}' ? `${f.path}|0` : `${f.family}|${f.path}`
  }

  const instance = await WebAssembly.instantiate(module, { env })
  mem = instance.exports.memory
  instance.exports.__wasm_call_ctors?.()
  say('running')
  const end = instance.exports.main()
  say('ended', { end })
}
