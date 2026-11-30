import { beforeAll, describe, expect, it } from 'vitest'
import { GEN_TYPES, STAPLES, trainingIndex, candidatesFor, isSkill, isOlympic, lastSessionIds, recentSessionIds, generateWorkout, generatedEntries, genDefaults, genCount, genScheme, GEN_SCHEME, withSessionRest, setSessionRest, sessionConfig, leadFor, genGroupsOf, loadsBack, genConstraints, knownLifts, monthShort, lastDone, genSets, dailyGroups, genSetupOf } from './generate.js'
import { goalTypeOf } from './goals.js'
import { liftKind } from './coverage.js'
import { EXIDX, patternOf } from './exercises.js'
import { comboSpans } from './combo.js'
import { isWarmupRow } from './workout-model.js'
import { groupOfExercise } from './muscle-colors.js'
import { loadMuscleRoles, muscleRolesOf } from './muscle-roles.js'
import { planLift, partCreditOf } from './planner.js'

const row = (patch = {}) => ({ w: 60, r: 8, done: true, ...patch })
const session = (d, ids, sets = [row()]) => ({ id: 'w' + d + ids.join(), d, name: 'x', entries: ids.map(id => ({ id, target: { reps: 8 }, sets })) })
const state = (over = {}) => ({ unit: 'kg', workouts: [], exWeights: {}, routines: [], ...over })
const sets = n => Array.from({ length: n }, () => row())
const NOW = new Date(2026, 8, 15, 12).getTime()

// bench press (chest), lat pulldown (upper back), standing overhead press (shoulders), squat
// (quads), barbell curl (biceps), pushdown (triceps), lying leg curl (hamstrings)
const BENCH = '0025', PULLDOWN = '2330', OHP = '0426', SQUAT = '0043', CURL = '0031', PUSHDOWN = '0241', LEGCURL = '0586'

describe('staples', () => {
  it('every staple is a catalogue exercise', () => {
    for (const [slug, ids] of Object.entries(STAPLES)) {
      for (const id of ids) expect(EXIDX[id], `${slug} ${id}`).toBeTruthy()
    }
  })
  it('every muscle a day type names has staples', () => {
    const slugs = new Set(Object.values(GEN_TYPES).flat().flatMap(([spec]) => spec.split('|')))
    for (const slug of slugs) expect(STAPLES[slug]?.length, slug).toBeGreaterThan(1)
  })
  it('a hamstring staple works the hamstrings: a good morning is a second hinge, not a leg curl', async () => {
    await loadMuscleRoles()
    for (const id of STAPLES.hamstring) expect(muscleRolesOf(id)?.target, id).not.toContain('erector-spinae')
  })
  it('the quads have more than one isolation lift to rotate through', () => {
    expect(STAPLES.quadriceps.filter(id => liftKind(id) === 'isolation').length).toBeGreaterThan(1)
  })
})

describe('trainingIndex', () => {
  it('keeps the latest day each muscle and exercise was trained', () => {
    const { muscles, exercises } = trainingIndex(state({ workouts: [session('2026-09-01', [BENCH]), session('2026-09-10', [BENCH, SQUAT])] }))
    expect(muscles.chest).toBe('2026-09-10')
    expect(muscles.quadriceps).toBe('2026-09-10')
    expect(exercises[BENCH]).toEqual({ d: '2026-09-10', n: 2 })
  })
  it('ignores warm-ups, unticked sets, and muscles only working in support', () => {
    const { muscles } = trainingIndex(state({ workouts: [
      session('2026-09-01', [SQUAT], [row({ done: false })]),
      session('2026-09-02', [CURL], [row({ warmup: true })]),
      session('2026-09-03', [BENCH]),
    ] }))
    expect(muscles.quadriceps).toBeUndefined()
    expect(muscles.biceps).toBeUndefined()
    // bench works the front delts as a helper; that does not count as a shoulder session
    expect(muscles.deltoids).toBeUndefined()
  })
})

describe('candidatesFor', () => {
  it('offers exercises you have logged first, longest ago first, then the staples', () => {
    const st = state({ workouts: [session('2026-09-01', ['0289']), session('2026-09-10', [BENCH])] })
    const list = candidatesFor(st, 'chest')
    expect(list.slice(0, 2)).toEqual(['0289', BENCH])
    expect(list.slice(2)).toEqual(STAPLES.chest.filter(id => id !== BENCH && id !== '0289'))
  })
  it('offers what you starred after what you logged and before the staples', () => {
    const FLY = '0308'   // a chest staple, starred: it moves up, once
    const st = state({ workouts: [session('2026-09-10', [BENCH])], favEx: ['1269', FLY, CURL] })   // 1269: a cable crossover
    const list = candidatesFor(st, 'chest')
    expect(list.slice(0, 3)).toEqual([BENCH, '1269', FLY])
    expect(list.filter(id => id === FLY)).toHaveLength(1)
    // a starred curl is no chest lift
    expect(list).not.toContain(CURL)
  })
  it('leaves out what the active equipment profile cannot do', () => {
    const st = state({ equipFilterOn: true, equipProfiles: [{ id: 'p', name: 'Home', equipment: ['dumbbell', 'bench'], accV: 1 }], activeEquipId: 'p' })
    const list = candidatesFor(st, 'chest')
    expect(list).not.toContain(BENCH)
    expect(list).toContain('0289')
  })
  describe('with muscle roles', () => {
    beforeAll(loadMuscleRoles)
    // The catalogue files a handstand push-up under the triceps; it is aimed at the front delts.
    it('offers a lift for the slot of the muscle it is aimed at: a handstand push-up is a shoulder lift', () => {
      const HSPU = '0471'
      const st = state({ favEx: [HSPU] })
      expect(candidatesFor(st, 'deltoids')).toContain(HSPU)
      expect(candidatesFor(st, 'triceps')).not.toContain(HSPU)
    })
  })
  it('tells a skill from a lift', () => {
    expect(isSkill(EXIDX['0471'])).toBe(true)   // handstand push-up
    expect(isSkill(EXIDX['0426'])).toBe(false)  // dumbbell standing overhead press
  })
})

describe('olympic lifts', () => {
  const POWER_CLEAN = '0648', SNATCH_PULL = '0776'
  // Starred, they led nearly every full-body day: they train so many groups at once that they
  // outscored the squat and deadlift you actually do.
  it('a starred one is not offered until you have logged it', () => {
    const fav = state({ favEx: [POWER_CLEAN, SNATCH_PULL] })
    const all = st => ['quadriceps', 'hamstring', 'gluteal', 'upper-back', 'trapezius'].flatMap(m => candidatesFor(st, m))
    expect(all(fav)).not.toContain(POWER_CLEAN)
    expect(all(fav)).not.toContain(SNATCH_PULL)
    const done = state({ favEx: [POWER_CLEAN], workouts: [session('2026-09-10', [POWER_CLEAN])] })
    expect(all(done)).toContain(POWER_CLEAN)
  })
  it('tells a clean from a clean-grip front squat', () => {
    expect(isOlympic(EXIDX[POWER_CLEAN])).toBe(true)
    expect(isOlympic(EXIDX[SNATCH_PULL])).toBe(true)
    expect(isOlympic(EXIDX['0029'])).toBe(false)  // barbell clean-grip front squat
    expect(isOlympic(EXIDX['4862'])).toBe(false)  // barbell standing snatch grip shrug
  })
})

describe('recentSessionIds', () => {
  const NOW = new Date(2026, 8, 16, 12).getTime()
  it('the last few strength sessions before now, latest first', () => {
    const st = state({ workouts: [session('2026-09-10', ['0025']), session('2026-09-14', ['0043']), session('2026-09-12', ['0652']),
      session('2026-09-08', ['0085']), session('2026-09-20', ['0032'])] })
    expect(recentSessionIds(st, NOW)).toEqual([['0043'], ['0652'], ['0025']])
    expect(recentSessionIds(st, NOW, 1)).toEqual([['0043']])
  })
})

describe('lastSessionIds', () => {
  const NOW = new Date(2026, 8, 16, 12).getTime()
  it('the lifts of the last strength session before now', () => {
    const st = state({ workouts: [session('2026-09-10', ['0025']), session('2026-09-14', ['0043', '0085']), session('2026-09-12', ['0652'])] })
    expect(lastSessionIds(st, NOW)).toEqual(['0043', '0085'])
  })
  it('not one planned for later, nor an empty one; none at all is no lifts', () => {
    const st = state({ workouts: [session('2026-09-14', ['0043']), session('2026-09-20', ['0025']), { id: 'e', d: '2026-09-15', entries: [] }] })
    expect(lastSessionIds(st, NOW)).toEqual(['0043'])
    expect(lastSessionIds(state(), NOW)).toEqual([])
  })
})

describe('generateWorkout', () => {
  it('builds every day type with the slot counts it promises', () => {
    for (const [type, slots] of Object.entries(GEN_TYPES)) {
      const picks = generateWorkout(state(), type)
      // An abs combo (abs-combo.js absTurn) fills its one slot with a few exercises.
      expect(new Set(picks.map(p => p.combo?.sg || p.id)).size, type).toBe(slots.reduce((n, [, c]) => n + c, 0))
      expect(new Set(picks.map(p => p.id)).size, type).toBe(picks.length)
    }
  })
  it('the day still leads with its press, but not the one from the last session', () => {
    // Two days ago: the day after, the chest would rest and an overhead press lead.
    const st = state({ workouts: [session('2026-09-13', [BENCH], sets(5))] })
    const picks = generateWorkout(st, 'push', { count: 2, now: NOW })
    expect(picks[0]).toMatchObject({ slot: 'lead', muscle: 'chest' })
    expect(picks.map(p => p.id)).not.toContain(BENCH)
    expect(picks[1].muscle).not.toBe('chest')
  })
  it('a pick carries its muscle and when that muscle was last trained', () => {
    const st = state({ workouts: [session('2026-09-01', [BENCH])] })
    const chest = generateWorkout(st, 'push', { now: NOW }).find(p => p.muscle === 'chest')
    expect(chest.last).toBe('2026-09-01')
  })
  it('a shift picks different exercises', () => {
    const a = generateWorkout(state(), 'legs').map(p => p.id)
    const b = generateWorkout(state(), 'legs', { shift: 1 }).map(p => p.id)
    expect(b).not.toEqual(a)
    expect(new Set(b).size).toBe(b.length)
  })
  it('a program day leads with the squat you know and rotates the rest as any one-tap day does', () => {
    // a smith squat, a barbell row and an incline dumbbell press last week; a fresh week now
    const st = state({ rotation: 'block', workouts: [session('2026-09-03', ['0770', '0027', '0314'], sets(3))] })
    for (const s of [st, { ...st, program: { days: ['full', 'full', 'full'], startedAt: '2026-09-01', weeks: 8 } }]) {
      const picks = generateWorkout(s, 'full', { now: NOW })
      expect(picks[0]).toMatchObject({ id: '0770', slot: 'lead' })
      expect(picks.map(p => p.id)).not.toContain('0027')
      expect(picks.map(p => p.id)).not.toContain('0314')
    }
  })
  it('the day leads with its turn’s movement, the lift of it you logged most', () => {
    const smith = '0770', back = '0032'
    const st = state({ rotation: 'block', workouts: [session('2026-08-20', [smith, BENCH], sets(3)), session('2026-08-24', [smith, back], sets(3)), session('2026-08-27', [SQUAT], sets(3))],
      program: { days: ['full', 'full', 'full'], startedAt: '2026-09-14', weeks: 8 } })
    expect(leadFor(st, 'full', genGroupsOf('full'), NOW)).toEqual({ id: smith, pattern: 'squat' })
    // the second full-body session of the week leads with a bench press, the third with a deadlift
    const one = { ...session('2026-09-14', [OHP], sets(1)), genType: 'full' }
    expect(leadFor({ ...st, workouts: [...st.workouts, one] }, 'full', genGroupsOf('full'), NOW + 2 * 864e5)).toEqual({ id: BENCH, pattern: 'push-horizontal' })
    const two = { ...session('2026-09-16', [OHP], sets(1)), genType: 'full' }
    expect(leadFor({ ...st, workouts: [...st.workouts, one, two] }, 'full', genGroupsOf('full'), NOW + 4 * 864e5)).toEqual({ id: back, pattern: 'hinge' })
  })
  it('a lift logged during the block does not take the lead from the one before it', () => {
    const smith = '0770'
    const st = state({ rotation: 'block', workouts: [session('2026-08-20', [smith], sets(3)), ...['2026-09-02', '2026-09-03', '2026-09-04'].map(d => session(d, [SQUAT], sets(3)))] })
    const p = { days: ['full', 'full', 'full'], startedAt: '2026-08-30', weeks: 8 }
    expect(leadFor({ ...st, program: p }, 'full', genGroupsOf('full'), NOW).id).toBe(smith)
  })
  it('with nothing logged before the block, the lift you log in it leads', () => {
    const smith = '0770'
    // the barbell squat is the staler, so it comes first among the candidates
    const st = state({ rotation: 'block', workouts: [session('2026-09-02', [SQUAT], sets(3)), session('2026-09-03', [smith], sets(3)), session('2026-09-05', [smith], sets(3))], program: { days: ['full', 'full', 'full'], startedAt: '2026-09-01', weeks: 8 } })
    expect(leadFor(st, 'full', genGroupsOf('full'), NOW)).toEqual({ id: smith, pattern: 'squat' })
  })
  it('a day loads the lower back once: one deadlift or good morning, none on a squat day besides', async () => {
    await loadMuscleRoles()
    for (const shift of [0, 1, 2]) {
      const picks = generateWorkout(state(), 'legs', { count: 10, now: NOW, shift })
      expect(picks[0].slot).toBe('lead')
      expect(picks.filter(p => patternOf(p.id) === 'hinge' && loadsBack(p.id)).length).toBeLessThanOrEqual(1)
    }
  })
  // Two days of nine led with the bench press and took a trap bar or barbell deadlift too.
  it('a bench press day takes no deadlift, the hip thrust still can', async () => {
    await loadMuscleRoles()
    const smith = '0770', back = '0032'
    const st = state({ rotation: 'block', workouts: [session('2026-08-20', [smith, BENCH], sets(3)), session('2026-08-24', [smith, back], sets(3)), session('2026-08-27', [SQUAT], sets(3)),
      { ...session('2026-09-14', [OHP], sets(1)), genType: 'full' }], program: { days: ['full', 'full', 'full'], startedAt: '2026-09-14', weeks: 8 } })
    const picks = generateWorkout(st, 'full', { count: 15, now: NOW + 2 * 864e5 })
    expect(picks[0]).toMatchObject({ id: BENCH, slot: 'lead' })
    expect(picks.filter(p => patternOf(p.id) === 'hinge' && liftKind(p.id) === 'compound' && loadsBack(p.id))).toEqual([])
  })
  it('knows a hinge the lower back holds up from a hip thrust', async () => {
    await loadMuscleRoles()
    // barbell deadlift, trap bar deadlift, romanian deadlift, kettlebell swing; hip thrust, glute bridge
    expect(['0032', '0811', '0085', '0549'].every(loadsBack)).toBe(true)
    expect(['1060', '1409'].some(loadsBack)).toBe(false)
  })
  it('an unknown type builds nothing', () => {
    expect(generateWorkout(state(), 'arms')).toEqual([])
  })
})

describe('generatedEntries', () => {
  it('starts from last time, every row unchecked, with the reason attached', () => {
    const st = state({ workouts: [session('2026-09-01', [PULLDOWN], [row({ w: 55, r: 10 }), row({ w: 55, r: 9 })])] })
    const [entry] = generatedEntries(st, [{ id: PULLDOWN, muscle: 'upper-back', last: '2026-09-01' }])
    const work = entry.sets.filter(s => !isWarmupRow(s))
    expect(work.map(s => [s.w, s.r])).toEqual([[55, 10], [55, 9]])
    expect(work.every(s => !s.done)).toBe(true)
    expect(entry.gen).toEqual({ m: 'upper-back', d: '2026-09-01' })
    expect(entry.plan).toBeNull()
  })
  it('a never-logged exercise opens at the default three sets', () => {
    const [entry] = generatedEntries(state(), [{ id: SQUAT, muscle: 'quadriceps', last: null }])
    expect(entry.sets.filter(s => !isWarmupRow(s))).toHaveLength(3)
  })
})

describe('workout setup', () => {
  it('opens on the type’s own count and groups', () => {
    expect(genDefaults('push')).toMatchObject({ count: 6, groups: ['chest', 'shoulders', 'triceps'], byKind: true })
    expect(genDefaults('full').groups).not.toContain('forearms')
    expect(genDefaults('full').count).toBe(genCount('full'))
  })
  it('the defaults build exactly the session without a setup', () => {
    for (const type of Object.keys(GEN_TYPES)) {
      const { count, groups } = genDefaults(type)
      expect(generateWorkout(state(), type, { count, groups })).toEqual(generateWorkout(state(), type))
    }
  })
  it('a shorter session keeps one exercise per muscle before any second', () => {
    const picks = generateWorkout(state(), 'push', { count: 3 })
    expect(picks.map(p => p.muscle).sort()).toEqual(['chest', 'deltoids', 'triceps'])
  })
  it('a longer session goes round the muscles again, the shoulders once', () => {
    const picks = generateWorkout(state(), 'push', { count: 9 })
    expect(picks).toHaveLength(9)
    expect(new Set(picks.map(p => p.id)).size).toBe(9)
    for (const m of ['chest', 'triceps']) expect(picks.filter(p => p.muscle === m).length, m).toBeGreaterThan(1)
    expect(picks.filter(p => p.muscle === 'deltoids')).toHaveLength(1)
  })
  it('a long day with few groups ticked has one calf raise at most, not three', () => {
    for (const type of ['legs', 'full']) for (const opts of [{ count: 9 }, { count: 14 }, { minutes: 90 }]) {
      const picks = generateWorkout(state(), type, { ...opts, groups: ['calves', 'quads', 'glutes'] })
      expect(picks.filter(p => planLift(p.id).p.includes('calves')).length, `${type} ${JSON.stringify(opts)}`).toBeLessThanOrEqual(1)
    }
  })
  it('unticked groups are left out and ticked ones the type lacks are added', () => {
    const picks = generateWorkout(state(), 'full', { count: 7, groups: ['chest', 'back', 'forearms'] })
    const groups = new Set(picks.map(p => planLift(p.id).p[0]))
    expect([...groups].sort()).toEqual(['back', 'chest', 'forearms'])
    expect(picks).toHaveLength(7)
  })
  it('no groups ticked means no lifts', () => {
    expect(generateWorkout(state(), 'full', { groups: [] })).toEqual([])
  })
  it('adds a run and two stretches after the lifts', () => {
    const picks = generateWorkout(state(), 'legs', { cardio: true, stretch: true })
    expect(picks.slice(-3).map(p => p.kind)).toEqual(['cardio', 'stretch', 'stretch'])
    expect(EXIDX[picks.at(-3).id].cat).toBe('cardio')
    expect(picks.slice(-2).every(p => EXIDX[p.id].cat === 'stretching')).toBe(true)
    // the leg day's stretches are for the legs
    expect(picks.slice(-2).every(p => /legs/.test(EXIDX[p.id].bp))).toBe(true)
  })
  it('the run is the one you logged last', () => {
    const st = state({ workouts: [session('2026-09-01', ['2197'], [{ min: 20, speed: 9, done: true }])] })
    expect(generateWorkout(st, 'push', { cardio: true }).at(-1).id).toBe('2197')
  })
})

describe('sets and reps by the lift’s slot', () => {
  it('knows a compound from an isolation lift and a small group', () => {
    expect([BENCH, SQUAT, OHP].map(liftKind)).toEqual(['compound', 'compound', 'compound'])
    expect([CURL, PUSHDOWN, LEGCURL].map(liftKind)).toEqual(['isolation', 'isolation', 'isolation'])
    expect(liftKind('0605')).toBe('small')  // a calf raise
    expect(liftKind('no-such-id')).toBe('isolation')
  })
  // The catalogue credits each of these to three groups, so they led days and took a lead's sets.
  it('goes by the movement: a leg curl, a pulldown with straight arms, a low fly and a carry are no compounds', () => {
    // lever standing leg curl, cable straight arm pulldown, dumbbell low fly, farmers walk
    expect(['4347', '0238', '3911', '2133'].map(liftKind)).toEqual(['isolation', 'isolation', 'isolation', 'isolation'])
  })
  it('a pull for the shoulders is their accessory, a row for the back still a compound', () => {
    // dumbbell cuban press, barbell rear delt row, barbell upright row
    expect(['0299', '0076', '0120'].map(liftKind)).toEqual(['isolation', 'isolation', 'isolation'])
    expect(['0027', '0652'].map(liftKind)).toEqual(['compound', 'compound'])  // a barbell row, a pull-up
  })
  it('the lead takes the fewest reps, the small groups the most', () => {
    const { lead, main, acc, small } = GEN_SCHEME
    expect(lead.hi).toBeLessThanOrEqual(main.lo)
    expect(main.hi).toBeLessThan(acc.hi)
    expect(acc.hi).toBeLessThan(small.hi)
    expect(lead.sets).toBeGreaterThan(main.sets)
    expect(small.sets).toBeLessThan(acc.sets)
    // a range that builds muscle when the sets are hard
    for (const k of [lead, main, acc, small]) expect(k.lo >= 6 && k.hi <= 20 && k.lo < k.hi && k.sets >= 2 && k.sets <= 4).toBe(true)
  })
  it('the default setup builds each lift on its slot, the first big lift leading', () => {
    const picks = [{ id: SQUAT, muscle: 'quadriceps', last: null, slot: 'lead' }, { id: BENCH, muscle: 'chest', last: null, slot: 'main' },
      { id: CURL, muscle: 'biceps', last: null, slot: 'acc' }, { id: '0605', muscle: 'calves', last: null, slot: 'small' }]
    const entries = generatedEntries(state({ restRange: false }), picks, genDefaults('full'))
    expect(entries.map(e => [e.target.sets, e.target.repsMin, e.target.reps, e.target.restSec])).toEqual([[4, 6, 8, 180], [3, 8, 12, 120], [3, 10, 15, 90], [2, 12, 20, 60]])
    // the rests keep to 20 to 60 seconds unless that is switched off
    expect(generatedEntries(state(), picks, genDefaults('full')).map(e => e.target.restSec)).toEqual([60, 40, 30, 20])
    expect(entries.every(e => e.target.prog === 'double')).toBe(true)
  })
  it('a pick without a slot goes by its kind, never leading', () => {
    expect(genScheme(SQUAT, { sets: 3, reps: 10 })).toEqual(GEN_SCHEME.main)
    expect(genScheme(CURL, {})).toEqual(GEN_SCHEME.acc)
    expect(genScheme('0605', {})).toEqual(GEN_SCHEME.small)
    expect(genScheme(SQUAT, {}, 'lead')).toEqual(GEN_SCHEME.lead)
  })
  it('turned off, every lift takes the setup’s own sets and reps', () => {
    expect(genScheme(SQUAT, { byKind: false, sets: 5, reps: 5 }, 'lead')).toEqual({ sets: 5, lo: 5, hi: 5, rest: 0 })
  })
  it('a setup’s own rest is the accessories’, a lead resting as much longer as the goal says', () => {
    const picks = [{ id: SQUAT, muscle: 'quadriceps', last: null, slot: 'lead' }, { id: CURL, muscle: 'biceps', last: null, slot: 'acc' }]
    // Growth rests a lead 180 s and an accessory 90 s, so a 20 s setup rests the lead 40 s.
    expect(generatedEntries(state(), picks, { ...genDefaults('full'), restSec: 20 }).map(e => e.target.restSec)).toEqual([40, 20])
  })
  it('rests at a rest timer you set yourself, a heavier slot as much longer as the goal rests it', () => {
    const own = { ...state(), restSec: 20, restAll: true }
    const picks = [{ id: SQUAT, muscle: 'quadriceps', last: null, slot: 'lead' }, { id: CURL, muscle: 'biceps', last: null, slot: 'acc' }]
    // Growth rests a lead 180 s and an accessory 90 s: twice as long.
    expect(generatedEntries(own, picks, genDefaults('full')).map(e => e.target.restSec)).toEqual([40, 20])
    expect(generatedEntries({ ...own, restAll: false, restRange: false }, picks, genDefaults('full')).map(e => e.target.restSec)).toEqual([180, 90])
    // with neither, rests keep to 20 to 60 seconds, or to the goal's range once one is set
    expect(generatedEntries({ ...own, restAll: false }, picks, genDefaults('full')).map(e => e.target.restSec)).toEqual([60, 30])
    expect(generatedEntries({ ...own, restAll: false, goals: { type: 'growth' } }, picks, genDefaults('full')).map(e => e.target.restSec)).toEqual([120, 65])
  })
  it('a session leads with its first big lift, once', () => {
    const picks = generateWorkout(state(), 'full', { count: 7 })
    const slots = picks.map(p => p.slot)
    expect(slots.filter(s => s === 'lead')).toHaveLength(1)
    expect(slots.indexOf('lead')).toBe(slots.findIndex((s, i) => liftKind(picks[i].id) === 'compound'))
  })
})

describe('generatedEntries with a setup', () => {
  const setup = { ...genDefaults('push'), byKind: false, sets: 4, reps: 8, restSec: 120, warmupSets: 1 }
  it('every lift takes the setup’s sets, reps, rest and warm-ups', () => {
    const [e] = generatedEntries(state(), [{ id: BENCH, muscle: 'chest', last: null }], setup)
    expect(e.target).toMatchObject({ sets: 4, reps: 8, restSec: 120, warmupSets: 1, mode: 'reps' })
    const work = e.sets.filter(s => !isWarmupRow(s))
    expect(work).toHaveLength(4)
    expect(work.every(s => s.r === 8)).toBe(true)
    expect(e.sets.filter(isWarmupRow)).toHaveLength(1)
  })
  it('opens at last time’s weight, on the setup’s reps', () => {
    const st = state({ workouts: [session('2026-09-01', [BENCH], [row({ w: 70, r: 5 })])] })
    const pick = [{ id: BENCH, muscle: 'chest', last: '2026-09-01' }]
    expect(generatedEntries(st, pick, setup)[0].sets.filter(s => !isWarmupRow(s)).map(s => [s.w, s.r])).toEqual([[70, 8], [70, 8], [70, 8], [70, 8]])
  })
  it('a lift given extra sets for its group\'s share takes them, and keeps them in its record', () => {
    const by = { ...setup, byKind: true }
    const [e] = generatedEntries(state(), [{ id: BENCH, muscle: 'chest', last: null, slot: 'main', extra: 2 }], by)
    expect(e.target.sets).toBe(GEN_SCHEME.main.sets + 2)
    expect(e.gen.more).toBe(2)
    // never past five
    expect(generatedEntries(state(), [{ id: BENCH, muscle: 'chest', last: null, slot: 'lead', extra: 2 }], by)[0].target.sets).toBe(5)
  })
  it('a hold keeps its seconds and takes the sets', () => {
    // a front plank: the catalogue files it as a hold, so it is timed (history.js defaultConfig)
    const [e] = generatedEntries(state(), [{ id: '0463', muscle: 'abs', last: null }], setup)
    expect(e.target.mode).toBe('time')
    expect(e.target.sec).toBe(45)
    expect(e.target.reps).toBeUndefined()
    expect(e.sets.filter(s => !isWarmupRow(s))).toHaveLength(4)
  })
  it('cardio and stretches are built the freestyle way', () => {
    const [run, str] = generatedEntries(state(), [{ id: '0685', kind: 'cardio' }, { id: '1511', kind: 'stretch' }], setup)
    expect(run.sets).toHaveLength(1)
    expect(run.gen).toEqual({ k: 'cardio' })
    expect(str.target).toMatchObject({ mode: 'time', sets: 2 })
  })
})

describe('an exercise added to a running session', () => {
  const cfg = { id: '0025', sets: 3, reps: 10, restSec: 90 }
  it('takes the rest a one-tap workout was set up with', () => {
    expect(withSessionRest(cfg, { gen: { type: 'push', setup: { restSec: 20 } } }).restSec).toBe(20)
  })
  it('keeps its own when the workout set none, or is no one-tap workout', () => {
    expect(withSessionRest(cfg, { gen: { type: 'push', setup: { restSec: 0 } } })).toBe(cfg)
    expect(withSessionRest(cfg, { gen: { type: 'push' } })).toBe(cfg)
    expect(withSessionRest(cfg, { entries: [] })).toBe(cfg)
    expect(withSessionRest(null, { gen: { setup: { restSec: 20 } } })).toBeNull()
  })
  it('takes the rest set from inside the session over a one-tap setup', () => {
    expect(withSessionRest(cfg, { restSec: 20, gen: { type: 'push', setup: { restSec: 60 } } }).restSec).toBe(20)
    expect(withSessionRest(cfg, { restSec: 0, entries: [] }).restSec).toBeUndefined()
  })
})

describe('the rest timer changed in a running session', () => {
  const session = () => ({ entries: [
    { id: '0025', target: { sets: 4, restSec: 180, warmupRestSec: 60 } },
    { id: '0032', target: { sets: 3, restSec: 90 } },
    { id: '0099', target: { sets: 3 } },
    { id: 'x' },
  ] })
  it('gives every exercise that rest, a program\'s own included, and keeps their warm-ups', () => {
    const a = session()
    setSessionRest(a, 20)
    expect(a.restSec).toBe(20)
    expect(a.entries.map(e => e.target?.restSec)).toEqual([20, 20, 20, undefined])
    expect(a.entries[0].target.warmupRestSec).toBe(60)
    expect(withSessionRest({ id: '0050', restSec: 90 }, a).restSec).toBe(20)
  })
  it('turned off, no exercise keeps a rest of its own', () => {
    const a = session()
    setSessionRest(a, 0)
    expect(a.restSec).toBe(0)
    expect(a.entries.some(e => e.target?.restSec)).toBe(false)
  })
  it('does nothing outside a session', () => {
    expect(() => setSessionRest(null, 20)).not.toThrow()
  })
})

describe('a lift added to or swapped into a one-tap workout', () => {
  const setup = { ...genDefaults('push'), byKind: false, sets: 4, reps: 6, restSec: 75, warmupSets: 2, lastToFailure: true }
  const active = { gen: { type: 'push', setup }, entries: [] }
  it('is set up the way the workout set up its own lifts', () => {
    expect(sessionConfig(state(), CURL, active)).toMatchObject({ mode: 'reps', sets: 4, reps: 6, restSec: 75, warmupSets: 2, lastToFailure: true })
  })
  it('goes by the kind of lift when the setup does', () => {
    const cfg = sessionConfig(state(), CURL, { gen: { type: 'push', setup: { ...setup, byKind: true } } })
    expect(cfg).toMatchObject({ sets: GEN_SCHEME.acc.sets, reps: GEN_SCHEME.acc.hi, repsMin: GEN_SCHEME.acc.lo, prog: 'double', warmupSets: 2 })
  })
  it('a big lift in place of the day\'s lead leads it', () => {
    const by = { gen: { type: 'push', setup: { ...setup, byKind: true, restSec: 0 } } }
    expect(sessionConfig(state({ restRange: false }), BENCH, by, true)).toMatchObject({ sets: GEN_SCHEME.lead.sets, reps: GEN_SCHEME.lead.hi, repsMin: GEN_SCHEME.lead.lo, restSec: GEN_SCHEME.lead.rest })
    expect(sessionConfig(state(), BENCH, by)).toMatchObject({ sets: GEN_SCHEME.main.sets, reps: GEN_SCHEME.main.hi })
    // a curl there is still a curl
    expect(sessionConfig(state(), CURL, by, true)).toMatchObject({ sets: GEN_SCHEME.acc.sets })
  })
  it('a swap takes the extra sets the lift it replaces had', () => {
    const by = { gen: { type: 'push', setup: { ...setup, byKind: true } } }
    expect(sessionConfig(state(), CURL, by, false, 2)).toMatchObject({ sets: GEN_SCHEME.acc.sets + 2 })
  })
  it('counts a one-legged lift\'s reps on each leg', () => {
    // dumbbell single leg split squat: 6 a leg is 12 in all
    expect(sessionConfig(state(), '0410', active)).toMatchObject({ side: true, reps: 12 })
  })
  it('leaves cardio, stretches and any other session alone', () => {
    expect(sessionConfig(state(), '0685', active)).toBeNull()
    expect(sessionConfig(state(), '1511', active)).toBeNull()
    expect(sessionConfig(state(), CURL, { gen: { type: 'push' } })).toBeNull()
    expect(sessionConfig(state(), CURL, { entries: [] })).toBeNull()
  })
})

describe('a one-tap workout fits the program and your history', () => {
  beforeAll(loadMuscleRoles)
  const day = n => new Date(NOW - n * 864e5).toISOString().slice(0, 10)
  const total = es => es.reduce((n, e) => n + e.target.sets, 0)

  it('takes the goal, minutes and equipment of a program built from settings, the setup first', () => {
    expect(genConstraints(state())).toMatchObject({ goal: goalTypeOf(state()), minutes: 0 })
    const program = { days: ['upper', 'lower'], plan: { goal: 'strength', level: 'novice', equipment: 'db', minutes: 45 } }
    expect(genConstraints(state({ program }))).toEqual({ goal: 'strength', level: 'novice', equipment: 'db', minutes: 45 })
    expect(genConstraints(state({ program }), { minutes: 90, equipment: 'gym' })).toMatchObject({ minutes: 90, equipment: 'gym' })
  })

  it('a strength program\'s goal sets the lead\'s sets and reps', () => {
    const program = { days: ['full'], plan: { goal: 'strength', minutes: 60 } }
    const st = state({ program })
    const picks = generateWorkout(st, 'full', { now: NOW })
    const [lead] = generatedEntries(st, picks, genDefaults('full'))
    expect(lead.target).toMatchObject({ sets: 5, repsMin: 3, prog: 'double' })
  })

  it('fits the day to the minutes it is given', () => {
    const at = minutes => { const picks = generateWorkout(state(), 'full', { now: NOW, minutes }); return total(generatedEntries(state(), picks, genDefaults('full'))) }
    expect(at(30)).toBeLessThan(at(90))
  })

  it('a longer session gets more work, not only a higher cap', () => {
    const run = (st, minutes) => {
      const picks = generateWorkout(st, 'full', { now: NOW, minutes })
      return { n: picks.length, sets: total(generatedEntries(st, picks, genDefaults('full'))) }
    }
    const fresh = state()
    const [m60, m75, m90] = [60, 75, 90].map(m => run(fresh, m))
    expect(m75.sets).toBeGreaterThan(m60.sets)
    expect(m90.sets).toBeGreaterThan(m75.sets)
    expect(m90.n).toBeGreaterThanOrEqual(m60.n)
    // A week whose sets are already done still fills the time it is given.
    const done = state({ workouts: [0, 1, 2].map(n => session(day(n + 1), [BENCH, SQUAT, CURL])) })
    expect(run(done, 90).sets).toBeGreaterThan(run(done, 45).sets)
  })

  it('knows the lifts of the last eight weeks, most often first', () => {
    const st = state({ workouts: [session(day(3), [BENCH, SQUAT]), session(day(10), [BENCH]), session(day(70), [CURL])] })
    expect(knownLifts(st, NOW)).toEqual([BENCH, SQUAT])
  })

  it('reads how short each group came over the weeks before this one', () => {
    expect(monthShort(state(), ['chest'], NOW).chest || 0).toBe(0)
    // Three weeks of squats and nothing for the chest.
    const st = state({ workouts: [8, 15, 22].map(n => session(day(n), [SQUAT], sets(4))) })
    const short = monthShort(st, ['chest', 'quads'], NOW)
    expect(short.chest).toBe(1)
    expect(short.quads).toBeLessThan(1)
  })

  it('a group short all month takes more of the day than one that was not', () => {
    // Six days a week: today's push day is one of two, so it takes half the chest's week.
    const fresh = state({ goals: { days: 6 } }), behind = state({ goals: { days: 6 }, workouts: [8, 15, 22].map(n => session(day(n), [SQUAT], sets(4))) })
    const chest = st => { const picks = generateWorkout(st, 'push', { now: NOW }); return generatedEntries(st, picks, genDefaults('push')).filter((e, i) => picks[i].muscle === 'chest').reduce((n, e) => n + e.target.sets, 0) }
    expect(chest(behind)).toBeGreaterThan(chest(fresh))
  })

  it('moves a lift on from last time: every set at the top of its range takes more weight', () => {
    const top = Array.from({ length: 4 }, () => row({ w: 60, r: 8 }))
    const st = state({ workouts: [{ ...session(day(4), [BENCH], top), genType: 'push' }] })
    const [e] = generatedEntries(st, [{ id: BENCH, muscle: 'chest', last: day(4), slot: 'lead' }], genDefaults('push'))
    const work = e.sets.filter(x => !isWarmupRow(x))
    expect(work.length).toBe(4)
    expect(work.every(x => x.w > 60)).toBe(true)
    expect(e.target).toMatchObject({ repsMin: 6, reps: 6, prog: 'double' })
  })
})

describe('the profile a day is built from', () => {
  beforeAll(loadMuscleRoles)
  const MINE = { goals: { focus: { glutes: 'none', forearms: 'none', abs: 'more' } }, restRange: { min: 20, max: 60 } }
  const groupsOf = picks => picks.map(p => groupOfExercise(EXIDX[p.id]))

  it('a group with no goal of its own gets no lift of its own', () => {
    for (const type of ['full', 'legs', 'pull', 'lower']) {
      const picks = generateWorkout(state(MINE), type, { now: NOW, minutes: 60 })
      expect(groupsOf(picks), type).not.toContain('glutes')
      expect(groupsOf(picks), type).not.toContain('forearms')
    }
  })
  it('more focus on the abs puts an ab lift in a full-body hour', () => {
    expect(groupsOf(generateWorkout(state(MINE), 'full', { now: NOW, minutes: 60 }))).toContain('abs')
  })
  it('every lift rests inside your range: the lead the longest, the small ones the shortest', () => {
    const st = state(MINE)
    const picks = generateWorkout(st, 'full', { now: NOW, minutes: 60 })
    const rests = generatedEntries(st, picks, genDefaults('full')).map(e => e.target.restSec)
    expect(rests[0]).toBe(60)
    for (const r of rests) { expect(r).toBeGreaterThanOrEqual(20); expect(r).toBeLessThanOrEqual(60) }
    expect(new Set(rests).size).toBeGreaterThan(1)
    expect(Math.min(...rests)).toBe(20)
  })
  it('a rest set for the session still wins over the range', () => {
    const [e] = generatedEntries(state(MINE), [{ id: SQUAT, muscle: 'quadriceps', last: null, slot: 'lead' }], { ...genDefaults('full'), restSec: 90 })
    expect(e.target.restSec).toBe(180)
  })
  it('shorter rests fit more work in the same minutes', () => {
    const n = st => generateWorkout(st, 'full', { now: NOW, minutes: 45 }).length
    expect(n(state(MINE))).toBeGreaterThan(n(state({ goals: MINE.goals, restRange: false })))
  })
  it('the goal comes from the goal screen for every day, a program’s too', () => {
    const st = state({ goals: { type: 'strength' }, program: { days: ['full'], startedAt: '2026-09-01', plan: { goal: 'endurance', minutes: 45 } } })
    expect(genConstraints(st)).toMatchObject({ goal: 'strength', minutes: 45 })
  })
})

describe('lifts taking turns', () => {
  beforeAll(loadMuscleRoles)
  const day = (d, ids) => ({ ...session(d, ids, sets(3)), genType: 'legs' })
  const run = (over, n) => {
    let st = state(over)
    const out = []
    for (let i = 0; i < n; i++) {
      const now = NOW + i * 3 * 864e5
      const ids = generateWorkout(st, 'legs', { now }).map(p => p.id)
      out.push(ids)
      const d = new Date(now)
      st = { ...st, workouts: [...st.workouts, day(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, ids)] }
    }
    return out
  }
  it('lastDone is each lift’s latest day', () => {
    const idx = trainingIndex(state({ workouts: [session('2026-09-01', [SQUAT]), session('2026-09-08', [SQUAT, BENCH])] }))
    expect(lastDone(idx)[SQUAT]).toBe('2026-09-08')
    expect(lastDone(idx)[BENCH]).toBe('2026-09-08')
    expect(lastDone(idx)[OHP]).toBeUndefined()
  })
  it('each session takes the lifts done longest ago, so no two in a row are the same', () => {
    const [a, b, c] = run({}, 3)
    expect(b[0]).not.toBe(a[0])
    expect(b.filter(id => a.includes(id))).toEqual([])
    expect(c.filter(id => b.includes(id))).toEqual([])
  })
  it('kept to the lifts you know, the squat you logged leads; taking turns, one you have not done does', () => {
    const workouts = [session('2026-09-01', [SQUAT], sets(3))]
    expect(run({ rotation: 'block', workouts }, 1)[0][0]).toBe(SQUAT)
    const [turn] = run({ workouts }, 1)
    expect(turn[0]).not.toBe(SQUAT)
    expect(patternOf(turn[0])).toBe('squat')
  })
})

describe('dailyGroups', () => {
  const DAILY = ['chest', 'back', 'quads', 'hamstrings', 'shoulders', 'biceps', 'triceps', 'abs']
  const byGroup = over => ({ goals: { byGroup: { ...Object.fromEntries(DAILY.map(g => [g, 20])), ...over } } })

  it('drops a group once the week has its goal, and one with no goal', () => {
    const st = state({ ...byGroup({ chest: 4, abs: 0 }), workouts: [session('2026-09-14', [BENCH], sets(10))] })
    const got = dailyGroups(st, DAILY, NOW)
    expect(got).not.toContain('chest')
    expect(got).not.toContain('abs')
    expect(got).toContain('back')
  })
  it('keeps the triceps when only the presses reached their total, until enough of it is direct', () => {
    const st = over => state({ ...byGroup({ triceps: 4 }), workouts: [session('2026-09-14', [BENCH], sets(12)), ...over] })
    expect(dailyGroups(st([]), DAILY, NOW)).toContain('triceps')
    expect(dailyGroups(st([session('2026-09-13', [PUSHDOWN], sets(2))]), DAILY, NOW)).not.toContain('triceps')
  })
  it('leaves out what the day does not train', () => {
    expect(dailyGroups(state(byGroup()), ['chest', 'back'], NOW)).toEqual(['chest', 'back'])
  })
  it('puts first the groups the last sessions went without, the longest first', () => {
    const st = state({ ...byGroup(), workouts: [session('2026-09-10', [PUSHDOWN, CURL]), session('2026-09-12', [CURL, SQUAT]), session('2026-09-14', [BENCH, SQUAT])] })
    const got = dailyGroups(st, DAILY, NOW)
    // Three sessions without: back, hamstrings, shoulders, abs, in priority order; then the triceps
    // (two), the biceps (one), and the chest and quads, trained last time.
    expect(got).toEqual(['back', 'hamstrings', 'shoulders', 'abs', 'triceps', 'biceps', 'chest', 'quads'])
  })
  it('a 75-minute full-body day trains all eight, the triceps too when the presses alone reach their total', () => {
    const st = state({ ...byGroup({ triceps: 4 }), workouts: [session('2026-09-14', [BENCH], sets(12))] })
    for (const shift of [0, 1, 2]) {
      const picks = generateWorkout(st, 'full', { ...genDefaults('full'), minutes: 75, now: NOW, shift })
      for (const g of DAILY) expect(picks.some(p => planLift(p.id)?.p.includes(g)), `shift ${shift} ${g}`).toBe(true)
    }
  })
  it('a seven-lift day with no history leaves out the abs, and the next one starts with them', () => {
    const has = (picks, g) => picks.some(p => planLift(p.id)?.p.includes(g))
    const first = generateWorkout(state(), 'full', { now: NOW })
    expect(has(first, 'abs')).toBe(false)
    const st = state({ workouts: [{ ...session('2026-09-14', []), entries: first.map(p => ({ id: p.id, target: { reps: 8 }, sets: sets(3) })) }] })
    expect(dailyGroups(st, DAILY, NOW)[0]).toBe('abs')
    expect(has(generateWorkout(st, 'full', { now: NOW }), 'abs')).toBe(true)
  })
  it('a day sized by a count too short for all eight leaves out the ones latest in the order', () => {
    // Only the chest was trained last time, so it comes last; then the abs, then the triceps.
    const st = state({ ...byGroup(), workouts: [session('2026-09-14', [BENCH], sets(3))] })
    const order = dailyGroups(st, DAILY, NOW)
    expect(order.slice(-3)).toEqual(['triceps', 'abs', 'chest'])
    for (const shift of [0, 1, 2]) {
      const picks = generateWorkout(st, 'full', { now: NOW, shift })
      const has = g => picks.some(p => planLift(p.id)?.p.includes(g))
      const kept = order.filter(has), left = order.filter(g => !has(g))
      // The chest has the push slot, so it stays; past that, nothing left out comes before one kept.
      for (const g of left) expect(kept.filter(k => k !== 'chest').every(k => order.indexOf(k) < order.indexOf(g)), `shift ${shift}: ${left}`).toBe(true)
    }
  })
})

describe('a timed one-tap day', () => {
  it('keeps the sets it was fitted with, fewer than a slot has too, so it does not run over', () => {
    const setup = { ...genDefaults('full'), minutes: 45 }
    const picks = generateWorkout(state(), 'full', setup)
    expect(picks.some(p => p.extra < 0)).toBe(true)
    for (const p of picks) expect(genSets(p.id, setup, p.slot, p.extra)).toBeGreaterThanOrEqual(1)
    const entries = generatedEntries(state(), picks, setup)
    // An abs combo's members take its rounds: the sets the abs were fitted with. A one-sided set
    // (a side plank) is a left and a right row.
    const setsOf = rows => rows.filter((x, i) => !(x.side === 'R' && rows[i - 1]?.side === 'L')).length
    for (const [i, p] of picks.entries()) expect(setsOf(entries[i].sets)).toBe(p.combo ? p.combo.rounds : genSets(p.id, setup, p.slot, p.extra))
  })

  it('a day sized by a count still gives each lift at least its slot\'s sets', () => {
    const setup = genDefaults('full')
    expect(generateWorkout(state(), 'full', setup).every(p => !(p.extra < 0))).toBe(true)
  })
})

describe('the abs of a one-tap day take turns', () => {
  const absOf = picks => picks.filter(p => p.muscle === 'abs')
  const comboDone = (d, ids) => ({ ...session(d, ids, [row({ w: 0, r: 15 })]), start: new Date(d + 'T10:00:00').getTime(),
    entries: [{ id: BENCH, target: { reps: 8 }, sets: [row()] },
      ...ids.map(id => ({ id, sg: 'g1', target: { reps: 15, sgCombo: true, sgKind: 'strength' }, sets: [row({ w: 0, r: 15 })] }))] })

  // Eight lifts: seven leave out one of the eight daily groups (dailyGroups), with no history the abs.
  it('as a combo of body-weight exercises, one card of rounds that count as strength work', () => {
    const picks = generateWorkout(state(), 'full', { now: NOW, count: 8 })
    const abs = absOf(picks)
    expect(abs).toHaveLength(4)
    expect(new Set(abs.map(p => p.id)).size).toBe(abs.length)
    expect(abs.every(p => p.combo?.rounds === 1 && EXIDX[p.id].eq === 'body weight')).toBe(true)
    expect(picks.map(p => p.at)).toEqual(picks.map((_, i) => i))
    const setup = genDefaults('full')
    const entries = generatedEntries(state(), picks, setup).filter(e => e.target?.sgCombo)
    expect(entries).toHaveLength(abs.length)
    expect(new Set(entries.map(e => e.sg)).size).toBe(1)
    for (const e of entries) {
      expect(e.target).toMatchObject({ sgKind: 'strength', sgName: 'Abs combo', sgRest: 60, sets: abs[0].combo.rounds })
      // A side plank's round is a row for each side.
      expect(comboSpans({ ...e, sets: e.sets.filter(s => !isWarmupRow(s)) })).toHaveLength(abs[0].combo.rounds)
    }
  })
  it('on a timed day too, four exercises for one set each', () => {
    const abs = absOf(generateWorkout(state(), 'full', { ...genDefaults('full'), minutes: 45, now: NOW }))
    expect(abs).toHaveLength(4)
    expect(abs.every(p => p.combo?.rounds === 1)).toBe(true)
  })
  it('the same combo for the same day, another one on a shuffle', () => {
    const ids = s => absOf(generateWorkout(state(), 'full', { now: NOW, shift: s, count: 8 })).map(p => p.id).join()
    expect(ids(0)).toBe(ids(0))
    expect(new Set([0, 1, 2, 3].map(ids)).size).toBeGreaterThan(1)
  })
  it('after a combo, as one lift with weight on it', () => {
    const st = state({ workouts: [comboDone('2026-08-20', ['0274', '0463', '0872'])] })
    for (const shift of [0, 1, 2]) {
      const abs = absOf(generateWorkout(st, 'full', { now: NOW, shift, count: 10 }))
      expect(abs).toHaveLength(1)
      expect(abs[0].combo).toBeUndefined()
      expect(EXIDX[abs[0].id].eq).not.toBe('body weight')
    }
  })
  it('a body-weight-only setup keeps its single lift body weight', () => {
    const st = state({ workouts: [comboDone('2026-08-20', ['0274', '0463', '0872'])] })
    const abs = absOf(generateWorkout(st, 'full', { now: NOW, equipment: 'bw', count: 10 }))
    expect(abs).toHaveLength(1)
    expect(abs.every(p => !p.combo && EXIDX[p.id].eq === 'body weight')).toBe(true)
  })
  // A long day has time for more abs work than one slot, and the planner used to give it a crunch
  // and a Russian twist besides the one its turn swapped: the combo then came with two abs lifts
  // after it, six abs exercises on one day.
  it('a long advanced day still has its abs in one slot, on either turn', () => {
    const long = { ...genDefaults('full'), minutes: 90, goal: 'growth', level: 'advanced', equipment: 'gym' }
    const after = state({ workouts: [comboDone('2026-08-20', ['0274', '0463', '0872'])] })
    for (const shift of [0, 1, 2, 3]) {
      const combo = absOf(generateWorkout(state(), 'full', { ...long, now: NOW, shift }))
      expect(combo, `combo, shift ${shift}`).toHaveLength(4)
      expect(combo.every(p => p.combo), `combo, shift ${shift}`).toBe(true)
      const lift = absOf(generateWorkout(after, 'full', { ...long, now: NOW, shift }))
      expect(lift, `weighted, shift ${shift}`).toHaveLength(1)
      expect(lift[0].combo).toBeUndefined()
    }
  })
})

describe('genSetupOf', () => {
  const kept = { genSetup: { full: { count: 12, minutes: 90 } } }
  const program = minutes => ({ program: { days: ['full', 'full', 'full'], plan: { goal: 'growth', days: 3, minutes } } })
  it('is the kept setup over the defaults', () => {
    expect(genSetupOf(kept, 'full')).toEqual({ ...genDefaults('full'), count: 12, minutes: 90 })
    expect(genSetupOf({}, 'push')).toEqual(genDefaults('push'))
  })
  it("leaves out the kept length on a day of a program with its own, so the program's holds", () => {
    const S = { ...kept, ...program(75) }
    expect(genSetupOf(S, 'full').minutes).toBe(0)
    expect(genConstraints(S, genSetupOf(S, 'full')).minutes).toBe(75)
    expect(genSetupOf(S, 'full').count).toBe(12)
  })
  it('keeps the length on a day the program has not, or when the program sets none', () => {
    expect(genSetupOf({ genSetup: { push: { minutes: 60 } }, ...program(75) }, 'push').minutes).toBe(60)
    expect(genSetupOf({ ...kept, ...program(0) }, 'full').minutes).toBe(90)
  })
})

describe('a longer day', () => {
  beforeAll(loadMuscleRoles)
  // A day raised to fill the time asks each group past its goal; the calves used to give way to
  // the abs falling short of that ask, so 75 minutes had no calf raise where 55 had one.
  it('trains every group the shorter one does: more time is more work, not other work', () => {
    const groups = picks => new Set(picks.flatMap(p => planLift(p.id).p))
    for (const type of ['full', 'legs', 'push']) {
      const base = groups(generateWorkout(state(), type, { now: NOW }))
      for (const minutes of [75, 90]) {
        const long = groups(generateWorkout(state(), type, { now: NOW, minutes }))
        expect([...base].filter(g => !long.has(g)), `${type} ${minutes} min`).toEqual([])
      }
    }
  })
  it('a full-body day fills 90 minutes with its calf raise in it', () => {
    const picks = generateWorkout(state(), 'full', { now: NOW, minutes: 90 })
    expect(picks.filter(p => planLift(p.id).p.includes('calves'))).toHaveLength(1)
    expect(picks.length).toBeGreaterThan(generateWorkout(state(), 'full', { now: NOW, minutes: 60 }).length)
  })
})

describe('the shoulders\' lift', () => {
  beforeAll(loadMuscleRoles)
  const shoulderLifts = picks => picks.filter(p => planLift(p.id)?.p.includes('shoulders'))
  const aims = id => Object.entries(partCreditOf({ id })).filter(([, v]) => v >= 1).map(([n]) => n)
  it('is aimed at the side or the rear delts alone: no front raise, Cuban press or upright row', () => {
    for (const type of ['full', 'push', 'upper', 'pull']) for (const opts of [{}, { count: 10 }, { minutes: 90 }]) {
      for (const p of shoulderLifts(generateWorkout(state(), type, opts)).filter(p => planLift(p.id).kind === 'iso')) {
        expect([['Side delts'], ['Rear delts']], `${type} ${EXIDX[p.id].n}`).toContainEqual(aims(p.id))
      }
    }
  })
  it('goes to the side delts on a day with no history to say otherwise', () => {
    const lift = shoulderLifts(generateWorkout(state(), 'full', { minutes: 75 })).find(p => planLift(p.id).kind === 'iso')
    expect(aims(lift.id)).toEqual(['Side delts'])
  })
})
