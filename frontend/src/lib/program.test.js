import { beforeAll, describe, expect, it } from 'vitest'
import { MIN_DAY, DAY_NAME, adoptedShare, dayShare, isPlanProgram, newPlanProgram, weekChanges, programDayEntries, nextDayAt, earlyClash, isProgram, programShare, newProgram, programCalendar, programForecast, programLayout, programMonths, programOver, programSummary, programWeek, planAhead, minutesFor, sizeDay, suggestDay, weekOf } from './program.js'
import { MAX_GEN_COUNT, genDefaults, genSets, genSlotCount, pickSets, generatedEntries, generateWorkout, planPool } from './generate.js'
import { EXIDX } from './exercises.js'
import { entryWeights, groupCredit } from './coverage.js'
import { LEVELS } from './planner.js'
import { loadMuscleRoles } from './muscle-roles.js'
import { floorOf, weeklyTargetOf } from './goals.js'
import { equivalentsOf } from './equivalents.js'

const row = () => ({ w: 60, r: 8, done: true })
const session = (d, genType, ids = ['0025'], n = 3, start = 0) => ({
  id: 'w' + d + genType + start, d, start, name: 'x', genType,
  entries: ids.map(id => ({ id, target: { reps: 8 }, sets: Array.from({ length: n }, row) })),
})
const state = (over = {}) => ({ unit: 'kg', workouts: [], exWeights: {}, routines: [], weekStart: 1, ...over })
const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime()
const THU = at(2026, 9, 17)
const PPLF = newProgram('ppl-full-4', { weeks: 8, today: '2026-09-02' })

describe('a program', () => {
  it('starts from a template', () => {
    expect(PPLF).toEqual({ template: 'ppl-full-4', days: ['push', 'pull', 'legs', 'full'], startedAt: '2026-09-02', weeks: 8 })
    expect(newProgram('nope')).toBe(null)
    expect(isProgram(PPLF)).toBe(true)
    expect(isProgram({ days: ['arms'], startedAt: '2026-09-02' })).toBe(false)
  })
  it('moves to its next week once every day of one is done, and is over after its last', () => {
    const one = ['push', 'pull', 'legs', 'full'].map((k, i) => session('2026-09-0' + (3 + i), k))
    expect(weekOf(state({ program: PPLF }), THU)).toBe(1)
    expect(weekOf(state({ program: PPLF, workouts: one.slice(0, 3) }), THU)).toBe(1)
    expect(weekOf(state({ program: PPLF, workouts: one }), THU)).toBe(2)
    const short = { ...PPLF, weeks: 1 }
    expect(programOver(state({ program: short, workouts: one.slice(0, 3) }), THU)).toBe(false)
    expect(programOver(state({ program: short, workouts: one }), THU)).toBe(true)
  })
})

describe('the week of a program', () => {
  it('ticks the first day of a session’s kind; a skipped day stays open into the next week', () => {
    const st = state({ program: PPLF, workouts: [
      session('2026-09-11', 'push'),          // last week
      session('2026-09-14', 'pull'),
      session('2026-09-15', 'free'),          // no day of its kind
      session('2026-09-16', 'legs'),
    ] })
    const pw = programWeek(st, THU)
    expect(pw.week).toBe(1)
    expect(pw.items.map(it => !!it.w)).toEqual([true, true, true, false])
    expect(pw.done).toBe(3)
    expect(pw.next).toBe(3)
    expect(suggestDay(st, THU)).toBe('full')
  })
  it('two sessions of a kind fill two days of it, in order', () => {
    const p = newProgram('ppl-6', { today: '2026-09-14' })
    const st = state({ program: p, workouts: [session('2026-09-14', 'push', undefined, 3, 1), session('2026-09-15', 'push', undefined, 3, 2)] })
    const pw = programWeek(st, THU)
    expect(pw.items.map(it => !!it.w)).toEqual([true, false, false, true, false, false])
    expect(pw.next).toBe(1)
  })
  it('a session of a kind already done counts for the week after', () => {
    const st = state({ program: PPLF, workouts: [session('2026-09-14', 'push', undefined, 3, 1), session('2026-09-16', 'push', undefined, 3, 2)] })
    expect(programWeek(st, THU).done).toBe(1)
    expect(programLayout(st, '2026-09-14', THU).flatMap(d => d.items).filter(it => it.state === 'done')).toHaveLength(2)
  })
  it('leaves out sessions from before it started', () => {
    const st = state({ program: newProgram('full-3', { today: '2026-09-16' }), workouts: [session('2026-09-14', 'full')] })
    expect(programWeek(st, THU).done).toBe(0)
  })
  it('starts its next week once one is done, and has nothing next once over', () => {
    const three = ['14', '15', '16'].map(d => session('2026-09-' + d, 'full'))
    const st = state({ program: newProgram('full-3', { today: '2026-09-14' }), workouts: three })
    expect(programWeek(st, THU)).toMatchObject({ week: 2, done: 0, next: 0 })
    const over = state({ program: newProgram('full-3', { today: '2026-09-14', weeks: 1 }), workouts: three })
    expect(programWeek(over, THU)).toMatchObject({ week: 1, done: 3, next: null })
    expect(suggestDay(over, THU)).toBe(null)
  })
})

describe('sizing a day to the goal', () => {
  it('shares what a group lacks over the days forecast this week that train it', () => {
    const st = state({ program: PPLF, workouts: [session('2026-09-14', 'pull', ['0025'], 4)] })  // 4 chest sets
    // Push Thu, legs Sat; full falls next Monday. Chest lacks 10 of 14, and push is its only day left.
    const share = dayShare(st, 'push', THU)
    expect(share.chest).toBeCloseTo(10)
    expect(share.quads).toBeUndefined()
    // Quads lack all 12, but legs and full share them: 6 each, so legs takes at most 9.
    expect(dayShare(st, 'legs', THU).quads).toBeCloseTo(9)
  })
  it('never piles the week onto one day: a program started on a Saturday', () => {
    const sat = newProgram('full-3', { weeks: 8, today: '2026-09-19' })
    const st = state({ program: sat })
    const share = dayShare(st, 'full', at(2026, 9, 19))
    for (const [g, v] of Object.entries(share)) expect(v).toBeLessThanOrEqual(weeklyTargetOf(st, g) / 3 + 1e-9)
    expect(sizeDay(st, 'full', { now: at(2026, 9, 19) })).toBeLessThan(MAX_GEN_COUNT)
  })
  describe('with muscle roles', () => {
    beforeAll(loadMuscleRoles)
    // Sized in the order the generator picks, not the order the day runs in: counted back lifts
    // first, the shrugs filled the back before a curl was reached, and the pull day came to eleven,
    // four of them shrugs.
    it('a pull day is sized by what it picks first, not by its back lifts', () => {
      const st = state({ program: newProgram('ppl-3', { weeks: 8, today: '2026-09-14' }),
        workouts: [session('2026-09-14', 'push', ['0025', '0426', '0030', '5609', '0241'], 3)] })
      const now = at(2026, 9, 16)
      const n = sizeDay(st, 'pull', { now })
      expect(n).toBeLessThanOrEqual(7)
      const shrugs = generateWorkout(st, 'pull', { count: n, now }).filter(p => /shrug/i.test(EXIDX[p.id].n))
      expect(shrugs.length).toBeLessThanOrEqual(1)
    })
    // A day is as long as the planner builds it from its share: sizeDay counts it, and a day built
    // to that count is that day.
    it('a day is as long as the planner builds it', () => {
      const st = state({ program: newProgram('full-3', { weeks: 8, today: '2026-09-14' }),
        workouts: [session('2026-09-14', 'full', ['0025', '0043', '0652'], 3)] })
      const now = at(2026, 9, 16)
      const share = programShare(st, 'full', now)
      const n = sizeDay(st, 'full', { now })
      const picks = generateWorkout(st, 'full', { count: null, now, share }), own = picks.map(p => p.id)
      // An abs combo's exercises fill one slot between them (generate.js genSlotCount).
      expect(n).toBe(Math.max(MIN_DAY, genSlotCount(picks)))
      expect(generateWorkout(st, 'full', { count: n, now, share }).map(p => p.id)).toEqual(own)
      for (const k of [4, 7]) expect(genSlotCount(generateWorkout(st, 'full', { count: k, now, share }))).toBe(k)
    })
    // Each group to its own share, not 85% of the sum: that stopped a day at six with back,
    // biceps and hamstrings each a set or more short, chest over. Each lift counts the sets it
    // takes, extra sets for its group's share too.
    it('fills every group to its share', () => {
      // The strength goal's groups add up to about the 100 sets a week this was measured at
      const st = state({ program: newProgram('full-3', { weeks: 8, today: '2026-09-07' }), goals: { type: 'strength' },
        workouts: [session('2026-09-14', 'full', ['0025', '0043', '0426', '0241'], 4), session('2026-09-16', 'full', ['0652', '0085'], 3)] })
      const now = at(2026, 9, 18)
      const share = dayShare(st, 'full', now)
      const got = {}
      for (const p of generateWorkout(st, 'full', { count: sizeDay(st, 'full', { now }), now, share }))
        for (const [g, c] of Object.entries(groupCredit(entryWeights(p)))) got[g] = (got[g] || 0) + c * genSets(p.id, undefined, p.slot, p.extra)
      for (const [g, v] of Object.entries(share)) expect(got[g] || 0, g).toBeGreaterThan(v - 1)
    })
    // The level caps a day's lifts (planner.js LEVELS maxAcc): the week's last day, with the most
    // left to give, gives it in sets, not in a fourteenth lift. At least as many as the first: that
    // one gives each daily group its lift too (generate.js dailyGroups), more than its share asks.
    it('a day with more to give takes as many sets or more, its lifts capped by the level', () => {
      const st = state({ program: newProgram('full-3', { weeks: 8, today: '2026-09-07' }) })
      const sets = now => generateWorkout(st, 'full', { count: sizeDay(st, 'full', { now }), now, share: dayShare(st, 'full', now) })
        .reduce((a, p) => a + pickSets(p), 0)
      const mon = at(2026, 9, 14), fri = at(2026, 9, 18)
      expect(sizeDay(st, 'full', { now: mon })).toBeGreaterThanOrEqual(MIN_DAY)
      expect(sizeDay(st, 'full', { now: fri })).toBeLessThanOrEqual(1 + 3 + LEVELS.intermediate.maxAcc)
      expect(sets(fri)).toBeGreaterThanOrEqual(sets(mon))
    })
  })
  it('a program started this week does not catch up on the days before it', () => {
    const st = state({ program: newProgram('full-3', { weeks: 8, today: '2026-09-17' }) })
    const share = dayShare(st, 'full', THU)
    for (const [g, v] of Object.entries(share)) expect(v).toBeLessThanOrEqual(weeklyTargetOf(st, g) / 3 + 1e-9)
    expect(share.chest).toBeCloseTo(weeklyTargetOf(st, 'chest') / 3)
  })
  it('a higher goal makes a longer day, within bounds', () => {
    // Two days, both still to come this week: none of another day's groups to take in.
    const PP = { days: ['push', 'pull'], startedAt: '2026-09-02', weeks: 8 }
    const low = sizeDay(state({ program: PP, goals: { type: 'maintain' } }), 'push', { now: THU })
    const high = sizeDay(state({ program: PP, goals: { type: 'growth' } }), 'push', { now: THU })
    expect(low).toBeGreaterThanOrEqual(MIN_DAY)
    expect(high).toBeGreaterThan(low)
    expect(high).toBeLessThanOrEqual(MAX_GEN_COUNT)
  })
  it('without a program suggests the day whose groups need it most', () => {
    const st = state({ workouts: [session('2026-09-16', 'push', ['0025', '0426', '0241'], 10)] })
    expect(['pull', 'legs']).toContain(suggestDay(st, THU))
  })
})

describe('the days ahead', () => {
  const show = days => days.map(d => d.items.map(it => it.type + (it.state === 'done' ? '✓' : it.state === 'next' ? '*' : '')).join('+') || '-')
  const dates = f => f.map(x => x.type + ' ' + x.iso.slice(5))

  it('started midweek, keeps a rest day between and carries the rest into next week', () => {
    const st = state({ program: newProgram('ppl-full-4', { today: '2026-09-17' }) })
    expect(show(programLayout(st, '2026-09-14', THU))).toEqual(['-', '-', '-', 'push*', '-', 'pull', '-'])
    expect(show(programLayout(st, '2026-09-21', THU))).toEqual(['legs', '-', 'full', '-', 'push', '-', 'pull'])
  })

  it('puts done days on their dates and the next a rest day after the last', () => {
    // Week of Mon 14 Sep; today Thu 17. Pull done Mon, legs done Wed: push Fri, full Sun.
    const st = state({ program: PPLF, workouts: [session('2026-09-14', 'pull'), session('2026-09-16', 'legs')] })
    expect(show(programLayout(st, '2026-09-14', THU))).toEqual(['pull✓', '-', 'legs✓', '-', 'push*', '-', 'full'])
  })

  it('is next today after a rest day, or after a long break', () => {
    const st = state({ program: PPLF, workouts: [session('2026-09-03', 'push')] })
    expect(programForecast(st, THU)[0]).toEqual({ type: 'pull', k: 1, iso: '2026-09-17', r: 0 })
  })

  it('keeps a three-day week on a seven-day beat, and a six-day one rests a day after it', () => {
    const MON = at(2026, 9, 14)
    expect(dates(programForecast(state({ program: newProgram('full-3', { today: '2026-09-14', weeks: 2 }) }), MON)))
      .toEqual(['full 09-14', 'full 09-16', 'full 09-18', 'full 09-21', 'full 09-23', 'full 09-25'])
    expect(dates(programForecast(state({ program: newProgram('ppl-6', { today: '2026-09-14', weeks: 2 }) }), MON)).map(x => x.slice(-5)))
      .toEqual(['09-14', '09-15', '09-16', '09-17', '09-18', '09-19', '09-21', '09-22', '09-23', '09-24', '09-25', '09-26'])
  })

  it('a past week shows only what was done', () => {
    const st = state({ program: PPLF, workouts: [session('2026-09-09', 'push')] })
    expect(show(programLayout(st, '2026-09-07', THU))).toEqual(['-', '-', 'push✓', '-', '-', '-', '-'])
  })

  it('is empty before it starts and once over, null without one', () => {
    expect(show(programLayout(state({ program: PPLF }), '2026-08-24', THU)).every(x => x === '-')).toBe(true)
    const three = ['14', '15', '16'].map(d => session('2026-09-' + d, 'full'))
    const over = state({ program: newProgram('full-3', { today: '2026-09-14', weeks: 1 }), workouts: three })
    expect(show(programLayout(over, '2026-09-21', THU)).every(x => x === '-')).toBe(true)
    expect(programLayout(state(), '2026-09-14', THU)).toBe(null)
  })
})

describe('planning the days ahead', () => {
  beforeAll(loadMuscleRoles)
  const MON = at(2026, 9, 21)
  const st = state({ program: newProgram('full-3', { weeks: 8, today: '2026-09-14' }), workouts: [
    session('2026-09-15', 'full', ['0025', '0043', '0027']), session('2026-09-17', 'full', ['0025', '0085', '0652']),
    session('2026-09-19', 'full', ['0025', '0043', '0027']),
  ] })
  let plan
  beforeAll(() => { plan = planAhead(st, { days: 5, now: MON }) })
  const ids = d => d.entries.map(e => e.id)

  it('is nothing without a program', () => {
    expect(planAhead(state(), { now: MON })).toEqual([])
  })
  it('goes day by day where the forecast puts them, the first as Start builds it now', () => {
    expect(plan.map(d => d.iso)).toEqual(programForecast(st, MON).slice(0, 5).map(f => f.iso))
    // On its own date: the planner varies a day by the date it is built on.
    const setup = genDefaults('full'), on = new Date(plan[0].iso + 'T12:00:00').getTime()
    const count = sizeDay(st, 'full', { now: on, groups: setup.groups, setup })
    expect(ids(plan[0])).toEqual(generateWorkout(st, 'full', { ...setup, count, now: on, share: programShare(st, 'full', on) }).map(p => p.id))
    // A hold timed per side (a side plank) counts a row for each side.
    expect(plan[0].sets).toBe(plan[0].entries.reduce((n, e) => n + e.target.sets + e.sets.filter(x => x.side === 'R').length, 0))
    expect(plan[0].entries[0].target).toMatchObject({ sets: 4, repsMin: 6, prog: 'double' })
    expect(plan[0].groups.chest).toBeGreaterThan(0)
  })
  it('builds a day still to come on its own date, not today', () => {
    const sun = at(2026, 9, 20)
    const ahead = planAhead(st, { days: 1, now: sun })[0]
    expect(ahead.iso).toBe(plan[0].iso)
    expect(ids(ahead)).toEqual(ids(plan[0]))
  })
  it('builds each day as if the ones before it were done in full', () => {
    const d = plan[0], t = new Date(d.iso + 'T12:00:00').getTime()
    // Both sides of a one-sided lift's set done too.
    const doneSet = x => (x.sides ? { ...x, sides: { L: { ...x.sides.L, done: true }, R: { ...x.sides.R, done: true } } } : { ...x, done: true })
    const done = { ...st, workouts: [...st.workouts, {
      id: 'x', d: d.iso, start: t, end: t + 36e5, name: 'full', genType: 'full', routineIds: [],
      entries: d.entries.map(e => ({ id: e.id, target: e.target, sets: e.sets.filter(x => !x.warm).map(doneSet) })),
    }] }
    const next = new Date(plan[1].iso + 'T12:00:00').getTime()   // built on its own day
    expect(ids(planAhead(done, { days: 1, now: next })[0])).toEqual(ids(plan[1]))
    expect(ids(plan[1])).not.toEqual(ids(plan[0]))
  })
})

describe('the next day, wherever it shows', () => {
  beforeAll(loadMuscleRoles)
  const SUN = at(2026, 9, 20)
  const st = state({ program: newProgram('full-3', { weeks: 8, today: '2026-09-14' }), workouts: [
    session('2026-09-15', 'full', ['0025', '0043', '0027']), session('2026-09-17', 'full', ['0025', '0085', '0652']),
    session('2026-09-19', 'full', ['0025', '0043', '0027']),
  ] })
  const ids = es => es.map(e => e.id)

  it('is built on its planned date, the same day the calendar plans, a day early or on the day', () => {
    const f = programForecast(st, SUN)[0], noon = new Date(f.iso + 'T12:00:00').getTime()
    expect(f.iso).toBe('2026-09-22')   // a new week, on its seven-day beat
    expect(nextDayAt(st, 'full', f.k, SUN)).toBe(noon)
    expect(ids(programDayEntries(st, f, nextDayAt(st, 'full', f.k, SUN)))).toEqual(ids(planAhead(st, { days: 1, now: SUN })[0].entries))
    // On the day itself, later than noon: now.
    expect(nextDayAt(st, 'full', f.k, noon + 36e5)).toBe(noon + 36e5)
  })
  it('is now for a day that is not next', () => {
    const st2 = state({ program: newProgram('ppl-full-4', { weeks: 8, today: '2026-09-14' }) })
    expect(nextDayAt(st2, 'legs', undefined, SUN)).toBe(SUN)
    expect(nextDayAt(st, 'full', 2, SUN)).toBe(SUN)
    expect(nextDayAt(state(), 'full', undefined, SUN)).toBe(SUN)
  })
  it('notes a lead lift on a muscle trained today or yesterday when started early', () => {
    const mon = at(2026, 9, 21)
    expect(earlyClash(st, [{ id: '0025' }], mon, SUN)).toEqual({ id: '0025', muscle: 'chest', when: 'yesterday' })
    const today = { ...st, workouts: [...st.workouts, session('2026-09-20', 'full', ['0043'])] }
    expect(earlyClash(today, [{ id: '0043' }, { id: '0025' }], mon, SUN)).toMatchObject({ id: '0043', when: 'today' })
    // Rested, on its own day, or nothing to open with: nothing to say.
    expect(earlyClash(st, [{ id: '0085' }], mon, SUN)).toBe(null)
    expect(earlyClash(st, [{ id: '0025' }], SUN, SUN)).toBe(null)
    expect(earlyClash(st, [], mon, SUN)).toBe(null)
  })
})

describe('a program built from settings', () => {
  beforeAll(loadMuscleRoles)
  const UL = newPlanProgram({ template: 'ul', goal: 'growth', level: 'intermediate', equipment: 'gym', days: 4, minutes: 60 }, { weeks: 6, today: '2026-09-14' })
  const planSession = (d, k, start = 0) => ({ ...session(d, UL.days[k], [UL.week[k].items[0].id], 3, start), programDay: k })

  it('keeps its settings and the week they build', () => {
    expect(UL.days).toEqual(['upper', 'lower', 'upper', 'lower'])
    expect(UL.plan).toEqual({ goal: 'growth', level: 'intermediate', equipment: 'gym', days: 4, minutes: 60, seed: 1, volume: 0 })
    expect(UL.week).toHaveLength(4)
    for (const d of UL.week) expect(d.items[0]).toMatchObject({ slot: 'lead', lo: 6, hi: 8, rest: 180 })
    expect(isProgram(UL)).toBe(true)
    expect(isPlanProgram(UL)).toBe(true)
    expect(isPlanProgram(PPLF)).toBe(false)
    expect(DAY_NAME.upper).toBe('Upper body')
  })

  const ULO = { template: UL.template, ...UL.plan }
  it('updated from new settings, keeps its start and the lifts that still fit', () => {
    const more = newPlanProgram({ ...ULO, volume: 2 }, { today: '2026-10-01', from: UL })
    expect(more.startedAt).toBe('2026-09-14')
    expect(more.plan.volume).toBe(2)
    const was = newPlanProgram(ULO)
    expect(newPlanProgram(ULO, { from: was }).week).toEqual(was.week)
    expect(newPlanProgram(ULO, { today: '2026-10-01' }).startedAt).toBe('2026-10-01')
  })

  it('starts with the lifts swapped in on the program page', () => {
    const was = newPlanProgram(ULO), lead = was.week[0].items[0]
    const to = equivalentsOf({}, lead.id, { scope: 'all' })[0].ex.id
    const p = newPlanProgram({ ...ULO, swap: [{ [lead.id]: to }] })
    expect(p.week[0].items.find(i => i.id === to)).toMatchObject({ slot: lead.slot, sets: lead.sets })
    expect(p.week[0].items.some(i => i.id === lead.id)).toBe(false)
    expect(p.week.slice(1)).toEqual(was.week.slice(1))
  })

  it('tells what an update changes', () => {
    const none = weekChanges(UL.week, UL.week)
    expect(none.gone).toEqual([])
    for (const d of none.days) expect([d.from, d.added, d.removed, d.changed, d.sets[0]]).toEqual([d.k, [], [], [], d.sets[1]])
    for (const [then, now] of Object.values(none.groups)) expect(then).toBe(now)

    const more = newPlanProgram({ ...ULO, volume: 2 }, { from: UL })
    const c = weekChanges(UL.week, more.week)
    const total = w => w.reduce((n, d) => n + d.items.reduce((m, i) => m + i.sets, 0), 0)
    expect(c.days.reduce((n, d) => n + d.sets[1], 0)).toBe(total(more.week))
    expect(c.days.reduce((n, d) => n + d.sets[0], 0)).toBe(total(UL.week))
    expect(total(more.week)).toBeGreaterThan(total(UL.week))
    for (const d of c.days) {
      const was = UL.week[d.from].items.map(i => i.id), now = more.week[d.k].items.map(i => i.id)
      expect([...d.kept, ...d.added].sort()).toEqual([...now].sort())
      expect([...d.kept, ...d.removed].sort()).toEqual([...was].sort())
    }

    const fewer = newPlanProgram({ ...ULO, days: 3 }, { from: UL })
    const f = weekChanges(UL.week, fewer.week)
    expect(f.days.map(d => d.from)).toEqual([0, 1, 2])
    expect(f.gone.map(d => [d.j, d.type])).toEqual([[3, 'lower']])
  })

  it('leaves out what is excluded', () => {
    const ids = p => p.week.flatMap(d => d.items.map(i => i.id))
    const lead = UL.week[0].items[0].id
    expect(ids(newPlanProgram({ template: 'ul', days: 4 }, { exclude: [lead] }))).not.toContain(lead)
  })

  it('ticks the day a session was done as, not the first of its kind', () => {
    const st = state({ program: UL, workouts: [planSession('2026-09-15', 2)] })
    const pw = programWeek(st, at(2026, 9, 16))
    expect(pw.items.map(it => !!it.w)).toEqual([false, false, true, false])
    expect(pw.next).toBe(0)
    // A session of its kind without a day still takes the first open one.
    const free = state({ program: UL, workouts: [session('2026-09-15', 'upper')] })
    expect(programWeek(free, at(2026, 9, 16)).items.map(it => !!it.w)).toEqual([true, false, false, false])
  })

  it('forecasts each day with its place in the week', () => {
    const st = state({ program: UL, workouts: [planSession('2026-09-14', 0)] })
    expect(programForecast(st, at(2026, 9, 15)).slice(0, 3).map(f => f.k)).toEqual([1, 2, 3])
  })

  it('builds each day with the generator, at the goal, the minutes and the equipment it was set to', () => {
    const plan = o => newPlanProgram({ ...ULO, ...o }, { weeks: 6, today: '2026-09-14' })
    const day = o => programDayEntries(state({ program: plan(o) }), { type: 'upper', k: 0 })
    const strength = day({ goal: 'strength' })
    expect(strength.length).toBeGreaterThan(0)
    expect(strength[0].target).toMatchObject({ sets: 5, repsMin: 3, prog: 'double' })
    // With the time for them: short of it, the sets the planner trims stay trimmed.
    expect(day({ goal: 'growth', minutes: 90 })[0].target).toMatchObject({ sets: 4, repsMin: 6 })
    // A shorter session is fewer sets.
    const sets = es => es.reduce((n, e) => n + e.target.sets, 0)
    expect(sets(day({ minutes: 30 }))).toBeLessThan(sets(day({ minutes: 90 })))
    // Bodyweight only: nothing that needs more than that.
    const need = Object.fromEntries(planPool({}).map(l => [l.id, l.need]))
    for (const e of day({ equipment: 'bw' })) if (need[e.id]) expect(need[e.id]).toBe('bw')
    // Lower days too, which no one-tap tile has.
    expect(programDayEntries(state({ program: UL }), { type: 'lower', k: 1 }).length).toBeGreaterThan(0)
  })

  it('shares the week out by its own days', () => {
    const st = state({ program: UL })
    const share = programShare(st, 'upper', at(2026, 9, 14))
    expect(share).toEqual(dayShare(st, 'upper', at(2026, 9, 14)))
    expect(Object.values(share).some(n => n > 0)).toBe(true)
    expect(programShare(st, 'push', at(2026, 9, 14))).toBeNull()
  })

  it('plans the days ahead, each as Start builds it', () => {
    const st = state({ program: UL })
    const ahead = planAhead(st, { days: 4, now: at(2026, 9, 14) })
    expect(ahead.map(d => d.k)).toEqual([0, 1, 2, 3])
    for (const d of ahead) expect(d.entries.length).toBeGreaterThan(0)
    expect(ahead[0].entries.map(e => e.id)).toEqual(programDayEntries(st, { type: 'upper', k: 0 }, at(2026, 9, 14)).map(e => e.id))
  })
})

describe('the calendar of a program', () => {
  const p = newProgram('full-3', { today: '2026-09-14', weeks: 2 })
  const st = state({ program: p, workouts: [session('2026-09-14', 'full', ['0025'], 3, 1), session('2026-09-16', 'full', ['0025'], 3, 2)] })
  it('lays the month out in weeks, done days on their date and the rest where the forecast puts them', () => {
    const rows = programCalendar(st, '2026-09', THU)
    expect(rows[0].start).toBe('2026-08-31')
    expect(rows.length).toBe(5)
    const wk = rows.find(r => r.start === '2026-09-14')
    expect(wk.week).toBe(1)
    expect(wk.days.flatMap(d => d.items.map(it => it.state + ' ' + d.iso))).toEqual(['done 2026-09-14', 'done 2026-09-16', 'next 2026-09-18'])
    expect([wk.done, wk.planned]).toEqual([2, 1])
    const next = rows.find(r => r.start === '2026-09-21')
    expect(next.week).toBe(2)
    expect(next.days.flatMap(d => d.items).every(it => it.r === 1 && it.state === 'planned')).toBe(true)
    expect(rows[0].week).toBe(0)
    expect(rows[0].days[0].inMonth).toBe(false)
  })
  it('spans the months from its start to its last day', () => {
    expect(programMonths(st, THU)).toEqual({ from: '2026-09', to: '2026-09', end: programForecast(st, THU).at(-1).iso })
    expect(programCalendar(state(), '2026-09', THU)).toBe(null)
  })
})

describe('what a program added up to', () => {
  it('counts its sessions, sets and bests, and the lifts that gained most', () => {
    const p = newProgram('full-3', { today: '2026-09-14', weeks: 1 })
    const lift = (d, id, w, start) => ({ ...session(d, 'full', [id], 2, start), entries: [{ id, sets: [{ w, r: 8, done: true }, { w: w + 100, r: 8, done: false }] }] })
    const ws = [lift('2026-09-14', '0025', 60, 1), lift('2026-09-16', '0025', 70, 2), { ...lift('2026-09-18', '0025', 75, 3), prs: ['0025'] }]
    const sum = programSummary(state({ program: p, workouts: ws }), { now: at(2026, 9, 20) })
    expect(sum).toMatchObject({ workouts: 3, total: 3, weeks: 1, sets: 3, prs: 1, from: '2026-09-14', to: '2026-09-18' })
    expect(sum.gains).toEqual([{ id: '0025', from: 60, to: 75 }])
  })
})

describe('a week with days missed', () => {
  beforeAll(loadMuscleRoles)
  // Thursday of the program's third week, nothing done in it: a push day today, a pull day on
  // Saturday, and the leg day falls into next week.
  const st = state({ program: PPLF })
  it('a day takes in the groups no day left this week trains, up to their floor and no more', () => {
    const got = adoptedShare(st, 'push', THU)
    // not the glutes: they have no goal of their own unless given one
    expect(Object.keys(got).sort()).toEqual(['abs', 'calves', 'hamstrings', 'quads'])
    expect(Object.keys(adoptedShare(state({ program: PPLF, goals: { focus: { glutes: 'normal' } } }), 'push', THU))).toContain('glutes')
    for (const [g, v] of Object.entries(got)) expect(v).toBe(floorOf(st, g))
    expect(got.quads).toBeLessThan(weeklyTargetOf(st, 'quads'))
    expect(dayShare(st, 'push', THU)).toMatchObject(got)
  })
  it('only what is still short of the floor', () => {
    const legs = session('2026-09-15', 'legs', ['0043'], 3)
    const got = adoptedShare({ ...st, workouts: [legs] }, 'full', THU)
    expect(got).toEqual({})
    const part = adoptedShare({ ...st, workouts: [session('2026-09-15', 'x', ['0043'], 2)] }, 'push', THU)
    expect(part.quads).toBe(floorOf(st, 'quads') - 2)
  })
  it('none with every day still to come, in the week the program started, or without a program', () => {
    expect(adoptedShare(st, 'push', at(2026, 9, 14))).toEqual({})
    expect(adoptedShare(state({ program: newProgram('ppl-full-4', { weeks: 8, today: '2026-09-17' }) }), 'push', THU)).toEqual({})
    expect(adoptedShare(state(), 'push', THU)).toEqual({})
  })
  it('a group with no goal of its own is not taken in', () => {
    const got = adoptedShare(state({ program: PPLF, goals: { focus: { glutes: 'none' } } }), 'push', THU)
    expect(got.glutes).toBeUndefined()
    expect(got.quads).toBeGreaterThan(0)
  })
  it('the day built has a lift for what it took in, and its own groups first', () => {
    const picks = generateWorkout(st, 'push', { count: null, now: THU, share: dayShare(st, 'push', THU) })
    const groups = picks.map(p => groupCredit(entryWeights(p)))
    expect(picks[0].slot).toBe('lead')
    expect(groups.some(c => c.quads >= 1)).toBe(true)
    expect(groups.some(c => c.hamstrings >= 1)).toBe(true)
    expect(groups[0].chest || groups[0].shoulders).toBeGreaterThan(0)
  })
})


describe('minutesFor', () => {
  const lift = (restSec, n = 3, r = 10, extra = {}) => ({ id: '0025', target: { reps: r, restSec, ...extra }, sets: Array.from({ length: n }, () => ({ w: 60, r })) })

  it('times each set by its reps and its rest, within your rest range', () => {
    // 3 sets of 10 at 3 s a rep, 30 s rest and 30 s moving: 90 s a set, 4.5 min and the 5 of warm-up.
    expect(minutesFor(state(), [lift(30)], null)).toBe(Math.round(5 + 4.5))
    expect(minutesFor(state(), [lift(20, 6)], null)).toBeLessThan(minutesFor(state(), [lift(60, 6)], null))
  })

  it('times warm-up rows as sets, and a one-sided lift by both sides', () => {
    const warm = { ...lift(30), sets: [{ w: 20, r: 10, warmup: true }, ...lift(30).sets] }
    const more = { ...lift(30), sets: [...lift(30).sets, lift(30).sets[0]] }
    expect(minutesFor(state(), [warm], null)).toBe(minutesFor(state(), [more], null))
    expect(minutesFor(state(), [warm], null)).toBeGreaterThan(minutesFor(state(), [lift(30)], null))
    // a warm-up rest of its own is shorter than the lift's
    const ramp = { ...lift(180), sets: [1, 2, 3, 4].map(() => ({ w: 20, r: 5, warmup: true })).concat(lift(180).sets) }
    const quick = { ...ramp, target: { ...ramp.target, warmupRestSec: 30 } }
    expect(minutesFor(state({ restRange: false }), [quick], null)).toBeLessThan(minutesFor(state({ restRange: false }), [ramp], null))
    // a one-sided lift's reps are both sides' already; split into left and right rows they're one side's
    expect(minutesFor(state(), [lift(30, 6, 20, { side: true })], null)).toBe(minutesFor(state(), [lift(30, 6, 20)], null))
    const split = { ...lift(30, 0, 10, { side: true }), sets: Array.from({ length: 6 }, () => [{ w: 60, r: 10, side: 'L' }, { w: 60, r: 10, side: 'R' }]).flat() }
    expect(minutesFor(state(), [split], null)).toBe(minutesFor(state(), [lift(30, 6, 20)], null))
  })

  it('takes your own pace where it is quicker, and only your pace with no rest range', () => {
    expect(minutesFor(state(), [lift(60, 10)], 45)).toBe(Math.round(5 + 10 * 45 / 60))
    expect(minutesFor(state({ restRange: false }), [lift(20, 10)], 200)).toBe(Math.round(5 + 10 * 200 / 60))
  })

  it('a combo shares one rest a round, and a run and stretches are left out', () => {
    const member = (id, sg) => ({ ...lift(60, 1), id, sg, target: { ...lift(60, 1).target, sgCombo: true, sgRest: 60 } })
    const combo = ['0001', '0002', '0003', '0006'].map(id => member(id, 'sgabs'))
    const apart = ['0001', '0002', '0003', '0006'].map(id => ({ ...lift(60, 1), id }))
    const S = state({ restRange: false })
    expect(minutesFor(S, combo, null)).toBeLessThan(minutesFor(S, apart, null))
    const cardio = Object.values(EXIDX).find(e => e.bp === 'cardio').id
    const stretch = Object.values(EXIDX).find(e => e.cat === 'stretching').id
    expect(minutesFor(S, [lift(60), { ...lift(60), id: cardio }, { ...lift(60), id: stretch }], null)).toBe(minutesFor(S, [lift(60)], null))
  })

  it('a lift with no rest of its own rests your default', () => {
    expect(minutesFor(state({ restRange: false, restSec: 30 }), [lift(0)], null)).toBe(minutesFor(state({ restRange: false }), [lift(30)], null))
  })

  it('says about the minutes a one-tap day was built to fill, not more', () => {
    for (const minutes of [30, 45, 60]) {
      const st = state(), setup = { ...genDefaults('full'), minutes }
      const entries = generatedEntries(st, generateWorkout(st, 'full', setup), setup)
      expect(minutesFor(st, entries)).toBeLessThanOrEqual(minutes + 2)
      expect(minutesFor(st, entries)).toBeGreaterThanOrEqual(minutes - 15)
    }
  })
})
