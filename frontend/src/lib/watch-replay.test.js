// Saved workouts replayed through the watch, set by set: the watch's own logic
// (watch/app/lib/outbox.js) taps through each one the way a wrist would (swipe to the exercise,
// + and −, a rating, a hold, a side at a time, skip, add a set, skip the rest), and the phone's
// real watch-bridge.js and watch-link.js write it into the workout. Every set ticked must come out
// as it was saved.
//
// The workouts here are made up. To replay your own: export the app state to a file (never into
// the repo) and run  OPENGYM_REPLAY=/path/state.json npx vitest run src/lib/watch-replay.test.js
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { compareDone, sessionOf, stepsOf } from './watch-replay.js'
import { setKey, sideKey, watchCanLog, writeLog, tickLog } from './watch-link.js'
import { EFFORT } from './history.js'
import { createOutbox } from '../../../watch/app/lib/outbox.js'

const t = vi.hoisted(() => ({ S: null, sent: [], hear: null, timer: null, flush: true }))
vi.mock('./mobile.js', () => ({ MOBILE: true, isAndroid: async () => true, onAppActive: () => {} }))
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    config: async () => ({ enabled: true }),
    nudge: async () => {},
    send: async ({ json }) => { t.sent.push(JSON.parse(json)) },
    sendBytes: async () => {},
    handled: async () => {},
    addListener: async (_, fn) => { t.hear = fn; return { remove() {} } }
  })
}))
vi.mock('../store/useStore.js', () => {
  const api = {
    get S() { return t.S },
    ready: true,
    update(fn) { const S = structuredClone(t.S); fn(S); t.S = S },
    flushMirror: async () => t.flush
  }
  return { useStore: { getState: () => api, subscribe: () => () => {} } }
})
// The rest as the phone runs it: the watch sees it, and skips it.
vi.mock('../store/useUI.js', () => ({
  useUI: {
    getState: () => ({
      timer: t.timer, work: null, stopWork() {},
      startRest(sec, forIdx, { kind, forSet } = {}) {
        t.timer = sec > 0 ? { endsAt: Date.now() + sec * 1000, total: sec, forIdx, forSet, ...(kind ? { kind } : {}) } : null
      },
      stopRest() { t.timer = null },
      resumeRest() {},
      addRest(s) { if (t.timer) t.timer = { ...t.timer, endsAt: t.timer.endsAt + s * 1000 } }
    }),
    subscribe: () => () => {}
  }
}))

let runs = 0
const settle = async () => { for (let k = 0; k < 6; k++) await new Promise(r => setTimeout(r, 0)) }

/**
 * Replays saved workout `w` of state `S0` (its unit and rating kind; the workouts before it as
 * history). Returns { logged, phone, fails, diffs, finished } — `phone` counts the sets only the
 * phone can log (drop sets, rest-pause, cardio, stretches), which this logs on the phone instead.
 */
async function replay(S0, w) {
  const effort = S0.effort === 'none' || EFFORT[S0.effort] ? S0.effort : 'rir'
  const session = sessionOf(w, 'r' + (w.id ?? w.start ?? 1))
  const { extras, ...active } = session
  t.S = {
    unit: S0.unit || 'kg', effort, restSec: S0.restSec ?? 90, customEx: S0.customEx || [],
    workouts: (S0.workouts || []).filter(x => x !== w && n(x.start) < n(w.start)), active
  }
  t.sent = []
  t.timer = null
  t.hear = null   // the last workout's link is stopped: wait for this one's
  vi.resetModules()
  let finished = false
  const stop = (await import('./watch-bridge.js')).startWatchLink({
    finish() { finished = true; t.S = { ...t.S, active: null } },
    start() {}
  })
  await vi.waitFor(() => expect(t.hear).toBeTruthy())
  await settle()

  let clock = 1e6
  const run = 'r' + (++runs)   // the phone remembers ids it has handled: none may come twice
  let ids = 0
  const toPhone = []
  const box = createOutbox({
    send: m => { toPhone.push(m); return true },
    save: () => true, buzz: () => {}, now: () => clock, id: () => run + '-' + (++ids)
  }, '')
  // Each message both ways until both are quiet. The secret is Java's to add.
  const flow = async () => {
    for (let round = 0; round < 50; round++) {
      await settle()
      const back = t.sent.splice(0)
      for (const m of back) box.onMessage({ ...m, k: 'K' })
      const out = toPhone.splice(0)
      for (const m of out) { t.hear({ json: JSON.stringify(m) }) }
      if (!back.length && !out.length) return
    }
  }
  const wait = async ms => { clock += ms; box.tick(); await flow() }
  box.hello()
  await flow()

  const fails = []
  let logged = 0
  let phone = 0
  const extraLeft = extras.slice()
  // Which saved row each row of the session is: a skipped row goes, an added one comes.
  const alive = active.entries.map(e => e.sets.map((_, k) => k))
  for (const saved of stepsOf(w, effort)) {
    const fail = why => fails.push({ ...saved, why })
    const A = () => t.S.active
    // A set done beyond the plan: the watch adds it, from the list.
    if (alive[saved.idx].indexOf(saved.i) < 0) {
      if (!extraLeft[saved.idx]) { fail('no such row'); continue }
      extraLeft[saved.idx]--
      if (box.restLeft() !== null) { box.skipRest(); await flow() }
      await wait(1000)
      if (!box.add(saved.idx)) { fail('add refused'); continue }
      await flow()
      alive[saved.idx].push(saved.i)
    }
    const step = { ...saved, i: alive[saved.idx].indexOf(saved.i) }
    const savedE = w.entries[step.idx]
    if (!A().entries[step.idx].sets[step.i]) { fail('row ' + step.i + ' of ' + A().entries[step.idx].sets.length + ' missing'); continue }
    if (!watchCanLog(A().entries[step.idx], step.i)) {
      // The phone's own: ticked there, as its row's tick would.
      phone++
      const values = step.sec != null ? { w: step.w, sec: step.sec } : { w: step.w, r: step.r, effort: EFFORT[effort] ? { f: EFFORT[effort].f, v: step.e } : null }
      const row = savedE.sets[saved.i]
      t.S = structuredClone(t.S)
      if (!(isDropOrBurst(row))) writeLog(t.S, { idx: step.idx, i: step.i, sd: step.sd, ...values })
      else t.S.active.entries[step.idx].sets[step.i] = { ...structuredClone(row) }
      tickLog(t.S, step.idx, step.i, Date.now(), step.sd)
      t.timer = null
      box.hello()
      await flow()
      continue
    }
    if (box.restLeft() !== null) { box.skipRest(); await flow() }
    await wait(1000)
    // To the exercise: swiped to, when the watch shows another.
    const shownIdx = () => (box.st && box.st.a === 1 ? Number(box.st.s.split('|')[1]) : -1)
    if (shownIdx() !== step.idx) {
      box.look(step.idx)
      await flow()
      await wait(1000)
    }
    // To the row: a row before it that was never done is skipped, as Skip does.
    const keyNow = () => sideKey(A(), step.idx, step.i, step.sd)
    let guard = 0
    while (box.st && box.st.a === 1 && box.st.s !== keyNow() && shownIdx() === step.idx && guard++ < 10) {
      const j = Number(box.st.s.split('|')[3])
      const was = savedE.sets[alive[step.idx][j]]
      if (j >= step.i || (was && hasWork(was))) break
      if (!box.skipWarm()) break
      await flow()
      if (box.note?.t !== 'saved') break
      alive[step.idx].splice(j, 1)
      step.i--
      await wait(1000)
    }
    if (!box.st || box.st.a !== 1 || box.st.s !== keyNow()) { fail('not shown: ' + (box.st ? box.st.s : 'nothing') + ' for ' + keyNow()); continue }
    const st = box.st
    // The numbers, with + and −.
    if (!stepTo(box, 'w', step.w, st.ws || 1)) { fail('weight ' + step.w + ' not in steps of ' + st.ws); continue }
    let ok
    if (st.tm) {
      while (box.r < step.sec) box.step('r', 1)
      if (!box.startHold()) { fail('hold refused'); continue }
      clock += step.sec * 1000
      ok = box.endHold(true)
    } else {
      if (!stepTo(box, 'r', step.r, st.rs || 1)) { fail('reps ' + step.r + ' not in steps of ' + st.rs); continue }
      ok = box.log(st.ek === 'none' ? null : step.e)
    }
    if (!ok) { fail('log refused'); continue }
    await flow()
    if (box.note?.t === 'rej') { fail('phone said ' + box.note.reason); continue }
    if (box.pending) { fail('not confirmed'); continue }
    logged++
  }
  const diffs = compareDone(w, t.S.active, effort)
  if (box.restLeft() !== null) { box.skipRest(); await flow() }
  await wait(1000)
  box.finish()
  await flow()
  stop()
  return { logged, phone, fails, diffs, finished, sum: box.sum }
}

const n = v => Number(v) || 0
const isDropOrBurst = row => !!(row && (row.drops || row.bursts || row.type === 'dropset' || row.type === 'restpause'))
const hasWork = s => s.sides ? (s.sides.L.done || s.sides.R.done) : !!s.done
function stepTo(box, f, want, step) {
  const get = () => (f === 'w' ? box.w : box.r)
  for (let k = 0; k < 600 && get() !== want; k++) {
    const before = get()
    box.step(f, want > before ? 1 : -1)
    if (get() === before) return false
    if ((want - before > 0) !== (want - get() > 0) && get() !== want) return false   // stepped over it
  }
  return get() === want
}

// Made-up workouts, in the shape the phone saves them. `at` is when each set was ticked.
const T0 = 1700000000000
const at = m => T0 + m * 60000
const wu = (w, r, m) => ({ w, r, warmup: true, phase: 'warmup', done: true, at: at(m) })
const set = (w, r, rir, m) => ({ w, r, rir, done: true, at: at(m) })
const sides = (L, R, m) => ({ w: L[0], r: L[1], done: true, at: at(m), sides: { L: { w: L[0], r: L[1], rir: L[2], done: true, at: at(m) }, R: { w: R[0], r: R[1], rir: R[2], done: true, at: at(m) + 30000 } } })
const hold = (sec, m) => ({ w: 0, sec, done: true, at: at(m) })

const WORKOUTS = [
  {
    id: 'w1', start: T0, entries: [
      // A warm-up, then the weight goes up: the next sets follow the new weight.
      { id: '0025', target: { mode: 'reps', sets: 3, reps: 8, weight: 135, inc: 5 }, sets: [wu(95, 8, 1), set(135, 8, 2, 3), set(145, 7, 1, 6), set(145, 6, 0.5, 9)] },
      // Left and right apart, each with its own reps and RIR.
      { id: '0334', target: { mode: 'reps', side: true, sets: 2, reps: 12, weight: 15, inc: 5 }, sets: [sides([15, 12, 2], [15, 11, 1], 12), sides([20, 10, 1], [20, 9, 0], 15)] },
      // A combo: pull-ups and rows in turn, no rest between them.
      { id: '0652', sg: 'A', target: { mode: 'reps', sets: 2, reps: 8, bodyweight: true }, sets: [set(0, 8, 2, 18), set(0, 7, 1, 21)] },
      { id: '0861', sg: 'A', target: { mode: 'reps', sets: 2, reps: 10, weight: 120, inc: 10 }, sets: [set(120, 10, 3, 19), set(130, 9, 2, 22)] },
      // A hold, cut short once.
      { id: '0463', target: { mode: 'time', sets: 2, sec: 45 }, sets: [hold(45, 25), hold(38, 27)] }
    ]
  },
  {
    id: 'w2', start: at(2000), entries: [
      // A set more than planned.
      { id: '0043', target: { mode: 'reps', sets: 2, reps: 5, weight: 185, inc: 5 }, sets: [set(185, 5, 2, 2010), set(185, 5, 1, 2014), set(190, 4, 0, 2018)] },
      // Done before the squats were, its warm-up skipped.
      { id: '0294', target: { mode: 'reps', sets: 2, reps: 12, weight: 25, inc: 5 }, sets: [{ w: 15, r: 12, warmup: true, phase: 'warmup', done: false }, set(25, 12, 4, 2001), set(30, 10, 3, 2004)] }
    ]
  }
]

describe('watch replay', () => {
  beforeEach(() => {
    const kept = {}
    vi.stubGlobal('localStorage', { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v) } })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('plans each saved workout from its target, and lists its sets in the order logged', () => {
    const s = sessionOf(WORKOUTS[1])
    expect(s.entries[0].sets).toHaveLength(2)          // the third set is added on the watch
    expect(s.extras).toEqual([1, 0])
    expect(s.entries[0].sets[0]).toMatchObject({ w: 185, r: 5, done: false })
    expect(stepsOf(WORKOUTS[1]).map(x => [x.idx, x.i])).toEqual([[1, 1], [1, 2], [0, 0], [0, 1], [0, 2]])
  })

  it('compares only what was logged', () => {
    const w = WORKOUTS[0]
    expect(compareDone(w, structuredClone(w))).toEqual([])
    const got = structuredClone(w)
    got.entries[0].sets[2].rir = 2
    expect(compareDone(w, got)).toEqual([{ idx: 0, row: 2, field: 'rir', want: 1, got: 2 }])
  })

  for (const w of WORKOUTS) {
    it('logs every set of made-up workout ' + w.id + ' from the watch, as saved', async () => {
      const r = await replay({ unit: 'lb', effort: 'rir', restSec: 30, workouts: WORKOUTS }, w)
      expect(r.fails).toEqual([])
      expect(r.diffs).toEqual([])
      expect(r.logged).toBe(stepsOf(w).length)
      expect(r.finished).toBe(true)
    }, 20000)
  }
})

// Your own workouts, from a file outside the repo. Prints what could not be logged on the watch.
const FILE = process.env.OPENGYM_REPLAY
describe.skipIf(!FILE)('watch replay of your saved workouts', () => {
  beforeEach(() => {
    const kept = {}
    vi.stubGlobal('localStorage', { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v) } })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  it('logs every set the watch can log, as saved', async () => {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'))
    const S0 = raw.S || raw.state || raw
    const ws = (S0.workouts || []).filter(w => w.entries?.some(e => e.sets?.some(s => s.done || s.sides)))
    const report = []
    for (const w of ws) {
      const r = await replay(S0, w)
      report.push({ w: new Date(n(w.start)).toISOString().slice(0, 10), sets: stepsOf(w, S0.effort || 'rir').length, logged: r.logged, phone: r.phone, fails: r.fails.map(f => [f.idx, f.i, f.sd, f.why]), diffs: r.diffs })
    }
    // Next to the state file, as private as it is.
    writeFileSync(FILE + '.report.json', JSON.stringify(report, null, 1), { mode: 0o600 })
    expect(report.filter(x => x.fails.length || x.diffs.length)).toEqual([])
  }, 600000)
})
