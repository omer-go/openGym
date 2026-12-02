// What the watch app (watch/) shows and what a set logged on it does to the workout. Pure: the
// wiring to the native bridge is watch-bridge.js, the message format is in watch/README.md.
import { lastEntryFor, modeOf, isBw, isPerSide, repStep, EFFORT, effortOf, supersetUnits, unitOf, cascadeWeight, bestWeightForEntry } from './history.js'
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

/** What the watch shows now. a: 0 no workout, 1 a set to do, 2 every set is done. */
export function watchState(S) {
  const A = liveSession(S)
  if (!A) return { t: 'st', a: 0 }
  const at = currentSet(A)
  if (!at) return { t: 'st', a: 2 }
  const { idx, i } = at
  const e = A.entries[idx]
  const set = e.sets[i]
  const warm = isWarmupRow(set)
  const kin = e.sets.filter(s => isWarmupRow(s) === warm)
  const cfg = cfgOf(e)
  const st = {
    t: 'st', a: 1, s: setKey(A, idx, i),
    x: Array.from(exerciseNameFor(exOr(e.id)) || '').slice(0, 80).join(''),
    n: [kin.indexOf(set) + 1, kin.length],
    p: [idx + 1, A.entries.length],
  }
  const g = groupOfExercise(exOr(e.id))
  if (GROUP_COLOR_IDS.includes(g)) st.g = g
  if (warm) st.wu = 1
  if (!watchCanLog(e, i)) return { ...st, no: 1 }
  const ek = warm ? 'none' : effortKind(S)
  st.w = Number(set.w) || 0
  st.ws = weightIncrement(cfg, S.unit)
  st.r = Number(set.r) || 0
  st.rs = repStep(cfg)
  st.ek = ek
  st.e = ek !== 'none' && set[ek] != null ? set[ek] : null
  st.u = S.unit || 'kg'
  if (isBw(cfg)) st.bw = 1
  if (isPerSide(cfg)) st.side = 1
  if (!warm) st.l = lastTime(S, e, ek, st.n[0])
  return st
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

/**
 * What to do with a log from the watch. `handled` are the ids already saved.
 * Returns { status: 'dup' } | { status: 'reject', reason } | { status: 'ok', idx, i, w, r, effort }.
 */
export function checkLog(S, msg, handled = []) {
  const no = reason => ({ status: 'reject', reason })
  if (typeof msg?.id !== 'string' || !/^[\w-]{1,40}$/.test(msg.id)) return { status: 'ignore' }
  if (handled.includes(msg.id)) return { status: 'dup' }
  if (typeof msg.s !== 'string') return no('bad')
  const A = liveSession(S)
  if (!A || msg.s.split('|')[0] !== String(A.id || A.start)) return no('over')
  const [, a, , b] = msg.s.split('|')
  const idx = Number(a), i = Number(b)
  const e = A.entries[idx]
  if (!e?.sets?.[i] || setKey(A, idx, i) !== msg.s) return no('stale')
  const set = e.sets[i]
  if (set.done) return no('done')
  if (!watchCanLog(e, i)) return no('phone')
  const w = msg.w == null ? 0 : msg.w
  if (!num(w) || w < 0 || w > 2000) return no('bad')
  if (!Number.isInteger(msg.r) || msg.r < 0 || msg.r > 999) return no('bad')
  const ek = isWarmupRow(set) ? 'none' : effortKind(S)
  let effort = null
  if (ek !== 'none' && msg.e != null) {
    const { min, max, step } = EFFORT[ek]
    // The kind is checked too: a 2 meant as RIR must not land as an RPE when the setting changed.
    if (msg.ek !== ek || !num(msg.e) || msg.e < min || msg.e > max || !Number.isInteger(msg.e / step)) return no('bad')
    effort = { f: EFFORT[ek].f, v: msg.e }
  } else if (ek !== 'none') effort = { f: EFFORT[ek].f, v: null }
  return { status: 'ok', idx, i, w: Math.round(w * 100) / 100, r: msg.r, effort }
}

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
