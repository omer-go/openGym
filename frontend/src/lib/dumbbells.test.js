// What a dumbbell weight means (issue #474): as entered by default, counted once exactly as every
// set before the setting was; per bell (both bells counted, one-arm work once) or both together
// when an exercise says so; stamped on the session it was logged in; compared like with like.
import { describe, expect, it } from 'vitest'
import {
  dbLoadOf, dbLoadFor, withDbLoad, isBellEx, isOneArm, bellsIn, entryDbLoad, volumeFactor,
  meaningFactor, entryAs, historyAs, currentDbLoad, withMeaning,
 withDbBells, bellsFor, unlabeledSessions, stampPastMeaning, withDbSide, withSideDefault
} from './dumbbells.js'
import { workoutVolume, setLabel, bestWeightFor, freestyleConfig } from './history.js'
import { best1RM, is1RMRecord, e1rmSeries } from './onerm.js'
import { exerciseHistory, bestSetFor } from './exercise-history.js'
import { buildPlannedEntry } from './session-start.js'
import { mergeStates, stampChange } from './sync-merge.js'
import { buildPlanBundle, parsePlan } from './plan-share.js'
import { EXIDX } from './exercises.js'

const BENCH = '0289'     // dumbbell bench press: two bells
const ROW = '0292'       // dumbbell one arm bent-over row: one bell
const CURL = '0294'      // dumbbell biceps curl
const KB = '0517'        // a kettlebell exercise
const SQUAT = '0043'     // barbell

const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const entry = (id, sets, target = {}) => ({ id, sets, target: { sets: sets.length, reps: 8, mode: 'reps', ...target } })
const workout = (d, entries, extra = {}) => ({ id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(), entries, ...extra })
const state = (workouts = [], extra = {}) => ({ unit: 'kg', workouts, routines: [], exWeights: {}, ...extra })

describe('the exercises this file assumes', () => {
  it('are what the tests below need', () => {
    expect(EXIDX[BENCH].eq).toBe('dumbbell')
    expect(EXIDX[ROW].eq).toBe('dumbbell')
    expect(EXIDX[ROW].n).toMatch(/one arm/)
    expect(EXIDX[CURL].eq).toBe('dumbbell')
    expect(EXIDX[KB].eq).toBe('kettlebell')
    expect(EXIDX[SQUAT].eq).toBe('barbell')
  })
})

describe('the setting', () => {
  it('is offered for dumbbells and kettlebells only', () => {
    expect(isBellEx(BENCH)).toBe(true)
    expect(isBellEx(KB)).toBe(true)
    expect(isBellEx(SQUAT)).toBe(false)
  })

  it('reads as entered unless a routine slot or the exercise says otherwise', () => {
    expect(dbLoadFor(state(), BENCH)).toBe('as')
    const S = state([], { dbLoad: withDbLoad({}, BENCH, 'each', 5) })
    expect(S.dbLoad[BENCH]).toEqual({ mode: 'each', _ts: 5 })
    expect(dbLoadFor(S, BENCH)).toBe('each')
    // The routine's own choice wins over the exercise's default, an explicit "as entered" too.
    expect(dbLoadFor(S, { id: BENCH, dbLoad: 'total' })).toBe('total')
    expect(dbLoadFor(S, { id: BENCH, dbLoad: 'as' })).toBe('as')
    // Junk reads as nothing.
    expect(dbLoadOf('both')).toBe(null)
    expect(dbLoadFor({ dbLoad: { [BENCH]: { mode: 'x' } } }, BENCH)).toBe('as')
  })

  it('goes back to as entered as a stamped as, so it wins a sync and over the last logged', () => {
    const map = withDbLoad(withDbLoad({}, BENCH, 'each', 1), BENCH, 'as', 2)
    expect(map[BENCH]).toEqual({ mode: 'as', _ts: 2 })
    expect(dbLoadFor({ dbLoad: map }, BENCH)).toBe('as')
  })

  it('knows one-arm work holds one bell', () => {
    expect(isOneArm({ id: ROW })).toBe(true)
    expect(isOneArm({ id: BENCH })).toBe(false)
    expect(isOneArm({ id: CURL, side: true })).toBe(true)
    expect(bellsIn({ id: BENCH })).toBe(2)
    expect(bellsIn({ id: ROW })).toBe(1)
  })
})

describe('volume', () => {
  it('counts every set saved before the setting existed exactly as before', () => {
    const w = workout('2026-10-01', [entry(BENCH, [set(20, 10), set(20, 8)])])
    expect(entryDbLoad(w.entries[0])).toBe('as')
    expect(workoutVolume(w)).toBe(360)
  })

  it('counts both bells for a per-bell entry, once for both-together', () => {
    const each = workout('2026-10-01', [entry(BENCH, [set(20, 10)], { dbLoad: 'each' })])
    const total = workout('2026-10-01', [entry(BENCH, [set(40, 10)], { dbLoad: 'total' })])
    expect(volumeFactor(each.entries[0])).toBe(2)
    expect(workoutVolume(each)).toBe(400)
    expect(workoutVolume(total)).toBe(400)
  })

  it('counts a one-arm exercise once, per bell or not', () => {
    const row = workout('2026-10-01', [entry(ROW, [set(30, 10)], { dbLoad: 'each' })])
    expect(workoutVolume(row)).toBe(300)
  })

  it('doubles the drops of a per-bell drop-set too, and leaves warm-ups out', () => {
    const w = workout('2026-10-01', [entry(BENCH, [
      set(10, 10, { phase: 'warmup', warmup: true }),
      set(20, 8, { type: 'dropset', drops: [{ w: 16, r: 5 }] }),
    ], { dbLoad: 'each' })])
    expect(workoutVolume(w)).toBe((20 * 8 + 16 * 5) * 2)
  })

  it('reaches the exercise history sheet', () => {
    const S = state([workout('2026-10-01', [entry(BENCH, [set(20, 10)], { dbLoad: 'each' })])])
    expect(exerciseHistory(S, BENCH).sessions[0].volume).toBe(400)
  })
})

describe('the set label', () => {
  it('says what the number means when the exercise said', () => {
    expect(setLabel(BENCH, set(20, 8), { id: BENCH, mode: 'reps', dbLoad: 'each' })).toBe('20 each × 8')
    expect(setLabel(BENCH, set(40, 8), { id: BENCH, mode: 'reps', dbLoad: 'total' })).toBe('40 total × 8')
  })

  it('reads as always as entered, and for one-arm work', () => {
    expect(setLabel(BENCH, set(20, 8), { id: BENCH, mode: 'reps' })).toBe('20×8')
    expect(setLabel(ROW, set(30, 8), { id: ROW, mode: 'reps', dbLoad: 'each' })).toBe('30×8')
  })
})

describe('like with like', () => {
  it('converts only between the two explicit meanings', () => {
    expect(meaningFactor('total', 'each', { id: BENCH })).toBe(0.5)
    expect(meaningFactor('each', 'total', { id: BENCH })).toBe(2)
    expect(meaningFactor('as', 'each', { id: BENCH })).toBe(1)
    expect(meaningFactor('each', 'as', { id: BENCH })).toBe(1)
    expect(meaningFactor('total', 'each', { id: ROW })).toBe(1)
  })

  it('reads an entry in another meaning as a copy, weights, sides and drops included', () => {
    const e = entry(BENCH, [set(40, 8, { type: 'dropset', drops: [{ w: 30, r: 4 }] })], { dbLoad: 'total' })
    e.topW = 40
    const as = entryAs(e, 'each')
    expect(as).not.toBe(e)
    expect(as.sets[0].w).toBe(20)
    expect(as.sets[0].drops[0].w).toBe(15)
    expect(as.topW).toBe(20)
    expect(as.target.dbLoad).toBe('each')
    // The stored entry is untouched.
    expect(e.sets[0].w).toBe(40)
    expect(entryAs(e, 'total')).toBe(e)
  })

  it('leaves the state alone when nothing converts', () => {
    const S = state([workout('2026-10-01', [entry(BENCH, [set(20, 8)])])])
    expect(historyAs(S, BENCH, 'each')).toBe(S)
    expect(historyAs(S, BENCH, 'as')).toBe(S)
  })

  it('judges records in the session\'s meaning', () => {
    // 40 kg total last week is 20 a hand. 22 each beats it; read raw, it would look 18 kg short.
    const S = state([workout('2026-10-01', [entry(BENCH, [set(40, 8)], { dbLoad: 'total' })])])
    expect(bestWeightFor(S, BENCH)).toBe(40)
    expect(bestWeightFor(S, BENCH, 'each')).toBe(20)
    const today = entry(BENCH, [set(22, 8)], { dbLoad: 'each' })
    expect(is1RMRecord(S, BENCH, today)).not.toBe(null)
    expect(best1RM(S, BENCH, 'epley', 'each').w).toBe(20)
  })

  it('draws one curve across a switch, in the exercise\'s current meaning', () => {
    const S = state([
      workout('2026-10-01', [entry(BENCH, [set(40, 1)], { dbLoad: 'total' })]),
      workout('2026-10-08', [entry(BENCH, [set(22, 1)], { dbLoad: 'each' })]),
    ])
    expect(currentDbLoad(S, BENCH)).toBe('each')
    expect(e1rmSeries(S, BENCH).map(p => p.y)).toEqual([20, 22])
    expect(exerciseHistory(S, BENCH).best).toBe(22)
    expect(bestSetFor(S, BENCH, 'reps', 'each').set.w).toBe(22)
  })

  it('never converts sets logged as entered', () => {
    const S = state([
      workout('2026-10-01', [entry(BENCH, [set(40, 1)])]),
      workout('2026-10-08', [entry(BENCH, [set(22, 1)], { dbLoad: 'each' })]),
    ])
    expect(e1rmSeries(S, BENCH).map(p => p.y)).toEqual([40, 22])
  })
})

describe('a session', () => {
  it('stamps the meaning it is logged in, and only when there is one', () => {
    const plain = buildPlannedEntry(state(), { id: BENCH, sets: 2, reps: 8, weight: 20, mode: 'reps' }, null)
    expect(plain.target.dbLoad).toBeUndefined()
    const S = state([], { dbLoad: withDbLoad({}, BENCH, 'each', 1) })
    expect(buildPlannedEntry(S, { id: BENCH, sets: 2, reps: 8, weight: 20, mode: 'reps' }, null).target.dbLoad).toBe('each')
    expect(withMeaning(S, { sets: 2 }, BENCH)).toEqual({ sets: 2, dbLoad: 'each' })
    expect(withMeaning(state(), { sets: 2 }, BENCH)).toEqual({ sets: 2 })
  })

  it('starts from last time read in today\'s meaning after a switch', () => {
    // Logged as 40 total; the slot now logs per bell. Linear progression adds a step to 20 each,
    // not to 40 a hand.
    const S = state([workout('2026-10-01', [entry(BENCH, [set(40, 8), set(40, 8)], { dbLoad: 'total', reps: 8, sets: 2 })])])
    const built = buildPlannedEntry(S, { id: BENCH, sets: 2, reps: 8, weight: 0, mode: 'reps', dbLoad: 'each', inc: 2 }, null)
    expect(built.sets.map(s => s.w)).toEqual([22, 22])
    expect(built.target.dbLoad).toBe('each')
  })

  it('keeps today\'s numbers for an exercise that never chose', () => {
    const S = state([workout('2026-10-01', [entry(BENCH, [set(40, 8), set(40, 8)], { reps: 8, sets: 2 })])])
    const built = buildPlannedEntry(S, { id: BENCH, sets: 2, reps: 8, weight: 0, mode: 'reps', inc: 2 }, null)
    expect(built.sets.map(s => s.w)).toEqual([42, 42])
  })

  it('freestyle follows the exercise\'s setting now, not the stamp of last time', () => {
    const S = state([workout('2026-10-01', [entry(BENCH, [set(20, 8)], { dbLoad: 'each' })])])
    expect(freestyleConfig(S, { id: BENCH }).dbLoad).toBeUndefined()
  })
})

describe('sync and sharing', () => {
  it('keeps the exercise default chosen last on either device', () => {
    const a = { ...state(), _ts: 10, dbLoad: withDbLoad({}, BENCH, 'each', 10) }
    const b = { ...state(), _ts: 20, dbLoad: withDbLoad({ [CURL]: { mode: 'total', _ts: 3 } }, BENCH, 'total', 5) }
    const merged = mergeStates(a, b)
    expect(merged.dbLoad[BENCH]).toEqual({ mode: 'each', _ts: 10 })
    expect(merged.dbLoad[CURL]).toEqual({ mode: 'total', _ts: 3 })
  })

  it('re-stamps a changed default after every stamp the copy has seen', () => {
    const prev = { ...state(), _ts: 50, dbLoad: {} }
    const next = { ...prev, dbLoad: withDbLoad({}, BENCH, 'each', 1) }
    const now = stampChange(prev, next, 1)
    expect(next.dbLoad[BENCH]._ts).toBe(now)
    expect(now).toBeGreaterThan(50)
  })

  it('travels with a shared plan', () => {
    const S = state([], { routines: [{ id: 'r1', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 10, weight: 20, mode: 'reps', dbLoad: 'each' }, { id: CURL, sets: 3, reps: 10, weight: 10, mode: 'reps' }] }] })
    const list = buildPlanBundle(S, 'Push').routines[0].ex
    expect(list[0].dbLoad).toBe('each')
    expect(list[1].dbLoad).toBeUndefined()
    const back = parsePlan(JSON.stringify(buildPlanBundle(S, 'Push')), 'kg')
    expect(back.routines[0].ex[0].dbLoad).toBe('each')
  })
})

describe('per side with two bells', () => {
  const SLDL = '1757'      // dumbbell single leg deadlift: a leg per side, a bell in each hand
  const LUNGE = '0336'
  const side = (w, r) => ({ sides: { L: { w, r, done: true }, R: { w, r, done: true } }, w, r: r * 2, done: true })

  it('holds two bells on a leg done per side, one on an arm, unless told', () => {
    expect(bellsIn({ id: SLDL, side: true })).toBe(2)
    expect(bellsIn({ id: LUNGE, side: true })).toBe(2)
    expect(bellsIn({ id: CURL, side: true })).toBe(1)
    expect(bellsIn({ id: ROW })).toBe(1)
    expect(bellsIn({ id: SLDL, side: true, bells: 1 })).toBe(1)
    expect(bellsIn({ id: CURL, side: true, bells: 2 })).toBe(2)
    expect(isOneArm({ id: SLDL, side: true })).toBe(false)
  })

  it('counts both bells of each leg in the volume, and says each', () => {
    const e = entry(SLDL, [side(40, 12)], { side: true, dbLoad: 'each' })
    expect(workoutVolume({ entries: [e] })).toBe(40 * 12 * 2 * 2)
    expect(setLabel(SLDL, side(40, 12), e.target)).toContain('40 each')
    const one = entry(SLDL, [side(40, 12)], { side: true, dbLoad: 'each', bells: 1 })
    expect(workoutVolume({ entries: [one] })).toBe(40 * 12 * 2)
  })

  it('halves a past total for a session logged each', () => {
    const S = state([workout('2026-11-01', [entry(SLDL, [side(80, 12)], { side: true, dbLoad: 'total', weight: 80, reps: 24 })])])
    const e = buildPlannedEntry(S, { id: SLDL, side: true, sets: 1, reps: 24, mode: 'reps', dbLoad: 'each', prog: 'off' }, null)
    expect(e.target.dbLoad).toBe('each')
    expect(historyAs(S, SLDL, 'each').workouts[0].entries[0].sets[0].sides.L.w).toBe(40)
  })

  it('stamps the bells chosen for the exercise on a session', () => {
    const S = state([], { dbLoad: withDbBells({}, CURL, 2) })
    expect(bellsFor(S, { id: CURL, side: true })).toBe(2)
    expect(withMeaning(S, { side: true }, CURL).bells).toBe(2)
    const e = buildPlannedEntry(S, { id: CURL, side: true, sets: 1, reps: 10, mode: 'reps', prog: 'off' }, null)
    expect(e.target.bells).toBe(2)
    // The meaning stays when the bells are set, and the other way round.
    const m = withDbBells(withDbLoad({}, CURL, 'each', 1), CURL, 1, 2)
    expect(m[CURL]).toEqual({ mode: 'each', bells: 1, _ts: 2 })
    expect(withDbLoad(m, CURL, 'total', 3)[CURL]).toEqual({ mode: 'total', bells: 1, _ts: 3 })
  })
})

describe('sessions logged before the exercise said', () => {
  const as = (d, w) => workout(d, [entry(BENCH, [set(w, 8)])])
  it('counts and labels them, numbers untouched, and marks each workout edited', () => {
    const S = state([as('2026-11-01', 40), as('2026-11-08', 44), workout('2026-11-15', [entry(BENCH, [set(22, 8)], { dbLoad: 'each' })])])
    expect(unlabeledSessions(S, BENCH)).toBe(2)
    const stamped = []
    expect(stampPastMeaning(S, BENCH, 'total', w => { w._ts = 9; stamped.push(w.id) })).toBe(2)
    expect(stamped).toEqual(['w2026-11-01', 'w2026-11-08'])
    expect(S.workouts[0].entries[0].target.dbLoad).toBe('total')
    expect(S.workouts[0].entries[0].sets[0].w).toBe(40)
    expect(S.workouts[2]._ts).toBe(undefined)
    expect(unlabeledSessions(S, BENCH)).toBe(0)
    // Read as each, the past totals are one bell's now: 44 total is 22 each.
    expect(bestWeightFor(S, BENCH, 'each')).toBe(22)
  })
  it('labels nothing for as entered, and skips sessions with no set done', () => {
    const S = state([as('2026-11-01', 40), workout('2026-11-02', [entry(BENCH, [{ w: 40, r: 8, done: false }])])])
    expect(stampPastMeaning(S, BENCH, 'as')).toBe(0)
    expect(unlabeledSessions(S, BENCH)).toBe(1)
  })
})

describe('an exercise that never chose', () => {
  it('logs in the meaning it was last logged with, not as entered', () => {
    const S = state([workout('2026-11-01', [entry(BENCH, [set(22, 8)], { dbLoad: 'each' })])])
    expect(dbLoadFor(S, BENCH)).toBe('each')
    expect(withMeaning(S, { sets: 3 }, BENCH).dbLoad).toBe('each')
    // Its own default, even "as entered", still wins.
    expect(dbLoadFor({ ...S, dbLoad: withDbLoad({}, BENCH, 'as') }, BENCH)).toBe('as')
    expect(dbLoadFor({ ...S, dbLoad: withDbLoad({}, BENCH, 'as') }, { id: BENCH, dbLoad: 'total' })).toBe('total')
  })
  it('goes by the day done, not the order of the list', () => {
    const S = state([workout('2026-11-09', [entry(BENCH, [set(44, 8)], { dbLoad: 'total' })]), workout('2026-11-01', [entry(BENCH, [set(22, 8)], { dbLoad: 'each' })])])
    expect(dbLoadFor(S, BENCH)).toBe('total')
  })
})

describe('one bell in both hands', () => {
  it('knows a goblet squat, a pullover and a Russian twist hold one, and can be told any', () => {
    expect(bellsIn({ id: '7547' })).toBe(1)      // dumbbell goblet sumo squat
    expect(bellsIn({ id: '0375' })).toBe(1)      // dumbbell pullover
    expect(bellsIn({ id: '3449' })).toBe(1)      // dumbbell russian twist
    expect(bellsIn({ id: '5121' })).toBe(2)      // dumbbell sumo squat: says nothing, so two
    expect(bellsIn({ id: '5121', bells: 1 })).toBe(1)
    const S = state([], { dbLoad: withDbBells({}, '5121', 1) })
    expect(bellsFor(S, { id: '5121' })).toBe(1)
    const e = entry('5121', [set(70, 10)], { dbLoad: 'each', bells: 1 })
    expect(workoutVolume({ entries: [e] })).toBe(700)
    expect(setLabel('5121', set(70, 10), e.target)).not.toContain('each')
  })
})

describe('per side by default', () => {
  it('turns a freestyle config to the side the exercise says, and the reps with it', () => {
    const S = state([], { dbLoad: withDbSide({}, '0313', true) })
    expect(withSideDefault(S, { id: '0313', mode: 'reps', reps: 12, repsMin: 8 })).toMatchObject({ side: true, reps: 24, repsMin: 16 })
    const B = state([], { dbLoad: withDbSide({}, '0313', false) })
    const out = withSideDefault(B, { id: '0313', mode: 'reps', reps: 24, side: true })
    expect(out.side).toBe(undefined)
    expect(out.reps).toBe(12)
    expect(withSideDefault(state(), { id: '0313', reps: 12 })).toEqual({ id: '0313', reps: 12 })
  })
  it('wins over the side it was last logged with', () => {
    const w = workout('2026-11-01', [entry('0313', [{ sides: { L: { w: 20, r: 12, done: true }, R: { w: 20, r: 12, done: true } }, w: 20, r: 24, done: true }], { side: true, reps: 24 })])
    const S = state([w], { dbLoad: withDbSide({}, '0313', false) })
    expect(freestyleConfig(S, { id: '0313', mode: 'reps', reps: 10 })).toMatchObject({ reps: 12 })
    expect(freestyleConfig(S, { id: '0313', mode: 'reps', reps: 10 }).side).toBe(undefined)
    // The bells and the meaning stay when the side is set.
    expect(withDbSide(withDbBells({}, '0313', 1, 1), '0313', true, 2)['0313']).toEqual({ bells: 1, side: true, _ts: 2 })
  })
})
