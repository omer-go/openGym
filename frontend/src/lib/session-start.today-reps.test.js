// Reps picked for today in a running workout (buildPlannedEntry `typedReps`): the open rows and the
// target take them, and `planned`, the range the lift progresses in, stays what it was.
import { describe, expect, it } from 'vitest'
import { buildPlannedEntry, buildSetupEntry } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { isWarmupRow } from './workout-model.js'

const BENCH = '0025'
const work = e => e.sets.filter(s => !isWarmupRow(s))
const reps = e => work(e).map(s => s.r)
const state = () => ({ unit: 'kg', exWeights: {}, routines: [], workouts: [] })
const range = { id: BENCH, sets: 3, reps: 12, repsMin: 8, weight: 40, prog: 'double' }
let day = 0
const finish = (st, entry) => {
  day++
  const active = { id: 'w' + day, d: `2026-08-${String(day).padStart(2, '0')}`, start: day * 1000, name: 'x', entries: [{ id: BENCH, ...entry, sets: entry.sets.map(s => ({ ...s, done: true })) }] }
  st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
}

describe('reps picked for today', () => {
  it('open a lift never logged, and leave its range', () => {
    const e = buildPlannedEntry(state(), range, null, { typedReps: 10 })
    expect(reps(e)).toEqual([10, 10, 10])
    expect(e.target.reps).toBe(10)
    expect(e.planned).toEqual({ sets: 3, reps: 12, repsMin: 8, weight: 40 })
    expect(e.plan.why[0]).toBe('Your reps for today, set by you.')
  })

  it('go on from there next time, above and below the bottom of the range', () => {
    for (const n of [10, 6]) {
      const st = state()
      finish(st, buildPlannedEntry(st, range, null, { typedReps: n }))
      const next = buildPlannedEntry(st, range, null)
      expect(next.plan.why[0]).not.toContain('Plan changed')
      expect(next.target.weight).toBe(40)
      expect(next.target.reps).toBeGreaterThan(n)
      expect(next.target.reps).toBeLessThanOrEqual(12)
    }
  })

  it('stand for every set of a triple progression', () => {
    const triple = { ...range, prog: 'triple', setsMax: 5 }
    const st = state()
    finish(st, buildPlannedEntry(st, triple, null))
    const own = buildPlannedEntry(st, triple, null)
    expect(own.target.rowReps).toBeTruthy()
    const e = buildPlannedEntry(st, triple, null, { typedReps: 11 })
    expect(new Set(reps(e))).toEqual(new Set([11]))
    expect(e.target.rowReps).toBeUndefined()
    expect(e.planned).toEqual(own.planned)
  })

  it('are each arm\'s half on a per-side lift', () => {
    const e = buildPlannedEntry(state(), { ...range, side: true, reps: 24, repsMin: 16 }, null, { typedReps: 20 })
    expect(reps(e)).toEqual([20, 20, 20])
    expect(work(e)[0].sides?.L.r ?? 10).toBe(10)
    expect(e.planned).toMatchObject({ reps: 24, repsMin: 16 })
  })

  it('hold in a routine kept out of progression too', () => {
    const e = buildPlannedEntry(state(), range, null, { noProg: true, typedReps: 10 })
    expect(reps(e)).toEqual([10, 10, 10])
    expect(e.target.reps).toBe(10)
    expect(e.plan.kind).toBe('off')
    expect(e.planned).toMatchObject({ reps: 12, repsMin: 8 })
  })
})

describe('a lift put into a one-tap workout from its settings', () => {
  it('takes the reps picked beside the range, and none picked leaves them to the rule', () => {
    const picked = buildSetupEntry(state(), range, range, 10)
    expect(reps(picked)).toEqual([10, 10, 10])
    expect(picked.planned).toMatchObject({ reps: 12, repsMin: 8 })
    // A range edited on the sheet is no pick: 15 is its new top, not today's reps.
    const st = state()
    finish(st, buildPlannedEntry(st, range, null))
    const edited = buildSetupEntry(st, { ...range, reps: 15 }, range, null)
    expect(edited.planned).toMatchObject({ reps: 15, repsMin: 8 })
    expect(edited.plan.typedReps).toBeUndefined()
    expect(edited.target.reps).toBeLessThan(15)
  })
})
