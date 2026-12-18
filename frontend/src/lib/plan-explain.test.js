import { describe, it, expect } from 'vitest'
import { explainPlan } from './plan-explain.js'
import { buildPlannedEntry } from './session-start.js'

// A cable overhead extension at 80 lb for 15, then 10 at the limit: the next session asks 12 of
// every set, and the sheet has to show where the 12 came from.
const ID = '1722'
const cfg = { id: ID, sets: 3, reps: 15, repsMin: 10, weight: 0, prog: 'double' }
const H = {
  unit: 'lb', exWeights: {}, routines: [],
  workouts: [{
    d: '2026-12-03',
    entries: [{ id: ID, target: { sets: 3, reps: 15, repsMin: 10, weight: 45 }, planned: { sets: 3, reps: 15, repsMin: 10, weight: 0 },
      sets: [{ w: 40, r: 15, rir: 4, done: true, warmup: true }, { w: 70, r: 15, rir: 3, done: true }, { w: 80, r: 15, rir: 1, done: true }, { w: 80, r: 10, rir: 0, done: true }] }],
  }],
}

describe('explainPlan', () => {
  it('shows the rule, the range, the reason and the session it came from', () => {
    const entry = { id: ID, ...buildPlannedEntry(H, cfg, null) }
    const x = explainPlan(H, entry)
    expect(x).toMatchObject({ policy: 'double', label: 'Double progression', range: { from: 10, to: 15 }, unit: 'lb' })
    expect(x.today).toMatchObject({ sets: 3, weight: 80, reps: 12 })
    expect(x.why[0]).toBe('Fell short at your limit, so {0} reps in every set this time.')
    expect(x.sessions).toHaveLength(1)
    expect(x.sessions[0]).toMatchObject({ d: '2026-12-03', weight: 80, ok: false })
    // Warm-ups are not the session.
    expect(x.sessions[0].rows.map(r => r.w)).toEqual([70, 80, 80])
    expect(x.facts).toContainEqual(['The weight goes up once every set reaches {0} reps.', 15])
    expect(x.facts).toContainEqual(['Last time at {0} {1}: weakest set {2} reps.', 80, 'lb', 10])
    expect(x.facts).toContainEqual(['Fewest reps in reserve in a set last time: {0}.', 0])
    expect(x.facts).toContainEqual(['Your sets at {0} {1} averaged {2} reps, so {3} is what every set can make.', 80, 'lb', 12.5, 12])
  })

  it('lists sessions newest first, at most n of them', () => {
    const more = { ...H, workouts: [
      { d: '2026-11-01', entries: [{ id: ID, target: { sets: 1, reps: 10 }, sets: [{ w: 60, r: 10, done: true }] }] },
      { d: '2026-11-10', entries: [{ id: ID, target: { sets: 1, reps: 10 }, sets: [{ w: 65, r: 10, done: true }] }] },
      ...H.workouts,
    ] }
    const entry = { id: ID, ...buildPlannedEntry(more, cfg, null) }
    expect(explainPlan(more, entry, null, 2).sessions.map(s => s.d)).toEqual(['2026-12-03', '2026-11-10'])
  })

  it('is null for an entry no rule decided', () => {
    expect(explainPlan(H, { id: ID, target: cfg, plan: null })).toBe(null)
    expect(explainPlan(H, { id: ID, target: cfg, plan: { policy: 'off', kind: 'off' } })).toBe(null)
  })
})
