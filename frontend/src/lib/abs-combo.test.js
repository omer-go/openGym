import { describe, expect, it } from 'vitest'
import {
  ABS_STYLES, ABS_STAPLES, ABS_SPOTS, ABS_ITEMS, ABS_COMBO_MAX, absStyleOf, absGearOf, absPositionOf,
  absCandidates, absSpotsOpen, absStylesFor, absOrder, randomAbsCombo, swapAbsExercise, resizeAbsCombo,
  ABS_DAY_COMBO, absTurn, absStationTurn, seededRandom, absDayCandidates, absDayCombo, weightedAbs,
} from './abs-combo.js'
import { EXIDX } from './exercises.js'
import { primaryMuscleOf } from './strength-exercises.js'

const state = (over = {}) => ({ unit: 'kg', workouts: [], exWeights: {}, routines: [], ...over })
const session = (d, ids) => ({ id: 'w' + d, d, name: 'x', entries: ids.map(id => ({ id, target: { reps: 15 }, sets: [{ w: 0, r: 15, done: true }] })) })
// A repeatable stand-in for Math.random.
const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const gear = id => absGearOf(EXIDX[id])
const POS = ['hang', 'stand', 'kneel', 'bench', 'seat', 'back', 'side', 'front']
const pos = id => POS.indexOf(absPositionOf(EXIDX[id]))

describe('abs staples', () => {
  it('are catalogue abs exercises of a style, done with the gear they are listed under', () => {
    for (const [g, ids] of Object.entries(ABS_STAPLES)) {
      for (const id of ids) {
        const ex = EXIDX[id]
        expect(ex, id).toBeTruthy()
        expect(primaryMuscleOf(ex)?.slug, ex.n).toBe('abs')
        expect(absStyleOf(ex), ex.n).toBeTruthy()
        expect(absGearOf(ex), ex.n).toBe(g)
      }
    }
  })
  it('give the floor a few of every style, enough for the longest floor combo', () => {
    for (const style of ABS_STYLES) expect(ABS_STAPLES.floor.filter(id => absStyleOf(EXIDX[id]) === style).length, style).toBeGreaterThanOrEqual(3)
  })
})

describe('absStyleOf', () => {
  it('reads the style from the name', () => {
    expect(absStyleOf({ n: 'cable kneeling crunch' })).toBe('crunch')
    expect(absStyleOf({ n: 'reverse crunch' })).toBe('lower')
    expect(absStyleOf({ n: 'bicycle crunch' })).toBe('twist')
    expect(absStyleOf({ n: 'side plank' })).toBe('twist')
    expect(absStyleOf({ n: 'front plank' })).toBe('brace')
    expect(absStyleOf({ n: 'my core thing', cat: 'isometric' })).toBe('brace')
    expect(absStyleOf({ n: 'air bike' })).toBe('twist')
    expect(absStyleOf({ n: 'bottoms-up' })).toBe('lower')
    expect(absStyleOf({ n: 'lying toe tap' })).toBe('lower')
    expect(absStyleOf({ n: 'inchworm' })).toBe(null)
  })
})

describe('absGearOf', () => {
  it('tells the floor, what you carry and where you stay apart', () => {
    expect(absGearOf({ n: 'crunch floor', eq: 'body weight' })).toBe('floor')
    expect(absGearOf({ n: 'leg raise dragon flag', eq: 'body weight' })).toBe('bench')
    expect(absGearOf({ n: 'hanging leg raise', eq: 'body weight' })).toBe('bar')
    expect(absGearOf({ n: 'weighted hanging leg-hip raise', eq: 'weighted' })).toBe('bar')
    expect(absGearOf({ n: 'captains chair leg raise', eq: 'body weight' })).toBe('chair')
    expect(absGearOf({ n: 'decline crunch', eq: 'body weight' })).toBe('bench')
    expect(absGearOf({ n: 'lever decline sit up', eq: 'leverage machine' })).toBe('machine')
    expect(absGearOf({ n: 'cable hanging leg raise', eq: 'cable' })).toBe('cable')
    expect(absGearOf({ n: 'dumbbell side bend', eq: 'dumbbell' })).toBe('dumbbell')
    expect(absGearOf({ n: 'weighted crunch', eq: 'weighted' })).toBe('plate')
    expect(ABS_ITEMS).toContain('plate')
    expect(ABS_ITEMS).not.toContain('cable')
  })
})

describe('absPositionOf', () => {
  it('places the body', () => {
    expect(absPositionOf({ n: 'hanging knee raise' })).toBe('hang')
    expect(absPositionOf({ n: 'cable reverse woodchop', eq: 'cable' })).toBe('stand')
    expect(absPositionOf({ n: 'cable kneeling crunch', eq: 'cable' })).toBe('kneel')
    expect(absPositionOf({ n: 'standing wheel rollerout' })).toBe('stand')
    expect(absPositionOf({ n: 'wheel rollerout' })).toBe('kneel')
    expect(absPositionOf({ n: 'russian twist' })).toBe('seat')
    expect(absPositionOf({ n: 'dead bug' })).toBe('back')
    // Both start on your back, though they end sitting up.
    expect(absPositionOf({ n: 'v up' })).toBe('back')
    expect(absPositionOf({ n: 'tuck crunch' })).toBe('back')
    expect(absPositionOf({ n: 'side plank' })).toBe('side')
    expect(absPositionOf({ n: 'front plank' })).toBe('front')
  })
  it('orders a combo off the bar first and down to the plank last', () => {
    expect(absOrder(['0463', '0274', '0472', '0687'])).toEqual(['0472', '0687', '0274', '0463'])
    // The machine before the floor, though you sit at both.
    expect(absOrder(['0687', '1453', '0463'])).toEqual(['1453', '0687', '0463'])
  })
})

describe('absStylesFor', () => {
  it('takes every style once before any twice, in ABS_STYLES order', () => {
    expect(absStylesFor(4, seeded())).toEqual(ABS_STYLES)
    const six = absStylesFor(6, seeded(7))
    expect(six.slice(0, 4)).toEqual(ABS_STYLES)
    expect(new Set(six.slice(4)).size).toBe(2)
  })
})

describe('randomAbsCombo', () => {
  it('stays in one spot: the floor and at most one other gear, a machine just once', () => {
    for (const spot of ABS_SPOTS) {
      for (let seed = 1; seed < 30; seed++) {
        for (const count of [2, 4, 6, 8]) {
          const { ids, gear: g } = randomAbsCombo(state(), { spot, count, random: seeded(seed * 31 + count) })
          expect(ids, spot).toHaveLength(count)
          expect(new Set(ids).size).toBe(count)
          const gears = new Set(ids.map(gear))
          gears.delete('floor')
          expect([...gears], spot + ' ' + ids).toEqual(g === 'floor' ? [] : [g])
          expect(ids.filter(id => gear(id) === 'machine').length).toBeLessThanOrEqual(1)
        }
      }
    }
  })
  it('keeps to the spot asked for', () => {
    for (let seed = 1; seed < 20; seed++) {
      expect(randomAbsCombo(state(), { spot: 'floor', random: seeded(seed) }).ids.every(id => gear(id) === 'floor')).toBe(true)
      const cable = randomAbsCombo(state(), { spot: 'cable', random: seeded(seed) })
      expect(cable.gear).toBe('cable')
      expect(cable.ids.some(id => gear(id) === 'cable')).toBe(true)
      expect(ABS_ITEMS).toContain(randomAbsCombo(state(), { spot: 'item', random: seeded(seed) }).gear)
      expect(['bar', 'chair']).toContain(randomAbsCombo(state(), { spot: 'bar', random: seeded(seed) }).gear)
    }
  })
  it('gives about half the combo to its gear', () => {
    for (let seed = 1; seed < 20; seed++) {
      const { ids } = randomAbsCombo(state(), { spot: 'cable', count: 6, random: seeded(seed) })
      expect(ids.filter(id => gear(id) === 'cable').length).toBe(3)
    }
  })
  it('runs the station first, then in body order', () => {
    const atStation = id => !['floor', ...ABS_ITEMS].includes(gear(id))
    for (let seed = 1; seed < 40; seed++) {
      const { ids } = randomAbsCombo(state(), { count: 6, random: seeded(seed) })
      const station = ids.filter(atStation)
      expect(ids.slice(0, station.length), ids.join()).toEqual(station)
      const ranks = ids.slice(station.length).map(pos)
      expect(ranks, ids.join()).toEqual([...ranks].sort((a, b) => a - b))
    }
  })
  it('a floor combo of four has one of each style', () => {
    for (let seed = 1; seed < 30; seed++) {
      const { ids } = randomAbsCombo(state(), { spot: 'floor', random: seeded(seed) })
      expect(new Set(ids.map(id => absStyleOf(EXIDX[id]))).size).toBe(4)
    }
  })
  it('keeps the count between two and the most a combo takes', () => {
    expect(randomAbsCombo(state(), { count: 1, random: seeded() }).ids).toHaveLength(2)
    expect(randomAbsCombo(state(), { count: 50, random: seeded() }).ids).toHaveLength(ABS_COMBO_MAX)
  })
  it('is not the same combo every time', () => {
    const seen = new Set(Array.from({ length: 20 }, (_, k) => randomAbsCombo(state(), { random: seeded(k + 1) }).ids.join()))
    expect(seen.size).toBeGreaterThan(10)
  })
  it('often brings back the abs exercises you have logged, and their gear', () => {
    const mine = ['0872', '0274', '0687', '0463']
    const S = state({ workouts: [session('2026-09-01', mine)] })
    expect(absCandidates(S).filter(c => c.known).map(c => c.id).sort()).toEqual([...mine].sort())
    let known = 0
    for (let seed = 1; seed <= 40; seed++) known += randomAbsCombo(S, { spot: 'floor', random: seeded(seed) }).ids.filter(id => mine.includes(id)).length
    expect(known / 160).toBeGreaterThan(0.45)
    const cableFan = state({ workouts: [session('2026-09-01', ['0175', '0243', '8193', '1202'])] })
    let cable = 0
    for (let seed = 1; seed <= 40; seed++) if (randomAbsCombo(cableFan, { random: seeded(seed) }).gear === 'cable') cable++
    expect(cable).toBeGreaterThan(10)
  })
  it('a shuffle steers clear of the combo it replaces', () => {
    for (let seed = 1; seed < 20; seed++) {
      const first = randomAbsCombo(state(), { spot: 'floor', random: seeded(seed) }).ids
      const next = randomAbsCombo(state(), { spot: 'floor', avoid: first, random: seeded(seed + 100) }).ids
      expect(next.filter(id => first.includes(id))).toEqual([])
    }
  })
  it('leaves out the exercises you skip, and the spots left with none', () => {
    const skipEx = Object.values(ABS_STAPLES).flat().filter(id => id !== '0463' && id !== '0276')
    expect([...randomAbsCombo(state({ skipEx }), { random: seeded() }).ids].sort()).toEqual(['0276', '0463'])
    expect(absSpotsOpen(state({ skipEx }))).toEqual(['any', 'floor'])
    expect(randomAbsCombo(state({ skipEx }), { spot: 'cable' })).toEqual({ ids: [], gear: null })
    expect(absSpotsOpen(state())).toEqual(ABS_SPOTS)
  })
})

describe('swapAbsExercise', () => {
  it('swaps one for the same style and gear, leaving the rest', () => {
    const ids = ['0472', '0175', '0687', '0463']
    for (let seed = 1; seed < 20; seed++) {
      const out = swapAbsExercise(state(), ids, 0, { random: seeded(seed) })
      expect(out.slice(1)).toEqual(ids.slice(1))
      expect(out[0]).not.toBe('0472')
      expect(gear(out[0])).toBe('bar')
      expect(absStyleOf(EXIDX[out[0]])).toBe('lower')
      const floor = swapAbsExercise(state(), ids, 3, { random: seeded(seed) })
      expect(['floor', 'bar', 'cable']).toContain(gear(floor[3]))
      expect(new Set(floor).size).toBe(4)
    }
  })
  it('never brings in a second machine', () => {
    for (let seed = 1; seed < 20; seed++) {
      const out = swapAbsExercise(state(), ['1452', '0274', '0687'], 0, { random: seeded(seed) })
      expect(gear(out[0])).not.toBe('machine')
    }
  })
})

describe('resizeAbsCombo', () => {
  it('adds at the bottom and takes the last off, so + then − gives back the combo', () => {
    for (const spot of ['floor', 'cable', 'item', 'machine']) {
      for (let seed = 1; seed < 20; seed++) {
        const { ids, gear: g } = randomAbsCombo(state(), { spot, count: 4, random: seeded(seed) })
        const six = resizeAbsCombo(state(), resizeAbsCombo(state(), ids, g, 5, { random: seeded(seed + 50) }), g, 6, { random: seeded(seed) })
        expect(six, spot).toHaveLength(6)
        expect(six.slice(0, 4), spot).toEqual(ids)
        expect(resizeAbsCombo(state(), resizeAbsCombo(state(), six, g, 5), g, 4)).toEqual(ids)
        expect(resizeAbsCombo(state(), ids, g, 3)).toEqual(ids.slice(0, 3))
      }
    }
  })
  it('adds the gear to about half, a machine once, and only floor besides', () => {
    for (let seed = 1; seed < 20; seed++) {
      let { ids } = randomAbsCombo(state(), { spot: 'cable', count: 2, random: seeded(seed) })
      for (let n = 3; n <= ABS_COMBO_MAX; n++) {
        ids = resizeAbsCombo(state(), ids, 'cable', n, { random: seeded(seed * n) })
        expect(ids.filter(id => gear(id) === 'cable').length).toBe(Math.ceil(n / 2))
        expect(ids.every(id => ['cable', 'floor'].includes(gear(id)))).toBe(true)
      }
      const machine = randomAbsCombo(state(), { spot: 'machine', count: 2, random: seeded(seed) })
      const eight = resizeAbsCombo(state(), machine.ids, 'machine', 8, { random: seeded(seed) })
      expect(eight.filter(id => gear(id) === 'machine')).toHaveLength(1)
    }
  })
  it('adds the style the combo lacks', () => {
    const style = id => absStyleOf(EXIDX[id])
    const three = ABS_STYLES.slice(0, 3).map(s => ABS_STAPLES.floor.find(id => style(id) === s))
    const four = resizeAbsCombo(state(), three, 'floor', 4, { random: seeded() })
    expect(style(four[3])).toBe(ABS_STYLES[3])
  })
})

describe('the abs turns of one-tap days', () => {
  const NOW = new Date(2026, 8, 15, 12).getTime()
  const done = (d, entries) => ({ id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(), entries })
  const lift = (id, target = {}) => ({ id, target: { reps: 12, ...target }, sets: [{ w: 20, r: 12, done: true }] })
  const combo = id => lift(id, { sgCombo: true, sgKind: 'strength' })

  it('start with a combo, and take turns with a weighted lift after that', () => {
    expect(absTurn(state(), NOW)).toBe('combo')
    expect(absTurn(state({ workouts: [done('2026-09-12', [combo('0274'), combo('0463')])] }), NOW)).toBe('weighted')
    expect(absTurn(state({ workouts: [done('2026-09-12', [lift('0175')])] }), NOW)).toBe('combo')
  })
  it('go by the last workout with abs work in it, not by the last workout', () => {
    const workouts = [done('2026-09-10', [lift('0025'), combo('0274'), combo('0463')]), done('2026-09-13', [lift('0043')])]
    expect(absTurn(state({ workouts }), NOW)).toBe('weighted')
    workouts.push(done('2026-09-14', [lift('0175')]))
    expect(absTurn(state({ workouts }), NOW)).toBe('combo')
  })
  it('count abs sets you ticked only, and nothing after the day being built', () => {
    const skipped = { ...lift('0175'), sets: [{ w: 20, r: 12, done: false }] }
    expect(absTurn(state({ workouts: [done('2026-09-12', [combo('0274')]), done('2026-09-13', [skipped])] }), NOW)).toBe('weighted')
    expect(absTurn(state({ workouts: [done('2026-09-12', [combo('0274')]), done('2026-09-16', [lift('0175')])] }), NOW)).toBe('weighted')
  })

  const styleOf = id => absStyleOf(EXIDX[id])
  it('build the combo from body-weight floor exercises of different styles, the same for the same seed', () => {
    for (let seed = 0; seed < 40; seed++) {
      const ids = absDayCombo(state(), { seed, now: NOW })
      expect(ids).toHaveLength(ABS_DAY_COMBO)
      for (const id of ids) {
        expect(EXIDX[id].eq, EXIDX[id].n).toBe('body weight')
        expect(gear(id)).toBe('floor')
      }
      expect(new Set(ids.map(styleOf)).size).toBe(ABS_DAY_COMBO)
      expect(absDayCombo(state(), { seed, now: NOW })).toEqual(ids)
    }
    expect(new Set(Array.from({ length: 10 }, (_, seed) => absDayCombo(state(), { seed }).join())).size).toBeGreaterThan(1)
  })
  // Two of each style on the floor, none of them a staple but the planks, and five at a station.
  const LIST = ['8194', '6002', '0001', '4009', '0443', '0003', '0463', '0276']
  const KIT = ['0472', '9819', '5107', '0277', '0282']
  it('takes only your list, logged or not, and the staples for a style it has none of', () => {
    const st = state({ workouts: [done('2026-09-01', [lift('0872'), lift('0274')])] })
    expect(absDayCandidates(st, [...LIST, ...KIT, '0175', '0025']).map(c => c.id)).toEqual([...LIST, ...KIT])
    const noBrace = absDayCandidates(st, LIST.filter(id => styleOf(id) !== 'brace'))
    expect(noBrace.filter(c => c.style === 'brace').length).toBeGreaterThan(0)
    expect(noBrace.filter(c => c.style !== 'brace').every(c => LIST.includes(c.id))).toBe(true)
    expect(absDayCandidates({ ...st, skipEx: ['8194'] }, LIST).map(c => c.id)).not.toContain('8194')
  })
  it('comes to what you never did first, then to what you did longest ago, and steps along with shift', () => {
    const only = style => LIST.filter(id => styleOf(id) === style)
    const firsts = ABS_STYLES.map(s => only(s)[0]), seconds = ABS_STYLES.map(s => only(s)[1])
    const opts = { pool: LIST, now: NOW }
    const one = state({ workouts: [done('2026-09-01', firsts.map(combo))] })
    expect(absDayCombo(one, opts).sort()).toEqual([...seconds].sort())
    const two = state({ workouts: [...one.workouts, done('2026-09-08', seconds.map(combo))] })
    expect(absDayCombo(two, opts).sort()).toEqual([...firsts].sort())
    expect(absDayCombo(two, { ...opts, avoid: firsts }).sort()).toEqual([...seconds].sort())
    expect(absDayCombo(two, { ...opts, shift: 1 }).sort()).toEqual([...seconds].sort())
  })
  it('has one station exercise every other combo, first, in a gym only', () => {
    const opts = { pool: [...LIST, ...KIT], now: NOW }
    const floorDone = state({ workouts: [done('2026-09-08', [combo('0463'), combo('0001')])] })
    expect(absStationTurn(state(), NOW)).toBe(false)
    expect(absStationTurn(floorDone, NOW)).toBe(true)
    const ids = absDayCombo(floorDone, opts)
    expect(KIT).toContain(ids[0])
    expect(ids.slice(1).map(gear)).toEqual(['floor', 'floor', 'floor'])
    expect(new Set(ids.map(styleOf)).size).toBe(ABS_DAY_COMBO)
    for (const has of [['db', 'bw'], ['bw']]) expect(absDayCombo(floorDone, { ...opts, has }).every(id => gear(id) === 'floor')).toBe(true)
    // A weighted lift between them leaves the turn where it was; a station combo passes it on.
    const then = w => state({ workouts: [...floorDone.workouts, w] })
    expect(absStationTurn(then(done('2026-09-10', [lift('0175')])), NOW)).toBe(true)
    expect(absStationTurn(then(done('2026-09-10', ids.map(combo))), NOW)).toBe(false)
  })
  it('brings up every exercise of the list in time', () => {
    let st = state()
    const seen = new Set()
    for (let d = 1; d <= 12; d++) {
      const now = new Date(2026, 7, d, 12).getTime(), iso = `2026-08-${String(d).padStart(2, '0')}`
      const ids = absDayCombo(st, { pool: [...LIST, ...KIT], seed: d, now })
      ids.forEach(id => seen.add(id))
      st = state({ workouts: [...st.workouts, done(iso, ids.map(combo))] })
    }
    expect([...seen].sort()).toEqual([...LIST, ...KIT].sort())
  })
  it('seededRandom repeats itself for a seed and stays in [0, 1)', () => {
    const a = seededRandom(7), b = seededRandom(7)
    for (let i = 0; i < 50; i++) {
      const x = a()
      expect(x).toBe(b())
      expect(x >= 0 && x < 1).toBe(true)
    }
  })

  const POOL = ['0463', '0274', '0175', '1452', '3449', '0407']
  it('pick a weighted lift for the single: never a body-weight one, the gear allowed', () => {
    expect(weightedAbs(state(), POOL)).toBe('0175')
    expect(weightedAbs(state(), POOL, { has: ['db', 'bw'] })).toBe('3449')
    expect(weightedAbs(state(), POOL, { has: ['bw'] })).toBe(null)
    expect(weightedAbs(state(), ['0463', '0274'])).toBe(null)
  })
  it('lean to the logged lift done longest ago, pass over the last sessions\' and step along with shift', () => {
    const st = state({ workouts: [done('2026-09-01', [lift('1452')]), done('2026-09-08', [lift('0175')])] })
    expect(weightedAbs(st, POOL)).toBe('1452')
    expect(weightedAbs(st, POOL, { avoid: ['1452'] })).toBe('0175')
    expect(weightedAbs(st, POOL, { shift: 1 })).toBe('0175')
    expect(weightedAbs(st, POOL, { avoid: POOL })).toBe('1452')
  })
})
