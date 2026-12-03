import { describe, expect, it } from 'vitest'
import { EXIDX } from './exercises.js'
import { addSet, checkLog, checkMove, checkRest, checkSet, currentSet, doneOf, exKey, exerciseList, goTo, nudgeFor, olderSets, peekState, restState, setKey, sideKey, skipWarm, tickLog, todayPlan, undoLog, watchState, writeFix, writeLog } from './watch-link.js'

const row = (x = {}) => ({ w: 60, r: 8, done: false, ...x })
const entry = (sets, x = {}) => ({ id: 'c_a', target: { mode: 'reps', sets: sets.length, reps: 8, weight: 60, bodyweight: false, inc: 2.5 }, sets, ...x })
const state = (entries, x = {}) => ({ unit: 'kg', effort: 'rir', restSec: 90, workouts: [], active: { id: 's1', start: 1, cur: 0, entries }, ...x })
const one = () => state([entry([row(), row()])])
const log = (S, x = {}) => ({ t: 'log', id: 'a-1', s: setKey(S.active, 0, 0), w: 60, r: 8, e: 2, ek: 'rir', ...x })

describe('watchState', () => {
  it('shows no workout, and nothing for an edit or an earlier day', () => {
    expect(watchState({ active: null }).a).toBe(0)
    for (const k of ['editingWorkoutId', 'backfill']) {
      const S = one(); S.active[k] = { x: 1 }
      expect(watchState(S).a).toBe(0)
    }
  })
  it('shows the current set', () => {
    expect(watchState(one())).toMatchObject({ a: 1, s: 's1|0|c_a|0|2', n: [1, 2], p: [1, 1], w: 60, ws: 2.5, r: 8, rs: 1, ek: 'rir', e: null, u: 'kg' })
  })
  it('steps the weight by the exercise\'s own step, but never more than 5 lb or 2.5 kg', () => {
    const S = one(); S.active.entries[0].target.inc = 10
    expect(watchState(S).ws).toBe(2.5)
    S.unit = 'lb'
    expect(watchState(S).ws).toBe(5)
    S.active.entries[0].target.inc = 2.5
    expect(watchState(S).ws).toBe(2.5)
  })
  it('counts warm-ups apart and asks no rating for them', () => {
    const S = state([entry([row({ phase: 'warmup' }), row(), row()])])
    expect(watchState(S)).toMatchObject({ wu: 1, n: [1, 1], ek: 'none' })
    S.active.entries[0].sets[0].done = true
    expect(watchState(S)).toMatchObject({ n: [1, 2], ek: 'rir' })
  })
  it('steps a per-side total by two and says so', () => {
    const S = one(); S.active.entries[0].target.side = true
    expect(watchState(S)).toMatchObject({ rs: 2, side: 1 })
  })
  it('leaves rows it cannot log to the phone', () => {
    const rows = [row({ type: 'dropset' }), row({ type: 'restpause' }), row({ side: 'L' })]
    for (const r of rows) expect(watchState(state([entry([r])])).no).toBe(1)
    const stretch = Object.values(EXIDX).find(e => e.n === 'across chest shoulder stretch').id
    expect(watchState(state([entry([{ sec: 30, done: false }], { id: stretch, target: { mode: 'time' } })])).no).toBe(1)
    expect(watchState(state([entry([{ min: 20, done: false }], { target: { mode: 'cardio' } })])).no).toBe(1)
  })
  it('names the muscle group of an exercise that has one', () => {
    expect(watchState(state([entry([row()], { id: '1029' })])).g).toBe('chest')
    expect(watchState(one()).g).toBe(undefined)
  })
  it('says what the same set was last time, or that there was none', () => {
    const S = state([entry([row({ phase: 'warmup' }), row(), row(), row()])])
    expect(watchState(S).l).toBe(undefined)
    S.active.entries[0].sets[0].done = true
    expect(watchState(S).l).toBe(null)
    const old = [row({ phase: 'warmup', w: 20, done: true }), row({ w: 55, r: 9, rir: 2, done: true }), row({ w: 57.5, r: 7, done: true })]
    S.workouts = [{ id: 'w1', d: '2026-11-20', entries: [{ id: 'c_a', sets: old }] }]
    expect(watchState(S).l).toEqual([55, 9, 2])
    S.active.entries[0].sets[1].done = true
    expect(watchState(S).l).toEqual([57.5, 7, null])
    S.active.entries[0].sets[2].done = true
    expect(watchState(S).l).toEqual([57.5, 7, null])
  })
  it('goes on to what is left, past the marked exercise, and says when all is done', () => {
    const S = state([entry([row()]), entry([row({ done: true })]), entry([row()])])
    S.active.cur = 1
    expect(currentSet(S.active)).toEqual({ idx: 2, i: 0 })
    S.active.entries.forEach(e => e.sets.forEach(s => { s.done = true }))
    expect(watchState(S)).toMatchObject({ t: 'st', a: 2, ss: 's1' })
  })
})

describe('checkLog', () => {
  const reason = (S, x) => checkLog(S, log(S, x)).reason
  it('takes a log for the set it names', () => {
    const S = one()
    expect(checkLog(S, log(S))).toEqual({ status: 'ok', t: 'log', idx: 0, i: 0, w: 60, r: 8, effort: { f: 'rir', v: 2 } })
  })
  it('knows a repeat, also after the workout is finished', () => {
    const S = one(); const m = log(S)
    S.active = null
    expect(checkLog(S, m, ['a-1']).status).toBe('dup')
    expect(checkLog(S, m).reason).toBe('over')
  })
  it('never takes a done set, or it would be unticked', () => {
    const S = one(); S.active.entries[0].sets[0].done = true
    expect(checkLog(S, log(S)).reason).toBe('done')
  })
  it('refuses a log whose rows or exercises moved', () => {
    const S = one(); const m = log(S)
    S.active.entries[0].sets.push(row())
    expect(checkLog(S, m).reason).toBe('stale')
    S.active.entries[0].sets.pop(); S.active.entries[0].id = 'c_b'
    expect(checkLog(S, m).reason).toBe('stale')
    S.active.id = 's2'
    expect(checkLog(S, m).reason).toBe('over')
  })
  it('refuses values that cannot be', () => {
    const S = one()
    for (const x of [{ w: -1 }, { w: 2001 }, { w: '60' }, { w: NaN }, { r: 1.5 }, { r: -1 }, { r: 1000 }, { r: null }, { e: -0.5 }, { e: 10.5 }, { e: 1.2 }, { e: '2' }, { s: 5 }]) {
      expect(reason(S, x), JSON.stringify(x)).toBe('bad')
    }
  })
  it('refuses a rating of the other kind', () => {
    const S = one(); S.effort = 'rpe'
    expect(reason(S, { e: 8 })).toBe('bad')
    expect(checkLog(S, log(S, { e: 8, ek: 'rpe' })).effort).toEqual({ f: 'rpe', v: 8 })
  })
  it('ignores a message without a usable id', () => {
    expect(checkLog(one(), { t: 'log' }).status).toBe('ignore')
  })
})

describe('the last set done', () => {
  it('is the one ticked last, and only one the watch can log', () => {
    const S = state([entry([row({ done: true, at: 5, r: 6 }), row()]), entry([row({ done: true, at: 9 }), row()], { id: 'c_b' })])
    expect(watchState(S).f).toMatchObject({ s: 's1|1|c_b|0|2', w: 60, r: 8, p: [2, 2] })
    S.active.entries[1].sets[0].type = 'dropset'
    expect(watchState(S).f).toMatchObject({ s: 's1|0|c_a|0|2', r: 6 })
    S.active.entries[0].sets[0].at = undefined
    expect(watchState(S).f).toBe(undefined)
  })
  it('is there when all is done too', () => {
    const S = state([entry([row({ done: true, at: 5, rir: 1 })])])
    expect(watchState(S)).toMatchObject({ a: 2, f: { s: 's1|0|c_a|0|1', e: 1, ek: 'rir' } })
  })
})

describe('fix, undo and skip', () => {
  const done = () => { const S = one(); Object.assign(S.active.entries[0].sets[0], { done: true, at: 5, rir: 2 }); return S }
  const msg = (S, t, x = {}) => ({ ...log(S), t, ...x })
  it('fixes a done set only, with values that can be', () => {
    expect(checkSet(done(), msg(done(), 'fix', { w: 65, r: 6, e: 1 }))).toEqual({ status: 'ok', t: 'fix', idx: 0, i: 0, w: 65, r: 6, effort: { f: 'rir', v: 1 } })
    expect(checkSet(one(), msg(one(), 'fix')).reason).toBe('undone')
    expect(checkSet(done(), msg(done(), 'fix', { r: 1.5 })).reason).toBe('bad')
  })
  it('changes the fixed set and nothing below it', () => {
    const S = done()
    writeFix(S, { idx: 0, i: 0, w: 65, r: 6, effort: { f: 'rir', v: null } })
    expect(S.active.entries[0].sets.map(s => s.w)).toEqual([65, 60])
    expect(S.active.entries[0].sets[0]).toMatchObject({ r: 6, done: true, weightOrigin: 'manual' })
    expect('rir' in S.active.entries[0].sets[0]).toBe(false)
  })
  it('unticks a done set and makes it the next one', () => {
    const S = state([entry([row({ done: true, at: 5, rir: 2 })], { topW: 60 }), entry([row()], { id: 'c_b' })])
    S.active.cur = 1
    expect(checkSet(S, msg(S, 'undo'))).toEqual({ status: 'ok', t: 'undo', idx: 0, i: 0 })
    undoLog(S, 0, 0)
    expect(S.active.entries[0].sets[0]).toEqual(row())
    expect(S.active.entries[0].topW).toBe(undefined)
    expect(watchState(S)).toMatchObject({ a: 1, s: 's1|0|c_a|0|1' })
    expect(checkSet(S, msg(S, 'undo')).reason).toBe('undone')
  })
  it('skips a warm-up not done, and never the last row', () => {
    const S = state([entry([row({ phase: 'warmup' }), row()])])
    expect(checkSet(S, msg(S, 'skip'))).toEqual({ status: 'ok', t: 'skip', idx: 0, i: 0 })
    skipWarm(S, 0, 0)
    expect(S.active.entries[0].sets).toEqual([row()])
    expect(checkSet(S, msg(S, 'skip')).reason).toBe('phone')
    const W = state([entry([row({ phase: 'warmup' })])])
    expect(checkSet(W, msg(W, 'skip')).reason).toBe('phone')
    W.active.entries[0].sets[0].done = true
    expect(checkSet(W, msg(W, 'skip')).reason).toBe('done')
  })
  it('skips a work set too, and a hold by side as a whole set', () => {
    const S = state([entry([row(), row(), row()])])
    expect(checkSet(S, { ...msg(S, 'skip'), s: setKey(S.active, 0, 1) })).toEqual({ status: 'ok', t: 'skip', idx: 0, i: 1 })
    skipWarm(S, 0, 1)
    expect(S.active.entries[0].sets).toHaveLength(2)
    const H = state([entry([{ sec: 30, side: 'L', done: true, at: 5 }, { sec: 30, side: 'R', done: false }, { sec: 30, side: 'L', done: false }, { sec: 30, side: 'R', done: false }], { target: { mode: 'time', side: true } })])
    expect(checkSet(H, { ...msg(H, 'skip'), s: setKey(H.active, 0, 1) }).reason).toBe('done')
    expect(checkSet(H, { ...msg(H, 'skip'), s: setKey(H.active, 0, 3) }).status).toBe('ok')
    skipWarm(H, 0, 3)
    expect(H.active.entries[0].sets).toHaveLength(2)
  })
  it('ignores what it does not know', () => {
    expect(checkSet(one(), msg(one(), 'zap')).status).toBe('ignore')
  })
})

describe('the exercise list, combos and moving about', () => {
  const two = () => state([entry([row({ phase: 'warmup', done: true }), row({ done: true }), row()], { id: '1029' }), entry([row(), row()], { id: 'c_b' })])
  it('lists the exercises with their work sets done and whether any row is left', () => {
    const S = two()
    expect(exerciseList(S.active, S).map(x => x.slice(1, 6))).toEqual([[1, 2, 'chest', 0, 1], [0, 2, '', 1, 1]])
    expect(exerciseList(S.active, S).map(x => x[6])).toEqual(['h1029m', ''])
    S.active.entries[0].sets[2].done = true
    expect(exerciseList(S.active, S)[0].slice(1, 6)).toEqual([2, 2, 'chest', 0, 0])
    expect(watchState(S)).toMatchObject({ a: 1, ss: 's1', ls: exerciseList(S.active, S), p: [2, 2] })
  })
  it('makes a combo one stop and says where in it the set is', () => {
    const S = state([entry([row()], { sg: 'g1' }), entry([row()], { id: 'c_b', sg: 'g1' }), entry([row()], { id: 'c_c' })])
    expect(exerciseList(S.active, S).map(x => x[4])).toEqual([0, 0, 2])
    expect(watchState(S).cb).toEqual([1, 2])
    S.active.entries[0].sets[0].done = true
    expect(watchState(S).cb).toEqual([2, 2])
    S.active.entries[1].sets[0].done = true
    expect(watchState(S).cb).toBe(undefined)
  })
  it('shows the next set of another exercise without making it current, until a set of it is logged', () => {
    const S = two()
    const x = exKey(S.active, 1)
    const pv = peekState(S, x)
    expect(pv).toMatchObject({ t: 'pv', ex: x, a: 1, s: setKey(S.active, 1, 0), p: [2, 2], n: [1, 2] })
    expect(S.active.cur).toBe(0)
    expect(watchState(S).p).toEqual([1, 2])
    expect(peekState(S, 's9|1|c_b')).toBe(null)
    expect(peekState(S, 's1|1|c_x')).toBe(null)
    tickLog(S, 1, 0)
    expect(S.active.cur).toBe(1)
    expect(watchState(S)).toMatchObject({ p: [2, 2], n: [2, 2] })
    S.active.entries[1].sets.forEach(r => { r.done = true })
    expect(peekState(S, x)).toEqual({ t: 'pv', ex: x, a: 2 })
  })
  it('goes to an exercise, and adds a set to one', () => {
    const S = two()
    const go = { t: 'go', id: 'g-1', x: exKey(S.active, 1) }
    expect(checkMove(S, go)).toEqual({ status: 'ok', t: 'go', idx: 1 })
    goTo(S, 1)
    expect(watchState(S)).toMatchObject({ p: [2, 2], n: [1, 2] })
    expect(checkMove(S, go, ['g-1']).status).toBe('dup')
    expect(checkMove(S, { ...go, x: 's1|1|c_x' }).reason).toBe('stale')
    expect(checkMove(S, { ...go, x: 's9|1|c_b' }).reason).toBe('over')
    S.active.entries[1].sets.forEach(x => { x.done = true })
    expect(checkMove(S, { ...go, t: 'add' })).toEqual({ status: 'ok', t: 'add', idx: 1 })
    addSet(S, 1)
    expect(S.active.entries[1].sets).toHaveLength(3)
    expect(watchState(S)).toMatchObject({ p: [2, 2], n: [3, 3], w: 60, r: 8 })
  })
  it('finishes the workout it names only', () => {
    const S = two()
    expect(checkMove(S, { t: 'fin', id: 'f-1', x: 's1' })).toEqual({ status: 'ok', t: 'fin' })
    expect(checkMove(S, { t: 'fin', id: 'f-1', x: 's2' }).reason).toBe('over')
    expect(checkMove({ active: null }, { t: 'fin', id: 'f-1', x: 's1' }).reason).toBe('over')
  })
  it('offers the workout of the day when none is running, and starts only that one', () => {
    const ISO = '2026-08-19'   // a Wednesday
    const S = { active: null, routines: [{ id: 'r1', name: 'Push', ex: [{ id: '1' }, { id: '2' }] }, { id: 'r2', name: 'Core', ex: [{ id: '3' }] }], week: { 3: ['r1', 'r2'] }, dayPlan: {} }
    expect(todayPlan(S, ISO)).toEqual({ x: 'Push + Core', n: 3, r: 'r1,r2' })
    expect(watchState(S, ISO)).toEqual({ t: 'st', a: 0, td: { x: 'Push + Core', n: 3, r: 'r1,r2' } })
    expect(checkMove(S, { t: 'start', id: 's-1', r: 'r1,r2' }, [], ISO)).toEqual({ status: 'ok', t: 'start', ids: ['r1', 'r2'] })
    expect(checkMove(S, { t: 'start', id: 's-1', r: 'r1' }, [], ISO).reason).toBe('stale')
    expect(todayPlan({ ...S, week: {} }, ISO)).toBe(null)
    expect(checkMove({ ...S, active: { id: 'x', entries: [] } }, { t: 'start', id: 's-1', r: 'r1,r2' }, [], ISO).reason).toBe('over')
  })
  it('lists the sets done, the latest first, a side each', () => {
    const S = state([entry([row({ done: true, at: 5 }), row({ done: true, at: 9 }), row()]), entry([{ sides: { L: { w: 10, r: 8, done: true }, R: { w: 10, r: 7, done: true } }, done: true, at: 7 }], { id: 'c_b', target: { mode: 'reps', side: true, reps: 8 } })])
    expect(olderSets(S).map(v => v.s)).toEqual(['s1|0|c_a|1|3', 's1|1|c_b|0|1|R', 's1|1|c_b|0|1|L', 's1|0|c_a|0|3'])
    expect(olderSets(S, 2)).toHaveLength(2)
    expect(olderSets({ active: null })).toEqual([])
  })
})

describe('writeLog', () => {
  it('carries a changed weight down, an unchanged one not', () => {
    const S = one()
    writeLog(S, { idx: 0, i: 0, w: 60, r: 7, effort: null })
    expect(S.active.entries[0].sets[0]).toEqual(row({ r: 7 }))
    writeLog(S, { idx: 0, i: 0, w: 62.5, r: 7, effort: null })
    expect(S.active.entries[0].sets.map(s => s.w)).toEqual([62.5, 62.5])
    expect(S.active.entries[0].sets[0].weightOrigin).toBe('manual')
  })
  it('keeps no rating apart from a rating of 0', () => {
    const S = one()
    writeLog(S, { idx: 0, i: 0, w: 60, r: 8, effort: { f: 'rir', v: 0 } })
    expect(S.active.entries[0].sets[0].rir).toBe(0)
    writeLog(S, { idx: 0, i: 0, w: 60, r: 8, effort: { f: 'rir', v: null } })
    expect('rir' in S.active.entries[0].sets[0]).toBe(false)
  })
})

describe('tickLog', () => {
  it('ticks, stamps, and rests between sets', () => {
    const S = one()
    expect(tickLog(S, 0, 0, 77)).toEqual({ stop: false, rest: { sec: 90, idx: 0, i: 0 } })
    expect(S.active.entries[0].sets[0]).toMatchObject({ done: true, at: 77 })
    expect(S.active.entries[0].topW).toBeUndefined()
  })
  it('ends the last exercise without a rest', () => {
    const S = state([entry([row()])])
    expect(tickLog(S, 0, 0)).toEqual({ stop: true, rest: null })
    expect(S.active.entries[0].topW).toBe(60)
  })
  it('rests into the next exercise, not into its warm-up', () => {
    expect(tickLog(state([entry([row()]), entry([row()])]), 0, 0).rest).toBeTruthy()
    expect(tickLog(state([entry([row()]), entry([row({ phase: 'warmup' }), row()])]), 0, 0).rest).toBe(null)
  })
  it('moves through a superset and rests after the round', () => {
    const S = state([entry([row(), row()], { sg: 'g' }), entry([row(), row()], { id: 'c_b', sg: 'g' })])
    expect(tickLog(S, 0, 0).rest).toBe(null)
    expect(S.active.cur).toBe(1)
    expect(tickLog(S, 1, 0).rest).toBeTruthy()
    expect(S.active.cur).toBe(0)
  })
})

describe('rest', () => {
  const T = { left: 90, total: 90, endsAt: 100000 }
  it('says how long is left and names the rest by its end', () => {
    expect(restState(T, 40000)).toEqual({ id: '100000', l: 60000, T: 90000 })
    expect(restState({ ...T, kind: 'switch' }, 40000).sw).toBe(1)
    expect(restState({ ...T, paused: true, left: 33 }, 999999)).toEqual({ id: '100000p33', l: 33000, T: 90000, p: 1 })
  })
  it('is nothing without a timer, when ready, or when over', () => {
    for (const tm of [null, { ...T, ready: true }, { ...T, endsAt: 40000 }]) expect(restState(tm, 40000)).toBe(null)
  })
  it('takes a command for the running rest only', () => {
    const m = { id: 'a-1', r: '100000', a: 15 }
    expect(checkRest(T, m, 40000)).toEqual({ status: 'ok', add: 15 })
    expect(checkRest(T, { ...m, a: 0 }, 40000)).toEqual({ status: 'ok', add: 0 })
    for (const x of [{ r: '1' }, { a: -15 }, { a: 1.5 }, { a: 901 }, { a: '15' }])
      expect(checkRest(T, { ...m, ...x }, 40000)).toEqual({ status: 'ack' })
    expect(checkRest(null, m, 40000)).toEqual({ status: 'ack' })
    expect(checkRest(T, m, 100000)).toEqual({ status: 'ack' })
    expect(checkRest(T, { ...m, id: 'a b' }, 40000)).toEqual({ status: 'ignore' })
  })
  it('resumes a paused rest only, and adds after it', () => {
    const P = { ...T, paused: true, left: 33 }
    const m = { id: 'a-1', r: '100000p33', a: 0, x: 1 }
    expect(checkRest(P, m, 40000)).toEqual({ status: 'ok', add: 0, go: true })
    expect(checkRest(P, { ...m, a: 15 }, 40000)).toEqual({ status: 'ok', add: 15, go: true })
    expect(checkRest(T, { ...m, r: '100000' }, 40000)).toEqual({ status: 'ack' })
    expect(checkRest(P, { ...m, r: '100000' }, 40000)).toEqual({ status: 'ack' })
  })
})

describe('left and right', () => {
  const half = (x = {}) => ({ w: 60, r: 8, done: false, ...x })
  const two = (L = {}, R = {}) => ({ w: 60, r: 16, done: false, sides: { L: half(L), R: half(R) } })
  const S2 = (...rows) => state([entry(rows.length ? rows : [two(), two()])])
  const msg = (S, t, sd, x = {}) => ({ t, id: 'a-1', s: sideKey(S.active, 0, 0, sd), w: 60, r: 8, e: 2, ek: 'rir', ...x })
  it('shows each side as a set of its own, left first', () => {
    const S = S2()
    S.active.entries[0].target.side = true
    expect(watchState(S)).toMatchObject({ a: 1, s: 's1|0|c_a|0|2|L', sd: 'L', w: 60, r: 8, rs: 1, n: [1, 2] })
    expect(watchState(S).side).toBe(undefined)
    S.active.entries[0].sets[0].sides.L.done = true
    expect(watchState(S)).toMatchObject({ s: 's1|0|c_a|0|2|R', sd: 'R', n: [1, 2] })
    expect(currentSet(S.active)).toEqual({ idx: 0, i: 0, sd: 'R' })
  })
  it('logs one side, with no rest until both are done', () => {
    const S = S2()
    const v = checkSet(S, msg(S, 'log', 'L', { r: 9, e: 1 }))
    expect(v).toMatchObject({ status: 'ok', idx: 0, i: 0, sd: 'L', r: 9 })
    writeLog(S, v)
    expect(tickLog(S, 0, 0, 5, 'L')).toEqual({ stop: false, rest: null })
    const r0 = S.active.entries[0].sets[0]
    expect(r0.sides.L).toMatchObject({ r: 9, rir: 1, done: true })
    expect(r0).toMatchObject({ done: false, at: 5 })
    expect(r0.sides.R.r).toBe(9)                   // Right starts where Left ended
    expect(watchState(S).f).toMatchObject({ s: 's1|0|c_a|0|2|L', sd: 'L', r: 9, e: 1 })
    expect(checkSet(S, msg(S, 'log', 'L')).reason).toBe('done')
    const w = checkSet(S, msg(S, 'log', 'R', { r: 7 }))
    writeLog(S, w)
    expect(tickLog(S, 0, 0, 9, 'R').rest).not.toBe(null)
    expect(S.active.entries[0].sets[0]).toMatchObject({ done: true, r: 16 })
    expect(watchState(S).f).toMatchObject({ s: 's1|0|c_a|0|2|R', r: 7 })
  })
  it('carries a changed weight to the rows below and to Right', () => {
    const S = S2()
    writeLog(S, checkSet(S, msg(S, 'log', 'L', { w: 65 })))
    const rows = S.active.entries[0].sets
    expect([rows[0].sides.R.w, rows[1].sides.L.w]).toEqual([65, 65])
  })
  it('leaves Right alone once it was changed', () => {
    const S = S2(two({}, { r: 6 }), two())
    writeLog(S, checkSet(S, msg(S, 'log', 'L', { r: 9 })))
    expect(S.active.entries[0].sets[0].sides.R.r).toBe(6)
  })
  it('fixes and unticks one side only', () => {
    const S = S2(two({ done: true, rir: 2 }, { done: true, rir: 3 }), two())
    Object.assign(S.active.entries[0].sets[0], { done: true, at: 5 })
    const f = checkSet(S, msg(S, 'fix', 'L', { r: 5, e: null }))
    expect(f).toMatchObject({ status: 'ok', sd: 'L' })
    writeFix(S, f)
    const r0 = () => S.active.entries[0].sets[0]
    expect(r0().sides.L.r).toBe(5)
    expect('rir' in r0().sides.L).toBe(false)
    expect(r0().sides.R).toMatchObject({ r: 8, rir: 3 })
    undoLog(S, 0, 0, 'R')
    expect([doneOf(r0(), 'L'), doneOf(r0(), 'R')]).toEqual([true, false])
    expect('rir' in r0().sides.R).toBe(false)
    expect(S.active.entries[0].sets[0]).toMatchObject({ done: false, at: 5 })
    expect(checkSet(S, msg(S, 'undo', 'R')).reason).toBe('undone')
    undoLog(S, 0, 0, 'L')
    expect(S.active.entries[0].sets[0].at).toBe(undefined)
  })
  it('sends the other side while it is to do, for the watch to start with it', () => {
    const S = S2(two({}, { w: 62.5, r: 7, rir: 1 }), two())
    expect(watchState(S).o).toEqual({ w: 62.5, r: 7, e: 1, l: null })
    S.active.entries[0].sets[0].sides.R.done = true
    expect(watchState(S)).toMatchObject({ sd: 'L' })
    expect(watchState(S).o).toBe(undefined)
  })
  it('logs Right first, and Left follows it, then comes next', () => {
    const S = S2()
    const v = checkSet(S, msg(S, 'log', 'R', { w: 65, r: 9, e: 1 }))
    expect(v).toMatchObject({ status: 'ok', sd: 'R', w: 65, r: 9 })
    writeLog(S, v)
    expect(tickLog(S, 0, 0, 5, 'R')).toEqual({ stop: false, rest: null })
    const r0 = S.active.entries[0].sets[0]
    expect(r0.sides.R).toMatchObject({ w: 65, r: 9, rir: 1, done: true })
    expect(r0.sides.L).toMatchObject({ w: 65, r: 9, done: false })   // Left starts where Right ended
    expect(S.active.entries[0].sets[1].sides.R.w).toBe(65)
    expect(watchState(S)).toMatchObject({ s: 's1|0|c_a|0|2|L', sd: 'L', w: 65, r: 9 })
    expect(watchState(S).o).toBe(undefined)
    writeLog(S, checkSet(S, msg(S, 'log', 'L', { w: 65, r: 9 })))
    expect(tickLog(S, 0, 0, 9, 'L').rest).not.toBe(null)
    expect(S.active.entries[0].sets[0].done).toBe(true)
  })
  it('takes a side that does not match the row as stale', () => {
    const S = S2()
    expect(checkSet(S, { ...msg(S, 'log'), s: 's1|0|c_a|0|2' }).reason).toBe('stale')
    const P = one()
    expect(checkSet(P, { ...msg(P, 'log'), s: 's1|0|c_a|0|2|L' }).reason).toBe('stale')
  })
})

describe('timed holds', () => {
  const hold = (x = {}) => ({ sec: 30, w: 0, done: false, ...x })
  const plank = (rows, x = {}) => state([entry(rows, { target: { mode: 'time', sets: rows.length, sec: 30, bodyweight: true, ...x } })])
  const msg = (S, i, x = {}) => ({ t: 'log', id: 'h-1', s: setKey(S.active, 0, i), w: 0, r: 30, e: null, ek: 'none', ...x })
  it('shows the seconds to hold, in steps of 5, with no rating', () => {
    const S = plank([hold(), hold()])
    expect(watchState(S)).toMatchObject({ a: 1, tm: 1, r: 30, rs: 5, ek: 'none', e: null, bw: 1, n: [1, 2] })
    S.active.entries[0].sets[0].planSec = 45
    S.active.entries[0].sets[0].sec = 3
    expect(watchState(S).r).toBe(45)          // a hold cut short keeps its plan
    S.active.entries[0].sets = [hold({ sec: 0 })]
    expect(watchState(S).r).toBe(45)
  })
  it('says how long it was held last time', () => {
    const S = plank([hold(), hold()])
    S.workouts = [{ id: 'w1', d: '2026-11-20', entries: [{ id: 'c_a', sets: [hold({ sec: 40, w: 5, done: true }), hold({ sec: 35, done: true })] }] }]
    expect(watchState(S).l).toEqual([5, 40, null])
    S.active.entries[0].sets[0].done = true
    expect(watchState(S).l).toEqual([0, 35, null])
  })
  it('logs the seconds held, and the plan put aside goes', () => {
    const S = plank([hold({ planSec: 45, sec: 3 }), hold()])
    const v = checkSet(S, msg(S, 0, { r: 42, w: 5 }))
    expect(v).toMatchObject({ status: 'ok', sec: 42, w: 5 })
    writeLog(S, v)
    expect(tickLog(S, 0, 0, 5).rest).toMatchObject({ sec: 90 })
    const rows = S.active.entries[0].sets
    expect(rows[0]).toMatchObject({ sec: 42, w: 5, done: true })
    expect('planSec' in rows[0]).toBe(false)
    expect(rows[1].w).toBe(5)
    expect(watchState(S).f).toMatchObject({ tm: 1, r: 42, w: 5 })
  })
  it('refuses a hold that cannot be, or with a rating', () => {
    const S = plank([hold()])
    for (const x of [{ r: 0 }, { r: 3601 }, { r: 2.5 }, { e: 2, ek: 'rir' }]) expect(checkSet(S, msg(S, 0, x)).reason).toBe('bad')
    expect(checkSet(S, msg(S, 0, { r: 1200 })).status).toBe('ok')
  })
  it('fixes the seconds of a done hold', () => {
    const S = plank([hold({ done: true, at: 5 }), hold()])
    writeFix(S, checkSet(S, msg(S, 0, { t: 'fix', r: 25, w: 2.5 })))
    expect(S.active.entries[0].sets.map(r => [r.sec, r.w])).toEqual([[25, 2.5], [30, 0]])
  })
  describe('by side', () => {
    const sides = (x = {}) => [hold({ side: 'L', ...x }), hold({ side: 'R', ...x }), hold({ side: 'L' }), hold({ side: 'R' })]
    const S4 = rows => plank(rows || sides(), { side: true, sets: 2 })
    it('shows each side as its own row, counted as one set', () => {
      const S = S4()
      expect(watchState(S)).toMatchObject({ s: 's1|0|c_a|0|4', sd: 'L', n: [1, 2] })
      expect(watchState(S).side).toBe(undefined)
      S.active.entries[0].sets[0].done = true
      expect(watchState(S)).toMatchObject({ s: 's1|0|c_a|1|4', sd: 'R', n: [1, 2] })
      S.active.entries[0].sets[1].done = true
      expect(watchState(S)).toMatchObject({ sd: 'L', n: [2, 2] })
    })
    it('pauses to switch sides, then rests', () => {
      const S = S4()
      writeLog(S, checkSet(S, msg(S, 0, { r: 40 })))
      expect(tickLog(S, 0, 0, 5)).toEqual({ stop: false, rest: { sec: 10, idx: 0, i: 0, kind: 'switch' } })
      expect(S.active.entries[0].sets[1].sec).toBe(40)    // Right starts where Left ended
      writeLog(S, checkSet(S, msg(S, 1, { r: 35 })))
      expect(tickLog(S, 0, 1, 9).rest).toEqual({ sec: 90, idx: 0, i: 1 })
      S.restSec = 0
      writeLog(S, checkSet(S, msg(S, 2)))
      expect(tickLog(S, 0, 2, 12).rest?.kind).toBe(undefined)   // no rest, no pause to switch
    })
    it('leaves Right alone once it was changed', () => {
      const S = S4([hold({ side: 'L' }), hold({ side: 'R', sec: 20 })])
      writeLog(S, checkSet(S, msg(S, 0, { r: 40 })))
      expect(S.active.entries[0].sets[1].sec).toBe(20)
    })
  })
})

describe('the notice to open the watch app', () => {
  it('shows when a workout starts and hides when it ends', () => {
    expect(nudgeFor(0, 1)).toBe('show')
    expect(nudgeFor(0, 2)).toBe('show')
    expect(nudgeFor(1, 0)).toBe('hide')
    expect(nudgeFor(2, 0)).toBe('hide')
  })
  it('says nothing while the workout goes on, or on the first look', () => {
    expect(nudgeFor(1, 2)).toBe(null)
    expect(nudgeFor(2, 1)).toBe(null)
    expect(nudgeFor(0, 0)).toBe(null)
    expect(nudgeFor(null, 1)).toBe(null)
    expect(nudgeFor(null, 0)).toBe(null)
  })
})

describe('what a dumbbell weight means', () => {
  const db = (id, target, sets = [row(), row()]) => state([{ id, target: { mode: 'reps', sets: sets.length, reps: 8, weight: 20, ...target }, sets }])
  it('says each or both, for two bells only', () => {
    expect(watchState(db('0289', { dbLoad: 'each' })).m).toBe('each')        // dumbbell bench press
    expect(watchState(db('0289', { dbLoad: 'total' })).m).toBe('total')
    expect(watchState(db('0289', {})).m).toBe(undefined)
    expect(watchState(db('0292', { dbLoad: 'each' })).m).toBe(undefined)     // one-arm row: one bell
    const L = (x = {}) => ({ w: 20, r: 8, done: false, ...x })
    const sided = [{ w: 20, r: 16, done: false, sides: { L: L(), R: L() } }]
    expect(watchState(db('1757', { dbLoad: 'each', side: true }, sided)).m).toBe('each')   // single-leg deadlift: two
    expect(watchState(db('1757', { dbLoad: 'each', side: true, bells: 1 }, sided)).m).toBe(undefined)
  })
})
