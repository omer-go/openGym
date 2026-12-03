// Dumbbells and kettlebells: what a logged weight means (issue #474).
//
// A dumbbell bench press logged at 20 kg can mean one 20 kg bell in each hand or two 10s. The
// app never asked, and everything that reads weights took the number at face value: volume is
// weight × reps, the 1RM is estimated from it, records and progression compare it as it stands.
// So the default, 'as', is exactly that and nothing more: "as entered", counted once, the way
// every set logged before this file existed was counted. Nothing in history is reinterpreted.
//
// An exercise can say what it means instead:
//   'each'  — the weight of one bell. Volume counts both (× 2), unless the exercise is done one
//             arm at a time (per side, or "one arm" / "single arm" in its name): then one bell
//             is all there is, and it counts once.
//   'total' — both bells together. Counted once, as today; the label says so.
// The choice lives on the routine's exercise (cfg.dbLoad, routine-specific) or as the exercise's
// own default (S.dbLoad[exId] = { mode, _ts }, stamped like S.loadKind so a sync keeps the last
// choice). A session stamps the meaning it was logged with on the entry's target, so changing
// the setting later applies from then on and never rewrites what a past set meant.
//
// Records, the 1RM and progression compare like with like: a session logged as 'total' read by
// an exercise that is now 'each' is halved first (and the other way round). Sets logged as
// entered are never converted — nothing says which they meant — so they compare as they always
// did.
//
// The dumbbell inventory (issue #376) is here too: the weights you own, per unit like the plate
// inventory (S.dumbbells[unit] = { weights, _ts }). With one, a dumbbell exercise's progression,
// deloads, warm-ups, drops and stepper land on bells you have instead of on the increment's grid;
// without one nothing changes.
//
// Only lib/exercises.js is imported, so history.js, progression.js and plates.js can all use
// this file without a cycle.

import { EXIDX, isBodyweightEq } from './exercises.js'

const exOf = exOrId => (typeof exOrId === 'string' ? EXIDX[exOrId] : exOrId)
const unitOf = S => (S?.unit === 'lb' ? 'lb' : 'kg')
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const tidy = w => Math.round(w * 1000) / 1000

/** Equipment you hold one of in each hand. */
export const BELL_EQ = new Set(['dumbbell', 'kettlebell'])
/** Whether the meaning of the weight is worth asking about for this exercise (object or id). */
export const isBellEx = exOrId => BELL_EQ.has(exOf(exOrId)?.eq)

/** A stored meaning ('as' | 'each' | 'total'), or null when there is none. S.dbLoad holds `{ mode, _ts }`. */
export function dbLoadOf(value) {
  const m = isMap(value) ? value.mode : value
  return m === 'each' || m === 'total' || m === 'as' ? m : null
}

/**
 * What a weight means for this exercise right now: the routine's own choice (cfg.dbLoad), else
 * the exercise's default (S.dbLoad), else the meaning it was last logged with, else 'as' (as
 * entered, today's behaviour). The last logged one keeps a slot that never chose (a freestyle
 * add, an exercise swapped in) from logging "as entered" next to sessions that said "each".
 */
export function dbLoadFor(S, cfgOrId) {
  const cfg = typeof cfgOrId === 'string' ? { id: cfgOrId } : (cfgOrId || {})
  return dbLoadOf(cfg.dbLoad) || currentDbLoad(S, cfg.id)
}

/**
 * S.dbLoad with the exercise's default set to `mode`. Going back to "as entered" is a stamped
 * 'as' rather than a deleted key, so it wins a sync against the other device's older choice, and
 * the meaning last logged no longer stands in for it. The bells it was given stay.
 */
export function withDbLoad(map, exId, mode, now = Date.now()) {
  const m = isMap(map) ? map : {}
  const old = isMap(m[exId]) ? m[exId] : {}
  return { ...m, [exId]: { ...old, mode: mode === 'each' || mode === 'total' ? mode : 'as', _ts: now } }
}
/** S.dbLoad with the exercise's default number of bells set to `bells` (1 or 2; anything else clears it). */
export function withDbBells(map, exId, bells, now = Date.now()) {
  const m = isMap(map) ? map : {}
  const old = isMap(m[exId]) ? m[exId] : {}
  const b = dbBellsOf(bells)
  const { bells: _b, ...rest } = old
  return { ...m, [exId]: { ...rest, ...(b ? { bells: b } : {}), _ts: now } }
}

/** Whether the exercise is done one side at a time by default (S.dbLoad[id].side), or null. */
export function dbSideOf(value) {
  const v = isMap(value) ? value.side : value
  return v === true || v === false ? v : null
}
/** S.dbLoad with the exercise done one side at a time (`side` true) or both together by default. */
export function withDbSide(map, exId, side, now = Date.now()) {
  const m = isMap(map) ? map : {}
  const old = isMap(m[exId]) ? m[exId] : {}
  return { ...m, [exId]: { ...old, side: !!side, _ts: now } }
}
/**
 * `cfg` done the way the exercise's own default says (dbSideOf), when it says otherwise: per side
 * or not. A per-side rep count is the total across both sides, so the reps go with it (10 → 20).
 * A routine's slot says its own; this is for a lift that has none (a freestyle add, a one-tap day).
 */
export function withSideDefault(S, cfg) {
  const want = dbSideOf(S?.dbLoad?.[cfg?.id])
  if (want === null || !!cfg.side === want) return cfg
  const out = { ...cfg }
  if (want) out.side = true
  else delete out.side
  const mode = out.mode || 'reps'
  if (mode === 'reps') {
    const f = n => (Number(n) > 0 ? (want ? Number(n) * 2 : Math.max(1, Math.round(Number(n) / 2))) : n)
    if (out.reps != null) out.reps = f(out.reps)
    if (out.repsMin != null) out.repsMin = f(out.repsMin)
  }
  return out
}

// One arm at a time means one bell, whatever the setting says. "Alternating" curls still hold
// two, so only the words that say a single arm or hand count.
const ONE_ARM = /\b(one|single)[- ]?(arm|hand|handed)\b/i
// Lifts held as one bell in both hands: a goblet squat, a pullover, a Russian twist.
const ONE_BELL = /\b(goblet|pullover|russian twist)\b/i
// Done one side at a time, a leg holds no bell: a single-leg deadlift or a lunge has one in each
// hand. An arm holds the one.
const LEG_PARTS = new Set(['upper legs', 'lower legs'])

/** A stored number of bells (1 or 2), or null when there is none. */
export function dbBellsOf(value) {
  const b = Number(isMap(value) ? value.bells : value)
  return b === 1 || b === 2 ? b : null
}
/**
 * How many bells an exercise holds when nothing says: one for a one-arm lift or one held in both
 * hands (a goblet squat), one for an arm done per side and two for a leg, else two.
 */
export function defaultBells(cfg) {
  const n = exOf(cfg?.id)?.n || ''
  if (ONE_ARM.test(n) || ONE_BELL.test(n)) return 1
  if (!cfg?.side) return 2
  return LEG_PARTS.has(exOf(cfg?.id)?.bp) ? 2 : 1
}
/**
 * How many bells are lifted at once: what the config (an entry's target, a routine's slot) says
 * (cfg.bells), else defaultBells.
 */
export const bellsIn = cfg => dbBellsOf(cfg?.bells) || defaultBells(cfg)
/** Whether this exercise uses a single bell (bellsIn). */
export const isOneArm = cfg => bellsIn(cfg) === 1
/** The bells as chosen for a slot (cfg.bells) or the exercise (S.dbLoad[id].bells), else null. */
export const bellsChosen = (S, cfg) => dbBellsOf(cfg?.bells) || dbBellsOf(S?.dbLoad?.[cfg?.id])
/** bellsIn with the exercise's own choice too, for a config not yet stamped with it. */
export const bellsFor = (S, cfg) => bellsChosen(S, cfg) || defaultBells(cfg)

/**
 * A freestyle entry's target with the meaning it is logged in stamped on it, as buildPlannedEntry
 * stamps a planned one: `cfg` as it is when the exercise is "as entered". The bells chosen for a
 * per-side bell exercise are stamped too.
 */
export function withMeaning(S, cfg, id = cfg?.id) {
  const full = { ...(cfg || {}), id }
  const m = dbLoadFor(S, full)
  const out = m === 'as' ? { ...cfg } : { ...cfg, dbLoad: m }
  const b = isBellEx(id) ? bellsChosen(S, full) : null
  if (b) out.bells = b
  return out
}

/** The meaning a logged entry was saved with: its target's stamp, 'as' when it has none. */
export const entryDbLoad = entry => dbLoadOf(entry?.target?.dbLoad) || 'as'
const cfgOfEntry = entry => ({ ...(entry?.target || {}), id: entry?.id })

/** What one logged kilo of this entry is worth in volume: 2 for "each" on two bells, else 1. */
export const volumeFactor = entry =>
  (entryDbLoad(entry) === 'each' ? bellsIn(cfgOfEntry(entry)) : 1)

/**
 * The factor that turns a weight meant as `from` into the same load meant as `to`. Only the two
 * explicit meanings convert; "as entered" is taken at face value both ways, and a one-arm
 * exercise has one bell, so each and total are the same number there.
 */
export function meaningFactor(from, to, cfg) {
  if (from === to || from === 'as' || to === 'as' || !from || !to) return 1
  const n = bellsIn(cfg)
  if (n === 1) return 1
  return from === 'each' ? n : 1 / n
}

const scaleRow = (row, f) => {
  if (!isMap(row)) return row
  const out = { ...row }
  if (Number.isFinite(Number(row.w)) && row.w != null) out.w = tidy(Number(row.w) * f)
  if (Array.isArray(row.drops)) out.drops = row.drops.map(d => (isMap(d) ? { ...d, w: tidy((Number(d.w) || 0) * f) } : d))
  if (isMap(row.sides)) out.sides = Object.fromEntries(Object.entries(row.sides).map(([k, s]) => [k, scaleRow(s, f)]))
  return out
}

/**
 * The entry with its weights read as `to`: a scaled copy when the meanings differ (see
 * meaningFactor), the entry itself otherwise. For comparing, never for storing.
 */
export function entryAs(entry, to) {
  const from = entryDbLoad(entry)
  const f = meaningFactor(from, to, cfgOfEntry(entry))
  if (f === 1) return entry
  const out = { ...entry, target: { ...(entry.target || {}), dbLoad: to }, sets: (entry.sets || []).map(s => scaleRow(s, f)) }
  if (Number(entry.topW) > 0) out.topW = tidy(entry.topW * f)
  return out
}

/** A workout with every entry of `exId` read as `to` (entryAs); the workout itself when nothing changes. */
export function workoutAs(w, exId, to) {
  if (!to || to === 'as' || !Array.isArray(w?.entries)) return w
  let changed = false
  const entries = w.entries.map(e => {
    if (e?.id !== exId) return e
    const next = entryAs(e, to)
    if (next !== e) changed = true
    return next
  })
  return changed ? { ...w, entries } : w
}

/**
 * The state with one exercise's history read as `to`, for the readers that compare it: records,
 * the 1RM, the progression that builds today's rows. The state itself when nothing converts,
 * which is always the case for an exercise that never chose a meaning.
 */
export function historyAs(S, exId, to) {
  if (!S || !to || to === 'as' || !Array.isArray(S.workouts)) return S
  let changed = false
  const workouts = S.workouts.map(w => {
    const next = workoutAs(w, exId, to)
    if (next !== w) changed = true
    return next
  })
  return changed ? { ...S, workouts } : S
}

/**
 * The meaning an exercise's history is read in when no session is asking: the exercise's own
 * default, else the meaning it was last logged with, else 'as'.
 */
export function currentDbLoad(S, exId) {
  const own = dbLoadOf(S?.dbLoad?.[exId])
  if (own) return own
  return lastMeanings(S?.workouts).get(exId) || 'as'
}

// The meaning each exercise was last logged with, read once per workouts list: dbLoadFor asks on
// every row drawn.
const lastCache = new WeakMap()
function lastMeanings(ws) {
  if (!Array.isArray(ws)) return new Map()
  let m = lastCache.get(ws)
  if (m) return m
  m = new Map()
  // By the day it was done, which is not always the order of the list.
  const order = ws.map((w, i) => [w, i]).sort((a, b) => (Number(a[0]?.start) || 0) - (Number(b[0]?.start) || 0) || a[1] - b[1])
  for (const [w] of order) {
    for (const e of Array.isArray(w?.entries) ? w.entries : []) {
      const d = dbLoadOf(e?.target?.dbLoad)
      if (e?.id && d) m.set(e.id, d)
    }
  }
  lastCache.set(ws, m)
  return m
}

/**
 * The sessions of `exId` that were logged without saying what their weight meant ("as entered"),
 * with a set done: the ones stampPastMeaning would label.
 */
export function unlabeledSessions(S, exId) {
  let n = 0
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    if ((w?.entries || []).some(e => e?.id === exId && !dbLoadOf(e?.target?.dbLoad) && (e.sets || []).some(s => s?.done))) n++
  }
  return n
}

/**
 * Says what the weights of `exId` logged "as entered" meant: `meaning` ('each' or 'total') is
 * stamped on those sessions' targets, the numbers typed stay as they are, and entryAs converts
 * them from then on like any session that said. Each workout changed is stamped as edited
 * (`stamp`, sync-merge.js stampWorkout) so the label wins a sync. Mutates a draft of S; returns
 * how many sessions it labelled.
 */
export function stampPastMeaning(S, exId, meaning, stamp = w => w) {
  if (meaning !== 'each' && meaning !== 'total') return 0
  let n = 0
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    let hit = false
    for (const e of w?.entries || []) {
      if (e?.id !== exId || dbLoadOf(e?.target?.dbLoad) || !(e.sets || []).some(s => s?.done)) continue
      e.target = { ...(e.target || {}), dbLoad: meaning }
      hit = true
    }
    if (hit) { stamp(w); n++ }
  }
  return n
}

// ---- dumbbell inventory (issue #376) ---------------------------------------------------------

/** The quick lists the inventory editor offers, per unit: 2–50 kg in 2s, 5–100 lb in 5s. */
export const DB_PRESETS = { kg: { from: 2, to: 50, step: 2 }, lb: { from: 5, to: 100, step: 5 } }
export const presetWeights = unit => {
  const p = DB_PRESETS[unit === 'lb' ? 'lb' : 'kg']
  const out = []
  for (let w = p.from; w <= p.to + 1e-9; w += p.step) out.push(tidy(w))
  return out
}
/** Sorted, de-duplicated, positive weights out of anything list-shaped. */
export const cleanWeights = list => [...new Set((Array.isArray(list) ? list : [])
  .map(Number).filter(w => Number.isFinite(w) && w > 0 && w < 10000).map(tidy))].sort((a, b) => a - b)

/** The dumbbells this profile owns for its unit, lightest first; [] when it has not said. */
export const dumbbellsOf = S => cleanWeights(S?.dumbbells?.[unitOf(S)]?.weights)
/** Whether this profile has listed its dumbbells for its unit. */
export const ownsDumbbells = S => dumbbellsOf(S).length > 0

/**
 * S.dumbbells with the profile's unit set to `weights`, stamped. An empty list is "no inventory"
 * again, kept as a stamped entry (like the standard plate set) so it wins a sync too. Kept per
 * unit and never converted: a 20 lb bell is not a 9.07 kg one.
 */
export const withDumbbells = (S, weights, now = Date.now()) =>
  ({ ...(isMap(S?.dumbbells) ? S.dumbbells : {}), [unitOf(S)]: { weights: cleanWeights(weights), _ts: now } })

/**
 * The loads this exercise can be done at with the bells you own, lightest first, in the unit and
 * meaning the sets are logged in; null when the inventory does not apply and the increment's grid
 * stays in charge. Only dumbbell exercises with a load of their own: an added-weight (bodyweight)
 * entry or a kettlebell keeps its grid. An exercise logged as both bells together on two bells
 * moves in pairs (2 × each weight); every other meaning moves one bell at a time.
 */
export function ownedWeightsFor(S, cfg) {
  const ex = exOf(cfg?.id)
  if (ex?.eq !== 'dumbbell') return null
  const bw = cfg?.bodyweight != null ? !!cfg.bodyweight : isBodyweightEq(cfg?.id)
  if (bw) return null
  const ws = dumbbellsOf(S)
  if (!ws.length) return null
  return dbLoadFor(S, cfg) === 'total' && bellsFor(S, cfg) === 2 ? ws.map(w => tidy(w * 2)) : ws
}

const EPS = 1e-6
/** The `n`-th owned weight above `w` (the nearest one for an off-list weight); null past the heaviest. */
export function ownedUp(ws, w, n = 1) {
  const above = (ws || []).filter(x => x > (Number(w) || 0) + EPS)
  if (!above.length) return null
  return above[Math.min(n, above.length) - 1]
}
/** The nearest owned weight below `w`; null under the lightest. */
export function ownedDown(ws, w) {
  const below = (ws || []).filter(x => x < (Number(w) || 0) - EPS)
  return below.length ? below[below.length - 1] : null
}
/** The heaviest owned weight at or under `x`, else the lightest you have. */
export function ownedFloor(ws, x) {
  const list = ws || []
  const under = list.filter(v => v <= x + EPS)
  return under.length ? under[under.length - 1] : (list[0] ?? 0)
}
/** One tap of a stepper over owned weights: the neighbour in that direction, or where it is at either end. */
export function stepOwned(ws, v, dir) {
  const next = dir > 0 ? ownedUp(ws, v) : ownedDown(ws, v)
  return next ?? (Number(v) || 0)
}
/**
 * A deload over owned weights: the owned weight nearest `w × factor` that is lighter than `w`,
 * the heavier of two equally near. With nothing lighter it holds `w`.
 */
export function ownedDeload(ws, w, factor) {
  const below = (ws || []).filter(x => x < w - EPS)
  if (!below.length) return w
  const ideal = w * factor
  return below.reduce((best, x) => (Math.abs(x - ideal) < Math.abs(best - ideal) - EPS || (Math.abs(x - ideal) <= Math.abs(best - ideal) + EPS && x > best) ? x : best), below[0])
}
/**
 * The owned weights either side of an ideal load, for the Epley deload (progression.js
 * selectDeloadCandidate): the nearest at or under it and the nearest at or over it, never above
 * `max` (or at it, when `strict`).
 */
export function ownedAround(ideal, ws, max, strict) {
  if (!(ideal > 0) || !(max > 0)) return []
  const ok = (ws || []).filter(x => x > 0 && x <= max + 1e-9 && (!strict || x < max - 1e-9))
  const low = ok.filter(x => x <= ideal + EPS).pop()
  const high = ok.find(x => x >= ideal - EPS)
  return [...new Set([low, high].filter(x => x != null))].sort((a, b) => a - b)
}
