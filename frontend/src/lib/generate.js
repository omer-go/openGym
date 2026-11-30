// One-tap workouts: a full-body, push, pull or leg session built from what this week still
// lacks. Pure: reads state, returns picks and session entries, never writes.
//
// A day type is the muscle groups it covers and how many exercises it has (GEN_TYPES, read as
// groups by genGroupsOf). The day is built the way a program's is (planner.js planDay), one
// algorithm for both: its share of what each group still lacks this week (dayGoals), a backbone
// of compounds led by the lift of the day's movement you know best (leadFor), then accessories
// for the groups and parts still short, from the lifts on your list (planPool). The biceps,
// triceps and shoulders take lifts for that muscle alone as accessories, the other groups a
// compound too. A lift the last session had stays off it unless nothing else will do, and the
// ones of the two before go last. Each slot takes its most popular lift; `shift`, the one that
// many places down: Shuffle in the workout is a shift + 1.
//
// Within a muscle, exercises you have already logged come first for a swap or an added lift
// (candidatesFor), longest-ago first; then the ones you starred (Choose your exercises keeps a
// lift by starring it, lib/curate.js); after them a short list of staple lifts, so a muscle you
// have never trained opens on a bench press, not on whichever of 300 catalogue rows sorts first.
//
// A day of the running program (lib/program.js) passes its share of the week (`share`) and is
// sized to it.
//
// The setup sheet before a one-tap workout (genSetup) can change how many exercises it has,
// which muscle groups it covers, add a run and stretches, and set the rest and warm-ups of every
// exercise. Sets and reps go by the lift's slot (GEN_SCHEME, engine.js) unless the setup sets its own for
// every exercise; generatedEntries builds the session from it.
import { EXIDX, isCardio, patternOf } from './exercises.js'
import { ADD_GROUPS } from './add-exercise.js'
import { ACTIVITY_GROUPS, isStretch } from './activities.js'
import { musclesOf } from './muscles.js'
import { entryWeights, workSets, liftKind, slotMuscleOf, weeklyDone, partSplitOf, partSets } from './coverage.js'
export { loadsBack } from './coverage.js'
import { suggestable, skipIds } from './skipped.js'
import { favIds } from './favourites.js'
import { POPULAR_IDS, popularBySlug } from './popular.js'
import { buildSets, applyIntensifierPlan, defaultConfig, freestyleConfig, isPerSide, modeOf } from './history.js'
import { weightIncrement, defaultIncrement } from './progression.js'
import { dropGrid } from './plates.js'
import { isoOf, startOfWeek, weekStartOf } from './format.js'
import { slotOf, slotScheme, sessionSlots, leadPattern, roomOf, ownRest, rangedRest, restRangeOf, BLOCK_DAYS } from './engine.js'
import { DAILY_GROUPS, DAY_TYPES, DIRECT_MIN, EQUIPMENT, PRIORITY, planDay, planLift, canLead, partsFor, familyOf, familyDays, familyLog } from './planner.js'
import { listOf } from './curate.js'
import { daysOf, focusOf, goalTypeOf, goalWindow, volumeOf, weeklyTargetOf, windowWorkouts } from './goals.js'
import { setPaceOf } from './pace.js'
import { profileOf, rotationOf } from './profile.js'
import { buildPlannedEntry } from './session-start.js'
import { withMeaning, historyAs, dbLoadFor, ownedWeightsFor } from './dumbbells.js'
import { isConditioning, strengthWorkouts } from './conditioning.js'
import { withInferredWeight } from './infer-weight.js'
import { evidenceOf, outgrown, outgrownIds } from './outgrown.js'
import { absTurn, absDayCombo, weightedAbs, ABS_DAY_COMBO, ABS_DAY_SG, ABS_DAY_ROUNDS, ABS_DAY_NAME, ABS_DAY_REST } from './abs-combo.js'
import { asComboMember } from './combo.js'

export const GEN_TYPES = {
  full: [['chest', 1], ['upper-back', 1], ['deltoids', 1], ['quadriceps', 1], ['hamstring|gluteal', 1], ['biceps|triceps', 1], ['calves|abs', 1]],
  push: [['chest', 2], ['deltoids', 2], ['triceps', 2]],
  pull: [['upper-back', 3], ['trapezius', 1], ['biceps', 2]],
  legs: [['quadriceps', 2], ['hamstring', 2], ['gluteal', 1], ['calves', 1]],
  // The days of an upper / lower program (planner.js PLAN_TEMPLATES); no tile of their own.
  upper: [['chest', 2], ['upper-back', 2], ['deltoids', 1], ['biceps|triceps', 2]],
  lower: [['quadriceps', 2], ['hamstring', 2], ['gluteal', 1], ['calves|abs', 1]],
}
// The day types with a one-tap tile, and the ones a day is suggested from without a program.
export const TILE_TYPES = ['full', 'push', 'pull', 'legs']

// English names, used as i18n keys where they are shown (t(GEN_NAME[type])).
export const GEN_NAME = { full: 'Full body', push: 'Push day', pull: 'Pull day', legs: 'Leg day', upper: 'Upper body', lower: 'Lower body' }

// Staple lifts per muscle, best first. Only reached for exercises you have not logged yet. The
// last few are the decline, smith and military-press variants the variety rotation moves on to.
// Only those on the popular list (lib/popular.js) count; where that leaves a muscle fewer than
// two, the list's own first few for it (the forearms' wrist curls) stand in.
const PICKS = {
  chest: ['0025', '0289', '0047', '0314', '0308', '1030', '0251', '0662', '0188', '0033', '0301', '0748', '0757'],
  deltoids: ['0426', '0405', '0091', '0334', '0178', '0603', '2137', '0383', '5609', '1162', '1224'],
  triceps: ['0241', '0030', '0061', '0814', '2188', '0333', '0187'],
  'upper-back': ['0652', '2330', '0027', '1323', '0861', '0293', '2393', '1326', '0327', '1350'],
  biceps: ['0031', '0313', '0447', '0318', '0868', '0372', '0070'],
  quadriceps: ['0043', '0739', '0042', '0585', '2290', '5516', '0770', '1571', '4722'],
  hamstring: ['0085', '0586', '0599', '1543', '1459'],
  gluteal: ['1060', '0032', '0336', '0054', '1409', '2146'],
  calves: ['0605', '1372', '0594', '0417', '0088'],
  abs: ['0175', '0472', '0274', '0463', '0276', '3449'],
  trapezius: ['0406', '0095', '0220', '0604'],
  forearm: ['1412', '1411', '1415', '2917', '4163'],
}
const ON_LIST = new Set(POPULAR_IDS)
const POP = popularBySlug()
export const STAPLES = Object.fromEntries(Object.entries(PICKS).map(([slug, ids]) => {
  const listed = ids.filter(id => ON_LIST.has(id))
  return [slug, listed.length >= 2 ? listed : (POP[slug] || []).length >= 2 ? POP[slug].slice(0, 5) : ids]
}))
// The rest of the popular list, muscle by muscle: reached for when the staples run short.
const LISTED = Object.fromEntries(Object.entries(POP).map(([slug, ids]) => [slug, ids.filter(id => !STAPLES[slug]?.includes(id))]))

// A muscle counts as trained by an exercise that works it at least this hard: every primary, not
// a supporting role (muscles.js weighs a secondary at 0.4) — a bench press is not a shoulder day.
const TRAINED_AT = 0.5

/** Muscle slug -> the latest ISO day it was trained, and exercise id -> { d, n } of logged use. */
export function trainingIndex(S) {
  const muscles = {}, exercises = {}
  for (const w of S?.workouts || []) {
    const d = typeof w?.d === 'string' ? w.d : null
    if (!d) continue
    for (const entry of w.entries || []) {
      if (!workSets(entry)) continue
      const seen = exercises[entry.id] || (exercises[entry.id] = { d, n: 0 })
      seen.n++
      if (d > seen.d) seen.d = d
      // A conditioning combo leaves its muscles due for a hard session (lib/conditioning.js)
      if (isConditioning(entry)) continue
      for (const [slug, weight] of Object.entries(entryWeights(entry))) {
        if (weight >= TRAINED_AT && !(muscles[slug] >= d)) muscles[slug] = d
      }
    }
  }
  return { muscles, exercises }
}

// Never trained sorts before any day; otherwise the earlier day is the staler one.
const staleKey = d => d || ''
const staler = (a, b) => (staleKey(a) < staleKey(b) ? -1 : staleKey(a) > staleKey(b) ? 1 : 0)

// A skill that takes years to learn (a handstand push-up, a muscle-up, a pistol squat): never
// offered ahead of an ordinary lift for the muscle, only once you have logged or starred it.
const SKILL = /\bhandstand\b|\bmuscle[- ]up\b|\bplanche\b|\bfront lever\b|\bback lever\b|\bhuman flag\b|\bpistol\b|\barcher\b|\bdragon flag\b|\bone arm (push|pull|chin)/
export const isSkill = ex => !!ex && SKILL.test(ex.n || '')
// An olympic lift (a power clean, a snatch pull, a jerk): power for the trained lifter, not the
// muscle a session is built for, and a technique of its own. It trains so many groups at once that
// it would lead every day over your squat; a session only takes one you have logged.
const OLYMPIC = /\b(clean|snatch|jerk)\b(?![- ]grip)/
export const isOlympic = ex => !!ex && OLYMPIC.test(ex.n || '')

/** The exercises a slot on `slug` may use, in the order they are offered. */
export function candidatesFor(S, slug, index = trainingIndex(S)) {
  // A stretch is filed under the muscle it lengthens; it is no strength slot's lift.
  const usable = ex => ex && !isCardio(ex) && ex.cat !== 'stretching' && suggestable(S, ex)
  // The slot an exercise fills is its main muscle's (coverage.js slotMuscleOf), not always the
  // catalogue's: a handstand push-up is a shoulder lift.
  const on = id => slotMuscleOf(EXIDX[id]) === slug
  const logged = Object.entries(index.exercises)
    .filter(([id]) => usable(EXIDX[id]) && on(id))
    .sort(([a, x], [b, y]) => staler(x.d, y.d) || y.n - x.n || (a < b ? -1 : 1))
    .map(([id]) => id)
  const starred = favIds(S).filter(id => usable(EXIDX[id]) && on(id) && !logged.includes(id) && !isOlympic(EXIDX[id]))
  // The staples are listed by hand under the slot they fill: a leg press is a quad staple,
  // whichever muscle the catalogue files it under.
  const fresh = id => usable(EXIDX[id]) && !logged.includes(id) && !starred.includes(id) && !isOlympic(EXIDX[id])
  const staples = (STAPLES[slug] || []).filter(fresh)
  // The rest of the list only once the staples run short: the session is built from the best
  // few, and a long tail of candidates would let an odd lift outscore them on coverage.
  const more = starred.length + staples.length < 2 ? (LISTED[slug] || []).filter(fresh) : []
  const plain = [...staples, ...more]
  return [...logged, ...starred, ...plain.filter(id => !isSkill(EXIDX[id])), ...plain.filter(id => isSkill(EXIDX[id]))]
}

/** How many exercises a `type` session has unless the setup says otherwise. */
export const genCount = type => (GEN_TYPES[type] || []).reduce((n, [, count]) => n + count, 0)

// The muscle groups the setup offers are the Add exercise groups (ADD_GROUPS). add-exercise.js
// imports this file too, so ADD_GROUPS is only read inside functions, never at load.
/** The group ids a `type` session covers by default: every group one of its slots trains. */
export const genGroupsOf = type => {
  const slugs = new Set((GEN_TYPES[type] || []).flatMap(([spec]) => spec.split('|')))
  return ADD_GROUPS.filter(g => g.m.some(m => slugs.has(m))).map(g => g.id)
}

/** What the setup sheet opens on for `type`, before anything is changed. */
export const genDefaults = type => ({
  count: genCount(type), groups: genGroupsOf(type), cardio: false, stretch: false,
  byKind: true, sets: 3, reps: 10, restSec: 0, warmupSets: 0, lastToFailure: false, minutes: 0,
})

/**
 * What a one-tap day is built to: `{ goal, level, equipment, minutes }`. A program from settings
 * (program.js isPlanProgram) gives its goal, level, equipment and session length, and only those:
 * the lifts are picked fresh each day. Without one, the weekly goal's kind (goals.js goalTypeOf).
 * The setup's own `minutes` and `equipment` come first; `minutes` 0 is no time limit, the day
 * sized by its number of exercises instead.
 */
export function genConstraints(S, setup = {}) {
  const p = profileOf(S)
  return {
    goal: p.goal, level: p.level,
    equipment: setup?.equipment || p.equipment,
    minutes: setup?.minutes > 0 ? setup.minutes : p.minutes,
  }
}

/** Whether `type` is a day of a program that sets its own session length (profile.js profileOf). */
export const programTimes = (S, type) => Array.isArray(S?.program?.days) && S.program.days.includes(type) && profileOf(S).minutes > 0

/**
 * The setup a `type` day is built from: the one kept from the Start sheet over the defaults. On a
 * day of a program with its own session length the kept length is left out, so the program's
 * holds: a 90 picked for a one-tap day before the program, or for one workout of it, made every
 * planned day 90 minutes when the program said 75.
 */
export function genSetupOf(S, type) {
  const setup = { ...genDefaults(type), ...(S?.genSetup?.[type] || {}) }
  return programTimes(S, type) ? { ...setup, minutes: 0 } : setup
}

// Sets and reps for muscle growth (the goal's own with `setup.goal`, genScheme), by the lift's slot in the session (engine.js): the day's first
// big lift leads at 4 × 6–8, the other big lifts take 3 × 8–12, the lifts for one muscle 3 × 10–15
// and calves, forearms and abs 2 × 12–20. Used unless the setup turns `byKind` off and sets its
// own for every lift.
export const GEN_SCHEME = Object.fromEntries(['lead', 'main', 'acc', 'small'].map(k => [k, slotScheme(k)]))
/**
 * What `setup` gives lift `id` in `slot` (engine.js slotOf, by its kind when not given):
 * `{ sets, lo, hi, rest }`, its slot's (GEN_SCHEME), or the setup's own sets and reps.
 */
export const genScheme = (id, setup, slot = slotOf(liftKind(id))) => (setup?.byKind === false
  ? { sets: setup.sets, lo: setup.reps, hi: setup.reps, rest: 0 }
  : setup?.goal ? slotScheme(GEN_SCHEME[slot] ? slot : 'main', setup.goal) : GEN_SCHEME[slot] || GEN_SCHEME.main)
/**
 * The sets lift `id` in `slot` takes from `setup` (genScheme), with the `extra` a program day gave
 * it past its slot's (generateWorkout), never past engine.js roomOf.
 */
export const genSets = (id, setup, slot, extra = 0) => {
  const n = genScheme(id, setup, slot).sets || 0
  return Math.max(1, Math.min(roomOf(n), n + (extra || 0)))
}
export const MAX_GEN_COUNT = 15

// Cardio you have logged comes back first, most recent first (a run is a habit, not a rotation);
// then the staples of each cardio area.
function cardioCandidates(S, index) {
  const usable = ex => ex && isCardio(ex) && suggestable(S, ex)
  const logged = Object.entries(index.exercises).filter(([id]) => usable(EXIDX[id]))
    .sort(([, x], [, y]) => staler(y.d, x.d)).map(([id]) => id)
  const staples = ACTIVITY_GROUPS[0].areas.flatMap(a => a.staples).filter(id => usable(EXIDX[id]) && !logged.includes(id))
  return [...logged, ...staples]
}
// Stretches for what the session trains first, then the rest; logged ones before the staples.
function stretchCandidates(S, index, slugs) {
  const usable = ex => ex && isStretch(ex) && suggestable(S, ex)
  const logged = Object.entries(index.exercises).filter(([id]) => usable(EXIDX[id]))
    .sort(([, x], [, y]) => staler(y.d, x.d)).map(([id]) => id)
  const staples = ACTIVITY_GROUPS[1].areas.flatMap(a => a.staples).filter(id => usable(EXIDX[id]) && !logged.includes(id))
  const hits = id => Object.entries(musclesOf(EXIDX[id])).some(([m, w]) => w >= TRAINED_AT && slugs.has(m))
  const all = [...logged, ...staples]
  return [...all.filter(hits), ...all.filter(id => !hits(id))]
}
export const GEN_STRETCHES = 2

/**
 * The lifts of the last `n` strength sessions before `now`, latest first, each by id: what a new
 * one goes easy on repeating.
 */
export function recentSessionIds(S, now = Date.now(), n = 3) {
  const today = isoOf(new Date(now))
  const at = w => w.start || 0
  return strengthWorkouts(S?.workouts || []).filter(w => typeof w?.d === 'string' && w.d <= today && at(w) < now
    && Array.isArray(w.entries) && w.entries.length)
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : at(b) - at(a)))
    .slice(0, n).map(w => w.entries.map(e => e?.id).filter(id => id != null))
}
/** The lifts of the last strength session before `now`, by id. */
export const lastSessionIds = (S, now = Date.now()) => recentSessionIds(S, now, 1)[0] || []

const DAY_MS = 864e5
const dayNo = iso => Math.round(new Date(iso + 'T12:00:00').getTime() / DAY_MS)
// The lifts of a pattern you know best: two blocks of history before the block began.
const LEAD_HISTORY = 2 * BLOCK_DAYS

/**
 * The lift a `type` session leads with on `now`, from the candidates for the ticked `groups`:
 * the movement it is the day's turn for (engine.js leadPattern), done with the lift of that
 * movement you logged most in the two blocks before this one began, so it stays the same lift
 * for the whole block and has time to climb. A running program counts its days and blocks from
 * its start; without one, the week is the goal's days. Then the lift you logged most before
 * the block, then the one you have logged most in it so far, then the first candidate. A
 * movement for a muscle trained yesterday or today, or one you have no lift for, passes the
 * lead to the next day's. `{ id, pattern }`, or null when no candidate fits.
 */
export function leadFor(S, type, groups, now = Date.now(), index = trainingIndex(S), light = true) {
  const today = isoOf(new Date(now))
  const p = S?.program
  const inProgram = !!p?.startedAt && Array.isArray(p.days) && p.days.includes(type) && p.startedAt <= today
  const n = inProgram ? p.days.filter(t => t === type).length : Math.max(1, S?.goals?.days || 3)
  const done = strengthWorkouts(S?.workouts || []).filter(w => w?.genType === type && typeof w.d === 'string' && w.d < today
    && (!inProgram || w.d >= p.startedAt) && Array.isArray(w.entries) && w.entries.length).length
  const since = dayNo(today) - (inProgram ? dayNo(p.startedAt) : 0)
  const block = Math.floor(since / BLOCK_DAYS)
  const start = dayNo(today) - (since % BLOCK_DAYS)
  const counts = {}, before = {}, inBlock = {}
  for (const w of strengthWorkouts(S?.workouts || [])) {
    if (typeof w?.d !== 'string' || w.d >= today) continue
    for (const e of w.entries || []) {
      if (!workSets(e)) continue
      if (dayNo(w.d) >= start) { inBlock[e.id] = (inBlock[e.id] || 0) + 1; continue }
      before[e.id] = (before[e.id] || 0) + 1
      if (dayNo(w.d) >= start - LEAD_HISTORY) counts[e.id] = (counts[e.id] || 0) + 1
    }
  }
  const slugs = ADD_GROUPS.filter(g => groups.includes(g.id)).flatMap(g => g.m)
  const can = [...new Set(slugs.flatMap(slug => candidatesFor(S, slug, index)))].filter(id => liftKind(id) === 'compound' && canLead(id))
  // Not a dumbbell lift your heaviest bell is too light for (outgrown.js), the day's heaviest lift
  // least of all. `light` false builds the day without that rule (leftOut).
  const gone = new Set(light ? outgrownIds(S, can, { now }) : [])
  const ids = can.filter(id => !gone.has(id))
  for (let k = 0; k < n; k++) {
    const pattern = leadPattern(type, done + k, n, block)
    // Not on a muscle trained yesterday or today: a bench press the day after one waits its turn.
    const fit = ids.filter(id => patternOf(id) === pattern && !(dayNo(today) - dayNo(index.muscles[slotMuscleOf(EXIDX[id])] || '1970-01-01') <= 1))
    if (!fit.length) continue
    // Taking turns (profile.js rotationOf 'session'): the lift of the movement done longest ago
    // leads, one never done before any; else the one you know best, kept for the block. A chest
    // press takes the chest's half whose turn it is first (planner.js familyOf), upper or mid and
    // lower, so an incline follows a flat bench.
    const when = id => index.exercises[id]?.d || ''
    const halves = pattern === 'push-horizontal' ? familyDays(lastDone(index), 'chest') : {}
    const half = id => halves[familyOf('chest', { id })] || ''
    const best = fit.map((id, rank) => ({ id, rank })).sort(rotationOf(S) === 'session'
      ? (a, b) => (half(a.id) < half(b.id) ? -1 : half(a.id) > half(b.id) ? 1 : when(a.id) < when(b.id) ? -1 : when(a.id) > when(b.id) ? 1 : a.rank - b.rank)
      : (a, b) => (counts[b.id] || 0) - (counts[a.id] || 0)
        || (before[b.id] || 0) - (before[a.id] || 0) || (inBlock[b.id] || 0) - (inBlock[a.id] || 0) || a.rank - b.rank)[0]
    return { id: best.id, pattern }
  }
  return null
}

// Catalogue movement -> the planner's (planner.js PATTERN_GROUPS), for the day's lead.
const PATS = { squat: 'squat', lunge: 'squat', hinge: 'hinge', 'push-horizontal': 'hpress', 'push-vertical': 'vpress', 'pull-horizontal': 'hpull', 'pull-vertical': 'vpull' }

/**
 * The lifts a one-tap day is built from: your list (curate.js listOf), its strength lifts you
 * could be offered; an olympic lift or a skill only once you have starred it. `groups`: only those
 * muscle groups' (add-exercise.js ADD_GROUPS).
 */
export function planPool(S, groups) {
  const starred = new Set(favIds(S))
  return listOf(S, undefined, groups).flatMap(g => g.list).filter(ex => !isCardio(ex) && ex.cat !== 'stretching' && suggestable(S, ex)
    && (starred.has(ex.id) || !(isOlympic(ex) || isSkill(ex)))).map(ex => ex.id)
}

const MONTH_WEEKS = 3       // the weeks before this one monthShort reads
const MONTH_CATCH_UP = 0.5  // a group short its whole goal all of them takes half again its share

/**
 * Group id -> how far short of its weekly goal (goals.js) each of `groups` came, 0 to 1, on
 * average over the MONTH_WEEKS weeks before the one `now` is in: calendar weeks with a program,
 * the seven days before each other without (goals.js goalWindow). A week with no strength
 * workout in it (a holiday, before you started) says nothing and is left out.
 */
export function monthShort(S, groups, now = Date.now()) {
  const calendar = goalWindow(S, now).calendar
  const first = calendar ? startOfWeek(isoOf(new Date(now)), weekStartOf(S)).getTime() : now
  const sums = {}
  let weeks = 0
  for (let i = 1; i <= MONTH_WEEKS; i++) {
    // The last day of the week i back: the day before the next one starts.
    const end = calendar ? first - (7 * (i - 1) + 1) * 864e5 : now - 7 * i * 864e5
    if (!strengthWorkouts(windowWorkouts(S, end)).length) continue
    weeks++
    const done = weeklyDone(S, end)
    for (const g of groups) {
      const goal = weeklyTargetOf(S, g)
      if (goal > 0) sums[g] = (sums[g] || 0) + Math.max(0, 1 - (done[g] || 0) / goal)
    }
  }
  return Object.fromEntries(groups.map(g => [g, weeks ? (sums[g] || 0) / weeks : 0]))
}

// The shoulders' and the back's families of your past workouts, oldest first (planner.js
// familyLog), for their turns to come round as often as their parts' shares ask.
function familyLogs(S, now) {
  const today = isoOf(new Date(now))
  const sessions = strengthWorkouts(S?.workouts || []).filter(w => typeof w?.d === 'string' && w.d < today)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0)).map(w => (w.entries || []).filter(workSets).map(e => e.id))
  return { shoulders: familyLog(sessions, 'shoulders'), back: familyLog(sessions, 'back') }
}
/** Lift id -> the ISO day it was last done: what the lifts of a slot take turns by (planner.js variant). */
export const lastDone = index => Object.fromEntries(Object.entries(index.exercises).map(([id, e]) => [id, e.d]))

const KNOWN_DAYS = 56 // a lift logged in the last eight weeks is one you know

/**
 * The lifts you have logged in the last KNOWN_DAYS days, most often first: the planner takes them
 * before ones you have never done (planner.js variant), so their weights and reps can move on from
 * last time. A new one comes in where none of them fits the slot, or on Shuffle.
 */
export function knownLifts(S, now = Date.now(), index = trainingIndex(S)) {
  const from = isoOf(new Date(now - KNOWN_DAYS * 864e5))
  return Object.entries(index.exercises).filter(([, e]) => e.d >= from).sort((a, b) => b[1].n - a[1].n).map(([id]) => id)
}

/**
 * Group id -> the sets a `type` day is to give, and its parts' (planner.js partsFor) the same way:
 * what each ticked group still lacks this week (goals.js), shared by the days left to train it.
 * A program day's `share` (program.js dayShare) is its groups' already; without a program the days
 * left are the week's days (goals.js daysOf) less the sessions done, as many of them as a cycle of
 * these days would give the group: every one for a full body, a third for push, pull or legs.
 * A group short over the weeks before (monthShort) takes up to half again, never past its lack.
 */
function dayGoals(S, type, ticked, share, now, adopted = []) {
  const done = weeklyDone(S, now), week = windowWorkouts(S, now)
  const lack = g => Math.max(0, weeklyTargetOf(S, g) - (done[g] || 0))
  const cycle = S?.program?.days?.includes(type) ? S.program.days : type === 'full' ? ['full'] : ['push', 'pull', 'legs']
  const left = Math.max(1, daysOf(S) - strengthWorkouts(week).length)
  const daysFor = g => Math.max(1, Math.round(left * cycle.filter(t => DAY_TYPES[t].groups.includes(g)).length / cycle.length))
  // A group the weeks before came up short on takes more of what this one still lacks (monthShort).
  const short = monthShort(S, ticked, now)
  const more = (g, n) => Math.min(lack(g), n * (1 + MONTH_CATCH_UP * (short[g] || 0)))
  // A group taken in from a missed day gets its floor's worth as given, never more.
  const goals = Object.fromEntries(ticked.map(g => [g, adopted.includes(g) ? share[g] : more(g, share ? share[g] || 0 : lack(g) / daysFor(g))]))
  // A part gets the share of what it lacks its group's day gets of the group's.
  const split = partSplitOf(week)
  const parts = partsFor(goalTypeOf(S), S?.goals?.byGroup, volumeOf(S), S?.goals?.focus)
    .filter(p => ticked.includes(p.g) || DAY_TYPES[type].parts?.includes(p.name))
    .map(p => {
      const of = lack(p.g) ? (goals[p.g] ?? lack(p.g) / daysFor(p.g)) / lack(p.g) : 0
      return { ...p, goal: Math.max(0, p.goal - partSets(split[p.g]?.[p.name], p.g, p.name)) * of }
    })
  return { goals, parts }
}

// The sessions back dailyGroups looks for the ones a group went without.
const DAILY_LOOKBACK = 3

/**
 * The groups of `ticked` a full-body day gives a lift aimed at each (planner.js DAILY_GROUPS and
 * fill), in the order it fits them: those whose goal this week (goals.js weeklyTargetOf) isn't
 * reached yet, counted as Stats counts it: the sets, and the share of them from lifts aimed at
 * the group (planner.js DIRECT_MIN), which the presses don't give the triceps. A group the last
 * sessions went without a lift aimed at comes first, the most sessions running first: a day too
 * short for all of them left it out, so the next one starts with it. Then by PRIORITY.
 */
export function dailyGroups(S, ticked, now = Date.now()) {
  const done = weeklyDone(S, now), direct = {}
  for (const w of strengthWorkouts(windowWorkouts(S, now))) {
    for (const e of w?.entries || []) for (const g of planLift(e?.id)?.p || []) direct[g] = (direct[g] || 0) + workSets(e)
  }
  const recent = recentSessionIds(S, now, DAILY_LOOKBACK)
  const missed = g => {
    const at = recent.findIndex(ids => ids.some(id => planLift(id)?.p.includes(g)))
    return at < 0 ? recent.length : at
  }
  const owed = g => {
    const goal = weeklyTargetOf(S, g)
    return goal > 0 && ((done[g] || 0) < goal || (direct[g] || 0) < Math.ceil(DIRECT_MIN[g] * goal))
  }
  return DAILY_GROUPS.filter(g => ticked.includes(g) && owed(g))
    .map(g => ({ g, missed: missed(g) }))
    .sort((a, b) => b.missed - a.missed || PRIORITY[a.g] - PRIORITY[b.g])
    .map(x => x.g)
}

// How far a timed day's goals are raised to fill its minutes, and how close to them is full.
const FILL_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4]
const FILL_SLACK = 5

/**
 * `dayGoals`' goals and parts `k` times over. A group the week has already had its fill of
 * still gets a share once the day is raised, so a day late in the week can fill its time too.
 */
function scaleGoals({ goals, parts }, ticked, k, fixed = []) {
  const floor = (k - 1) * 2
  return {
    // Not a group with no goal of its own (goals.js focusOf) or one taken in from a missed day.
    goals: Object.fromEntries(ticked.map(g => [g, fixed.includes(g) ? goals[g] || 0 : Math.max((goals[g] || 0) * k, floor)])),
    parts: parts.map(p => ({ ...p, goal: p.goal * k })),
  }
}

/**
 * The day `build(k)` (goals k times over) that comes closest to `minutes` without going over:
 * a session length is the time you have, so a longer one gets more work, not only a higher cap.
 */
function fillMinutes(build, minutes) {
  let best = build(1)
  for (const k of FILL_STEPS.slice(1)) {
    if (best.minutes >= minutes - FILL_SLACK) break
    const d = build(k)
    if (d.minutes > minutes) break
    if (d.minutes <= best.minutes) continue
    best = d
  }
  return best
}

/**
 * The exercises of a `type` session: [{ id, muscle, last, at, slot }], built the way a program's
 * day is (planner.js planDay) from your list (planPool): the day's share of what the week still
 * lacks (dayGoals), led by the lift leadFor picks, the lifts of the last session kept off it unless
 * nothing else will do and those of the two before used last. `muscle` is the exercise's primary
 * muscle and `last` the ISO day it was last trained, null when never; `at` the order it runs in.
 * `count` and `groups` are the setup's (genDefaults), `count: null` the day's own size; `cardio`
 * adds a run and `stretch` two stretches after the lifts, as { id, kind: 'cardio' | 'stretch' }.
 * `now` dates the week. A program day passes its `share` (program.js dayShare). With the setup's
 * `byKind`, a lift the planner gives more sets than its slot's (genScheme) has the rest as `extra`;
 * on a timed day one it gives fewer has them as a negative `extra`. `light` false keeps the
 * dumbbell lifts your heaviest bell is too light for (outgrown.js), for leftOut to compare with.
 */
export function generateWorkout(S, type, { shift = 0, count, groups, cardio = false, stretch = false, now = Date.now(), share = null, byKind, sets, minutes, equipment, warmupSets = 0, light = true } = {}) {
  if (!GEN_TYPES[type]) return []
  const c = genConstraints(S, { minutes, equipment })
  const index = trainingIndex(S)
  const picked = (groups || genGroupsOf(type)).filter(id => ADD_GROUPS.some(g => g.id === id))
  // Groups a program day takes in from days missed (program.js adoptedShare): in its share, not its own.
  const adopted = Object.keys(share || {}).filter(g => share[g] > 0 && !picked.includes(g) && !genGroupsOf(type).includes(g) && ADD_GROUPS.some(x => x.id === g))
  const ticked = [...picked, ...adopted]
  const pool = planPool(S)
  const lead = leadFor(S, type, ticked, now, index, light)
  const turns = rotationOf(S) === 'session'
  const [near = [], ...earlier] = recentSessionIds(S, now)
  const base = dayGoals(S, type, ticked, share, now, adopted)
  const fixed = [...adopted, ...ticked.filter(g => weeklyTargetOf(S, g) <= 0 && focusOf(S, g) === 'none')]
  // A full-body day trains each big group, the arms, the shoulders and the abs with a lift of
  // their own until the week has their goal (dailyGroups).
  const daily = type === 'full' ? dailyGroups(S, ticked, now) : []
  const gone = [...skipIds(S), ...(light ? outgrownIds(S, null, { now, goal: c.goal }) : [])]
  const build = k => planDay({
    type, groups: ticked, pool, near, used: earlier.flat(), exclude: gone, daily,
    ...(k === 1 ? base : { ...scaleGoals(base, ticked, k, fixed), moreAcc: Math.ceil((k - 1) * 2), need: base }),
    pattern: PATS[lead?.pattern || leadPattern(type, 0, 1)], lead: lead && pool.includes(lead.id) ? lead.id : null,
    // A session length sizes the day by its time, at your own pace a set (pace.js), not by a count.
    count: count === null || c.minutes ? null : Math.max(0, Math.min(MAX_GEN_COUNT, count ?? genCount(type))),
    minutes: c.minutes || undefined, pace: setPaceOf(S?.workouts), rests: restRangeOf(S), warmups: warmupSets, equipment: c.equipment, known: knownLifts(S, now, index), last: turns ? lastDone(index) : null,
    log: turns ? familyLogs(S, now) : null,
    goal: c.goal, level: c.level, seed: dayNo(isoOf(new Date(now))) * 7 + shift, shift,
  })
  const day = c.minutes ? fillMinutes(build, c.minutes) : build(1)
  const items = count === null || c.minutes ? day.items.slice(0, MAX_GEN_COUNT) : day.items
  // The day's lead leads the session; without one, its first big lift (engine.js sessionSlots).
  const kinds = sessionSlots(items.map(i => liftKind(i.ex.id)))
  const led = items.some(i => i.slot === 'lead')
  const picks = items.map((it, at) => {
    const id = it.ex.id, slug = slotMuscleOf(EXIDX[id])
    const slot = !led ? kinds[at] : it.slot === 'lead' ? 'lead' : it.slot === 'accessory' ? slotOf(liftKind(id)) : 'main'
    // A timed day keeps the sets it was fitted with (fewer than the slot's too), or it runs over.
    const extra = byKind === false ? 0 : it.sets - genScheme(id, { byKind, sets, goal: c.goal }, slot).sets
    return { id, muscle: slug, last: index.muscles[slug] || null, at, slot, ...(extra > 0 || (extra < 0 && c.minutes) ? { extra } : {}) }
  })
  turnAbs(S, picks, { now, shift, pool, avoid: [near, ...earlier].flat(), has: EQUIPMENT[c.equipment]?.has, index })
  const pickFrom = (list, k, kind) => {
    for (let i = 0; i < Math.min(k, list.length); i++) picks.push({ id: list[(shift + i) % list.length], muscle: null, last: null, kind })
  }
  if (cardio) pickFrom(cardioCandidates(S, index), 1, 'cardio')
  if (stretch) pickFrom(stretchCandidates(S, index, new Set(picks.map(p => p.muscle))), GEN_STRETCHES, 'stretch')
  return picks
}

/**
 * The dumbbell lifts day `type` would have had but for your heaviest bell (outgrown.js): what the
 * same day built without that rule picks and `picks` (generateWorkout's, with the same `opts`)
 * lacks, as `[{ id, why }]`, `why` outgrown()'s account. So the Start sheet can say what gave up
 * its place and to which lift's numbers. [] without a dumbbell inventory.
 */
export function leftOut(S, type, opts = {}, picks = generateWorkout(S, type, opts)) {
  const ev = evidenceOf(S, { now: opts.now ?? Date.now(), goal: genConstraints(S, opts).goal })
  if (!ev) return []
  const has = new Set(picks.map(p => p.id))
  return generateWorkout(S, type, { ...opts, light: false }).filter(p => !has.has(p.id))
    .map(p => ({ id: p.id, why: outgrown(S, p.id, ev) })).filter(x => x.why)
}

/**
 * The day's abs work, by its turn (abs-combo.js absTurn): a combo of body-weight exercises
 * in place of the abs lift the planner picked, ABS_DAY_COMBO of them for one set each, or a lift
 * with weight on it in place of a body-weight one. The same for the same day and `shift`, so the
 * calendar and the Start sheet agree. Gear for neither, or too few exercises, leaves the
 * pick as it was. Mutates `picks` (generateWorkout's).
 */
function turnAbs(S, picks, { now, shift, pool, avoid, has, index }) {
  const at = picks.findIndex(p => p.muscle === 'abs')
  if (at < 0) return
  const p = picks[at]
  if (absTurn(S, now) === 'combo') {
    const ids = absDayCombo(S, { pool, has, avoid, seed: dayNo(isoOf(new Date(now))), shift, now, index })
    if (ids.length < ABS_DAY_COMBO) return
    const combo = { sg: ABS_DAY_SG + shift, rounds: ABS_DAY_ROUNDS, name: ABS_DAY_NAME, rest: ABS_DAY_REST, kind: 'strength' }
    picks.splice(at, 1, ...ids.map(id => ({ id, muscle: 'abs', last: p.last, slot: p.slot, combo })))
    picks.forEach((q, i) => { q.at = i })
    return
  }
  if (EXIDX[p.id]?.eq !== 'body weight') return
  const id = weightedAbs(S, pool, { has, avoid: [...avoid, ...picks.map(q => q.id)], shift, index })
  if (id) picks[at] = { ...p, id }
}

/** The slots `picks` (generateWorkout) fill: an abs combo's exercises fill one between them. */
export const genSlotCount = picks => new Set(picks.map((p, i) => p.combo?.sg || i)).size

/** The work sets pick `p` (generateWorkout) takes from `setup`: an abs combo's member, its rounds. */
export const pickSets = (p, setup) => (p.combo ? p.combo.rounds : genSets(p.id, setup, p.slot, p.extra))

/**
 * The target of one lift in a session built from `setup` (genDefaults): its sets and reps (genScheme),
 * rest and warm-ups on the exercise's own kind of set (a plank keeps its seconds). The weight is
 * last time's; an exercise's own numbers are set from its name in the workout once it starts.
 */
export function genConfig(S, id, setup, slot, extra = 0) {
  const goal = setup.goal || genConstraints(S, setup).goal
  setup = { ...setup, goal }
  const base = freestyleConfig(S, { id, ...defaultConfig(id) })
  const def = defaultConfig(id, modeOf({ ...base, id }))
  const keep = {}
  for (const k of ['bodyweight', 'side', 'sec']) if (base[k] !== undefined) keep[k] = base[k]
  const want = genScheme(id, setup, slot)
  const cfg = { ...def, ...keep, sets: Math.max(1, Math.round(genSets(id, setup, slot, extra)) || def.sets) }
  // The scheme's reps are each arm's or leg's; a per-side count is the total across both. A range
  // is climbed by double progression: the top is the target, the bottom where it opens.
  if (cfg.mode === 'reps') {
    const per = isPerSide(cfg) ? 2 : 1
    cfg.reps = Math.max(1, Math.round(want.hi) * per || def.reps)
    if (want.lo < want.hi) Object.assign(cfg, { repsMin: Math.round(want.lo) * per, prog: 'double' })
  }
  // A rest timer you set yourself (S.restAll) is the accessories' rest, and the heavier lifts rest
  // as much longer than it as the goal's own rests say (engine.js ownRest).
  // The one-tap setup's rest is the same kind of timer: a lead lift rests longer than it.
  if (setup.restSec > 0) cfg.restSec = want.rest > 0 ? ownRest(want.rest, setup.restSec, goal) : Math.round(setup.restSec)
  // A rest range (S.restRange) comes before both: the goal's rests, each inside it (engine.js rangedRest).
  else if (want.rest > 0) {
    const range = restRangeOf(S)
    cfg.restSec = range ? rangedRest(want.rest, range, goal) : S?.restAll && S.restSec > 0 ? ownRest(want.rest, S.restSec, goal) : want.rest
  }
  if (setup.warmupSets > 0) cfg.warmupSets = Math.round(setup.warmupSets)
  if (setup.lastToFailure) cfg.lastToFailure = true
  return cfg
}

/**
 * The config of an exercise added to a running session, with the session's rest: a one-tap
 * workout's setup chose a rest for every lift in it (genConfig), and one added later keeps to
 * it instead of falling back to the app's default. Any other session leaves `cfg` as it is.
 */
export function withSessionRest(cfg, active) {
  const rest = Math.round(Number(active?.restSec ?? active?.gen?.setup?.restSec)) || 0
  // The rest timer turned off from inside the session: none of its own either.
  if (cfg && active?.restSec === 0 && cfg.restSec) { const { restSec, ...rest0 } = cfg; return rest0 }
  return cfg && rest > 0 ? { ...cfg, restSec: rest } : cfg
}

/**
 * The rest timer changed from inside a running session (Workout settings): every exercise in it
 * rests `sec` from now on, a program's or routine's own rest included, and one added later too
 * (withSessionRest). 0 is no rest. Their warm-ups keep their own. Mutates `active`.
 */
export function setSessionRest(active, sec) {
  if (!active) return
  const rest = Math.max(0, Math.round(Number(sec)) || 0)
  active.restSec = rest
  for (const e of active.entries || []) {
    if (!e?.target) continue
    if (rest > 0) e.target.restSec = rest
    else delete e.target.restSec
  }
}

/**
 * The config of a lift added to a one-tap workout, or swapped into one: built from the workout's
 * setup the way the lifts it picked were (genConfig), so it takes the same sets and reps, rest,
 * warm-ups and last set to failure. Null in any other session, and for cardio and stretches,
 * which a one-tap workout builds the freestyle way too (generatedEntries). `lead`: it takes the
 * place of the day's lead, so a big lift there is set up as one (engine.js slotOf); `extra`: the
 * sets past its slot's the lift it replaces had for its group's share, which it takes too.
 */
export function sessionConfig(S, id, active, lead = false, extra = 0) {
  const setup = active?.gen?.setup
  if (!setup || id == null) return null
  const ex = EXIDX[id]
  if (ex ? (isCardio(ex) || isStretch(ex)) : modeOf({ id, ...defaultConfig(id) }) === 'cardio') return null
  return genConfig(S, id, setup, slotOf(liftKind(id), lead), extra)
}

/**
 * Session entries for `picks`, built the way a freestyle exercise added mid-workout is
 * (Workout.jsx): last time's target and loads, in the exercise's dumbbell meaning today.
 * With a `setup` the lifts take its target instead (genConfig) and open at it, the weight
 * falling back to last time's when none was typed. Cardio and stretches are always built
 * the freestyle way: the stopwatch measures them.
 * `gen` says why it was picked; the finish path keeps only what was logged, so it never
 * reaches the saved workout.
 */
export function generatedEntries(S, picks, setup = null) {
  return picks.map(pick => {
    const entry = generatedEntry(S, pick, setup)
    // An abs combo's members: one card, a round each of them at a time (lib/combo.js).
    return pick.combo ? asComboMember(entry, pick.combo, { onTarget: true }) : entry
  })
}
function generatedEntry(S, { id, muscle, last, kind, slot, extra }, setup) {
  const planned = setup && !kind
  const gen = kind ? { k: kind } : { m: muscle, d: last, ...(slot ? { slot } : {}), ...(planned && extra > 0 ? { more: extra } : {}) }
  // A lift of the setup moves on from its own last sessions the way a routine's does
  // (session-start.js buildPlannedEntry): more reps in the range, then more weight at its bottom.
  if (planned) return { id, ...buildPlannedEntry(S, { ...genConfig(S, id, setup, slot, extra), id }, null, { start: true }), gen }
  // A lift never logged opens at a weight read off a similar one (lib/infer-weight.js), or a light
  // one when nothing like it is logged.
  const { cfg } = withInferredWeight(S, freestyleConfig(S, { id, ...defaultConfig(id) }), { start: true })
  const full = { ...cfg, id }
  const step = modeOf(full) === 'reps' ? (ownedWeightsFor(S, full) || weightIncrement(full, S.unit)) : defaultIncrement(id, S.unit)
  const sets = applyIntensifierPlan(buildSets(historyAs(S, id, dbLoadFor(S, full)), full, { step, preferLast: true }), full, dropGrid(S, full))
  return { id, target: withMeaning(S, cfg, id), plan: null, sets, gen }
}
