import * as ble from '@zos/ble'
import { createWidget, deleteWidget, widget, prop, align, text_style, setStatusBarVisible } from '@zos/ui'
import { writeFileSync, readFileSync, rmSync } from '@zos/fs'
import * as display from '@zos/display'
import { Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_DURATION_LONG } from '@zos/sensor'
import { createTimer, stopTimer } from '@zos/timer'
import { clock, createOutbox, ratings, statusOf } from '../lib/outbox'
import { TYPE_OPEN, TYPE_CLOSE, TYPE_MESSAGE, PHONE_PORT, openFrame, closeFrame, messageFrame, readFrame, utf8Decode, utf8Encode } from '../lib/wire'
import { DEV } from '../lib/dev'

const FILE = 'pending.json'
const COLORS = { ok: 0x4cd964, warn: 0xffcc00, bad: 0xff6b60, wait: 0xb0b0b0, '': 0xb0b0b0 }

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

function buzz(kind) {
  try {
    if (!vibrator) vibrator = new Vibrator()
    vibrator.start({ mode: kind === 'end' ? VIBRATOR_SCENE_DURATION_LONG : VIBRATOR_SCENE_SHORT_STRONG })
  } catch (e) { /* the screen still says it */ }
}

// The page only runs while the screen is on, so a rest keeps it on until it is over.
let keptFor = ''
function keepOn() {
  const left = box.restLeft()
  const now = left === null ? '' : String(Math.ceil((Date.now() + left) / 5000))
  const paused = left !== null && box.restInfo().p
  const want = paused ? 'p' : now
  if (want === keptFor) return
  keptFor = want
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

let widgets = []
let live = {}       // the texts that change without a redraw
let actions = {}
let drawn = null

function press(name) {
  if (actions[name]) { actions[name](); draw() }
}

function text(name, o, t) {
  const w = createWidget(widget.TEXT, Object.assign({
    x: 20, w: 350, color: 0xffffff, text_size: 24, align_h: align.CENTER_H, align_v: align.CENTER_V,
    text_style: text_style.NONE, text: t || ''
  }, o))
  widgets.push(w)
  if (name) live[name] = { w: w, t: t }
}

function button(name, o, run) {
  actions[name] = run
  widgets.push(createWidget(widget.BUTTON, Object.assign({
    radius: 16, text_size: 28, color: 0xffffff, normal_color: 0x2c2c2e, press_color: 0x5a5a5e, click_func: () => press(name)
  }, o)))
}

function set(name, t) {
  const l = live[name]
  if (!l || l.t === t) return
  l.t = t
  l.w.setProperty(prop.TEXT, t)
}

const weightText = st => {
  const kg = box.w + ' ' + st.u
  return st.bw ? (box.w ? 'BW + ' + kg : 'Bodyweight') : kg
}
const repsText = st => box.r + (box.r === 1 ? ' rep' : ' reps') + (st.side ? ', both sides' : '')

function message(title, sub) {
  text('', { y: 130, h: 90, text_size: 34, text_style: text_style.WRAP }, title)
  text('', { y: 225, h: 100, text_size: 24, color: 0xb0b0b0, text_style: text_style.WRAP }, sub)
}

function build(st) {
  if (!st) return message('openGym', 'Waiting for the phone')
  if (st.a === 0) return message('No workout', 'Start one in openGym on the phone')
  if (box.restLeft() !== null) return buildRest(st)
  if (st.a === 2) return message('All sets done', 'Finish the workout on the phone')
  text('top', { y: 24, h: 34, text_size: 22, color: 0xb0b0b0 }, topText(st))
  text('', { y: 58, h: 66, text_size: 26, text_style: text_style.WRAP }, st.x)
  if (st.no) {
    text('', { y: 190, h: 100, color: 0xb0b0b0, text_style: text_style.WRAP }, 'Log this set on the phone')
    return
  }
  row('w', 130, weightText(st))
  row('r', 206, repsText(st))
  const marks = ratings(st.ek)
  if (marks.length) {
    marks.forEach(([label, v], n) => button('e' + n, {
      x: 12 + n * 62, y: 284, w: 56, h: 64, text: label, normal_color: st.e === v ? 0x2f6fd0 : 0x1d3557
    }, () => box.log(v)))
    button('log', { x: 70, y: 356, w: 250, h: 50, text: 'Log, no ' + st.ek.toUpperCase(), text_size: 24 }, () => box.log(null))
  } else {
    button('log', { x: 45, y: 290, w: 300, h: 100, text: 'Log', normal_color: 0x1f6fe0, text_size: 34 }, () => box.log(null))
  }
}

const topText = st => {
  const s = box.since()
  return (st.wu ? 'Warm-up ' : 'Set ') + st.n[0] + ' of ' + st.n[1] + '  ·  ' + st.p[0] + '/' + st.p[1] +
    (s === null ? '' : '  ·  +' + clock(s * 1000))
}

function buildRest(st) {
  const r = box.restInfo()
  text('', { y: 24, h: 34, text_size: 24, color: 0xb0b0b0 }, r.p ? 'Paused' : r.sw ? 'Switch sides' : 'Rest')
  text('left', { y: 56, h: 84, text_size: 76 }, clock(box.restLeft()))
  if (st.a === 1) {
    text('', { y: 142, h: 34, text_size: 24, color: 0xb0b0b0, text_style: text_style.ELLIPSIS }, st.x)
    if (!st.no) {
      row('w', 180, weightText(st))
      row('r', 252, repsText(st))
    }
  }
  if (r.p) button('go', { x: 12, y: 326, w: 177, h: 76, text: 'Resume', text_size: 26 }, () => box.resumeRest())
  else button('more', { x: 12, y: 326, w: 177, h: 76, text: '+15 s' }, () => box.addRest(15))
  button('skip', { x: 201, y: 326, w: 177, h: 76, text: 'Skip', normal_color: 0x1f6fe0 }, () => box.skipRest())
}

function row(f, y, t) {
  button(f + '-', { x: 12, y: y, w: 84, h: 68, text: '−', text_size: 40 }, () => box.step(f, -1))
  button(f + '+', { x: 294, y: y, w: 84, h: 68, text: '+', text_size: 40 }, () => box.step(f, 1))
  text(f, { x: 98, y: y, w: 194, h: 68, text_size: 30, text_style: text_style.WRAP }, t)
}

// What the buttons and fixed texts depend on. The values and the status line change in place.
const shape = (st, kind) => JSON.stringify([st && [st.a, st.s, st.x, st.n, st.p, st.no, st.ek, st.e, st.u, st.bw, st.side, st.wu], kind])

function draw() {
  const st = box.st
  const [line, kind] = statusOf(box)
  const left = box.restLeft()
  const r = left === null ? null : box.restInfo()
  const now = shape(st, [kind, !!r, r && r.p, r && r.sw])
  if (now !== drawn) {
    drawn = now
    widgets.forEach(w => deleteWidget(w))
    widgets = []
    live = {}
    actions = {}
    build(st)
    text('status', { y: 408, h: 34, text_size: 20, color: COLORS[kind] }, line)
  }
  if (st && st.a === 1 && !st.no) {
    set('w', weightText(st))
    set('r', repsText(st))
  }
  if (left === null) { if (st && st.a === 1) set('top', topText(st)) } else set('left', clock(left))
  set('status', line)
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
    if (box) box.hello()
  },
  onDestroy() {
    if (timer) stopTimer(timer)
    try { if (vibrator) vibrator.stop() } catch (e) { /* nothing to stop */ }
    if (sidePort) transmit(closeFrame(sidePort))
    ble.removeListener()
    ble.disConnect()
  }
})
