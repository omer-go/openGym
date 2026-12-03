// What the watch app (watch/) shows and what a set logged on it does to the workout. Pure: the
// wiring to the native bridge is watch-bridge.js, the message format is in watch/README.md.
import { lastEntryFor, modeOf, isTimed, isBw, isPerSide, repStep, EFFORT, effortOf, supersetUnits, unitOf, cascadeWeight, bestWeightForEntry, removeRowAt, setSpanAt, rowsWithExtraSet, effectiveRoutines } from './history.js'
import { nextUnfinishedUnit, supersetFlowStep, restAfterSet, restSecFor, warmupRestSecFor } from './supersetFlow.js'
import { pyramidRestFor } from './pyramid.js'
import { isWarmupRow, isSideSet, isDropSet, isRestPauseSet, hasCompletedWork, setSideField, toggleSide, WEIGHT_ORIGIN_MANUAL } from './workout-model.js'
import { weightIncrement } from './progression.js'
import { exOr, figureOf } from './exercises.js'
import { exerciseNameFor } from './i18n-core.js'
import { GROUP_COLOR_IDS, groupOfExercise } from './muscle-colors.js'
import { kindOfEntry } from './conditioning.js'
import { usesStopwatch } from './activities.js'
import { todayISO } from './format.js'
import { deriveSessionName } from './session-merge.js'
import { picName } from './watch-pics.js'
import { bellsIn, entryDbLoad } from './dumbbells.js'

const cfgOf = e => ({ ...(e.target || {}), id: e.id })
const list = v => (Array.isArray(v) ? v : [])
const hasWork = e => list(e?.sets).some(s => !s.done)

// Only a live session: an edit of a saved workout or one being filed for an earlier day has no
// "next set", and a tick there must not be stamped with the time it came in.
export const liveSession = S => {
  const A = S?.active
  return A && !A.editingWorkoutId && !A.backfill && list(A.entries).length ? A : null
}

// Names one row of one session. The set count is part of it, so a row added or removed on the
// phone while a log is on its way makes that log stale instead of landing on its neighbour.
export const setKey = (A, idx, i) =>
  [A.id || A.start, idx, A.entries[idx]?.id, i, list(A.entries[idx]?.sets).length].join('|')

// One side of a left/right row ('L' or 'R') is a set of its own on the watch, named with it.
export const sideKey = (A, idx, i, sd) => setKey(A, idx, i) + (sd ? '|' + sd : '')

// Whether a row, or one side of it, is ticked.
export const doneOf = (set, sd) => !!(sd ? set?.sides?.[sd]?.done : set?.done)

// The side to do next in a left/right row: left first.
const nextSide = set => isSideSet(set) ? (set.sides.L.done && !set.sides.R.done ? 'R' : 'L') : undefined

// A row the watch can log: weight and reps, nothing else to fill in. A left/right row too, one
// side at a time. A timed hold too (a plank): the watch counts it down, and its seconds stand in
// for the reps. Not a stretch, which the stopwatch counts up, and no cardio.
export const watchCanLog = (e, i) => {
  const s = e?.sets?.[i]
  if (!s || isDropSet(s) || isRestPauseSet(s)) return false
  const cfg = cfgOf(e)
  const m = modeOf(cfg)
  return m === 'reps' ? !s.side : m === 'time' && !usesStopwatch(cfg)
}

// The pause between the two sides of a timed hold, as on the phone (Workout.jsx SWITCH_SIDES_SEC).
export const SWITCH_SIDES_SEC = 10

// The other side of a timed hold laid out as a left row and a right row.
const sideRowOf = (rows, i) => {
  const sideOf = r => r && !isWarmupRow(r) ? r.side : null
  return sideOf(rows[i]) === 'L' && sideOf(rows[i + 1]) === 'R' ? i + 1
    : sideOf(rows[i]) === 'R' && sideOf(rows[i - 1]) === 'L' ? i - 1 : -1
}

// How long a hold asks for: its own seconds, unless a hold that was cut short put its plan aside
// (Workout.jsx startTimed).
const planOf = set => (!set.done && Number(set.planSec)) || Number(set.sec) || 45
const timedRow = (e, i) => isTimed(cfgOf(e)) && watchCanLog(e, i)

// The next set to do: in the marked exercise, or its superset partner, or the next unfinished unit.
export function currentSet(A) {
  const entries = list(A?.entries)
  if (!entries.length) return null
  const cur = Math.min(Math.max(Math.trunc(Number(A.cur)) || 0, 0), entries.length - 1)
  const units = supersetUnits(entries)
  const own = unitOf(units, cur)
  let idx = hasWork(entries[cur]) ? cur : own.find(k => hasWork(entries[k]))
  if (idx == null) idx = nextUnfinishedUnit(entries, units, cur)?.find(k => hasWork(entries[k]))
  if (idx == null) return null
  const i = entries[idx].sets.findIndex(s => !s.done)
  return { idx, i, sd: nextSide(entries[idx].sets[i]) }
}

// The watch's weight step: the exercise's own, but never more than 5 lb or 2.5 kg. A larger one
// (a machine stack of 10 lb) could not reach a weight between, such as 75, and saved workouts
// have them: + and − are held to repeat, so a small step costs little.
const WATCH_STEP_MAX = { lb: 5, kg: 2.5 }
const watchStep = (cfg, unit) => Math.min(weightIncrement(cfg, unit), WATCH_STEP_MAX[unit] || 2.5)

// What a dumbbell weight means, when the exercise said and it holds two bells (lib/dumbbells.js):
// 'each' or 'total', for the watch's "lb each" and "lb both". One bell, or as entered: nothing.
const meantOf = (e, cfg) => {
  const m = entryDbLoad(e)
  return m !== 'as' && bellsIn(cfg) === 2 ? m : null
}

const effortKind = S => { const k = effortOf(S); return EFFORT[k] ? k : 'none' }

// One row as the watch shows it: the set screen's fields, or with `no` the ones it needs to say
// "log this on the phone". sd: the side of a left/right row, whose own values it shows.
function rowView(S, A, idx, i, sd) {
  const e = A.entries[idx]
  const row = e.sets[i]
  const set = sd ? row.sides[sd] : row
  const warm = isWarmupRow(row)
  const kin = e.sets.filter(s => isWarmupRow(s) === warm)
  const cfg = cfgOf(e)
  const timed = isTimed(cfg)
  // A timed hold by side is two rows to a set, a left and a right.
  const pairs = timed && isPerSide(cfg) && kin.some(s => s.side)
  const k = kin.indexOf(row)
  const v = {
    s: sideKey(A, idx, i, sd),
    x: nameOf(e, 80),
    n: pairs ? [Math.floor(k / 2) + 1, Math.ceil(kin.length / 2)] : [k + 1, kin.length],
    p: [idx + 1, A.entries.length],
  }
  const g = groupOf(e)
  if (g) v.g = g
  if (warm) v.wu = 1
  if (!watchCanLog(e, i)) return { ...v, no: 1 }
  if (timed) {
    // r: the seconds to hold, in steps of 5. No rating: the phone asks none for a hold.
    v.tm = 1
    v.w = Number(row.w) || 0
    v.ws = watchStep(cfg, S.unit)
    v.r = planOf(row)
    v.rs = 5
    v.ek = 'none'
    v.e = null
    v.u = S.unit || 'kg'
    if (isBw(cfg)) v.bw = 1
    // Only to show: the side is its own row, named by its index.
    if (row.side === 'L' || row.side === 'R') v.sd = row.side
    else if (isPerSide(cfg)) v.side = 1
    return v
  }
  const ek = warm ? 'none' : effortKind(S)
  v.w = Number(set.w) || 0
  v.ws = watchStep(cfg, S.unit)
  v.r = Number(set.r) || 0
  v.rs = sd ? 1 : repStep(cfg)   // one side counts its own reps
  v.ek = ek
  v.e = ek !== 'none' && set[ek] != null ? set[ek] : null
  v.u = S.unit || 'kg'
  if (isBw(cfg)) v.bw = 1
  else if (meantOf(e, cfg)) v.m = meantOf(e, cfg)
  if (sd) v.sd = sd
  else if (isPerSide(cfg)) v.side = 1
  return v
}

// The set ticked last that the watch could have logged, for its "Fix last set": by the time it
// was ticked, so it is the one just done also when the exercises were done out of order. Of a
// left/right row, the side done; the right one when both are, since the left comes first.
export function lastDone(A) {
  let best = null
  A.entries.forEach((e, idx) => list(e.sets).forEach((s, i) => {
    if (hasCompletedWork(s) && Number(s.at) > 0 && watchCanLog(e, i) && (!best || s.at > best.at)) {
      best = { idx, i, at: s.at, sd: isSideSet(s) ? (s.sides.R.done ? 'R' : 'L') : undefined }
    }
  }))
  return best
}

// An exercise as the watch names it, to go to it or add a set to it: session, index, exercise id.
export const exKey = (A, idx) => [A.id || A.start, idx, A.entries[idx]?.id].join('|')

const nameOf = (e, max) => Array.from(exerciseNameFor(exOr(e.id)) || '').slice(0, max).join('')
const groupOf = e => { const g = groupOfExercise(exOr(e.id)); return GROUP_COLOR_IDS.includes(g) ? g : '' }

/**
 * The workout's exercises for the watch's list and its swipes, at most 40:
 * [name, work sets done, work sets, muscle group or '', first exercise of its combo, open, picture,
 * exercise id], open 1 while any row of it, warm-ups too, is still to do; picture the name its
 * picture goes by (watch-pics.js), '' for none. A combo is one stop when swiping.
 */
export function exerciseList(A, S) {
  const units = supersetUnits(A.entries)
  const fig = figureOf(S)
  return A.entries.slice(0, 40).map((e, idx) => {
    const work = list(e.sets).filter(s => !isWarmupRow(s))
    return [nameOf(e, 28), work.filter(s => s.done).length, work.length, groupOf(e), unitOf(units, idx)[0], hasWork(e) ? 1 : 0, picName(e.id, fig), String(e.id)]
  })
}

/** What Start on the watch would begin today: { x: name, n: exercises, r: routine ids }, or null. */
export function todayPlan(S, iso = todayISO()) {
  if (!list(S?.routines).length || !S.dayPlan || !S.week) return null
  const rs = effectiveRoutines(S, iso).filter(r => list(r.ex).length)
  if (!rs.length) return null
  return {
    x: Array.from(deriveSessionName(rs.map(r => r.name || '')) || '').slice(0, 40).join(''),
    n: rs.reduce((n, r) => n + list(r.ex).length, 0),
    r: rs.map(r => r.id).join(',')
  }
}

/** What the watch shows now. a: 0 no workout, 1 a set to do, 2 every set is done. */
export function watchState(S, iso = todayISO()) {
  const A = liveSession(S)
  if (!A) {
    // Nothing on the phone at all: the watch may start today's workout. An edit is not nothing.
    const td = S?.active ? null : todayPlan(S, iso)
    return td ? { t: 'st', a: 0, td } : { t: 'st', a: 0 }
  }
  const last = lastDone(A)
  const ls = { ss: String(A.id || A.start), ls: exerciseList(A, S) }
  const f = last ? { f: rowView(S, A, last.idx, last.i, last.sd) } : {}
  const at = currentSet(A)
  if (!at) return { t: 'st', a: 2, ...ls, ...f }
  return { t: 'st', a: 1, ...ls, ...setView(S, A, at), ...f }
}

// The set at { idx, i, sd } as the watch's set screen shows it.
function setView(S, A, at) {
  const st = rowView(S, A, at.idx, at.i, at.sd)
  const unit = unitOf(supersetUnits(A.entries), at.idx)
  if (unit.length > 1) st.cb = [unit.indexOf(at.idx) + 1, unit.length]
  if (!st.no && !st.wu) {
    const e = A.entries[at.idx]
    const row = e.sets[at.i]
    // A timed hold by side is laid out the same each time: the same row of last time.
    const n = st.tm ? e.sets.filter(s => !isWarmupRow(s)).indexOf(row) + 1 : st.n[0]
    st.l = lastTime(S, e, st.ek, n, st.sd, st.tm)
  }
  // A left/right row: either side may go first. o is the other side while it is still to do, with
  // its own values, for the watch to switch to (it does that by itself, as it looks by itself).
  const row = A.entries[at.idx].sets[at.i]
  if (!st.no && at.sd && isSideSet(row)) {
    const od = at.sd === 'L' ? 'R' : 'L'
    const q = row.sides[od]
    if (!q.done) {
      st.o = { w: Number(q.w) || 0, r: Number(q.r) || 0, e: st.ek !== 'none' && q[st.ek] != null ? q[st.ek] : null }
      if (!st.wu) st.o.l = lastTime(S, A.entries[at.idx], st.ek, st.n[0], od, st.tm)
    }
  }
  return st
}

/**
 * The next set of exercise `x` (session|index|exercise id), for a watch looking through the
 * exercises: {t:'pv', ex: x, ...the set screen's fields}, or {t:'pv', ex: x, a: 2} when it has none
 * left.
 * Looking changes nothing: a set logged from it makes its exercise the current one (tickLog).
 */
export function peekState(S, x) {
  const A = liveSession(S)
  if (!A || typeof x !== 'string') return null
  const [ss, i] = x.split('|')
  const idx = Number(i)
  if (ss !== String(A.id || A.start) || !Number.isInteger(idx) || exKey(A, idx) !== x) return null
  const e = A.entries[idx]
  const j = list(e?.sets).findIndex(s => !s.done)
  if (j < 0) return { t: 'pv', ex: x, a: 2 }
  return { ...setView(S, A, { idx, i: j, sd: nextSide(e.sets[j]) }), t: 'pv', ex: x, a: 1 }
}

// The set in the same place last time, as the card's "Last time" line reads it (the routine's own
// last session, work sets only), or the last one when there were fewer: [w, r, rating or null].
// null: never done. Of one side, that side's, when it was logged by side then. Of a timed hold,
// [w, seconds, null].
function lastTime(S, e, ek, n, sd, tm) {
  const sets = lastEntryFor(S, e.id, e.rid, kindOfEntry(e))?.sets
  if (!sets?.length) return null
  const row = sets[Math.min(n, sets.length) - 1]
  if (tm) return [Number(row.w) || 0, Number(row.sec) || 0, null]
  const q = sd && isSideSet(row) ? row.sides[sd] : row
  const v = ek !== 'none' && q[ek] != null ? q[ek] : null
  return [Number(q.w) || 0, Number(q.r) || 0, v]
}

/**
 * The phone's "open it on the watch" notice, as the watch state's `a` goes from `was` to `a`:
 * 'show' when a workout starts, 'hide' when it ends. Nothing on the first look (`was` null): a
 * workout already running when the app starts is not news, the user has seen it before.
 */
export const nudgeFor = (was, a) => was == null ? null : !was && a ? 'show' : was && !a ? 'hide' : null

/**
 * The running rest as the watch gets it, or null. The id names the rest and its end, so a command
 * for it that comes twice no longer matches the second time. l is the time left when this is sent.
 */
export function restState(tm, now = Date.now()) {
  if (!tm || tm.ready) return null
  const l = tm.paused ? Math.round(tm.left * 1000) : tm.endsAt - now
  if (!(l > 0)) return null
  return {
    id: tm.paused ? `${tm.endsAt}p${tm.left}` : String(tm.endsAt),
    l, T: Math.round((tm.total || 0) * 1000),
    ...(tm.paused ? { p: 1 } : {}), ...(tm.kind === 'switch' ? { sw: 1 } : {})
  }
}

/**
 * A rest command: { status: 'ignore' | 'ack' } or { status: 'ok', add, go }. add 0 without go skips;
 * go (x: 1 from the watch) resumes a paused rest first, then adds.
 */
export function checkRest(tm, msg, now = Date.now()) {
  if (typeof msg?.id !== 'string' || !/^[\w-]{1,40}$/.test(msg.id)) return { status: 'ignore' }
  const rt = restState(tm, now)
  if (!rt || msg.r !== rt.id || !Number.isInteger(msg.a) || msg.a < 0 || msg.a > 900) return { status: 'ack' }
  if (msg.x === 1) return rt.p ? { status: 'ok', add: msg.a, go: true } : { status: 'ack' }
  return { status: 'ok', add: msg.a }
}

const num = v => typeof v === 'number' && Number.isFinite(v)

const ID = /^[\w-]{1,40}$/

// The row a message names, or why there is none: { reason } or { A, idx, i, sd, e, set }. A
// left/right row is only ever named with its side, so a row that became one, or stopped being
// one, on its way is stale.
function rowOf(S, msg) {
  if (typeof msg.s !== 'string') return { reason: 'bad' }
  const A = liveSession(S)
  if (!A || msg.s.split('|')[0] !== String(A.id || A.start)) return { reason: 'over' }
  const [, a, , b, , c] = msg.s.split('|')
  const idx = Number(a), i = Number(b)
  const e = A.entries[idx]
  const set = e?.sets?.[i]
  const sd = c === 'L' || c === 'R' ? c : undefined
  if (!set || !!sd !== isSideSet(set) || sideKey(A, idx, i, sd) !== msg.s) return { reason: 'stale' }
  return { A, idx, i, sd, e, set }
}

// The weight, reps and rating in a log or a fix, or null when one of them cannot be. Of a timed
// hold, r is the seconds held, and there is no rating.
function valuesOf(S, set, msg, timed) {
  const w = msg.w == null ? 0 : msg.w
  if (!num(w) || w < 0 || w > 2000) return null
  if (timed) return Number.isInteger(msg.r) && msg.r >= 1 && msg.r <= 3600 && msg.e == null ? { w: Math.round(w * 100) / 100, sec: msg.r } : null
  if (!Number.isInteger(msg.r) || msg.r < 0 || msg.r > 999) return null
  const ek = isWarmupRow(set) ? 'none' : effortKind(S)
  let effort = null
  if (ek !== 'none' && msg.e != null) {
    const { min, max, step } = EFFORT[ek]
    // The kind is checked too: a 2 meant as RIR must not land as an RPE when the setting changed.
    if (msg.ek !== ek || !num(msg.e) || msg.e < min || msg.e > max || !Number.isInteger(msg.e / step)) return null
    effort = { f: EFFORT[ek].f, v: msg.e }
  } else if (ek !== 'none') effort = { f: EFFORT[ek].f, v: null }
  return { w: Math.round(w * 100) / 100, r: msg.r, effort }
}

/**
 * What to do with a message from the watch that changes a set: `log` ticks set s with its values,
 * `fix` changes the values of done set s, `undo` unticks it, `skip` removes set s (both rows of
 * a hold by side) before it is done. `handled` are the ids already saved.
 * Returns { status: 'ignore' } | { status: 'dup' } | { status: 'reject', reason } |
 * { status: 'ok', t, idx, i, ...values }.
 */
export function checkSet(S, msg, handled = []) {
  const no = reason => ({ status: 'reject', reason })
  if (typeof msg?.id !== 'string' || !ID.test(msg.id)) return { status: 'ignore' }
  if (handled.includes(msg.id)) return { status: 'dup' }
  const t = msg.t
  if (!['log', 'fix', 'undo', 'skip'].includes(t)) return { status: 'ignore' }
  const row = rowOf(S, msg)
  if (row.reason) return no(row.reason)
  const { idx, i, sd, e, set } = row
  // A log never lands on a done set, or the phone's toggle would untick it; the others need one.
  // A skip takes the whole row, so neither side may be done.
  if (t === 'skip') { if (hasCompletedWork(set)) return no('done') }
  else if (t === 'log') { if (doneOf(set, sd)) return no('done') }
  else if (!doneOf(set, sd)) return no('undone')
  if (!watchCanLog(e, i)) return no('phone')
  if (t === 'skip') {
    // The whole set goes, both rows of a hold by side: none of it may be done yet.
    const [start, count] = setSpanAt(e.sets, i)
    if (e.sets.slice(start, start + count).some(hasCompletedWork)) return no('done')
    // The phone keeps one row in an exercise (removeRowAt); the watch does not decide otherwise.
    if (e.sets.length <= count) return no('phone')
    return { status: 'ok', t, idx, i, sd }
  }
  if (t === 'undo') return { status: 'ok', t, idx, i, sd }
  const v = valuesOf(S, set, msg, timedRow(e, i))
  return v ? { status: 'ok', t, idx, i, sd, ...v } : no('bad')
}

/** A log from the watch; see checkSet. */
export const checkLog = (S, msg, handled) => checkSet(S, { ...msg, t: 'log' }, handled)

// One side's weight, reps and rating, the way typing them in that side would (Workout.jsx setSide).
function writeSide(e, i, sd, { w, r, effort }, cascade) {
  if ((Number(e.sets[i].sides[sd].w) || 0) !== w) {
    e.sets[i] = setSideField(e.sets[i], sd, 'w', w)
    e.sets[i].sides[sd].weightOrigin = WEIGHT_ORIGIN_MANUAL
    if (cascade) e.sets = cascadeWeight(e.sets, i, w, sd, e.target?.backoffStep)
  }
  e.sets[i] = setSideField(e.sets[i], sd, 'r', r)
  if (effort) e.sets[i] = setSideField(e.sets[i], sd, effort.f, effort.v)
}

/**
 * Writes the logged values into a draft of S, the way typing them in the row would. Of one side,
 * the other one that is still to do follows where it was the same: it comes straight after, and
 * is most often done with the same weight and reps. Either side may go first.
 */
export function writeLog(S, { idx, i, sd, w, r, effort, sec }) {
  const e = S.active.entries[idx]
  if (sec != null) {
    // A left hold: the right row still to do follows, as a side of a rep set does.
    const k = sideRowOf(e.sets, i)
    const other = e.sets[i].side === 'L' && k > i && !e.sets[k].done ? e.sets[k] : null
    const fw = other && (Number(other.w) || 0) === (Number(e.sets[i].w) || 0)
    const fs = other && planOf(other) === planOf(e.sets[i])
    writeWeight(e, i, w, true)
    e.sets[i].sec = sec
    delete e.sets[i].planSec
    if (fw && (Number(e.sets[k].w) || 0) !== w) e.sets[k].w = w
    if (fs) { e.sets[k].sec = sec; delete e.sets[k].planSec }
    return
  }
  if (sd) {
    const od = sd === 'L' ? 'R' : 'L'
    const was = e.sets[i].sides[sd]
    const other = e.sets[i].sides[od]
    const follow = !other.done
    const fw = follow && (Number(other.w) || 0) === (Number(was.w) || 0)
    const fr = follow && (Number(other.r) || 0) === (Number(was.r) || 0)
    writeSide(e, i, sd, { w, r, effort }, true)
    if (fw && (Number(e.sets[i].sides[od].w) || 0) !== w) {
      e.sets[i] = setSideField(e.sets[i], od, 'w', w)
      e.sets = cascadeWeight(e.sets, i, w, od, e.target?.backoffStep)
    }
    if (fr) e.sets[i] = setSideField(e.sets[i], od, 'r', r)
    return
  }
  writeWeight(e, i, w, true)
  e.sets[i].r = r
  if (effort) {
    if (effort.v == null) delete e.sets[i][effort.f]
    else e.sets[i][effort.f] = effort.v
  }
}

// A row's weight, as typing it in would. No weight on a row that has none is not a change: it
// must not cascade a 0 down.
function writeWeight(e, i, w, cascade) {
  if ((Number(e.sets[i].w) || 0) === w) return
  e.sets[i].w = w
  e.sets[i].weightOrigin = WEIGHT_ORIGIN_MANUAL
  if (cascade) e.sets = cascadeWeight(e.sets, i, w, undefined, e.target?.backoffStep)
}

/** A fix of a done set: its own values only. The rows below were already filled from the log. */
export function writeFix(S, { idx, i, sd, w, r, effort, sec }) {
  const e = S.active.entries[idx]
  if (sd) return writeSide(e, i, sd, { w, r, effort }, false)
  writeWeight(e, i, w, false)
  const set = e.sets[i]
  if (sec != null) { set.sec = sec; delete set.planSec; return }
  set.r = r
  if (effort) {
    if (effort.v == null) delete set[effort.f]
    else set[effort.f] = effort.v
  }
}

/**
 * Unticks a set, or one side of it, in a draft of S and makes it the one to do next, its rating
 * gone with the tick.
 */
export function undoLog(S, idx, i, sd) {
  const A = S.active
  const e = A.entries[idx]
  if (sd) {
    if (e.sets[i].sides[sd].done) e.sets[i] = toggleSide(e.sets[i], sd)
    for (const k of Object.keys(EFFORT)) e.sets[i] = setSideField(e.sets[i], sd, EFFORT[k].f, null)
    if (!hasCompletedWork(e.sets[i])) delete e.sets[i].at
  } else {
    const set = e.sets[i]
    set.done = false
    delete set.at
    for (const k of Object.keys(EFFORT)) delete set[EFFORT[k].f]
  }
  delete e.topW
  A.cur = idx
}

/** Removes a set that was not done, as its row's remove would: a warm-up, or a set skipped. */
export function skipWarm(S, idx, i) {
  const e = S.active.entries[idx]
  e.sets = removeRowAt(e.sets, i)
}

/**
 * Ticks the set, or one side of it, in a draft of S when the workout screen is not there to do it
 * (its toggle()). Returns the rest that follows: { stop, rest: { sec, idx, i } | null }. The first
 * side of a row has none: the other follows straight away.
 */
export function tickLog(S, idx, i, now = Date.now(), sd) {
  const A = S.active
  const e = A.entries[idx]
  // A set of another exercise, logged from looking through them, makes that one the current one.
  if (!unitOf(supersetUnits(A.entries), idx).includes(A.cur)) A.cur = idx
  if (sd && !e.sets[i].sides[sd].done) e.sets[i] = toggleSide(e.sets[i], sd)
  const set = e.sets[i]
  set.at = now
  if (sd && !set.done) return { stop: false, rest: null }
  set.done = true
  delete set.planSec
  if (e.sets.every(x => x.done)) e.topW = bestWeightForEntry(e) || null
  // Between the two sides of a timed hold: a short pause to switch, the set's rest after both.
  const k = isTimed(cfgOf(e)) ? sideRowOf(e.sets, i) : -1

  const units = supersetUnits(A.entries)
  const unit = unitOf(units, idx)
  const unitDone = !unit.some(k => hasWork(A.entries[k]))
  const next = unitDone ? nextUnfinishedUnit(A.entries, units, idx) : null
  const beforeWarmup = !!next?.some(k => A.entries[k].sets.some(s => isWarmupRow(s) && !s.done))
  const sec = warmupRestSecFor(e, i, restSecFor(A.entries, unit, S.restSec, { idx, sec: pyramidRestFor(e.target, e.sets, i) }))
  const rest = { sec, idx, i }
  if (k >= 0 && !e.sets[k].done && sec > 0) return { stop: false, rest: { sec: Math.min(SWITCH_SIDES_SEC, sec), idx, i, kind: 'switch' } }
  if (unit.length <= 1) {
    return { stop: unitDone, rest: !beforeWarmup && restAfterSet({ unitDone, lastUnit: unitDone && !next }) ? rest : null }
  }
  const step = supersetFlowStep(A.entries, unit, idx)
  if (step?.unitDone) return { stop: true, rest: next?.length && !beforeWarmup ? rest : null }
  if (step?.nextIdx != null) A.cur = step.nextIdx
  return { stop: false, rest: step?.roundDone ? rest : null }
}

/**
 * The sets done that the watch could have logged, the latest first, at most `max`, for its "Older
 * sets": each as Fix shows it. A left/right row is two, right first.
 */
export function olderSets(S, max = 10) {
  const A = liveSession(S)
  if (!A) return []
  const done = []
  A.entries.forEach((e, idx) => list(e.sets).forEach((s, i) => {
    if (!hasCompletedWork(s) || !watchCanLog(e, i)) return
    if (isSideSet(s)) for (const sd of ['L', 'R']) { if (s.sides[sd].done) done.push({ idx, i, sd, at: Number(s.at) || 0, k: sd === 'R' ? 1 : 0 }) }
    else done.push({ idx, i, at: Number(s.at) || 0, k: 0 })
  }))
  done.sort((a, b) => b.at - a.at || b.idx - a.idx || b.i - a.i || b.k - a.k)
  return done.slice(0, max).map(d => rowView(S, A, d.idx, d.i, d.sd))
}

/**
 * What to do with a message from the watch that moves the workout: `go` makes exercise x the one
 * to do (a swipe, or picked in the list), `add` adds a set to it and goes there, `fin` finishes
 * session x, `start` begins today's workout, whose routines are r.
 * Returns { status: 'ignore' | 'dup' } | { status: 'reject', reason } | { status: 'ok', t, idx, ids }.
 */
export function checkMove(S, msg, handled = [], iso = todayISO()) {
  const no = reason => ({ status: 'reject', reason })
  if (typeof msg?.id !== 'string' || !ID.test(msg.id)) return { status: 'ignore' }
  if (handled.includes(msg.id)) return { status: 'dup' }
  const t = msg.t
  if (!['go', 'add', 'fin', 'start'].includes(t)) return { status: 'ignore' }
  const A = liveSession(S)
  if (t === 'start') {
    if (S?.active) return no('over')
    const td = todayPlan(S, iso)
    if (!td || msg.r !== td.r) return no('stale')
    return { status: 'ok', t, ids: td.r.split(',') }
  }
  if (typeof msg.x !== 'string') return no('bad')
  if (!A || msg.x.split('|')[0] !== String(A.id || A.start)) return no('over')
  if (t === 'fin') return msg.x === String(A.id || A.start) ? { status: 'ok', t } : no('bad')
  const idx = Number(msg.x.split('|')[1])
  if (!Number.isInteger(idx) || !A.entries[idx] || exKey(A, idx) !== msg.x) return no('stale')
  return { status: 'ok', t, idx }
}

/** Makes exercise idx the one to do, in a draft of S, as picking it on the phone would. */
export function goTo(S, idx) {
  S.active.cur = idx
}

/** One more set of exercise idx, in a draft of S, as its Add set would; and it is the one to do. */
export function addSet(S, idx) {
  const e = S.active.entries[idx]
  e.sets = rowsWithExtraSet(e)
  delete e.topW
  S.active.cur = idx
}
