import { describe, it, expect } from 'vitest'
import { doneExercises, lastDone, doneWorkouts, sortDone, doneBest } from './done-exercises.js'
import { exerciseHistory } from './exercise-history.js'

const DAY = 86400000
const T0 = Date.UTC(2026, 0, 5, 10)
const iso = i => new Date(T0 + i * DAY).toISOString().slice(0, 10)
const entry = (id, rows) => ({ id, target: { mode: 'reps' }, sets: rows })
const session = (i, ...entries) => ({ id: 'w' + i, d: iso(i), start: T0 + i * DAY, entries })
const set = (w, r, done = true) => ({ w, r, done })

describe('doneExercises', () => {
  it('is empty with nothing logged', () => {
    for (const S of [{}, { workouts: [] }, undefined]) expect(doneExercises(S).size).toBe(0)
    expect(lastDone(doneExercises({}))).toBe(null)
  })

  it('counts an exercise only by completed working sets', () => {
    const S = { workouts: [session(0, entry('bench', [{ w: 20, r: 10, done: true, phase: 'warmup' }]), entry('squat', [set(60, 5, false)]), entry('row', [set(40, 8)]))] }
    expect([...doneExercises(S).keys()]).toEqual(['row'])
  })

  it('counts a workout once however often the exercise comes up in it', () => {
    const S = { workouts: [session(0, entry('bench', [set(60, 5)]), entry('bench', [set(50, 8)]))] }
    expect(doneExercises(S).get('bench').count).toBe(1)
  })

  it('takes the latest day by time, not by stored order', () => {
    const S = { workouts: [session(5, entry('bench', [set(60, 5)])), session(2, entry('bench', [set(60, 5)]), entry('row', [set(40, 8)]))] }
    const done = doneExercises(S)
    expect(done.get('bench')).toMatchObject({ count: 2, d: iso(5) })
    expect(lastDone(done)).toBe(iso(5))
    expect(doneWorkouts(done)).toBe(2)
  })

  it('survives a workout with no entries, and one with no usable date', () => {
    const S = { workouts: [null, { id: 'x' }, { id: 'y', entries: [null, entry('bench', [set(60, 5)])] }] }
    expect(doneExercises(S).get('bench').count).toBe(1)
  })

  it('agrees with the history sheet on the count and the best', () => {
    const S = { workouts: [session(0, entry('bench', [set(60, 5)])), session(1, entry('bench', [set(0, 5)]), entry('bench', [set(70, 3, false)])), session(2, entry('pull', [set(0, 9)]))] }
    const done = doneExercises(S)
    for (const id of ['bench', 'pull']) {
      const h = exerciseHistory(S, id)
      expect(done.get(id).count).toBe(h.total)
      expect(doneBest(S, done.get(id))).toEqual({ metric: h.metric, best: h.best })
    }
    expect(doneBest(S, done.get('pull'))).toEqual({ metric: 'reps', best: 9 })
  })
})

describe('sortDone', () => {
  const list = [{ id: 'a', count: 1, d: '2026-01-03', t: 3 }, { id: 'b', count: 4, d: '2026-01-01', t: 1 }, { id: 'c', count: 4, d: '2026-01-03', t: 2 }]
  it('puts the last day first, the most done of it ahead', () => expect(sortDone(list, 'recent').map(x => x.id)).toEqual(['c', 'a', 'b']))
  it('puts the most done first, the latest of it ahead', () => expect(sortDone(list, 'most').map(x => x.id)).toEqual(['c', 'b', 'a']))
})
