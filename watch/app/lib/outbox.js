// What the watch knows and what it still owes the phone. No watch APIs in here, so it runs under
// node (watch/test). A set counts as saved only when the phone says so; until then it is kept in
// a file and sent again.
const RETRY = [3000, 5000, 10000]
const QUIET_MS = 8000      // no answer for this long: say so
const REFRESH_MS = 60000   // an update from the phone can get lost; ask now and then
const GUARD_MS = 700       // a second tap must not log the set that just appeared

const round = v => Math.round(v * 100) / 100
const num = v => typeof v === 'number' && isFinite(v)

const readPending = text => {
  try {
    const p = JSON.parse(text)
    return p && typeof p.id === 'string' && typeof p.s === 'string' && num(p.w) && num(p.r) ? p : null
  } catch (e) { return null }
}

/** io: send(object) → whether it went out, save(text, '' clears) → whether it was kept, now(), id(). */
export function createOutbox(io, saved) {
  const box = {
    st: null,        // the last thing the phone showed
    w: 0,            // the values on the screen
    r: 0,
    pending: readPending(saved),
    note: null,      // { t: 'saved' | 'rej' | 'full', reason, p }
    quiet: false
  }
  let k = null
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
    return ask({ t: 'log', k: k, id: p.id, s: p.s, w: p.w, r: p.r, e: p.e, ek: p.ek })
  }

  function take(st) {
    const old = box.st
    box.st = st
    if (st.a !== 1 || st.no) return
    const same = old && old.a === 1 && old.s === st.s
    if (!same) shownAt = io.now()
    // A value being changed on the watch stays, unless the phone changed the same set.
    if (!same || old.w !== st.w || old.r !== st.r) { box.w = st.w; box.r = st.r }
  }

  /** Asks the phone what to show, and sends what is owed. On open, reconnect and wake-up. */
  box.hello = () => {
    if (box.pending && k) sendPending()
    else ask({ t: 'hi' })
  }

  box.onMessage = msg => {
    if (!msg || msg.t !== 'st' || (msg.a !== 0 && msg.a !== 1 && msg.a !== 2)) return
    const p = box.pending
    const newKey = typeof msg.k === 'string' && msg.k !== k
    if (newKey) k = msg.k
    waiting = 0
    box.quiet = false
    if (p && msg.ack === p.id) {
      box.pending = null
      box.note = { t: 'saved', p: p }
      tries = 0
      io.save('')
    } else if (p && msg.rej && msg.rej[0] === p.id) {
      box.pending = null
      box.note = { t: 'rej', reason: msg.rej[1], p: p }
      tries = 0
      io.save('')
    }
    take(msg)
    // A new secret means what was sent before was thrown away.
    if (box.pending && newKey) sendPending()
  }

  box.canLog = () => !!box.st && box.st.a === 1 && !box.st.no && !box.pending && io.now() - shownAt >= GUARD_MS

  box.step = (f, dir) => {
    const st = box.st
    if (!st || st.a !== 1 || st.no || box.pending) return
    if (f === 'w') box.w = Math.min(2000, Math.max(0, round(box.w + dir * (st.ws || 1))))
    else box.r = Math.min(999, Math.max(0, box.r + dir * (st.rs || 1)))
  }

  /** Logs the set on the screen. e: the rating, or null to log without one. */
  box.log = e => {
    if (!box.canLog()) return false
    const st = box.st
    const p = { id: io.id(), s: st.s, w: box.w, r: box.r, e: e == null ? null : e, ek: st.ek, x: st.x, n: st.n }
    if (!io.save(JSON.stringify(p))) { box.note = { t: 'full' }; return false }
    box.pending = p
    box.note = null
    tries = 0
    waiting = 0
    sendPending()
    return true
  }

  /** Every second or so while the app is on. */
  box.tick = () => {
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

export const REASONS = {
  done: 'Already ticked on the phone',
  stale: 'Set changed on the phone',
  over: 'That workout is over',
  phone: 'Log this set on the phone',
  bad: 'The phone refused the values'
}

const short = p => p.w ? p.w + ' × ' + p.r : p.r + ' reps'

/** The line at the bottom: [text, kind]. */
export function statusOf(box) {
  if (box.pending) {
    return box.quiet ? ['Set kept. Open openGym', 'warn'] : ['Saving ' + short(box.pending) + '…', 'wait']
  }
  if (box.note && box.note.t === 'full') return ['Not logged: watch storage failed', 'bad']
  if (box.note && box.note.t === 'rej') return [REASONS[box.note.reason] || 'Not saved', 'bad']
  if (box.quiet) return ['No answer. Open openGym', 'warn']
  if (box.note && box.note.t === 'saved') return ['Saved ' + short(box.note.p), 'ok']
  return ['', '']
}

/** The rating buttons: [label, value]. */
export function ratings(ek) {
  if (ek === 'rir') return [['0', 0], ['½', 0.5], ['1', 1], ['2', 2], ['3', 3], ['4', 4]]
  if (ek === 'rpe') return [['10', 10], ['9½', 9.5], ['9', 9], ['8', 8], ['7', 7], ['6', 6]]
  return []
}
