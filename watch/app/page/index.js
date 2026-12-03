import * as ble from '@zos/ble'
import { createWidget, deleteWidget, widget, prop, event, align, text_style, setStatusBarVisible } from '@zos/ui'
import { writeFileSync, readFileSync, rmSync } from '@zos/fs'
import * as display from '@zos/display'
import { Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_DURATION_LONG } from '@zos/sensor'
import { createTimer, stopTimer } from '@zos/timer'
import { onGesture, offGesture, GESTURE_UP, GESTURE_DOWN, GESTURE_LEFT, GESTURE_RIGHT } from '@zos/interaction'
import * as page from '@zos/page'
import { SIDE, clock, createOutbox, kindOf, ratings, secs, statusOf } from '../lib/outbox'
import { createPics, frameFile } from '../lib/pics'
import { TYPE_OPEN, TYPE_CLOSE, TYPE_MESSAGE, PHONE_PORT, openFrame, closeFrame, messageFrame, readFrame, utf8Decode, utf8Encode } from '../lib/wire'
import { DEV } from '../lib/dev'

const FILE = 'pending.json'
const PICS = 'howto.json'

let box = null
let pics = null
let sidePort = 0
let openedAt = 0
let timer = null
let anim = null      // the how-to playing

// Messages to the phone go out at once, one after the other. One the watch would not take waits
// at the head and is tried again (up to 20 times): by the next message either way, by a timer
// while the screen is on. Measured on the Bip 6: about 9 s after the last touch the page's timers
// stop while messages from the phone still come, so nothing may wait on a timer alone; and a
// timer with a period of 0 never fires at all.
const RETRY_MS = 200
const outQ = []
let outTimer = null
const sends = []     // --dev: [ms since the page began, what happened, ...] of the last sends and ticks
const began = Date.now()
const TRACE = 'trace.json'   // --dev: those of the last run, told on the next open
function trace(ev) {
  if (!DEV) return
  sends.push([Date.now() - began].concat(ev))
  if (sends.length > 40) sends.shift()
}
function drain() {
  while (outQ.length) {
    const o = outQ[0]
    let ok = false
    try { ok = ble.send(o.buf, o.buf.byteLength) } catch (e) { ok = 'x' }
    trace(['s', ok === true ? 1 : ok === false ? 0 : String(ok), outQ.length])
    if (ok !== true && ++o.tries < 20) break
    outQ.shift()
  }
}
function pump() {
  drain()
  if (!outQ.length || outTimer) return
  outTimer = createTimer(RETRY_MS, RETRY_MS, () => {
    trace(['p', outQ.length])
    drain()
    if (!outQ.length) { stopTimer(outTimer); outTimer = null }
  })
}
function transmit(buf) {
  if (outQ.length >= 20) outQ.shift()
  outQ.push({ buf: buf, tries: 0 })
  pump()
  return true
}

function sendOpen() {
  openedAt = Date.now()
  transmit(openFrame())
}

function readFile(path) {
  try { return utf8Decode(new Uint8Array(readFileSync({ path: path || FILE }))) || '' } catch (e) { return '' }
}

function saveFile(text) {
  if (!text) {
    try { rmSync({ path: FILE }) } catch (e) { /* none there */ }
    return true
  }
  try { writeFileSync({ path: FILE, data: new Uint8Array(utf8Encode(text)).buffer }) } catch (e) { return false }
  return readFile() === text
}

function onData(index, data, size) {
  if (!data) return
  const f = readFrame(data, size)
  if (!f) return
  if (f.type === TYPE_OPEN) {
    sidePort = f.port2 || PHONE_PORT
    box.hello()
  } else if (f.type === TYPE_CLOSE) {
    sidePort = 0
  } else if (f.type === TYPE_MESSAGE) {
    // A piece of a picture: "D" and bytes, no JSON.
    if (f.body[0] === 68) {
      if (pics.onPiece(f.body)) draw()
      else showProgress()
      return
    }
    trace(['r', f.body[0]])
    pump()
    if (DEV && f.body[0] === 65) press(utf8Decode(f.body.slice(1)))
    let msg = null
    try { msg = JSON.parse(utf8Decode(f.body)) } catch (e) { return }
    if (msg && msg.t === 'pi') { pics.onStart(msg); if (msg.z > 0) showProgress(); else draw(); return }
    box.onMessage(msg)
    wantPics()
    draw()
  }
}

let vibrator = null

// --dev builds tell the phone what they do; it shows in the phone's logcat.
const report = ev => { if (DEV && box) box.dbg(ev) }

// 'end' long, 'next' twice (a set that comes at once), 'nudge' and 'tick' once.
function buzz(kind) {
  report({ buzz: kind })
  const once = () => {
    try {
      if (!vibrator) vibrator = new Vibrator()
      vibrator.start({ mode: kind === 'end' ? VIBRATOR_SCENE_DURATION_LONG : VIBRATOR_SCENE_SHORT_STRONG })
    } catch (e) { /* the screen still says it */ }
  }
  once()
  if (kind === 'next') { const t = createTimer(350, 350, () => { stopTimer(t); once() }) }   // a period of 0 never fires
}

// The page only runs while the screen is on, so a rest keeps it on until it is over.
let keptFor = ''
function keepOn() {
  const rest = box.restLeft()
  const left = rest === null ? box.holdLeft() : rest
  const now = left === null ? '' : String(Math.ceil((Date.now() + left) / 5000))
  const paused = rest !== null && box.restInfo().p
  const want = paused ? 'p' : now
  if (want === keptFor) return
  keptFor = want
  report({ screen: want === '' ? 'normal' : want === 'p' ? 'paused rest' : 'on', ms: left === null ? null : Math.round(left) })
  try { display.setPageBrightTime({ brightTime: left === null || paused ? 60000 : Math.max(60000, Math.round(left) + 15000) }) } catch (e) { /* off sooner */ }
  const call = (name, o) => { try { if (display[name]) display[name](o) } catch (e) { /* off sooner */ } }
  if (left === null || paused) {
    call('resetDropWristScreenOff')
    call('resetPalmScreenOff')
  } else {
    call('pauseDropWristScreenOff', { duration: Math.round(left) + 15000 })
    call('pausePalmScreenOff', { duration: Math.round(left) + 15000 })
  }
}

// --- the screen ---------------------------------------------------------------------------------
// The layout of the mock (390×450): the set screen with the muscle's colour as a frame, the rest
// screen with a ring that empties, the Change screen for weight and reps, and a menu.

const W = 0xffffff, GRAY = 0xa1a1a6, DARK = 0x1c1c1e, LIME = 0xa3e635, INK = 0x0c0e12, ORANGE = 0xff9f0a
const MUSCLE = {
  chest: ['Chest', 0xff453a], back: ['Back', 0x0a84ff], shoulders: ['Shoulders', 0xff9f0a],
  biceps: ['Biceps', 0xbf5af2], triceps: ['Triceps', 0xf472b6], forearms: ['Forearms', 0x98a2b3],
  abs: ['Abs', 0xffd60a], quads: ['Quads', 0x30d158], hamstrings: ['Hamstrings', 0x40c8e0],
  glutes: ['Glutes & hips', 0x5e5ce6], calves: ['Calves', 0xac8e68]
}
const RATING = [0xc9a2ff, 0xff7a70, 0xffab4a, 0xffe04a, 0x5fdc7c, 0x7fd4ff]
const STATUS = { ok: GRAY, warn: ORANGE, bad: 0xff6b60, wait: GRAY, '': GRAY }

let widgets = []
let live = {}       // the texts that change without a redraw
let actions = {}
let drawn = null
// 'main' (the set, or the rest, or Finish? when all are done), 'adj' (weight and reps), 'menu',
// 'fix' (a set done), 'list' (the exercises), 'older' (sets done), 'exd' (an exercise with no
// sets left), 'pic' (an exercise's picture), 'fin' (Finish?).
let view = 'main'
let viewFor = null  // what a sub-screen was opened for: the set, or the workout
let exdI = 0        // the exercise 'exd' shows, in the list
let picI = 0        // the exercise 'pic' shows, in the list
let picFrom = 'main'
let ring = null

// --dev presses for the swipes: left, right, up, down.
const SWIPES = { swl: () => GESTURE_LEFT, swr: () => GESTURE_RIGHT, swu: () => GESTURE_UP, swd: () => GESTURE_DOWN }

function press(name) {
  if (SWIPES[name]) { gesture(SWIPES[name]()); return }
  if (name === 'sendlog') { report({ sends: sends.slice(), now: Date.now() - began }); return }
  report({ press: name, found: !!actions[name] })
  if (actions[name]) { actions[name](); draw() }
}

function add(type, o) {
  const w = createWidget(type, o)
  widgets.push(w)
  return w
}

// A tap on a text that lies over a button: the text may take the touch, so it does the same.
function tappable(w, name) {
  if (name) try { w.addEventListener(event.CLICK_UP, () => press(name)) } catch (e) { /* the button still works around it */ }
  return w
}

function text(name, o, t, tap) {
  const w = add(widget.TEXT, Object.assign({
    x: 20, w: 350, color: W, text_size: 24, align_h: align.CENTER_H, align_v: align.CENTER_V,
    text_style: text_style.NONE, text: t || ''
  }, o))
  if (name) live[name] = { w: w, t: t || '' }
  return tappable(w, tap)
}

function button(name, o, run) {
  actions[name] = run
  return add(widget.BUTTON, Object.assign({
    radius: 24, text_size: 28, color: W, normal_color: DARK, press_color: 0x3a3a3c, click_func: () => press(name)
  }, o))
}

const rect = (o, c) => add(widget.FILL_RECT, Object.assign({ radius: 0, color: c }, o))

function set(name, t) {
  const l = live[name]
  if (!l || l.t === t) return
  l.t = t
  l.w.setProperty(prop.TEXT, t)
}

const num = v => String(Math.round(v * 100) / 100)
const sizeFor = (t, big) => t.length <= 4 ? big : Math.round(big * 4 / t.length)
const muscle = st => MUSCLE[st.g] || null
const rk = (v, ek) => v == null ? '' : ' @' + (ek === 'rir' ? (v === 0.5 ? '½' : v >= 4 ? '4+' : v) : v)
// A timed hold is in seconds: 0:45, with any weight before it.
const load = (st, w, r) => st.tm ? (w ? num(w) + ' · ' : '') + secs(r) : (w || !st.bw ? num(w) + ' × ' : '') + r + (!w && st.bw ? ' reps' : '')
const rv = (st, r) => st.tm ? secs(r) : String(r)
const pos = st => st.wu ? 'Warm-up ' + st.n[0] + '/' + st.n[1] : st.cb ? 'Combo ' + st.cb[0] + '/' + st.cb[1] : 'Set ' + st.n[0] + '/' + st.n[1]
const weightOnly = st => st.bw && !box.w
const repsUnit = st => st.sd ? '' : st.tm ? (st.side ? 'hold, each side' : 'hold') : st.side ? 'reps, both sides' : weightOnly(st) ? 'reps, bodyweight' : 'reps'
const rUnit = (x, short) => x.tm ? (x.sd ? 'hold ' + SIDE[x.sd] : 'hold') : x.sd ? 'reps ' + SIDE[x.sd] : x.side ? (short ? 'both sides' : 'reps, both sides') : 'reps'
// A dumbbell weight that says what it means: one bell's (each) or both together.
const weightUnit = st => st.bw ? st.u + ' added' : st.m === 'each' ? st.u + ' each' : st.m === 'total' ? st.u + ' both' : st.u

function message(title, sub) {
  text('', { y: 130, h: 90, text_size: 34, text_style: text_style.WRAP }, title)
  text('', { y: 225, h: 100, text_size: 24, color: GRAY, text_style: text_style.WRAP }, sub)
}

// The name in up to two lines and the muscle group under it, in its colour.
function nameBlock(st, y, size) {
  text('', { x: 24, y: y, w: 342, h: size * 2 + 10, text_size: size, text_style: text_style.WRAP }, st.x)
  const m = muscle(st)
  if (m) text('', { y: y + size * 2 + 12, h: 26, text_size: 22, color: m[1] }, m[0])
}

// What was just saved: the set with "· fix" while it can still be fixed, or what was done.
const VALUES = ['log', 'fix']
function savedText(st, line) {
  const p = box.note.p
  if (VALUES.indexOf(kindOf(p)) < 0) return line
  // In a combo, or for an older set, the set saved is of another exercise: say which.
  const other = p.x && p.x !== st.x ? (p.x.length > 12 ? p.x.slice(0, 11) + '…' : p.x) + ' ' : ''
  return '✓ ' + other + load(p.tm ? p : st.tm ? {} : st, p.w, p.r) + rk(p.e, p.ek) + (p.sd ? ' ' + SIDE[p.sd] : '') + (fixesSaved() ? ' · fix' : '')
}
const fixesSaved = () => {
  const n = box.note
  return !!(n && n.t === 'saved' && VALUES.indexOf(kindOf(n.p)) >= 0 && box.canFix() && box.st.f.s === n.p.s)
}
function openFix() {
  if (!box.openFix()) return
  view = 'fix'
  viewFor = box.st.f.s
}

// The line under the tiles: what went wrong, or the set just saved, or last time.
function lineOf(st, kind, line) {
  if (kind && kind !== 'ok') return line
  const n = box.note
  // A move needs no word once it is done: the screen shows where it went.
  if (n && n.t === 'saved' && box.since() === null && ['go', 'start', 'fin'].indexOf(kindOf(n.p)) < 0) return savedText(st, line)
  if (st.wu) return ''
  const l = st.l
  return l ? 'Last ' + load(st, l[0], l[1]) + rk(l[2], st.ek) : 'First time'
}

function header(st) {
  const y = 14
  if (box.quiet) rect({ x: 36, y: y + 15, w: 14, h: 14, radius: 7 }, ORANGE)
  text('', { x: 54, y: y, w: 70, h: 44, color: GRAY, align_h: align.LEFT }, st.p[0] + '/' + st.p[1], 'menu')
  // "Warm-up 1/2" and "Combo 1/2" are wider than "Set 1/3": smaller, to leave room for the time over.
  text('', { x: 122, y: y, w: 140, h: 44, text_size: st.wu || st.cb ? 20 : 24, color: st.wu ? ORANGE : W, align_h: align.LEFT }, pos(st), 'menu')
  text('ot', { x: 226, y: y, w: 74, h: 44, color: ORANGE, align_h: align.RIGHT }, overText(), 'menu')
  button('menu', { x: 302, y: y + 2, w: 40, h: 40, text: '', normal_color: 0x000000, press_color: DARK, radius: 12 }, () => { view = 'menu' })
  for (let i = 0; i < 3; i++) tappable(rect({ x: 311, y: y + 12 + i * 8, w: 22, h: 3, radius: 1 }, GRAY), 'menu')
}

const overText = () => { const s = box.since(); return s === null ? '' : '+' + clock(s * 1000) }

function frame(st) {
  const m = muscle(st)
  if (m) add(widget.STROKE_RECT, { x: 3, y: 3, w: 384, h: 444, radius: 81, line_width: 6, color: m[1] })
}

// The ± screen belongs to the set on the screen: viewFor says which, or draw() takes it for a
// screen left behind and goes back to the set at once.
function openAdj() {
  const st = box.st
  if (!st || st.a !== 1 || st.no) return
  view = 'adj'
  viewFor = st.s
}

function tile(f, x, w, value, unit, sd) {
  button(f === 'w' ? 'tw' : 'tr', { x: x, y: 158, w: w, h: 90, text: '' }, () => { openAdj() })
  text(f, { x: x, y: 162, w: w, h: 56, text_size: sizeFor(value, 50) }, value, 'adj')
  if (sd && box.canSwitch()) {
    // Either side may go first: L | R, the one on the screen lit, and a tap on it switches.
    const pw = 96, px = x + (w - pw) / 2
    tappable(rect({ x: px, y: 217, w: pw, h: 26, radius: 13 }, 0x3a3a3c), 'side')
    tappable(rect({ x: sd === 'L' ? px : px + pw / 2, y: 217, w: pw / 2, h: 26, radius: 13 }, LIME), 'side')
    text('', { x: px, y: 216, w: pw / 2, h: 28, text_size: 20, color: sd === 'L' ? INK : GRAY }, 'L', 'side')
    text('', { x: px + pw / 2, y: 216, w: pw / 2, h: 28, text_size: 20, color: sd === 'R' ? INK : GRAY }, 'R', 'side')
    // The strip under the number, wider than the pill: easier to hit.
    tappable(add(widget.TEXT, { x: x, y: 210, w: w, h: 38, text: '' }), 'side')
    actions.side = () => box.switchSide()
  } else if (sd) {
    // Which side: a pill, as it is easy to miss that Right is a set of its own.
    const pw = 96
    tappable(rect({ x: x + (w - pw) / 2, y: 217, w: pw, h: 26, radius: 13 }, LIME), 'adj')
    text('', { x: x, y: 216, w: w, h: 28, text_size: 20, color: INK }, SIDE[sd].toUpperCase(), 'adj')
  } else text(f + 'u', { x: x, y: 216, w: w, h: 28, text_size: 22, color: GRAY }, unit, 'adj')
  actions.adj = () => { openAdj() }
}

function buildSet(st, kind, line) {
  // Underneath: drawn on top, the frame would take every tap on the screen.
  frame(st)
  header(st)
  nameBlock(st, 58, 28)
  if (st.no) {
    text('', { y: 200, h: 100, color: GRAY, text_style: text_style.WRAP }, 'Log this set on the phone')
    return
  }
  if (weightOnly(st)) tile('r', 50, 290, rv(st, box.r), repsUnit(st), st.sd)
  else {
    tile('w', 50, 142, num(box.w), weightUnit(st))
    tile('r', 198, 142, rv(st, box.r), repsUnit(st), st.sd)
  }
  actions.lnfix = () => { if (fixesSaved() && box.since() === null) openFix() }
  if (st.wu && !(kind && kind !== 'ok')) {
    button('skipwu', { x: 95, y: 252, w: 200, h: 40, radius: 20, text: 'Skip warm-up', text_size: 24, color: ORANGE }, () => box.skipWarm())
  } else text('ln', { x: 24, y: 252, w: 342, h: 40, color: STATUS[kind] }, lineOf(st, kind, line), 'lnfix')
  if (st.tm) {
    button('start', { x: 60, y: 312, w: 270, h: 78, radius: 39, text: 'Start', text_size: 34, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => { if (box.startHold()) buzz('nudge') })
    return
  }
  actions.log = () => box.log(null)
  const marks = ratings(st.ek)
  if (!marks.length) {
    button('log', { x: 60, y: 312, w: 270, h: 78, radius: 39, text: 'Done', text_size: 34, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => box.log(null))
    return
  }
  marks.forEach(([label, v], n) => {
    const x = 38 + (n % 3) * 107, y = 296 + Math.floor(n / 3) * 73, c = RATING[n], on = st.e === v
    add(widget.STROKE_RECT, { x: x, y: y, w: 100, h: 66, radius: 24, line_width: 3, color: c })
    button('e' + n, {
      x: x + 3, y: y + 3, w: 94, h: 60, radius: 21, text: label, text_size: 36,
      color: on ? INK : c, normal_color: on ? c : 0x202022, press_color: c
    }, () => box.log(v))
  })
}

// The ring: a rounded rectangle whose lime part runs clockwise from the top left and shrinks.
const R = { x: 9, y: 9, w: 372, h: 432, r: 76, t: 10 }
const ARC = Math.PI * R.r / 2
const EDGE_H = R.w - 2 * R.r, EDGE_V = R.h - 2 * R.r
const PATH = [['h', EDGE_H], ['a', 0], ['v', EDGE_V], ['a', 1], ['h', EDGE_H], ['a', 2], ['v', EDGE_V], ['a', 3]]
const LENGTH = 2 * EDGE_H + 2 * EDGE_V + 4 * ARC

function buildRing() {
  add(widget.STROKE_RECT, { x: R.x - R.t / 2, y: R.y - R.t / 2, w: R.w + R.t, h: R.h + R.t, radius: R.r + R.t / 2, line_width: R.t, color: 0x222b14 })
  // The corners first, so that the edges cover their round ends.
  const arcs = {}, rects = {}
  PATH.forEach(([k], i) => { if (k === 'a') arcs[i] = add(widget.ARC, { x: 0, y: 0, w: 2 * R.r + R.t, h: 2 * R.r + R.t, start_angle: 0, end_angle: 0, color: LIME, line_width: R.t }) })
  PATH.forEach(([k], i) => { if (k !== 'a') rects[i] = add(widget.FILL_RECT, { x: 0, y: 0, w: 0, h: 0, color: LIME }) })
  ring = PATH.map((_, i) => arcs[i] || rects[i])
  ring.shown = null
}

// The corners' centres and where each part starts, in drawing order.
const C = [[R.x + R.w - R.r, R.y + R.r], [R.x + R.w - R.r, R.y + R.h - R.r], [R.x + R.r, R.y + R.h - R.r], [R.x + R.r, R.y + R.r]]

function drawRing(frac) {
  if (!ring) return
  const len = Math.round(Math.max(0, Math.min(1, frac)) * LENGTH)
  if (ring.shown === len) return
  ring.shown = len
  let at = 0, side = 0
  PATH.forEach(([k, n], i) => {
    const part = Math.max(0, Math.min(k === 'a' ? ARC : n, len - at))
    at += k === 'a' ? ARC : n
    const w = ring[i]
    const h = R.t / 2
    if (k === 'a') {
      const [cx, cy] = C[n]
      // 0° is three o'clock, clockwise; the top-right corner starts at -90°.
      const from = -90 + n * 90
      w.setProperty(prop.MORE, {
        x: cx - R.r - h, y: cy - R.r - h, w: 2 * R.r + R.t, h: 2 * R.r + R.t,
        start_angle: from, end_angle: from + Math.round(90 * part / ARC), color: LIME, line_width: part > 0 ? R.t : 0
      })
      return
    }
    const s = side++
    // Reach a little into a lit corner on either side, over its round end.
    const a = i > 0 || len >= LENGTH ? 3 : 0
    const b = part > 0 && len > at ? 3 : 0
    const p = part > 0 ? part + a + b : 0
    const o = s === 0 ? { x: R.x + R.r - a, y: R.y - h, w: p, h: R.t }
      : s === 1 ? { x: R.x + R.w - h, y: R.y + R.r - a, w: R.t, h: p }
      : s === 2 ? { x: R.x + R.w - R.r - part - b, y: R.y + R.h - h, w: p, h: R.t }
      : { x: R.x - h, y: R.y + R.h - R.r - part - b, w: R.t, h: p }
    w.setProperty(prop.MORE, o)
  })
}

function buildRest(st, kind, line) {
  const r = box.restInfo()
  buildRing()
  const n = box.note
  const top = r.p ? 'Paused' : r.sw ? 'Switch sides' : kind && kind !== 'ok' ? line
    : n && n.t === 'saved' ? savedText(st, line) : ''
  actions.fix = () => { if (fixesSaved()) openFix() }
  text('', { x: 40, y: 34, w: 310, h: 36, color: kind && kind !== 'ok' ? STATUS[kind] : r.p || r.sw ? ORANGE : GRAY }, top, 'fix')
  text('left', { y: 70, h: 92, text_size: 84 }, clock(box.restLeft()))
  if (st.a === 1) nextCard(st)
  if (r.p) button('go', { x: 71, y: 344, w: 120, h: 60, text: 'Resume', text_size: 26 }, () => box.resumeRest())
  else button('more', { x: 71, y: 344, w: 120, h: 60, text: '+15' }, () => box.addRest(15))
  button('skip', { x: 199, y: 344, w: 120, h: 60, text: 'Skip' }, () => box.skipRest())
}

// A hold running on the watch: the ring empties, Done logs the seconds held, Cancel nothing.
function buildHold(st) {
  buildRing()
  text('', { x: 40, y: 34, w: 310, h: 36, color: GRAY }, 'Holding' + (st.sd ? ' · ' + SIDE[st.sd] : '') + ' · ' + secs(box.hold.T / 1000))
  text('hl', { y: 80, h: 110, text_size: 100 }, clock(box.holdLeft()))
  text('', { x: 40, y: 200, w: 310, h: 70, text_size: 26, text_style: text_style.WRAP }, st.x)
  button('hcancel', { x: 60, y: 300, w: 120, h: 70, radius: 35, text: 'Cancel', text_size: 26 }, () => box.endHold(false))
  button('hdone', { x: 190, y: 300, w: 140, h: 70, radius: 35, text: 'Done', text_size: 32, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => box.endHold(true))
}

function nextCard(st) {
  const m = muscle(st)
  const y = 172, h = 160
  if (m) add(widget.STROKE_RECT, { x: 40, y: y, w: 310, h: h, radius: 24, line_width: 3, color: m[1] })
  const go = st.no ? null : 'adj'
  button(go || 'card', { x: 43, y: y + 3, w: 304, h: h - 6, radius: 21, text: '' }, () => { if (go) openAdj() })
  // Looked at, it is not what comes next: what the phone does next is not up to the watch.
  text('', { x: 50, y: y + 8, w: 290, h: 30, color: GRAY }, (box.lk ? '' : 'Next · ') + st.p[0] + '/' + st.p[1] + ' · ' + pos(st), go)
  text('', { x: 50, y: y + 38, w: 290, h: 62, text_size: 26, text_style: text_style.WRAP }, st.x, go)
  if (m) text('', { x: 50, y: y + 100, w: 290, h: 24, text_size: 22, color: m[1] }, m[0], go)
  text('nx', { x: 50, y: y + 124, w: 290, h: 30, text_size: 26, color: LIME }, nextText(st), go)
}

const nextText = st => st.no ? 'Log it on the phone' : (st.sd ? (st.sd === 'L' ? 'Left ' : 'Right ') : st.side ? 'Both sides ' : '') + load(st, box.w, box.r) + ' · change'

// − and +: a tap steps once; held, it steps again after 450 ms and then every 160 ms.
let repeat = null
const stopRepeat = () => { if (repeat) { stopTimer(repeat); repeat = null } }
function repeatButton(name, o, run) {
  actions[name] = run
  const bg = rect({ x: o.x, y: o.y, w: o.w, h: o.h, radius: o.radius || 24 }, DARK)
  const label = add(widget.TEXT, { x: o.x, y: o.y, w: o.w, h: o.h, text: o.text, text_size: o.text_size, color: W, align_h: align.CENTER_H, align_v: align.CENTER_V })
  let held = false
  const down = () => {
    held = false
    stopRepeat()
    try { bg.setProperty(prop.MORE, { color: 0x3a3a3c }) } catch (e) { /* no press colour */ }
    repeat = createTimer(450, 160, () => { held = true; run(); draw() })
  }
  const up = tap => () => {
    stopRepeat()
    try { bg.setProperty(prop.MORE, { color: DARK }) } catch (e) { /* no press colour */ }
    if (tap && !held) press(name)
    held = false
  }
  for (const w of [bg, label]) {
    try {
      w.addEventListener(event.CLICK_DOWN, down)
      w.addEventListener(event.CLICK_UP, up(true))
      w.addEventListener(event.MOVE_OUT, up(false))
    } catch (e) { /* no events: --dev presses still work */ }
  }
}

function pmRow(f, y, value, unit) {
  repeatButton(f + '-', { x: 27, y: y, w: 104, h: 96, text: '−', text_size: 52 }, () => box.step(f, -1))
  repeatButton(f + '+', { x: 259, y: y, w: 104, h: 96, text: '+', text_size: 52 }, () => box.step(f, 1))
  text(f, { x: 135, y: y + 10, w: 120, h: 54, text_size: sizeFor(value, 48) }, value)
  text(f + 'u', { x: 131, y: y + 64, w: 128, h: 28, text_size: 22, color: GRAY }, unit)
}

function buildAdj(st) {
  text('', { x: 30, y: 30, w: 330, h: 40, text_size: 26, text_style: text_style.ELLIPSIS }, st.x)
  if (!weightOnly(st)) pmRow('w', 86, num(box.w), weightUnit(st))
  pmRow('r', weightOnly(st) ? 140 : 196, rv(st, box.r), rUnit(st, true))
  button('ok', { x: 60, y: 326, w: 270, h: 78, radius: 39, text: 'OK', text_size: 34, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => { view = 'main' })
}

// The menu scrolls; so do the lists.
function buildMenu(st) {
  let y = 40
  const item = (name, label, run) => { button(name, { x: 40, y: y, w: 310, h: 66, text: label }, run); y += 74 }
  const cur = st.a === 1 ? st.p[0] - 1 : -1
  item('back', '‹ Back', () => { view = 'main' })
  if (st.ls) item('list', 'Exercises', () => { view = 'list' })
  if (st.a === 1 && !st.no && !st.tm && ratings(st.ek).length && box.restLeft() === null) {
    item('norir', 'Log without ' + st.ek.toUpperCase(), () => { view = 'main'; box.log(null) })
  }
  if (box.canFix()) item('fix', 'Fix last set', openFix)
  if (st.ls) item('older', 'Older sets', openOlder)
  if (cur >= 0 && st.ls) item('addset', 'Add a set', () => { if (box.add(cur)) view = 'main' })
  if (st.a === 1 && !st.no) item('skipset', 'Skip this set', () => { if (box.skipWarm()) view = 'main' })
  if (st.ss) item('finish', 'Finish', () => { view = 'fin' })
  y += 20
  text('', { y: y, h: 10 }, '')
}

function openOlder() {
  box.older = null
  box.askOlder()
  view = 'older'
}

const dotOf = g => MUSCLE[g] ? MUSCLE[g][1] : null

// The exercises: muscle dot, name, sets done of all. Tap one to go there.
function buildList(st) {
  const ls = st.ls || []
  const cur = box.current()
  let y = 40
  button('back', { x: 40, y: y, w: 310, h: 66, text: '‹ Back' }, () => { view = 'main' })
  y += 74
  ls.forEach((x, i) => {
    if (i === cur) add(widget.STROKE_RECT, { x: 37, y: y - 3, w: 316, h: 72, radius: 27, line_width: 3, color: LIME })
    button('go' + i, { x: 40, y: y, w: 310, h: 66, text: '' }, () => pick(i))
    const c = dotOf(x[3])
    if (c) tappable(rect({ x: 56, y: y + 26, w: 14, h: 14, radius: 7 }, c), 'go' + i)
    text('', { x: 78, y: y, w: 200, h: 66, text_size: 24, align_h: align.LEFT, text_style: text_style.ELLIPSIS }, x[0], 'go' + i)
    text('', { x: 274, y: y, w: 62, h: 66, text_size: 24, color: x[1] >= x[2] ? LIME : GRAY, align_h: align.RIGHT }, x[1] + '/' + x[2], 'go' + i)
    y += 74
  })
  text('', { y: y, h: 30 }, '')
}

// An exercise picked or swiped to: there when it has sets left, its "No sets left" when not.
function pick(i) {
  const ls = box.st.ls
  if (!ls || !ls[i]) return
  if (ls[i][5]) {
    box.look(i)
    view = 'main'
  } else {
    box.look(null)
    exdI = i
    view = 'exd'
  }
}

// The sets done, latest first. Tap one to fix it.
function buildOlder() {
  let y = 40
  button('back', { x: 40, y: y, w: 310, h: 66, text: '‹ Back' }, () => { view = 'main' })
  y += 74
  const o = box.older
  if (!o) return text('', { y: y + 20, h: 40, color: GRAY }, 'Asking the phone…')
  if (!o.length) return text('', { y: y + 20, h: 40, color: GRAY }, 'Nothing logged yet')
  o.forEach((x, i) => {
    button('old' + i, { x: 40, y: y, w: 310, h: 86, text: '' }, () => { if (box.openFix(x)) { view = 'fix'; viewFor = x.s } })
    const c = dotOf(x.g)
    if (c) tappable(rect({ x: 56, y: y + 20, w: 14, h: 14, radius: 7 }, c), 'old' + i)
    text('', { x: 78, y: y + 6, w: 260, h: 34, text_size: 24, align_h: align.LEFT, text_style: text_style.ELLIPSIS }, x.x, 'old' + i)
    text('', { x: 78, y: y + 42, w: 260, h: 34, text_size: 22, color: GRAY, align_h: align.LEFT, text_style: text_style.ELLIPSIS },
      load(x, x.w, x.r) + rk(x.e, x.ek) + (x.sd ? ' ' + SIDE[x.sd] : ''), 'old' + i)
    y += 94
  })
  text('', { y: y, h: 30 }, '')
}

// An exercise with no sets left: one more, or swipe on. A combo offers a set of each.
function buildExd(st) {
  const ls = st.ls || []
  const x = ls[exdI]
  if (!x) { view = 'main'; return build(st) }
  const members = ls.map((q, i) => i).filter(i => ls[i][4] === x[4])
  const back = box.restLeft() !== null ? 'Back to rest' : 'Back'
  if (members.length > 1) {
    text('', { y: 30, h: 36, color: GRAY }, (exdI + 1) + '/' + ls.length + ' · No sets left')
    text('', { y: 70, h: 44, text_size: 32 }, 'Combo')
    let y = 120
    members.slice(0, 3).forEach(i => {
      button('add' + i, { x: 40, y: y, w: 310, h: 66, text: '', }, () => { if (box.add(i)) view = 'main' })
      text('', { x: 56, y: y, w: 280, h: 66, text_size: 24, align_h: align.LEFT, text_style: text_style.ELLIPSIS }, '+ set: ' + ls[i][0], 'add' + i)
      y += 74
    })
    button('back', { x: 60, y: Math.max(y + 6, 346), w: 270, h: 66, radius: 33, text: back }, () => { view = 'main' })
    return
  }
  const m = MUSCLE[x[3]]
  if (m) add(widget.STROKE_RECT, { x: 3, y: 3, w: 384, h: 444, radius: 81, line_width: 6, color: m[1] })
  text('', { y: 30, h: 36, color: GRAY }, (exdI + 1) + '/' + ls.length + ' · No sets left')
  nameBlock({ x: x[0], g: x[3] }, 80, 30)
  button('add' + exdI, { x: 60, y: 236, w: 270, h: 78, radius: 39, text: 'Add a set', text_size: 32, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => { if (box.add(exdI)) view = 'main' })
  button('back', { x: 60, y: 326, w: 270, h: 66, radius: 33, text: back }, () => { view = 'main' })
}

// The picture of an exercise, large. The muscle drawing stands in until it has come.
function buildPic(st) {
  const ls = st.ls || []
  const x = ls[picI]
  if (!x) { view = picFrom; return build(st) }
  const resting = box.restLeft() !== null && picFrom === 'main'
  const m = MUSCLE[x[3]]
  if (resting) buildRing()
  else if (m) add(widget.STROKE_RECT, { x: 3, y: 3, w: 384, h: 444, radius: 81, line_width: 6, color: m[1] })
  const isCur = st.a === 1 && st.p[0] - 1 === picI
  const top = resting ? 'Next · ' : (picI + 1) + '/' + ls.length + ' · ' + (isCur ? pos(st) : x[5] ? x[1] + '/' + x[2] + ' sets' : 'No sets left')
  text('pt', { x: 40, y: 24, w: 310, h: 40, color: GRAY }, resting ? top + clock(box.restLeft()) : top, 'picback')
  actions.picback = () => { view = picFrom }
  const info = x[6] ? pics.info(x[6]) : null
  if (info) {
    // The how-to from the phone, its frames one after the other.
    const z = Math.min(250, info.size)
    const img = tappable(add(widget.IMG, { x: 195 - Math.round(z / 2), y: 68 + Math.round((250 - z) / 2), w: z, h: z, src: 'data://' + frameFile(x[6], 0) }), 'picback')
    // Each frame for as long as the phone says: a pose held, then the move.
    let i = 0
    const next = () => {
      anim = createTimer(info.d[i], info.d[i], () => {   // a period of 0 never fires
        stopAnim()
        i = (i + 1) % info.frames
        try { img.setProperty(prop.SRC, 'data://' + frameFile(x[6], i)) } catch (e) { /* stays on this frame */ }
        next()
      })
    }
    if (info.frames > 1) next()
  } else if (x[6] && !pics.none(x[6])) {
    text('pp', { x: 70, y: 68, w: 250, h: 250, color: GRAY, text_style: text_style.WRAP }, progressText(x[6]), 'picback')
  } else if (m) {
    // An exercise with no how-to (one of your own): the muscles it works.
    tappable(add(widget.IMG, { x: 70, y: 68, w: 250, h: 250, src: 'm_' + x[3] + '.png' }), 'picback')
  } else text('', { x: 70, y: 68, w: 250, h: 250, color: GRAY }, 'No how-to', 'picback')
  text('', { x: 30, y: 324, w: 330, h: 40, text_size: 28, text_style: text_style.ELLIPSIS }, x[0], 'picback')
  if (m) text('', { y: 364, h: 30, text_size: 22, color: m[1] }, m[0], 'picback')
}

function progressText(n) {
  const p = pics.progress(n)
  return p === null ? 'How-to from the phone…' : 'How-to from the phone… ' + Math.round(p * 100) + '%'
}
function showProgress() {
  const x = view === 'pic' && box.st && box.st.ls ? box.st.ls[picI] : null
  if (x && x[6]) set('pp', progressText(x[6]))
}
function stopAnim() {
  if (anim) stopTimer(anim)
  anim = null
}

const notDone = st => (st.ls || []).reduce((a, x) => a + Math.max(0, x[2] - x[1]), 0)

// Asks once.
function buildFin(st) {
  const n = notDone(st)
  text('', { y: 60, h: 50, text_size: 40 }, 'Finish?')
  text('', { y: 120, h: 40, color: n ? ORANGE : GRAY }, n ? n + (n === 1 ? ' set' : ' sets') + ' not done' : 'All sets done')
  button('finok', { x: 60, y: 200, w: 270, h: 78, radius: 39, text: 'Finish', text_size: 34, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => { box.finish() })
  if (st.ls) button('list', { x: 60, y: 292, w: 270, h: 66, radius: 33, text: 'Exercises' }, () => { view = 'list' })
  text('ln', { x: 24, y: 372, w: 342, h: 40, color: GRAY }, statusOf(box)[0])
}

function buildSum() {
  text('', { y: 70, h: 40, color: GRAY }, 'Saved')
  text('', { y: 120, h: 120, text_size: 100 }, String(box.sum.n))
  text('', { y: 250, h: 40, color: GRAY }, box.sum.n === 1 ? 'set. Details on your phone' : 'sets. Details on your phone')
  button('sumok', { x: 60, y: 320, w: 270, h: 66, radius: 33, text: 'OK' }, () => { box.sum = null })
}

// What the phone has for today, to start from here.
function buildStart(st) {
  text('', { y: 70, h: 36, color: GRAY }, 'Today')
  text('', { x: 24, y: 110, w: 342, h: 90, text_size: 34, text_style: text_style.WRAP }, st.td.x)
  text('', { y: 200, h: 36, color: GRAY }, st.td.n + (st.td.n === 1 ? ' exercise' : ' exercises'))
  button('start', { x: 60, y: 270, w: 270, h: 78, radius: 39, text: 'Start', text_size: 34, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => box.start())
  // A "Saved" left from the workout before is no news here: only the start's own line.
  const [line, kind] = statusOf(box)
  text('ln', { x: 24, y: 360, w: 342, h: 40, color: GRAY }, kind === 'ok' ? '' : line)
}

function buildWait() {
  text('', { y: 100, h: 50, text_size: 34 }, 'No workout yet')
  text('', { x: 30, y: 160, w: 330, h: 80, color: GRAY, text_style: text_style.WRAP }, 'Open openGym on the phone and start one')
  button('again', { x: 60, y: 290, w: 270, h: 78, radius: 39, text: 'Try again', text_size: 30 }, () => box.hello())
}

// Fix: the last set done, its numbers and rating, then Undo or OK.
function fixRow(f, y, value, unit) {
  repeatButton('f' + f + '-', { x: 30, y: y, w: 92, h: 66, text: '−', text_size: 44 }, () => box.fixStep(f, -1))
  repeatButton('f' + f + '+', { x: 268, y: y, w: 92, h: 66, text: '+', text_size: 44 }, () => box.fixStep(f, 1))
  text('f' + f, { x: 124, y: y - 2, w: 142, h: 42, text_size: sizeFor(value, 34) }, value)
  text('f' + f + 'u', { x: 124, y: y + 40, w: 142, h: 26, text_size: 20, color: GRAY }, unit)
}
const fixWeightOnly = x => x.bw && !box.st.f.w

function buildFix() {
  const x = box.fx
  const m = muscle(x)
  const label = (x.x.length > 22 ? x.x.slice(0, 21) + '…' : x.x) + ' · ' + pos(x)
  if (m) rect({ x: 30, y: 31, w: 14, h: 14, radius: 7 }, m[1])
  text('', { x: m ? 50 : 30, y: 18, w: m ? 310 : 330, h: 40, text_size: 22, align_h: m ? align.LEFT : align.CENTER_H, text_style: text_style.ELLIPSIS }, label)
  if (!fixWeightOnly(x)) fixRow('w', 64, num(x.w), weightUnit(x))
  fixRow('r', fixWeightOnly(x) ? 100 : 136, rv(x, x.r), rUnit(x))
  ratings(x.ek).forEach(([lbl, v], n) => {
    const bx = 38 + (n % 3) * 107, by = 210 + Math.floor(n / 3) * 62, c = RATING[n], on = x.e === v
    button('fe' + n, {
      x: bx, y: by, w: 100, h: 56, radius: 20, text: lbl, text_size: 32,
      color: on ? INK : c, normal_color: on ? c : 0x202022, press_color: c
    }, () => box.fixRate(v))
  })
  button('undo', { x: 40, y: 338, w: 150, h: 70, radius: 35, text: 'Undo', text_size: 30 }, () => { box.undo(); view = 'main' })
  button('fixok', { x: 200, y: 338, w: 150, h: 70, radius: 35, text: 'OK', text_size: 32, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => { box.sendFix(); view = 'main' })
}

function build(st, kind, line) {
  ring = null
  stopRepeat()
  if (box.sum) return buildSum()
  if (!st) return message('openGym', 'Waiting for the phone')
  if (st.a === 0) return st.td ? buildStart(st) : buildWait()
  if (box.hold) return buildHold(st)
  if (view === 'main' && box.looking()) {
    const x = st.ls && st.ls[box.lk.i]
    if (box.lk.pv && box.lk.pv.a === 2) { exdI = box.lk.i; return buildExd(st) }
    message(x ? x[0] : '', 'Getting its next set…')
    button('lkback', { x: 60, y: 340, w: 270, h: 66, radius: 33, text: '‹ Current exercise' }, () => box.look(null))
    return
  }
  if (st.a === 1 && view === 'adj' && !st.no) return buildAdj(st)
  if (view === 'fix' && box.fx) return buildFix()
  if (view === 'menu') return buildMenu(st)
  if (view === 'list') return buildList(st)
  if (view === 'older') return buildOlder()
  if (view === 'exd') return buildExd(st)
  if (view === 'pic') return buildPic(st)
  if (view === 'fin' || (view === 'main' && st.a === 2 && box.restLeft() === null)) return buildFin(st)
  if (box.restLeft() !== null) return buildRest(st, kind, line)
  buildSet(st, kind, line)
}

// What the buttons and fixed texts depend on. The values and some lines change in place.
const shape = (st, more) => JSON.stringify([st && [st.a, st.s, st.x, st.n, st.p, st.no, st.ek, st.e, st.u, st.bw, st.side, st.sd, st.wu, st.g, st.l, st.tm, st.f && st.f.s, st.cb, st.td, st.ls, box.canSwitch(), st.m], more,
  box.lk && [box.lk.i, !!box.lk.pv]])

// Which sub-screens belong to what: the set (Change), the set being fixed (Fix), or the workout.
const SET_BOUND = ['adj']

function draw() {
  const st = box.st
  // A sub-screen belongs to its set or its workout: when the phone moves on, so does the watch.
  const cur = st ? (st.a === 1 ? st.s : st.a) : null
  const s = view === 'fix' ? (box.fx ? box.fx.s : null) : SET_BOUND.indexOf(view) >= 0 ? cur : st && st.a ? st.ss : null
  if (view !== 'main' && (s !== viewFor || (view === 'fix' && !box.fx))) view = 'main'
  viewFor = view === 'fix' ? s : SET_BOUND.indexOf(view) >= 0 ? cur : st && st.a ? st.ss : null
  const [line, kind] = statusOf(box)
  const left = box.restLeft()
  const r = left === null ? null : box.restInfo()
  const saved = box.note && box.note.t === 'saved' ? box.note.p.id : null
  const x = st && st.ls ? st.ls[view === 'pic' ? picI : exdI] : null
  const now = shape(st, [view, kind, saved, box.quiet, !!r, r && r.p, r && r.sw, st && weightOnly(st), box.fx && box.fx.e, box.canFix(),
    !!box.hold, !!box.sum, view === 'older' && box.older, view === 'exd' && exdI, view === 'pic' && [picI, picFrom, x && x[6] && pics.has(x[6]), x && x[6] && pics.none(x[6])],
    view === 'fin' || (st && st.a === 2) ? line : null])
  if (now !== drawn) {
    const scrolled = drawn && JSON.parse(drawn)[1][0] !== view
    drawn = now
    stopAnim()
    widgets.forEach(w => deleteWidget(w))
    widgets = []
    live = {}
    actions = {}
    build(st, kind, line)
    // A list scrolled down must not leave the next screen scrolled.
    if (scrolled) try { page.scrollTo({ y: 0 }) } catch (e) { /* stays */ }
  }
  if (view === 'fix' && box.fx) {
    set('fw', num(box.fx.w))
    set('fr', rv(box.fx, box.fx.r))
  }
  if (st && st.a === 1 && !st.no) {
    set('w', num(box.w))
    set('r', rv(st, box.r))
    set('nx', nextText(st))
    set('ln', lineOf(st, kind, line))
  }
  if (box.hold) {
    const hl = box.holdLeft()
    set('hl', clock(hl))
    drawRing(hl / box.hold.T)
  } else if (left === null) set('ot', overText())
  else {
    set('left', clock(left))
    if (view === 'pic') set('pt', 'Next · ' + clock(left))
    const T = r.T || left
    drawRing(T > 0 ? left / T : 0)
  }
  keepOn()
}

// Sideways: the next or previous exercise, a combo as one stop; at either end a bump. On the
// picture screen it stays on pictures.
function swipe(d) {
  const st = box.st
  const ls = st && st.ls
  if (!ls || box.pending) return
  const units = ls.map((x, i) => i).filter(i => ls[i][4] === i)
  const from = view === 'exd' ? exdI : view === 'pic' ? picI : box.lk ? box.lk.i : st.a === 1 ? st.p[0] - 1 : ls.length - 1
  const k = units.indexOf(ls[from] ? ls[from][4] : 0) + d
  if (k < 0 || k >= units.length) { buzz('tick'); return }
  const members = ls.map((x, i) => i).filter(i => ls[i][4] === units[k])
  const open = members.filter(i => ls[i][5])
  const to = open.length ? open[0] : members[0]
  const onPic = view === 'pic'
  // Only looks: the phone's current exercise changes once a set of this one is logged.
  if (open.length) {
    box.look(to)
    if (!onPic) view = 'main'
  } else {
    box.look(null)
    exdI = to
    if (!onPic) view = 'exd'
  }
  if (onPic) { picI = to; picFrom = open.length ? 'main' : 'exd' }
}

function gesture(g) {
  report({ gesture: g })
  const home = view === 'main' || view === 'exd' || view === 'pic'
  if (g === GESTURE_LEFT || g === GESTURE_RIGHT) {
    if (home && box.st && box.st.a) swipe(g === GESTURE_LEFT ? 1 : -1)
    else if (g === GESTURE_RIGHT) view = 'main'
    draw()
    return true
  }
  if (g === GESTURE_UP && (view === 'main' || view === 'exd') && box.st && box.st.a && box.st.ls && !box.hold && !box.sum &&
    (view === 'exd' || box.st.a === 1)) {
    picFrom = view
    picI = view === 'exd' ? exdI : box.lk ? box.lk.i : box.st.p[0] - 1
    view = 'pic'
    draw()
    return true
  }
  if (g === GESTURE_DOWN && view === 'pic') {
    view = picFrom
    draw()
    return true
  }
  return false
}

// The pictures to have, the current exercise's first, then the ones after it.
// Only the how-to looked at, or during a rest the one of the set to come: they share the Bluetooth
// link with the sets, and asking for every exercise's ahead kept the link busy for half a minute,
// with the sets waiting behind. Nothing while a set waits for the phone.
function wantPics() {
  const st = box.st
  if (!pics || !st || !st.ls || box.pending) return
  const want = []
  if (view === 'pic' && st.ls[picI]) want.push(st.ls[picI][6])
  else if (st.a === 1 && box.restLeft() !== null && st.ls[st.p[0] - 1]) want.push(st.ls[st.p[0] - 1][6])
  pics.want(want, box.key())
}

Page({
  build() {
    // The title bar would cover the first line.
    try { setStatusBarVisible(false) } catch (e) { /* only the line is lost */ }
    try {
      display.setPageBrightTime({ brightTime: 60000 })
      display.setWakeUpRelaunch({ relaunch: true })
    } catch (e) { /* the app still works, the screen just turns off sooner */ }
    box = createOutbox({
      send: m => transmit(messageFrame(sidePort || PHONE_PORT, m)),
      save: saveFile,
      buzz: buzz,
      now: () => Date.now(),
      id: () => Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36)
    }, readFile())
    pics = createPics({
      send: m => transmit(messageFrame(sidePort || PHONE_PORT, m)),
      write: (name, bytes) => {
        try { writeFileSync({ path: name, data: bytes.buffer }) } catch (e) { return false }
        return true
      },
      remove: name => { try { rmSync({ path: name }) } catch (e) { /* gone */ } },
      read: () => readFile(PICS),
      save: t => { try { writeFileSync({ path: PICS, data: new Uint8Array(utf8Encode(t)).buffer }) } catch (e) { /* asked again */ } },
      now: () => Date.now()
    })
    report({ page: 'open' })
    if (DEV) report({ before: readFile(TRACE).slice(-1500) })
    draw()
    try { onGesture({ callback: gesture }) } catch (e) { /* buttons only */ }
    ble.createConnect(onData)
    ble.addListener(up => {
      sidePort = 0
      if (up) sendOpen()
    })
    sendOpen()
    timer = createTimer(1000, 1000, () => {
      if (DEV) {
        trace(['t', outQ.length, !!outTimer])
        try { writeFileSync({ path: TRACE, data: new Uint8Array(utf8Encode(JSON.stringify(sends))).buffer }) } catch (e) { /* only the trace */ }
      }
      if (!sidePort && Date.now() - openedAt >= 5000) sendOpen()
      pump()
      box.tick()
      // Older sets: asked again until the phone answers.
      if (view === 'older' && !box.older && Date.now() % 3000 < 1000) box.askOlder()
      wantPics()
      draw()
      showProgress()
    })
  },
  onResume() {
    report({ page: 'resume' })
    if (box) box.hello()
  },
  onDestroy() {
    report({ page: 'close' })
    if (timer) stopTimer(timer)
    if (outTimer) stopTimer(outTimer)
    stopAnim()
    stopRepeat()
    try { offGesture() } catch (e) { /* none */ }
    try { if (vibrator) vibrator.stop() } catch (e) { /* nothing to stop */ }
    // At once: the link is closed right after.
    if (sidePort) try { const c = closeFrame(sidePort); ble.send(c, c.byteLength) } catch (e) { /* closed anyway */ }
    ble.removeListener()
    ble.disConnect()
  }
})
