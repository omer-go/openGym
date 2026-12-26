// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { repsEach } from './workout-model.js'
import { setRepsText, repsUnit } from './history.js'
import { exerciseHistory } from './exercise-history.js'
import { perSetSessions } from './per-set.js'
import { lastTopSet } from './add-exercise.js'
import { setsLine } from '../sheets.jsx'

const one = (r, done = true, w = 40) => ({ w, r, done })
const sided = (l, r, ld = true, rd = true, w = 40) => ({ w, r: l + r, done: ld && rd, sides: { L: one(l, ld, w), R: one(r, rd, w) } })

describe('the reps of a per-side set, as each side did them', () => {
  it('repsEach averages the sides done, and leaves any other set alone', () => {
    expect(repsEach({ w: 60, r: 8, done: true })).toBe(8)
    expect(repsEach(sided(6, 6))).toBe(6)
    expect(repsEach(sided(8, 7))).toBe(7.5)
    expect(repsEach(sided(8, 7, true, false))).toBe(8)
    expect(repsEach(sided(8, 8, false, false))).toBe(8)
    expect(repsEach(undefined)).toBe(0)
  })

  it('setRepsText says per side, both sides when they differ, and a dash for one not done', () => {
    expect(setRepsText({ r: 8 })).toBe('8')
    expect(setRepsText({ r: null })).toBe('–')
    expect(setRepsText(sided(6, 6))).toBe('6/side')
    expect(setRepsText(sided(10, 9))).toBe('L 10 / R 9')
    expect(setRepsText(sided(10, 10, true, false))).toBe('L 10 / R –')
    expect(repsUnit(false)).toBe('reps')
    expect(repsUnit(true)).toBe('reps/side')
  })

  it('the finish summary line prints them the same way', () => {
    expect(setsLine([sided(6, 6), sided(6, 6)], 'lb')).toBe('40 lb × 6, 6/side')
    expect(setsLine([sided(6, 6), sided(6, 5)], 'lb')).toBe('40 lb × 6/side, L 6 / R 5')
    expect(setsLine([sided(6, 6, true, true, 35), sided(6, 6)], 'lb')).toBe('35×6/side · 40×6/side')
    expect(setsLine([{ w: 40, r: 6 }, { w: 40, r: 5, f: true }], 'lb')).toBe('40 lb × 6, 5 F')
  })

  it('history, sets and the last top set carry one side, not the total', () => {
    const S = { unit: 'lb', workouts: [{ id: 'a', d: '2026-09-01', start: 1, entries: [{ id: '0001', target: { mode: 'reps', side: true }, sets: [sided(12, 12, true, true, 0)] }] }] }
    expect(exerciseHistory(S, '0001')).toMatchObject({ metric: 'reps', best: 12, perSide: true })
    expect(perSetSessions(S.workouts, '0001', { metric: 'reps' })[0].sets[0].y).toBe(12)
    expect(setRepsText(lastTopSet(S, '0001'))).toBe('12/side')
  })
})
