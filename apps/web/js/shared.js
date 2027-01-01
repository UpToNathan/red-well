// What the page, the app and the two that draw agree on. The app runs in a worker of its own and
// waits there as it would in a window, so news reaches it through shared memory: numbers in `ctl`, and
// what was pressed or moved in a ring of events.
export const CTL = {
  wake: 0,        // goes up by one, and wakes the app, for every piece of news
  evAt: 1, evEnd: 2,
  shown: 3,       // frames drawn so far
  w: 4, h: 5,     // the window, in CSS pixels
  dots: 6,        // device pixels to a CSS pixel, in thousandths
  dark: 7,
  hidden: 8,
  bell: 9,        // pictures for the shelf are ready
  touchAt: 10, touchEnd: 11,
  shelf: 12,      // 0 being made ready, 1 draws, -1 never will
  quiet: 13,      // milliseconds between the sound leaving the app and being heard
  taken: 14,      // the last frame the screen has asked for
  SIZE: 64,
}
export const EVENTS = 1024, EVENT = 6   // kind, mods, a, b, time in ms (a float in two)
export const TOUCHES = 256, TOUCH = 6

export const EV = { resize: 2, move: 3, down: 4, up: 5, scroll: 6, key: 7, text: 8, quit: 10, blur: 12, focus: 13 }
export const MOD = { ctrl: 1, shift: 2, alt: 4, meta: 8, repeat: 16 }

export const wake = ctl => { Atomics.add(ctl, CTL.wake, 1); Atomics.notify(ctl, CTL.wake) }

// Sound goes from the app to the page's audio thread in a ring of its own.
export const SND = { write: 0, read: 1, played: 2, run: 3, last: 4, paused: 5, volume: 6, flushTo: 7, flushSeq: 8, flushed: 9, flushedAt: 10, at: 11, SIZE: 16 }
