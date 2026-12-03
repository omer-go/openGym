// What the watch knows and what it still owes the phone. No watch APIs in here, so it runs under
// node (watch/test). A set counts as saved only when the phone says so; until then it is kept in
// a file and sent again.
const RETRY = [3000, 5000, 10000]
const QUIET_MS = 8000      // no answer for this long: say so
const REFRESH_MS = 60000   // an update from the phone can get lost; ask now and then
const GUARD_MS = 700       // a second tap must not log the set that just appeared

const REST_MAX_MS = 15 * 60000
const NUDGE_MS = 10000
const LATE_MS = 5000       // an end this long ago is not worth a buzz
const NEAR_MS = 3000       // the phone's end can come this much before ours

const HOLD_MAX = 3600      // seconds, as the phone takes them

const round = v => Math.round(v * 100) / 100
// Reps, or the seconds of a hold.
const stepR = (r, dir, x) => x.tm ? Math.min(HOLD_MAX, Math.max(x.rs || 5, r + dir * (x.rs || 5))) : Math.min(999, Math.max(0, r + dir * (x.rs || 1)))
const num = v => typeof v === 'number' && isFinite(v)

// What a pending change is: log a set, fix one, undo it, skip one; or move the workout: go to an
// exercise, add a set to one, finish, start. A move names its exercise, workout or routines in s.
const KINDS = ['log', 'fix', 'undo', 'skip', 'go', 'add', 'fin', 'start']
const MOVES = ['go', 'add', 'fin', 'start']
const hasValues = t => t === 'log' || t === 'fix'
const kindOf = p => p.t || 'log'

const readPending = text => {
  try {
    const p = JSON.parse(text)
    if (!p || typeof p.id !== 'string' || typeof p.s !== 'string' || KINDS.indexOf(kindOf(p)) < 0) return null
    return !hasValues(kindOf(p)) || (num(p.w) && num(p.r)) ? p : null
  } catch (e) { return null }
}

/** io: buzz('nudge' | 'end'), send(object) → whether it went out, save(text, '' clears) → whether it was kept, now(), id(). */
export function createOutbox(io, saved) {
  const box = {
    st: null,        // the last thing the phone showed
    w: 0,            // the values on the screen
    r: 0,
    pending: readPending(saved),
    note: null,      // { t: 'saved' | 'rej' | 'full', reason, p }
    quiet: false,
    fx: null,        // the set Fix shows, with the values being changed
    fxFrom: null,    // that set as the phone had it
    hold: null,      // a timed hold running: { s, T, end }, in ms; only on the watch until logged
    older: null,     // the sets done, latest first, as the phone sent them for Older sets
    sum: null,       // the workout just finished from here: { n } sets
    lk: null         // looking at another exercise than the phone's current one: { i, x, pv, at, logged }
  }
  let live = null    // what the phone sent last; box.st is it, or the set of the exercise looked at
  let k = null
  let rest = null    // { id, end, left when paused, T, p, sw, nudged, over }
  let out = null     // the rest command on its way: { id, r, a, x when it resumes }
  let outAt = 0
  let outTries = 0
  let more = 0       // seconds to add, and whether to skip, once that one is answered
  let skipNext = false
  let goNext = false  // resume, once that one is answered
  let since = 0      // when the last rest ended
  let shownAt = 0
  let askedAt = 0    // the last message that wants an answer
  let waiting = 0    // when the first unanswered one went out
  let tries = 0

  const ask = msg => {
    askedAt = io.now()
    if (!waiting) waiting = askedAt
    return io.send(msg)
  }
  const sendPending = () => {
    const p = box.pending
    const t = kindOf(p)
    if (t === 'start') return ask({ t: t, k: k, id: p.id, r: p.s })
    if (MOVES.indexOf(t) >= 0) return ask({ t: t, k: k, id: p.id, x: p.s })
    return ask(hasValues(t) ? { t: t, k: k, id: p.id, s: p.s, w: p.w, r: p.r, e: p.e, ek: p.ek } : { t: t, k: k, id: p.id, s: p.s })
  }

  const added = () => ((out ? out.a : 0) + more) * 1000
  const skipping = () => skipNext || (!!out && out.a === 0 && !out.x)

  /** Milliseconds left of the rest on the screen, or null when there is none. */
  box.restLeft = () => {
    if (!rest || rest.over || skipping()) return null
    const l = (rest.p ? rest.left : rest.end - io.now()) + added()
    return Math.max(0, Math.min(Math.max(REST_MAX_MS, rest.T), l))
  }
  box.restInfo = () => rest
  /** Seconds since the rest ended, or null. */
  box.since = () => (since && box.restLeft() === null ? Math.max(0, Math.floor((io.now() - since) / 1000)) : null)

  const sendOut = () => {
    outAt = io.now()
    return ask(out.x ? { t: 'rest', k: k, id: out.id, r: out.r, a: out.a, x: 1 } : { t: 'rest', k: k, id: out.id, r: out.r, a: out.a })
  }
  function flushRest() {
    if (!rest || rest.over) { out = null; more = 0; skipNext = false; goNext = false; return }
    if (out || (!more && !skipNext && !goNext)) return
    out = { id: io.id(), r: rest.id, a: skipNext ? 0 : more }
    // A skip makes a resume pointless; time added along with a resume is not a skip.
    if (goNext && !skipNext) out.x = 1
    more = 0
    skipNext = false
    goNext = false
    outTries = 0
    sendOut()
  }
  // Over, whoever ended it. The set screen that comes back must not take a tap meant for this one.
  function endRest(at, buzz) {
    rest.over = true
    since = at
    shownAt = io.now()
    if (buzz) io.buzz('end')
    flushRest()
  }
  function takeRest(msg) {
    const rt = msg.rt
    const ok = msg.a !== 0 && rt && typeof rt.id === 'string' && num(rt.l) && rt.l > 0
    if (out && (msg.ack === out.id || !ok || rt.id !== out.r)) {
      const wasSkip = out.a === 0 && !out.x
      out = null
      // Skipped on the watch and gone on the phone: that end was already seen.
      if (wasSkip && !ok && rest && !rest.over) { rest.over = true }
    }
    if (!ok) {
      if (rest && !rest.over) {
        const l = rest.end - io.now()
        endRest(Math.min(io.now(), rest.p ? io.now() : rest.end), msg.a !== 0 && !rest.p && l < NEAR_MS && l > -LATE_MS)
      }
    } else if (!rest || rest.id !== rt.id) {
      if (rest && rest.s !== msg.s) { more = 0; skipNext = false; goNext = false }   // meant for the last set's rest
      rest = {
        s: msg.s,
        id: rt.id, end: io.now() + rt.l, left: rt.l, T: num(rt.T) ? rt.T : rt.l, p: !!rt.p, sw: !!rt.sw,
        nudged: rt.l <= NUDGE_MS, over: false
      }
      // Resumed here and not yet heard there: keep counting.
      if (rest.p && goNext) { rest.p = false; rest.end = io.now() + rest.left }
    } else if (!rest.p) {
      rest.end = Math.min(rest.end, io.now() + rt.l)   // a late message must not make it longer
    }
    if (msg.a === 0) since = 0
    flushRest()
  }

  /** Makes the rest longer. Shown at once. */
  box.addRest = sec => {
    const l = box.restLeft()
    if (l === null || !k || l + sec * 1000 > REST_MAX_MS) return
    more += sec
    if (rest.nudged && l + sec * 1000 > NUDGE_MS) rest.nudged = false
    flushRest()
  }
  /** Resumes a paused rest. It counts down at once; the phone follows. */
  box.resumeRest = () => {
    if (box.restLeft() === null || !k || !rest.p) return
    rest.p = false
    rest.end = io.now() + rest.left
    goNext = true
    flushRest()
  }
  box.skipRest = () => {
    if (box.restLeft() === null || !k) return
    more = 0
    goNext = false
    skipNext = true
    since = io.now()
    shownAt = since
    flushRest()
  }

  function tickRest() {
    const now = io.now()
    if (!rest || rest.over) return
    const l = box.restLeft()
    if (l === null) {
      if (!rest.p && now >= rest.end) { rest.over = true; flushRest() }   // skipped here, over there by now
    } else if (!rest.p) {
      const end = rest.end + added()
      if (l <= 0) endRest(end, now - end <= LATE_MS)
      else if (l <= NUDGE_MS && !rest.nudged) {
        rest.nudged = true
        if (l > NEAR_MS) io.buzz('nudge')
      }
    }
    if (out && now - outAt >= RETRY[Math.min(outTries, RETRY.length - 1)]) {
      outTries++
      sendOut()
    }
  }

  // A left/right row may start with either side. The phone shows the left first and sends the
  // right as o while it is still to do; the watch switches by itself, as it looks by itself, and
  // the log names the side done. flip: the row (its key without the side) switched on the watch.
  let flip = null
  const rowKey = s => s.slice(0, s.lastIndexOf('|'))
  function sided(st) {
    if (!flip || st.a !== 1 || !st.sd || rowKey(st.s) !== flip) return st
    if (!st.o) { flip = null; return st }   // the other side is done, or the row is no longer two
    const od = st.sd === 'L' ? 'R' : 'L'
    const v = {}
    for (const f in st) if (f !== 'o' && f !== 'l') v[f] = st[f]
    v.sd = od
    v.s = flip + '|' + od
    v.w = st.o.w
    v.r = st.o.r
    v.e = st.o.e
    if (st.o.l !== undefined) v.l = st.o.l
    return v
  }

  function take(raw) {
    const st = sided(raw)
    const old = box.st
    box.st = st
    if (box.hold && (st.a !== 1 || st.s !== box.hold.s)) box.hold = null   // done or changed on the phone
    if (st.a !== 1 || st.no) return
    const same = old && old.a === 1 && old.s === st.s
    if (!same) shownAt = io.now()
    // A value being changed on the watch stays, unless the phone changed the same set.
    if (!same || old.w !== st.w || old.r !== st.r) { box.w = st.w; box.r = st.r }
  }

  // Looking through the exercises changes nothing on the phone. The set screen shows the next set
  // of the exercise looked at, as the phone sends it (`pv`), with the workout's own fields; a set
  // logged from it makes that exercise the current one on the phone, and the watch follows again.
  const keyOf = (st, i) => st && st.ls && st.ls[i] ? st.ss + '|' + i + '|' + st.ls[i][7] : null
  const SHARED = ['t', 'ss', 'ls', 'f']
  function show() {
    if (!live) return
    const pv = box.lk && box.lk.pv
    if (!pv || pv.a !== 1 || live.a === 0) return take(live)
    const v = {}
    for (const f of SHARED) if (live[f] !== undefined) v[f] = live[f]
    for (const f in pv) if (f !== 't' && f !== 'ex') v[f] = pv[f]
    take(v)
  }
  function askPeek() {
    box.lk.at = io.now()
    if (k) io.send({ t: 'pk', k: k, x: box.lk.x })
  }
  function settleLook(st) {
    const lk = box.lk
    if (!lk) return
    // Done looking: no workout, the phone's current one is it, or a set of it was saved.
    if (st.a === 0 || (st.a === 1 && keyOf(st, st.p[0] - 1) === lk.x) || (lk.logged && !box.pending) || keyOf(st, lk.i) !== lk.x) {
      box.lk = null
      return
    }
    askPeek()   // something changed: its next set may have too
  }
  /** Looks at exercise i of the list; its own current one, or null, stops looking. */
  box.look = i => {
    const cur = live && live.a === 1 ? live.p[0] - 1 : -1
    const x = i == null || i === cur ? null : keyOf(live, i)
    if (!x) {
      if (box.lk) { box.lk = null; show() }
      return
    }
    if (box.lk && box.lk.x === x) return
    box.lk = { i: i, x: x, pv: null, at: 0, logged: false }
    show()
    askPeek()
  }
  /** Whether the set screen is still waiting for the set of the exercise looked at. */
  box.looking = () => !!box.lk && !(box.lk.pv && box.lk.pv.a === 1)
  /** The phone's current exercise, as an index of the list, or -1. */
  box.current = () => live && live.a === 1 ? live.p[0] - 1 : -1

  /** Asks the phone what to show, and sends what is owed. On open, reconnect and wake-up. */
  box.hello = () => {
    if (box.pending && k) sendPending()
    else ask({ t: 'hi' })
  }

  // --dev builds only: what the watch did, for the phone's log. Kept until the key is known, at
  // most 10, and never repeated: a lost one is lost.
  const dbgs = []
  const sendDbgs = () => { while (k && dbgs.length && io.send({ t: 'dbg', k: k, ev: dbgs[0] })) dbgs.shift() }
  box.dbg = ev => {
    dbgs.push(Object.assign({ at: io.now() }, ev))
    if (dbgs.length > 10) dbgs.shift()
    sendDbgs()
  }

  box.onMessage = msg => {
    if (msg && msg.t === 'ol' && Array.isArray(msg.o)) { box.older = msg.o; return }
    if (msg && msg.t === 'pv') {
      if (box.lk && msg.ex === box.lk.x) { box.lk.pv = msg; show() }
      return
    }
    if (!msg || msg.t !== 'st' || (msg.a !== 0 && msg.a !== 1 && msg.a !== 2)) return
    const p = box.pending
    const newKey = typeof msg.k === 'string' && msg.k !== k
    if (newKey) k = msg.k
    sendDbgs()
    waiting = 0
    box.quiet = false
    if (p && msg.ack === p.id) {
      box.pending = null
      box.note = { t: 'saved', p: p }
      tries = 0
      io.save('')
      // The set skipped while looking is gone: wait for the next one of that exercise.
      if (kindOf(p) === 'skip' && box.lk) box.lk.pv = null
      if (kindOf(p) === 'fin') box.sum = { n: p.n || 0 }
      // The next set without a rest: the other side, or the next exercise of a combo. Buzzed
      // twice, as it comes at once.
      else if (kindOf(p) === 'log' && msg.a === 1 && !msg.rt && msg.s !== p.s &&
        ((p.sd === 'L' && msg.sd === 'R') || (msg.cb && p.s.split('|')[1] !== msg.s.split('|')[1]))) io.buzz('next')
    } else if (p && msg.rej && msg.rej[0] === p.id) {
      box.pending = null
      box.note = { t: 'rej', reason: msg.rej[1], p: p }
      tries = 0
      io.save('')
    }
    live = msg
    settleLook(msg)
    show()
    takeRest(msg)
    // An undo stops the rest for that set: no time over it to show.
    if (p && kindOf(p) === 'undo' && !(box.note && box.note.t === 'rej' && box.note.p === p)) since = 0
    // A new secret means what was sent before was thrown away.
    if (box.pending && newKey) sendPending()
  }

  box.canLog = () => !!box.st && box.st.a === 1 && !box.st.no && !box.pending && !box.hold && !box.looking() &&
    box.restLeft() === null && io.now() - shownAt >= GUARD_MS

  // An exercise of the list, as the phone names it: workout, index, exercise id.
  const exKey = i => box.st && box.st.ls && box.st.ls[i] ? box.st.ss + '|' + i + '|' + box.st.ls[i][7] : null
  const canMove = () => !!box.st && !box.pending && !box.hold && box.st.a !== 0 && !!box.st.ss

  /** Makes exercise i of the list the one to do, on the phone too. */
  box.go = i => {
    const key = exKey(i)
    if (!canMove() || !key) return false
    return queue({ t: 'go', s: key, x: box.st.ls[i][0] })
  }
  /** One more set of exercise i of the list, and it is the one to do. */
  box.add = i => {
    const key = exKey(i)
    if (!canMove() || !key) return false
    return queue({ t: 'add', s: key, x: box.st.ls[i][0] })
  }
  /** Finishes the workout on the phone, as its Finish does. */
  box.finish = () => {
    if (!canMove()) return false
    const n = box.st.ls ? box.st.ls.reduce((a, x) => a + x[1], 0) : 0
    return queue({ t: 'fin', s: box.st.ss, n: n })
  }
  /** Starts the workout the phone has for today. */
  box.start = () => {
    const td = box.st && box.st.a === 0 && box.st.td
    if (!td || box.pending || typeof td.r !== 'string') return false
    box.sum = null
    return queue({ t: 'start', s: td.r, x: td.x })
  }
  /** The secret, once the phone has given it: pictures are asked for with it too. */
  box.key = () => k
  /** Asks the phone for the sets done, for Older sets. Not kept: asked again while it is open. */
  box.askOlder = () => (k ? io.send({ t: 'old', k: k }) : false)

  /** Switches the set on the screen to the other side of its row, and back. Values changed on the watch stay. */
  box.switchSide = () => {
    const st = box.st
    if (!st || st.a !== 1 || st.no || !st.sd || box.pending || box.hold) return false
    const row = rowKey(st.s)
    if (flip === row) flip = null
    else if (st.o) flip = row
    else return false
    const w = box.w !== st.w ? box.w : null
    const r = box.r !== st.r ? box.r : null
    show()
    if (w !== null) box.w = w
    if (r !== null) box.r = r
    return true
  }
  /** Whether the set on the screen can switch to its other side. */
  box.canSwitch = () => {
    const st = box.st
    return !!(st && st.a === 1 && !st.no && st.sd && (st.o || flip === rowKey(st.s)))
  }

  box.step = (f, dir) => {
    const st = box.st
    if (!st || st.a !== 1 || st.no || box.pending) return
    if (f === 'w') box.w = Math.min(2000, Math.max(0, round(box.w + dir * (st.ws || 1))))
    else box.r = stepR(box.r, dir, st)
  }

  // Kept in the file first, then sent until the phone answers.
  function queue(p) {
    p.id = io.id()
    // A set logged makes its exercise the current one; a skipped one leaves the next of it to show.
    if (box.lk && p.t === 'log') box.lk.logged = true
    if (!io.save(JSON.stringify(p))) { box.note = { t: 'full' }; return false }
    box.pending = p
    box.note = null
    tries = 0
    waiting = 0
    sendPending()
    return true
  }

  /** Logs the set on the screen. e: the rating, or null to log without one. */
  box.log = e => {
    if (!box.canLog() || box.st.tm) return false
    return logNow(box.r, e)
  }
  function logNow(r, e) {
    const st = box.st
    if (!queue({ t: 'log', s: st.s, w: box.w, r: r, e: e == null ? null : e, ek: st.ek, x: st.x, n: st.n, sd: st.sd, tm: st.tm })) return false
    since = 0
    return true
  }

  /** Starts the hold on the screen, for the seconds shown. It runs here; the phone hears of it once it is logged. */
  box.startHold = () => {
    if (!box.canLog() || !box.st.tm || box.hold || !(box.r > 0)) return false
    box.hold = { s: box.st.s, T: box.r * 1000, end: io.now() + box.r * 1000 }
    return true
  }
  /** Milliseconds left of the hold, or null when there is none. */
  box.holdLeft = () => (box.hold ? Math.max(0, box.hold.end - io.now()) : null)
  /** Ends the hold. Logged with the seconds held so far, or thrown away. */
  box.endHold = keep => {
    const h = box.hold
    if (!h) return false
    box.hold = null
    if (!keep) return true
    if (box.pending || !box.st || box.st.a !== 1 || box.st.s !== h.s) return false
    const held = Math.min(h.T, h.T - (h.end - io.now()))
    return logNow(Math.max(1, Math.round(held / 1000)), null)
  }

  /** Skips the set on the screen: a warm-up, or any set, from the menu. */
  box.skipWarm = () => {
    if (!box.canLog()) return false
    return queue({ t: 'skip', s: box.st.s, x: box.st.x, n: box.st.n, wu: box.st.wu })
  }

  /** Whether there is a last set to fix, and nothing else on its way. */
  box.canFix = () => !!box.st && !!box.st.f && box.st.a !== 0 && !box.pending && !box.hold

  /** Opens Fix with the last set's values, or those of set f, one of the older sets. */
  box.openFix = f => {
    if (!box.canFix()) return false
    f = f || box.st.f
    box.fx = {}
    for (const key in f) box.fx[key] = f[key]
    box.fxFrom = f
    box.fxLast = f === box.st.f
    return true
  }
  box.fixStep = (f, dir) => {
    const x = box.fx
    if (!x) return
    if (f === 'w') x.w = Math.min(2000, Math.max(0, round(x.w + dir * (x.ws || 1))))
    else x.r = stepR(x.r, dir, x)
  }
  /** A rating tap in Fix: picks it, or takes it away when it was picked. */
  box.fixRate = v => { if (box.fx) box.fx.e = box.fx.e === v ? null : v }

  // Fix and undo act on the set Fix was opened for: the last one while it still is, or an older
  // one, which the phone checks is still done.
  const fixable = () => box.fx && box.canFix() && (!box.fxLast || box.st.f.s === box.fx.s)

  /** Sends what Fix changed. Nothing changed: nothing to send. */
  box.sendFix = () => {
    const x = box.fx
    if (!fixable()) return false
    const f = box.fxFrom
    box.fx = null
    if (x.w === f.w && x.r === f.r && x.e === f.e) return true
    return queue({ t: 'fix', s: x.s, w: x.w, r: x.r, e: x.e, ek: x.ek, x: x.x, n: x.n, sd: x.sd, tm: x.tm })
  }

  /** Unticks the last set on the phone. */
  box.undo = () => {
    const x = box.fx
    if (!fixable()) return false
    box.fx = null
    return queue({ t: 'undo', s: x.s, x: x.x, n: x.n, sd: x.sd })
  }

  /** Every second or so while the app is on. */
  box.tick = () => {
    tickRest()
    if (box.lk && !box.lk.pv && io.now() - box.lk.at >= 2500) askPeek()
    // Held to the end: logged as planned.
    if (box.hold && box.holdLeft() === 0) { io.buzz('end'); box.endHold(true) }
    const now = io.now()
    const due = box.pending || !box.st ? RETRY[Math.min(tries, RETRY.length - 1)] : REFRESH_MS
    if (now - askedAt >= due) {
      tries = box.pending || !box.st ? tries + 1 : 0
      // Now and then only a question: the phone answers it even when it has a new secret.
      if (box.pending && k && tries % 3) sendPending()
      else ask({ t: 'hi' })
    }
    box.quiet = !!waiting && now - waiting >= QUIET_MS
  }
  return box
}

/** 95000 → 1:35. Rounded up, as the phone's notification does, so 0:00 is the end. */
export function clock(ms) {
  const s = Math.ceil(ms / 1000)
  return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2)
}

export const REASONS = {
  done: 'Already ticked on the phone',
  stale: 'Changed on the phone',
  over: 'That workout is over',
  phone: 'Log this set on the phone',
  bad: 'The phone refused the values',
  undone: 'Not ticked on the phone'
}

export const SIDE = { L: 'left', R: 'right' }
export { kindOf }
/** 42 → 0:42, the seconds of a hold. */
export const secs = s => clock(s * 1000)
const short = p => (p.tm ? (p.w ? p.w + ' · ' : '') + secs(p.r) : p.w ? p.w + ' × ' + p.r : p.r + ' reps') + (p.sd ? ' ' + SIDE[p.sd] : '')
const DOING = {
  log: p => 'Saving ' + short(p) + '…', fix: p => 'Fixing ' + short(p) + '…', undo: () => 'Undoing…', skip: () => 'Skipping…',
  go: p => 'Going to ' + p.x + '…', add: () => 'Adding a set…', fin: () => 'Finishing…', start: () => 'Starting…'
}
const DONE = {
  log: p => 'Saved ' + short(p), fix: p => 'Fixed ' + short(p), undo: () => 'Undone', skip: p => p.wu ? 'Warm-up skipped' : 'Set skipped',
  go: () => '', add: () => 'Set added', fin: () => 'Saved', start: () => ''
}

/** The line at the bottom: [text, kind]. */
export function statusOf(box) {
  if (box.pending) {
    return box.quiet ? [(kindOf(box.pending) === 'log' ? 'Set' : 'Change') + ' kept. Open openGym', 'warn'] : [DOING[kindOf(box.pending)](box.pending), 'wait']
  }
  if (box.note && box.note.t === 'full') return ['Not logged: watch storage failed', 'bad']
  if (box.note && box.note.t === 'rej') return [REASONS[box.note.reason] || 'Not saved', 'bad']
  if (box.quiet) return ['No answer. Open openGym', 'warn']
  if (box.note && box.note.t === 'saved') return [DONE[kindOf(box.note.p)](box.note.p), 'ok']
  return ['', '']
}

/** The rating buttons: [label, value]. */
export function ratings(ek) {
  if (ek === 'rir') return [['0', 0], ['½', 0.5], ['1', 1], ['2', 2], ['3', 3], ['4', 4]]
  if (ek === 'rpe') return [['10', 10], ['9½', 9.5], ['9', 9], ['8', 8], ['7', 7], ['6', 6]]
  return []
}
