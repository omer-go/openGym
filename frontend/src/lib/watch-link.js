// What the watch app (watch/) shows and what a set logged on it does to the workout. Pure: the
// wiring to the native bridge is watch-bridge.js, the message format is in watch/README.md.
import { lastEntryFor, modeOf, isBw, isPerSide, repStep, EFFORT, effortOf, supersetUnits, unitOf, cascadeWeight, bestWeightForEntry, removeRowAt } from './history.js'
import { nextUnfinishedUnit, supersetFlowStep, restAfterSet, restSecFor, warmupRestSecFor } from './supersetFlow.js'
import { pyramidRestFor } from './pyramid.js'
import { isWarmupRow, isSideSet, isDropSet, isRestPauseSet, WEIGHT_ORIGIN_MANUAL } from './workout-model.js'
import { weightIncrement } from './progression.js'
import { exOr } from './exercises.js'
import { exerciseNameFor } from './i18n-core.js'
import { GROUP_COLOR_IDS, groupOfExercise } from './muscle-colors.js'
import { kindOfEntry } from './conditioning.js'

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

// A row the watch can log: weight and reps, nothing else to fill in.
export const watchCanLog = (e, i) => {
  const s = e?.sets?.[i]
  return !!s && modeOf(cfgOf(e)) === 'reps' && !s.side && !isSideSet(s) && !isDropSet(s) && !isRestPauseSet(s)
}

// The next set to do: in the marked exercise, or its superset partner, or the next unfinished unit.
export function currentSet(A) {
  const entries = list(A?.entries)
  if (!entries.length) return null
  const cur = Math.min(Math.max(Math.trunc(Number(A.cur)) || 0, 0), entries.length - 1)
  const units = supersetUnits(entries)
  const own = unitOf(units, cur)
  let idx = hasWork(entries[cur]) ? cur : own.find(k => hasWork(entries[k]))
  if (idx == null) idx = nextUnfinishedUnit(entries, units, cur)?.find(k => hasWork(entries[k]))
  return idx == null ? null : { idx, i: entries[idx].sets.findIndex(s => !s.done) }
}

const effortKind = S => { const k = effortOf(S); return EFFORT[k] ? k : 'none' }

// One row as the watch shows it: the set screen's fields, or with `no` the ones it needs to say
// "log this on the phone".
function rowView(S, A, idx, i) {
  const e = A.entries[idx]
  const set = e.sets[i]
  const warm = isWarmupRow(set)
  const kin = e.sets.filter(s => isWarmupRow(s) === warm)
  const cfg = cfgOf(e)
  const v = {
    s: setKey(A, idx, i),
    x: Array.from(exerciseNameFor(exOr(e.id)) || '').slice(0, 80).join(''),
    n: [kin.indexOf(set) + 1, kin.length],
    p: [idx + 1, A.entries.length],
  }
  const g = groupOfExercise(exOr(e.id))
  if (GROUP_COLOR_IDS.includes(g)) v.g = g
  if (warm) v.wu = 1
  if (!watchCanLog(e, i)) return { ...v, no: 1 }
  const ek = warm ? 'none' : effortKind(S)
  v.w = Number(set.w) || 0
  v.ws = weightIncrement(cfg, S.unit)
  v.r = Number(set.r) || 0
  v.rs = repStep(cfg)
  v.ek = ek
  v.e = ek !== 'none' && set[ek] != null ? set[ek] : null
  v.u = S.unit || 'kg'
  if (isBw(cfg)) v.bw = 1
  if (isPerSide(cfg)) v.side = 1
  return v
}

// The set ticked last that the watch could have logged, for its "Fix last set": by the time it
// was ticked, so it is the one just done also when the exercises were done out of order.
export function lastDone(A) {
  let best = null
  A.entries.forEach((e, idx) => list(e.sets).forEach((s, i) => {
    if (s.done && Number(s.at) > 0 && watchCanLog(e, i) && (!best || s.at > best.at)) best = { idx, i, at: s.at }
  }))
  return best
}

/** What the watch shows now. a: 0 no workout, 1 a set to do, 2 every set is done. */
export function watchState(S) {
  const A = liveSession(S)
  if (!A) return { t: 'st', a: 0 }
  const last = lastDone(A)
  const f = last ? { f: rowView(S, A, last.idx, last.i) } : {}
  const at = currentSet(A)
  if (!at) return { t: 'st', a: 2, ...f }
  const st = { t: 'st', a: 1, ...rowView(S, A, at.idx, at.i) }
  if (!st.no && !st.wu) st.l = lastTime(S, A.entries[at.idx], st.ek, st.n[0])
  return { ...st, ...f }
}

// The set in the same place last time, as the card's "Last time" line reads it (the routine's own
// last session, work sets only), or the last one when there were fewer: [w, r, rating or null].
// null: never done.
function lastTime(S, e, ek, n) {
  const sets = lastEntryFor(S, e.id, e.rid, kindOfEntry(e))?.sets
  if (!sets?.length) return null
  const q = sets[Math.min(n, sets.length) - 1]
  const v = ek !== 'none' && q[ek] != null ? q[ek] : null
  return [Number(q.w) || 0, Number(q.r) || 0, v]
}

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

// The row a message names, or why there is none: { reason } or { A, idx, i, e, set }.
function rowOf(S, msg) {
  if (typeof msg.s !== 'string') return { reason: 'bad' }
  const A = liveSession(S)
  if (!A || msg.s.split('|')[0] !== String(A.id || A.start)) return { reason: 'over' }
  const [, a, , b] = msg.s.split('|')
  const idx = Number(a), i = Number(b)
  const e = A.entries[idx]
  if (!e?.sets?.[i] || setKey(A, idx, i) !== msg.s) return { reason: 'stale' }
  return { A, idx, i, e, set: e.sets[i] }
}

// The weight, reps and rating in a log or a fix, or null when one of them cannot be.
function valuesOf(S, set, msg) {
  const w = msg.w == null ? 0 : msg.w
  if (!num(w) || w < 0 || w > 2000) return null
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
 * `fix` changes the values of done set s, `undo` unticks it, `skip` removes warm-up s before it is
 * done. `handled` are the ids already saved.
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
  const { idx, i, e, set } = row
  // A log never lands on a done set, or the phone's toggle would untick it; the others need one.
  if (t === 'log' || t === 'skip') { if (set.done) return no('done') } else if (!set.done) return no('undone')
  if (!watchCanLog(e, i)) return no('phone')
  if (t === 'skip') {
    if (!isWarmupRow(set)) return no('bad')
    // The phone keeps one row in an exercise (removeRowAt); the watch does not decide otherwise.
    if (e.sets.length <= 1) return no('phone')
    return { status: 'ok', t, idx, i }
  }
  if (t === 'undo') return { status: 'ok', t, idx, i }
  const v = valuesOf(S, set, msg)
  return v ? { status: 'ok', t, idx, i, ...v } : no('bad')
}

/** A log from the watch; see checkSet. */
export const checkLog = (S, msg, handled) => checkSet(S, { ...msg, t: 'log' }, handled)

/** Writes the logged values into a draft of S, the way typing them in the row would. */
export function writeLog(S, { idx, i, w, r, effort }) {
  const e = S.active.entries[idx]
  // No weight on a row that has none is not a change: it must not cascade a 0 down.
  if ((Number(e.sets[i].w) || 0) !== w) {
    e.sets[i].w = w
    e.sets[i].weightOrigin = WEIGHT_ORIGIN_MANUAL
    e.sets = cascadeWeight(e.sets, i, w, undefined, e.target?.backoffStep)
  }
  e.sets[i].r = r
  if (effort) {
    if (effort.v == null) delete e.sets[i][effort.f]
    else e.sets[i][effort.f] = effort.v
  }
}

/** A fix of a done set: its own values only. The rows below were already filled from the log. */
export function writeFix(S, { idx, i, w, r, effort }) {
  const set = S.active.entries[idx].sets[i]
  if ((Number(set.w) || 0) !== w) { set.w = w; set.weightOrigin = WEIGHT_ORIGIN_MANUAL }
  set.r = r
  if (effort) {
    if (effort.v == null) delete set[effort.f]
    else set[effort.f] = effort.v
  }
}

/** Unticks a set in a draft of S and makes it the one to do next, its rating gone with the tick. */
export function undoLog(S, idx, i) {
  const A = S.active
  const e = A.entries[idx]
  const set = e.sets[i]
  set.done = false
  delete set.at
  for (const k of Object.keys(EFFORT)) delete set[EFFORT[k].f]
  delete e.topW
  A.cur = idx
}

/** Removes a warm-up that was not done, as its row's remove would. */
export function skipWarm(S, idx, i) {
  const e = S.active.entries[idx]
  e.sets = removeRowAt(e.sets, i)
}

/**
 * Ticks the set in a draft of S when the workout screen is not there to do it (its toggle()).
 * Returns the rest that follows: { stop, rest: { sec, idx, i } | null }.
 */
export function tickLog(S, idx, i, now = Date.now()) {
  const A = S.active
  const e = A.entries[idx]
  const set = e.sets[i]
  set.done = true
  set.at = now
  delete set.planSec
  if (e.sets.every(x => x.done)) e.topW = bestWeightForEntry(e) || null

  const units = supersetUnits(A.entries)
  const unit = unitOf(units, idx)
  const unitDone = !unit.some(k => hasWork(A.entries[k]))
  const next = unitDone ? nextUnfinishedUnit(A.entries, units, idx) : null
  const beforeWarmup = !!next?.some(k => A.entries[k].sets.some(s => isWarmupRow(s) && !s.done))
  const sec = warmupRestSecFor(e, i, restSecFor(A.entries, unit, S.restSec, { idx, sec: pyramidRestFor(e.target, e.sets, i) }))
  const rest = { sec, idx, i }
  if (unit.length <= 1) {
    return { stop: unitDone, rest: !beforeWarmup && restAfterSet({ unitDone, lastUnit: unitDone && !next }) ? rest : null }
  }
  const step = supersetFlowStep(A.entries, unit, idx)
  if (step?.unitDone) return { stop: true, rest: next?.length && !beforeWarmup ? rest : null }
  if (step?.nextIdx != null) A.cur = step.nextIdx
  return { stop: false, rest: step?.roundDone ? rest : null }
}
