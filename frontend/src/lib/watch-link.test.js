import { describe, expect, it } from 'vitest'
import { checkLog, checkRest, checkSet, currentSet, restState, setKey, skipWarm, tickLog, undoLog, watchState, writeFix, writeLog } from './watch-link.js'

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
    const rows = [row({ type: 'dropset' }), row({ type: 'restpause' }), row({ sides: { L: {}, R: {} } })]
    for (const r of rows) expect(watchState(state([entry([r])])).no).toBe(1)
    expect(watchState(state([entry([{ sec: 30, done: false }], { target: { mode: 'time' } })])).no).toBe(1)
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
    expect(watchState(S)).toEqual({ t: 'st', a: 2 })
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
    expect(checkSet(S, msg(S, 'skip')).reason).toBe('bad')
    const W = state([entry([row({ phase: 'warmup' })])])
    expect(checkSet(W, msg(W, 'skip')).reason).toBe('phone')
    W.active.entries[0].sets[0].done = true
    expect(checkSet(W, msg(W, 'skip')).reason).toBe('done')
  })
  it('ignores what it does not know', () => {
    expect(checkSet(one(), msg(one(), 'zap')).status).toBe('ignore')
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
