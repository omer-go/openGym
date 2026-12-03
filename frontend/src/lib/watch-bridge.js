// Android app: the link to the openGym watch app, through Gadgetbridge (WatchLinkPlugin.java).
// Off until it is turned on in Settings. What is sent and decided lives in watch-link.js.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { MOBILE, isAndroid, onAppActive } from './mobile.js'
import { t } from './i18n-core.js'
import { addSet, checkMove, checkRest, checkSet, doneOf, exKey, goTo, liveSession, nudgeFor, olderSets, peekState, restState, setKey, skipWarm, tickLog, undoLog, watchState, writeFix, writeLog } from './watch-link.js'
import { howToBytes, picOf, pieces, toBase64 } from './watch-pics.js'

let pluginP = null
// In an object: the plugin proxy answers any property, `then` too, and would be awaited forever.
const plugin = () => pluginP || (pluginP = (async () => {
  if (!MOBILE || !(await isAndroid())) return null
  const { registerPlugin } = await import('@capacitor/core')
  return { link: registerPlugin('WatchLink') }
})().catch(() => null))

const HANDLED_KEY = 'gym_watch_handled'
const readHandled = () => {
  try { const v = JSON.parse(localStorage.getItem(HANDLED_KEY)); return Array.isArray(v) ? v : [] } catch { return [] }
}
const addHandled = id => {
  try { localStorage.setItem(HANDLED_KEY, JSON.stringify([...readHandled(), id].slice(-50))) } catch { /* a repeat is then refused as done */ }
}

// The workout screen's own tick, while it is mounted: it knows what navigation and rest follow.
let logger = null
export const setWatchLogger = fn => { logger = fn; return () => { if (logger === fn) logger = null } }

let enabled = false
let lastSent = null
let lastA = null      // the watch state's a, for the notice to open the watch app
let timer = null
let chain = Promise.resolve()
const unsaved = new Set()   // ticked in this run, but not yet known to be on the disk
const sentLog = []          // the last messages sent, for watch/tools/phone.mjs (no secret: Java adds it)

// The phone's own Finish and Start (sheets.jsx watchMoves), handed in by startWatchLink.
let moves = null

// A message that is not the state: the older sets, a picture's start. Java adds the secret.
async function sendOther(msg) {
  if (!enabled) return
  if (msg.t !== 'pi') quiet()
  const p = await plugin()
  const out = JSON.stringify(msg)
  sentLog.push([Date.now(), out])
  if (sentLog.length > 20) sentLog.shift()
  try { await p?.link.send({ json: out }) } catch { /* the watch asks again */ }
}

async function send(extra) {
  if (!enabled || !useStore.getState().ready) return
  const st = watchState(useStore.getState().S)
  const nudge = nudgeFor(lastA, st.a)
  lastA = st.a
  if (nudge) nudgeWatch(nudge === 'show')
  const rt = st.a ? restState(useUI.getState().timer) : null
  // The time left is not news: the watch counts down by itself.
  const json = JSON.stringify([st, rt && { ...rt, l: 0 }])
  if (!extra && json === lastSent) return
  lastSent = json   // before the wait: a second call in it would send the same again
  quiet()
  const p = await plugin()
  const out = JSON.stringify({ ...st, ...(rt ? { rt } : {}), ...extra })
  sentLog.push([Date.now(), out])
  if (sentLog.length > 20) sentLog.shift()
  try {
    await p?.link.send({ json: out })
  } catch { lastSent = null }
}

function tick({ idx, i, sd, ...values }) {
  const key = setKey(useStore.getState().S.active, idx, i)
  // A hold of this row running on the phone too: the watch's time wins. Dropped, not handed back,
  // or the rest the tick starts would write the phone's seconds over it (useUI.abandonWork).
  const wk = useUI.getState().work
  if (values.sec != null && wk?.owner && wk.owner.idx === idx && wk.owner.i === i) useUI.getState().stopWork()
  useStore.getState().update(s => writeLog(s, { idx, i, sd, ...values }), true)
  const A = useStore.getState().S.active
  // The save can join in another copy's changes; tick only the row that was asked for.
  if (!A || setKey(A, idx, i) !== key || doneOf(A.entries[idx].sets[i], sd)) return
  if (logger) { logger(idx, i, sd); return }
  let after = null
  useStore.getState().update(s => { after = tickLog(s, idx, i, undefined, sd) }, true)
  if (after?.stop) useUI.getState().stopRest()
  if (after?.rest) useUI.getState().startRest(after.rest.sec, idx, { forSet: i, ...(after.rest.kind ? { kind: after.rest.kind } : {}) })
}

// Each change, and whether it is there afterwards: the save can join in another copy's changes.
// s is the row's key, without the side.
const doneAt = (A, v, s) => !!A && setKey(A, v.idx, v.i) === s && doneOf(A.entries[v.idx].sets[v.i], v.sd)
const rowKey = s => s.split('|').slice(0, 5).join('|')
const kinds = {
  log: { apply: tick, landed: (A, v, s) => doneAt(A, v, rowKey(s)) },
  fix: {
    apply: v => useStore.getState().update(s => writeFix(s, v), true),
    landed: (A, v, s) => doneAt(A, v, rowKey(s))
  },
  undo: {
    apply: ({ idx, i, sd }) => {
      useStore.getState().update(s => undoLog(s, idx, i, sd), true)
      // The rest this set started goes with its tick.
      const { timer, stopRest } = useUI.getState()
      if (timer && timer.forIdx === idx && timer.forSet === i) stopRest()
    },
    landed: (A, v, s) => !!A && setKey(A, v.idx, v.i) === rowKey(s) && !doneOf(A.entries[v.idx].sets[v.i], v.sd)
  },
  go: {
    apply: ({ idx }) => useStore.getState().update(s => goTo(s, idx), true),
    landed: (A, v, x) => !!A && A.cur === v.idx && exKey(A, v.idx) === x
  },
  add: {
    apply: ({ idx }) => {
      const n = useStore.getState().S.active.entries[idx].sets.length
      useStore.getState().update(s => addSet(s, idx), true)
      return n
    },
    landed: (A, v, x, n) => !!A && exKey(A, v.idx) === x && A.entries[v.idx].sets.length > n
  },
  fin: {
    apply: () => moves.finish(),
    landed: (A, v, x) => !A || String(A.id || A.start) !== x
  },
  start: {
    apply: ({ ids }) => moves.start(ids),
    landed: A => !!A
  },
  skip: {
    apply: ({ idx, i }) => {
      const before = useStore.getState().S.active.entries[idx]
      useStore.getState().update(s => skipWarm(s, idx, i), true)
      // A rest named by a row below it moves up with that row, as removing it on the phone does.
      const tm = useUI.getState().timer
      if (tm && tm.forIdx === idx && tm.forSet != null && tm.forSet > i) {
        useUI.setState?.({ timer: { ...tm, forSet: tm.forSet - 1 } })
      }
      return before
    },
    landed: (A, v, s, before) => {
      const e = A?.entries[v.idx]
      return !!e && e.id === s.split('|')[2] && e.sets.length < before.sets.length
    }
  }
}

const MOVES = ['go', 'add', 'fin', 'start']

async function onSet(msg) {
  if (!useStore.getState().ready) return   // the watch asks again
  const move = MOVES.includes(msg.t)
  const check = move ? checkMove : checkSet
  const verdict = unsaved.has(msg.id) ? { status: 'again' } : check(useStore.getState().S, msg, readHandled())
  if (verdict.status === 'ignore') return
  if (verdict.status === 'dup') return send({ ack: msg.id })
  if (verdict.status === 'reject') return send({ rej: [msg.id, verdict.reason] })
  if (verdict.status === 'ok') {
    const { t, status, ...v } = verdict
    if ((t === 'fin' || t === 'start') && !moves) return send({ rej: [msg.id, 'phone'] })
    const kind = kinds[t]
    const before = kind.apply(v)
    const A = t === 'start' ? liveSession(useStore.getState().S) : useStore.getState().S.active
    if (!kind.landed(A, v, move ? msg.x : msg.s, before)) return send({ rej: [msg.id, 'stale'] })
    unsaved.add(msg.id)
  }
  // Confirmed only once it is really on the disk. Until then the watch keeps it and asks again.
  if (!(await useStore.getState().flushMirror())) return
  addHandled(msg.id)
  unsaved.delete(msg.id)
  return send({ ack: msg.id })
}

function onRest(msg) {
  if (!useStore.getState().ready) return
  const { timer, stopRest, resumeRest } = useUI.getState()
  const verdict = checkRest(timer, msg)
  if (verdict.status === 'ignore') return
  if (verdict.status === 'ok') {
    if (verdict.go) resumeRest()
    if (verdict.add) useUI.getState().addRest(verdict.add)
    else if (!verdict.go) stopRest()
  }
  return send({ ack: msg.id })
}

// The older sets, as many as go in one message.
// The watch looks at another exercise than the current one: that exercise's next set.
function onPeek(msg) {
  if (!useStore.getState().ready) return
  const v = peekState(useStore.getState().S, msg.x)
  return v ? sendOther(v) : undefined
}

function onOlder() {
  if (!useStore.getState().ready) return
  const o = olderSets(useStore.getState().S)
  while (o.length && JSON.stringify(o).length > 3000) o.pop()
  return sendOther({ t: 'ol', o })
}

// A how-to the watch asks for, by its name: its start, then its pieces, one how-to at a time; the
// watch asks again for one that did not all arrive. Its pieces share the Bluetooth link with the
// workout, and Gadgetbridge sends in turn: a set sent behind 15 pieces waits for all of them, and
// so does the watch's next message. So the pieces stop for a while whenever the workout has
// something to say, and a how-to the watch no longer wants is dropped.
const QUIET_MS = 1500
const PIECE_GAP_MS = 60
let quietUntil = 0
const quiet = () => { quietUntil = Date.now() + QUIET_MS }
const sleep = ms => new Promise(r => setTimeout(r, ms))
let picWanted = null     // the name the watch asked for last
let picBusy = false
async function onPicture(msg) {
  if (typeof msg.n !== 'string') return
  picWanted = msg.n
  if (picBusy) return     // the loop below takes it once the one on its way stops
  picBusy = true
  try {
    while (picWanted) {
      const n = picWanted
      picWanted = null
      await sendPicture(n)
    }
  } finally { picBusy = false }
}
async function sendPicture(n) {
  const A = liveSession(useStore.getState().S)
  if (!A) return
  const pic = picOf(n, A.entries.map(e => e.id))
  if (!pic) return sendOther({ t: 'pi', n, z: 0 })
  try {
    const h = await howToBytes(pic.id, pic.figure)
    if (!h) return sendOther({ t: 'pi', n, z: 0 })
    if (picWanted) return
    await sendOther({ t: 'pi', n, z: h.bytes.length, f: h.f, d: h.d, s: h.size })
    const p = await plugin()
    for (const piece of pieces(h.bytes)) {
      while (Date.now() < quietUntil) await sleep(200)
      if (picWanted) return   // the watch has moved on
      await p?.link.sendBytes({ b64: toBase64(piece) })
      await sleep(PIECE_GAP_MS)
    }
  } catch { /* the watch asks again */ }
}

function onMessage(msg) {
  // The watch is saying something: its answer goes before any more of a how-to.
  if (msg?.t !== 'pic' && msg?.t !== 'dbg') quiet()
  // The watch app is open: the notice has done its work, also when this send sees the start.
  if (msg?.t === 'hi') chain = chain.then(() => send({})).then(() => nudgeWatch(false)).catch(() => {})
  else if (['log', 'fix', 'undo', 'skip', ...MOVES].includes(msg?.t)) chain = chain.then(() => onSet(msg)).catch(() => {})
  else if (msg?.t === 'old') chain = chain.then(onOlder).catch(() => {})
  else if (msg?.t === 'pk') chain = chain.then(() => onPeek(msg)).catch(() => {})
  else if (msg?.t === 'pic') onPicture(msg)
  else if (msg?.t === 'rest') chain = chain.then(() => onRest(msg)).catch(() => {})
  // A --dev watch build says what it does (buzz, screen kept on, page shown); logcat shows it.
  else if (msg?.t === 'dbg') console.info('[watch] ' + JSON.stringify(msg.ev))
}

/** For watch/tools/phone.mjs: a message as if from the watch (past the secret), and what went out. */
export const injectWatch = msg => { onMessage(msg); return chain }
export const watchSent = () => sentLog.slice()

// The watch cannot be told to open the app, so a workout started on the phone posts a notice that
// Gadgetbridge passes on to the watch. Gone once the watch asks for the state or the workout ends.
// Taking it back is asked for each time, posted or not: the page may have been reloaded since.
async function nudgeWatch(show) {
  const p = await plugin()
  try {
    await p?.link.nudge(show ? { title: t('Workout started'), text: t('Open openGym on the watch') } : {})
  } catch { /* an older app, or notifications off */ }
}

/**
 * Runs the link for as long as the app does. Returns its stop. m: the phone's own { finish(),
 * start(routine ids) }, for the watch's Finish and Start.
 */
export function startWatchLink(m) {
  if (!MOBILE) return () => {}
  moves = m || null
  let gone = false
  const offs = []
  ;(async () => {
    const p = await plugin()
    if (!p || gone) return
    enabled = !!(await p.link.config()).enabled
    const h = await p.link.addListener('watch', ({ json }) => {
      try { onMessage(JSON.parse(json)) } catch { /* not ours */ }
      // Answered: a page woken for it lets the next message through (WatchLinkPlugin.deliver).
      chain.then(() => p.link.handled?.()).catch(() => {})
    })
    if (gone) { h.remove(); return }
    offs.push(() => h.remove())
    const soon = () => {
      if (!enabled) return
      clearTimeout(timer)
      timer = setTimeout(() => send(), 250)
    }
    offs.push(useStore.subscribe((s, was) => { if (s.S !== was.S || s.ready !== was.ready) soon() }))
    // Not on each second of the countdown: only when the rest is another one or ends elsewhere.
    const rest = tm => JSON.stringify(tm && [tm.endsAt, tm.paused, tm.ready, tm.paused ? tm.left : 0, tm.total])
    offs.push(useUI.subscribe((s, was) => { if (s.timer !== was.timer && rest(s.timer) !== rest(was.timer)) soon() }))
    // Gadgetbridge forgets who it talks to when it restarts; each send introduces us again.
    onAppActive(() => { if (!gone) send({}) })
    send({})
  })().catch(() => {})
  return () => { gone = true; clearTimeout(timer); offs.forEach(f => f()) }
}

/** { enabled, device, installed } or null where there is no watch link. */
export const watchConfig = async () => (await plugin())?.link.config() ?? null

export async function setWatchConfig(patch) {
  const c = await (await plugin()).link.setConfig(patch)
  enabled = !!c.enabled
  lastSent = null
  lastA = null
  if (!enabled) nudgeWatch(false)
  send({})
  return c
}
