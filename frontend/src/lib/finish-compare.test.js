import { describe, it, expect } from 'vitest'
import { finishCompare, trendOf } from './finish-compare.js'

const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const routine = { id: 'r1', name: 'A', prog: 'linear', ex: [{ id: 'bench', sets: 3, reps: 5, weight: 60, mode: 'reps' }] }
const workout = (id, d, sets, more = {}) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'),
  entries: [{ id: 'bench', rid: 'r1', target: { ...routine.ex[0] }, sets }], ...more })

describe('last time and next time on the finish summary (#324)', () => {
  it('compares by the heaviest set, then by reps', () => {
    expect(trendOf([set(62.5, 5)], [set(60, 6)])).toBe(1)
    expect(trendOf([set(60, 5), set(60, 5)], [set(60, 5), set(60, 6)])).toBe(-1)
    expect(trendOf([set(60, 5)], [set(60, 5)])).toBe(0)
    expect(trendOf([set(60, 5)], null)).toBeNull()
  })
  it('finds the previous session of the exercise and leaves warm-ups out', () => {
    const prev = workout('w1', '2026-10-01', [set(20, 5, { phase: 'warmup' }), set(60, 5), set(60, 5), set(60, 4)])
    const now = workout('w2', '2026-10-03', [set(60, 5), set(60, 5), set(60, 5)])
    const st = { unit: 'kg', routines: [routine], workouts: [prev, now], exWeights: {} }
    const [row] = finishCompare(st, now)
    expect(row.last).toEqual([{ w: 60, r: 5 }, { w: 60, r: 5 }, { w: 60, r: 4 }])
    expect(row.trend).toBe(1)
    expect(row.next).toBeTruthy()
    expect(row.next.w).toBeGreaterThanOrEqual(60)
  })
  it('a first time has no last, and a workout out of progression has no next', () => {
    const now = workout('w1', '2026-10-03', [set(60, 5)], { noProg: true })
    const [row] = finishCompare({ unit: 'kg', routines: [routine], workouts: [now] }, now)
    expect(row.last).toBeNull()
    expect(row.trend).toBeNull()
    expect(row.next).toBeNull()
  })
  it('a per-side lift keeps its sides, counts a half-done set, and says its next reps are per side', () => {
    const side = (l, r, rd = true) => ({ w: 60, r: l + r, done: rd, sides: { L: set(60, l), R: { w: 60, r, done: rd } } })
    const cfg = { ...routine.ex[0], reps: 10, side: true }
    const rt = { ...routine, ex: [cfg] }
    const per = (id, d, sets) => { const w = workout(id, d, sets); w.entries[0].target = { ...cfg }; return w }
    const prev = per('w1', '2026-10-01', [side(5, 5)]), now = per('w2', '2026-10-03', [side(5, 5), side(5, 5, false)])
    const [row] = finishCompare({ unit: 'kg', routines: [rt], workouts: [prev, now], exWeights: {} }, now)
    expect(row.today.map(s => s.r)).toEqual([10, 5])
    expect(row.today[0].sides).toEqual(now.entries[0].sets[0].sides)
    expect(row.next.side).toBe(true)
  })
  it('a lift switched to per side is compared by the reps of each side', () => {
    const side = { w: 60, r: 10, done: true, sides: { L: set(60, 5), R: set(60, 5) } }
    expect(trendOf([side], [set(60, 5)])).toBe(0)
    expect(trendOf([set(60, 6)], [side])).toBe(1)
  })
})
