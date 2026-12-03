import * as ble from '@zos/ble'
import { createWidget, deleteWidget, widget, prop, event, align, text_style, setStatusBarVisible } from '@zos/ui'
import { writeFileSync, readFileSync, rmSync } from '@zos/fs'
import * as display from '@zos/display'
import { Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_DURATION_LONG } from '@zos/sensor'
import { createTimer, stopTimer } from '@zos/timer'
import { SIDE, clock, createOutbox, ratings, secs, statusOf } from '../lib/outbox'
import { TYPE_OPEN, TYPE_CLOSE, TYPE_MESSAGE, PHONE_PORT, openFrame, closeFrame, messageFrame, readFrame, utf8Decode, utf8Encode } from '../lib/wire'
import { DEV } from '../lib/dev'

const FILE = 'pending.json'

let box = null
let sidePort = 0
let openedAt = 0
let timer = null

function transmit(buf) {
  try { return ble.send(buf, buf.byteLength) } catch (e) { return false }
}

function sendOpen() {
  openedAt = Date.now()
  transmit(openFrame())
}

function readFile() {
  try { return utf8Decode(new Uint8Array(readFileSync({ path: FILE }))) || '' } catch (e) { return '' }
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
    if (DEV && f.body[0] === 65) press(utf8Decode(f.body.slice(1)))
    let msg = null
    try { msg = JSON.parse(utf8Decode(f.body)) } catch (e) { return }
    box.onMessage(msg)
    draw()
  }
}

let vibrator = null

// --dev builds tell the phone what they do; it shows in the phone's logcat.
const report = ev => { if (DEV && box) box.dbg(ev) }

function buzz(kind) {
  report({ buzz: kind })
  try {
    if (!vibrator) vibrator = new Vibrator()
    vibrator.start({ mode: kind === 'end' ? VIBRATOR_SCENE_DURATION_LONG : VIBRATOR_SCENE_SHORT_STRONG })
  } catch (e) { /* the screen still says it */ }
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
let view = 'main'   // or 'adj' (weight and reps), 'menu', 'fix' (the last set)
let viewFor = null  // the set a sub-screen was opened for
let ring = null

function press(name) {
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
const pos = st => (st.wu ? 'Warm-up ' : 'Set ') + st.n[0] + '/' + st.n[1]
const weightOnly = st => st.bw && !box.w
const repsUnit = st => st.sd ? '' : st.tm ? (st.side ? 'hold, each side' : 'hold') : st.side ? 'reps, both sides' : weightOnly(st) ? 'reps, bodyweight' : 'reps'
const rUnit = (x, short) => x.tm ? (x.sd ? 'hold ' + SIDE[x.sd] : 'hold') : x.sd ? 'reps ' + SIDE[x.sd] : x.side ? (short ? 'both sides' : 'reps, both sides') : 'reps'
const weightUnit = st => st.bw ? st.u + ' added' : st.u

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
function savedText(st, line) {
  const p = box.note.p
  if (p.t === 'undo' || p.t === 'skip') return line
  return '✓ ' + load(p.tm ? p : st.tm ? {} : st, p.w, p.r) + rk(p.e, p.ek) + (p.sd ? ' ' + SIDE[p.sd] : '') + (fixesSaved() ? ' · fix' : '')
}
const fixesSaved = () => {
  const n = box.note
  return !!(n && n.t === 'saved' && (n.p.t || 'log') !== 'undo' && n.p.t !== 'skip' && box.canFix() && box.st.f.s === n.p.s)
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
  if (n && n.t === 'saved' && box.since() === null) return savedText(st, line)
  if (st.wu) return ''
  const l = st.l
  return l ? 'Last ' + load(st, l[0], l[1]) + rk(l[2], st.ek) : 'First time'
}

function header(st) {
  const y = 14
  if (box.quiet) rect({ x: 36, y: y + 15, w: 14, h: 14, radius: 7 }, ORANGE)
  text('', { x: 54, y: y, w: 70, h: 44, color: GRAY, align_h: align.LEFT }, st.p[0] + '/' + st.p[1], 'menu')
  text('', { x: 122, y: y, w: 140, h: 44, color: st.wu ? ORANGE : W, align_h: align.LEFT }, pos(st), 'menu')
  text('ot', { x: 226, y: y, w: 74, h: 44, color: ORANGE, align_h: align.RIGHT }, overText(), 'menu')
  button('menu', { x: 302, y: y + 2, w: 40, h: 40, text: '', normal_color: 0x000000, press_color: DARK, radius: 12 }, () => { view = 'menu' })
  for (let i = 0; i < 3; i++) tappable(rect({ x: 311, y: y + 12 + i * 8, w: 22, h: 3, radius: 1 }, GRAY), 'menu')
}

const overText = () => { const s = box.since(); return s === null ? '' : '+' + clock(s * 1000) }

function frame(st) {
  const m = muscle(st)
  if (m) add(widget.STROKE_RECT, { x: 3, y: 3, w: 384, h: 444, radius: 81, line_width: 6, color: m[1] })
}

function tile(f, x, w, value, unit, sd) {
  button(f === 'w' ? 'tw' : 'tr', { x: x, y: 158, w: w, h: 90, text: '' }, () => { view = 'adj' })
  text(f, { x: x, y: 162, w: w, h: 56, text_size: sizeFor(value, 50) }, value, 'adj')
  if (sd) {
    // Which side: a pill, as it is easy to miss that Right is a set of its own.
    const pw = 96
    tappable(rect({ x: x + (w - pw) / 2, y: 217, w: pw, h: 26, radius: 13 }, LIME), 'adj')
    text('', { x: x, y: 216, w: w, h: 28, text_size: 20, color: INK }, SIDE[sd].toUpperCase(), 'adj')
  } else text(f + 'u', { x: x, y: 216, w: w, h: 28, text_size: 22, color: GRAY }, unit, 'adj')
  actions.adj = () => { view = 'adj' }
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
  button(go || 'card', { x: 43, y: y + 3, w: 304, h: h - 6, radius: 21, text: '' }, () => { if (go) view = 'adj' })
  text('', { x: 50, y: y + 8, w: 290, h: 30, color: GRAY }, 'Next · ' + st.p[0] + '/' + st.p[1] + ' · ' + pos(st), go)
  text('', { x: 50, y: y + 38, w: 290, h: 62, text_size: 26, text_style: text_style.WRAP }, st.x, go)
  if (m) text('', { x: 50, y: y + 100, w: 290, h: 24, text_size: 22, color: m[1] }, m[0], go)
  text('nx', { x: 50, y: y + 124, w: 290, h: 30, text_size: 26, color: LIME }, nextText(st), go)
}

const nextText = st => st.no ? 'Log it on the phone' : (st.sd ? (st.sd === 'L' ? 'Left ' : 'Right ') : st.side ? 'Both sides ' : '') + load(st, box.w, box.r) + ' · change'

function pmRow(f, y, value, unit) {
  button(f + '-', { x: 27, y: y, w: 104, h: 96, text: '−', text_size: 52 }, () => box.step(f, -1))
  button(f + '+', { x: 259, y: y, w: 104, h: 96, text: '+', text_size: 52 }, () => box.step(f, 1))
  text(f, { x: 135, y: y + 10, w: 120, h: 54, text_size: sizeFor(value, 48) }, value)
  text(f + 'u', { x: 131, y: y + 64, w: 128, h: 28, text_size: 22, color: GRAY }, unit)
}

function buildAdj(st) {
  text('', { x: 30, y: 30, w: 330, h: 40, text_size: 26, text_style: text_style.ELLIPSIS }, st.x)
  if (!weightOnly(st)) pmRow('w', 86, num(box.w), weightUnit(st))
  pmRow('r', weightOnly(st) ? 140 : 196, rv(st, box.r), rUnit(st, true))
  button('ok', { x: 60, y: 326, w: 270, h: 78, radius: 39, text: 'OK', text_size: 34, color: INK, normal_color: LIME, press_color: 0x7fb31f }, () => { view = 'main' })
}

function buildMenu(st) {
  let y = 60
  const item = (name, label, run) => { button(name, { x: 40, y: y, w: 310, h: 66, text: label }, run); y += 74 }
  item('back', '‹ Back', () => { view = 'main' })
  if (st.a === 1 && !st.no && ratings(st.ek).length && box.restLeft() === null) {
    item('norir', 'Log without ' + st.ek.toUpperCase(), () => { view = 'main'; box.log(null) })
  }
  if (box.canFix()) item('fix', 'Fix last set', openFix)
}

// Fix: the last set done, its numbers and rating, then Undo or OK.
function fixRow(f, y, value, unit) {
  button('f' + f + '-', { x: 30, y: y, w: 92, h: 66, text: '−', text_size: 44 }, () => box.fixStep(f, -1))
  button('f' + f + '+', { x: 268, y: y, w: 92, h: 66, text: '+', text_size: 44 }, () => box.fixStep(f, 1))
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
  if (!fixWeightOnly(x)) fixRow('w', 64, num(x.w), x.bw ? x.u + ' added' : x.u)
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
  if (!st) return message('openGym', 'Waiting for the phone')
  if (st.a === 0) return message('No workout', 'Start one in openGym on the phone')
  if (box.hold) return buildHold(st)
  if (st.a === 1 && view === 'adj' && !st.no) return buildAdj(st)
  if (view === 'fix' && box.fx) return buildFix()
  if (view === 'menu') return buildMenu(st)
  if (box.restLeft() !== null) return buildRest(st, kind, line)
  if (st.a === 2) {
    message('All sets done', 'Finish the workout on the phone')
    if (box.canFix()) button('fix', { x: 60, y: 340, w: 270, h: 66, radius: 33, text: 'Fix last set' }, openFix)
    return
  }
  buildSet(st, kind, line)
}

// What the buttons and fixed texts depend on. The values and some lines change in place.
const shape = (st, more) => JSON.stringify([st && [st.a, st.s, st.x, st.n, st.p, st.no, st.ek, st.e, st.u, st.bw, st.side, st.sd, st.wu, st.g, st.l, st.tm, st.f && st.f.s], more])

function draw() {
  const st = box.st
  // A sub-screen belongs to its set: when the phone moves on, so does the watch.
  // Fix belongs to the last set, the menu to the workout.
  const base = st ? (st.a === 1 ? st.s : st.a) : null
  const s = view === 'fix' ? (st && st.f ? st.f.s : null) : base
  if (view !== 'main' && (s !== viewFor || (view === 'fix' && !box.fx))) view = 'main'
  viewFor = view === 'fix' ? s : base
  const [line, kind] = statusOf(box)
  const left = box.restLeft()
  const r = left === null ? null : box.restInfo()
  const saved = box.note && box.note.t === 'saved' ? box.note.p.id : null
  const now = shape(st, [view, kind, saved, box.quiet, !!r, r && r.p, r && r.sw, st && weightOnly(st), box.fx && box.fx.e, box.canFix(), !!box.hold])
  if (now !== drawn) {
    drawn = now
    widgets.forEach(w => deleteWidget(w))
    widgets = []
    live = {}
    actions = {}
    build(st, kind, line)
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
    const T = r.T || left
    drawRing(T > 0 ? left / T : 0)
  }
  keepOn()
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
    report({ page: 'open' })
    draw()
    ble.createConnect(onData)
    ble.addListener(up => {
      sidePort = 0
      if (up) sendOpen()
    })
    sendOpen()
    timer = createTimer(1000, 1000, () => {
      if (!sidePort && Date.now() - openedAt >= 5000) sendOpen()
      box.tick()
      draw()
    })
  },
  onResume() {
    report({ page: 'resume' })
    if (box) box.hello()
  },
  onDestroy() {
    report({ page: 'close' })
    if (timer) stopTimer(timer)
    try { if (vibrator) vibrator.stop() } catch (e) { /* nothing to stop */ }
    if (sidePort) transmit(closeFrame(sidePort))
    ble.removeListener()
    ble.disConnect()
  }
})
