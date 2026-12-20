import { describe, expect, it } from 'vitest'
import { weightTrend } from './weight-trend.js'

const NOW = Date.parse('2026-12-19T12:00:00')
const day = n => new Date(NOW - n * 864e5).toISOString().slice(0, 10)
// A weigh-in every other day, losing `perWeek` a week, ending at `last`.
const series = (perWeek, last = 74, days = 28) => Array.from({ length: days / 2 + 1 }, (_, i) => ({ d: day(i * 2), w: last + perWeek * (i * 2) / 7 }))

describe('the weight trend', () => {
  it('has nothing to say without a weigh-in', () => {
    expect(weightTrend([], { now: NOW })).toBe(null)
    expect(weightTrend(undefined, { now: NOW })).toBe(null)
  })
  it('shows the last seven days as one average, the latest weigh-in when none is that recent', () => {
    const t = weightTrend([{ d: day(1), w: 74 }, { d: day(3), w: 75 }, { d: day(20), w: 80 }], { now: NOW })
    expect(t.avg).toBeCloseTo(74.5)
    expect(t.n).toBe(2)
    expect(weightTrend([{ d: day(30), w: 80 }, { d: day(20), w: 79 }], { now: NOW }).avg).toBe(79)
  })
  it('gives no pace from two weigh-ins or from one week', () => {
    expect(weightTrend([{ d: day(1), w: 74 }, { d: day(10), w: 75 }], { now: NOW }).pace).toBe(null)
    expect(weightTrend([{ d: day(0), w: 74 }, { d: day(1), w: 74.2 }, { d: day(2), w: 74.4 }], { now: NOW }).pace).toBe(null)
  })
  it('reads the pace off four weeks of weigh-ins', () => {
    expect(weightTrend(series(0.3), { now: NOW }).perWeek).toBeCloseTo(-0.3, 2)
    expect(weightTrend(series(0.3), { now: NOW }).pace).toBe('gentle')
    expect(weightTrend(series(0.03), { now: NOW }).pace).toBe('steady')
    expect(weightTrend(series(-0.4), { now: NOW }).pace).toBe('up')
    expect(weightTrend(series(1.2), { now: NOW }).pace).toBe('fast')
  })
  it('calls a loss fast sooner while breastfeeding', () => {
    expect(weightTrend(series(0.7), { now: NOW }).pace).toBe('gentle')
    expect(weightTrend(series(0.7), { now: NOW, breastfeeding: true }).pace).toBe('fast')
  })
  it('judges pounds as pounds', () => {
    expect(weightTrend(series(1.5, 163), { now: NOW, unit: 'lb' }).pace).toBe('gentle')
    expect(weightTrend(series(1.5, 74), { now: NOW, unit: 'kg' }).pace).toBe('fast')
  })
  it('says how far the goal is', () => {
    expect(weightTrend([{ d: day(0), w: 74 }], { now: NOW, target: 66 }).toGo).toBe(8)
    expect(weightTrend([{ d: day(0), w: 74 }], { now: NOW }).toGo).toBe(null)
  })
  it('is not thrown by one odd weigh-in order or an empty entry', () => {
    const t = weightTrend([{ d: day(0), w: 74 }, null, { d: day(4), w: 0 }, { d: day(2), w: 75 }], { now: NOW })
    expect(t.n).toBe(2)
  })
})
