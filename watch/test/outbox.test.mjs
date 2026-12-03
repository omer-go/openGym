import test from 'node:test'
import assert from 'node:assert/strict'
import { clock, createOutbox, statusOf } from '../app/lib/outbox.js'

const ST = { t: 'st', a: 1, k: 'K', s: 'ws|0|bench|1|4', x: 'Bench', n: [2, 4], p: [1, 5], w: 80, ws: 2.5, r: 8, rs: 1, ek: 'rir', e: null, u: 'kg' }
const NEXT = { ...ST, s: 'ws|0|bench|2|4', n: [3, 4] }

function rig(saved = '') {
  const r = { sent: [], file: saved, time: 1000, n: 0, ok: true, buzzes: [] }
  r.box = createOutbox({
    send: m => { r.sent.push(m); return true },
    save: t => { if (r.ok) r.file = t; return r.ok },
    buzz: b => r.buzzes.push(b),
    now: () => r.time, id: () => 'id' + ++r.n
  }, saved)
  r.wait = ms => { for (let t = 0; t < ms; t += 1000) { r.time += 1000; r.box.tick() } }
  r.logs = () => r.sent.filter(m => m.t === 'log')
  return r
}
const ready = saved => { const r = rig(saved); r.box.onMessage(ST); r.time += 1000; return r }

test('a set is saved only when the phone says so', () => {
  const r = ready()
  r.box.step('w', 1); r.box.step('r', -1)
  assert.equal(r.box.log(2), true)
  assert.deepEqual(r.logs(), [{ t: 'log', k: 'K', id: 'id1', s: ST.s, w: 82.5, r: 7, e: 2, ek: 'rir' }])
  assert.equal(JSON.parse(r.file).id, 'id1')
  assert.equal(statusOf(r.box)[1], 'wait')
  r.box.onMessage(NEXT)                       // a state alone is no confirmation
  assert.ok(r.box.pending)
  r.box.onMessage({ ...NEXT, ack: 'other' })
  assert.ok(r.box.pending)
  r.box.onMessage({ ...NEXT, ack: 'id1' })
  assert.equal(r.box.pending, null)
  assert.equal(r.file, '')
  assert.equal(statusOf(r.box)[1], 'ok')
})

test('an unanswered set is sent again, unchanged, and says so', () => {
  const r = ready()
  r.box.log(1)
  r.wait(30000)
  assert.ok(r.logs().length >= 3)
  assert.equal(new Set(r.logs().map(m => JSON.stringify(m))).size, 1)
  assert.equal(statusOf(r.box)[1], 'warn')
})

test('nothing else can be logged or changed while one is owed', () => {
  const r = ready()
  r.box.log(1)
  assert.equal(r.box.log(1), false)
  r.box.step('w', 1)
  assert.equal(r.box.w, 80)
  r.box.onMessage(NEXT)
  r.time += 5000
  assert.equal(r.box.log(1), false)
})

test('a kept set survives the app being closed', () => {
  const a = ready(); a.box.log(0)
  const b = rig(a.file)
  b.box.hello()
  assert.deepEqual(b.sent, [{ t: 'hi' }])     // the secret is not known yet
  b.box.onMessage(ST)
  assert.equal(b.logs().length, 1)
  assert.equal(b.logs()[0].id, 'id1')
  assert.equal(b.logs()[0].e, 0)
})

test('a new secret is picked up and used', () => {
  const r = ready()
  r.box.log(1)
  r.wait(30000)
  assert.ok(r.sent.some(m => m.t === 'hi'))
  r.box.onMessage({ ...ST, k: 'K2' })
  assert.equal(r.logs().at(-1).k, 'K2')
})

test('a double tap does not log the next set', () => {
  const r = ready()
  r.box.log(1)
  r.box.onMessage({ ...NEXT, ack: 'id1' })
  r.time += 300
  assert.equal(r.box.log(1), false)
  r.time += 500
  assert.equal(r.box.log(1), true)
})

test('a refusal is shown and lets go', () => {
  const r = ready()
  r.box.log(1)
  r.box.onMessage({ ...NEXT, rej: ['id1', 'done'] })
  assert.equal(r.box.pending, null)
  assert.equal(r.file, '')
  assert.deepEqual(statusOf(r.box), ['Already ticked on the phone', 'bad'])
})

test('a set that cannot be kept is not logged', () => {
  const r = ready(); r.ok = false
  assert.equal(r.box.log(1), false)
  assert.equal(r.logs().length, 0)
  assert.equal(statusOf(r.box)[1], 'bad')
})

test('edits on the watch stay until the phone changes the set', () => {
  const r = ready()
  r.box.step('r', 1)
  r.box.onMessage(ST)
  assert.equal(r.box.r, 9)
  r.box.onMessage({ ...ST, w: 85 })
  assert.deepEqual([r.box.w, r.box.r], [85, 8])
})

test('no logging without a set, or one only the phone can log', () => {
  const r = rig()
  assert.equal(r.box.log(1), false)
  for (const st of [{ t: 'st', a: 0, k: 'K' }, { t: 'st', a: 2, k: 'K' }, { ...ST, no: 1 }]) {
    r.box.onMessage(st); r.time += 1000
    assert.equal(r.box.log(1), false)
  }
})

test('values stay in range and free of float dust', () => {
  const r = rig(); r.box.onMessage({ ...ST, w: 0.1, ws: 0.2, r: 0 })
  r.box.step('w', 1)
  assert.equal(r.box.w, 0.3)
  r.box.step('w', -1); r.box.step('w', -1); r.box.step('r', -1)
  assert.deepEqual([r.box.w, r.box.r], [0, 0])
})

test('a broken file is as good as none, and junk messages are ignored', () => {
  assert.equal(rig('{oops').box.pending, null)
  assert.equal(rig('{"id":1}').box.pending, null)
  const r = rig()
  for (const m of [null, 'x', {}, { t: 'st' }, { t: 'st', a: 9 }]) r.box.onMessage(m)
  assert.equal(r.box.st, null)
})

const rt = (l = 60000, x = {}) => ({ ...NEXT, rt: { id: 'A', l, T: 90000, ...x } })
const resting = (l, x) => { const r = ready(); r.box.onMessage(rt(l, x)); return r }
const cmds = r => r.sent.filter(m => m.t === 'rest')

test('a rest counts down, buzzes twice, and counts on from its end', () => {
  const r = resting(30000)
  r.wait(19000)
  assert.deepEqual(r.buzzes, [])
  r.wait(1000)
  assert.deepEqual(r.buzzes, ['nudge'])
  r.wait(10000)
  assert.deepEqual(r.buzzes, ['nudge', 'end'])
  assert.equal(r.box.restLeft(), null)
  r.wait(7000)
  assert.equal(r.box.since(), 7)
  r.box.onMessage(NEXT)
  assert.deepEqual(r.buzzes, ['nudge', 'end'])
})

test('a late state of a rest that ended here does not bring it back', () => {
  const r = resting(5000)
  r.wait(6000)
  r.box.onMessage(rt(500))
  assert.equal(r.box.restLeft(), null)
  assert.deepEqual(r.buzzes, ['end'])
})

test('a repeated state never makes a rest longer', () => {
  const r = resting(30000)
  r.time += 4000
  r.box.onMessage(rt(29000))
  assert.equal(r.box.restLeft(), 26000)
  r.box.onMessage(rt(25000))
  assert.equal(r.box.restLeft(), 25000)
})

test('the end the phone tells first is buzzed once, a skip on the phone is not', () => {
  const r = resting(20000)
  r.wait(18500)
  r.box.onMessage(NEXT)
  assert.deepEqual(r.buzzes, ['nudge', 'end'])
  const s = resting(60000)
  s.box.onMessage(NEXT)
  s.wait(70000)
  assert.deepEqual(s.buzzes, [])
})

test('an end that passed while the screen was off is not buzzed late', () => {
  const r = resting(30000)
  r.time += 60000
  r.box.tick()
  assert.deepEqual(r.buzzes, [])
  assert.equal(r.box.since(), 30)
})

test('time is added at once, sent once, and repeated unchanged until answered', () => {
  const r = resting(60000)
  r.box.addRest(15)
  assert.equal(r.box.restLeft(), 75000)
  r.wait(9000)
  assert.ok(cmds(r).length >= 2)
  assert.equal(new Set(cmds(r).map(m => JSON.stringify(m))).size, 1)
  assert.deepEqual(cmds(r)[0], { t: 'rest', k: 'K', id: cmds(r)[0].id, r: 'A', a: 15 })
  r.box.onMessage({ ...rt(66000, { id: 'B' }), ack: cmds(r)[0].id })
  assert.equal(r.box.restLeft(), 66000)
  const n = cmds(r).length
  r.wait(20000)
  assert.equal(cmds(r).length, n)
})

test('further taps wait for the first answer and then name the new rest', () => {
  const r = resting(60000)
  r.box.addRest(15); r.box.addRest(15); r.box.addRest(15)
  assert.equal(r.box.restLeft(), 105000)
  assert.equal(cmds(r).length, 1)
  r.box.onMessage({ ...rt(75000, { id: 'B' }), ack: cmds(r)[0].id })
  assert.deepEqual([cmds(r)[1].r, cmds(r)[1].a], ['B', 30])
  assert.equal(r.box.restLeft(), 105000)
})

test('time added in the last seconds keeps the watch from calling the end too early', () => {
  const r = resting(12000)
  r.wait(10000)
  r.box.addRest(15)
  r.wait(4000)
  assert.deepEqual(r.buzzes, ['nudge'])
  assert.equal(r.box.restLeft(), 13000)
})

test('an added time the phone was too late for is called as the end', () => {
  const r = resting(12000)
  r.wait(11000)
  r.box.addRest(15)
  r.wait(2000)
  r.buzzes.length = 0
  r.box.onMessage({ ...NEXT, ack: cmds(r)[0].id })
  assert.deepEqual(r.buzzes, ['end'])
  assert.equal(r.box.restLeft(), null)
})

test('an added time never heard by the phone is still called near the end', () => {
  const r = resting(30000)
  r.box.addRest(15)
  r.wait(45000)
  assert.deepEqual(r.buzzes, ['nudge', 'end'])
})

test('skip goes to the set at once, without a buzz, and only a later tap logs', () => {
  const r = resting(60000)
  r.box.skipRest()
  assert.equal(r.box.restLeft(), null)
  assert.equal(r.box.log(1), false)
  assert.equal(cmds(r)[0].a, 0)
  r.box.onMessage({ ...NEXT, ack: cmds(r)[0].id })
  r.wait(70000)
  assert.deepEqual(r.buzzes, [])
  assert.equal(r.box.log(1), true)
})

test('a skip is repeated until answered, and a skip during an unanswered add goes to the new rest', () => {
  const r = resting(60000)
  r.box.skipRest()
  r.wait(9000)
  assert.ok(cmds(r).length >= 2)
  const s = resting(60000)
  s.box.addRest(15); s.box.skipRest()
  assert.equal(s.box.restLeft(), null)
  s.box.onMessage({ ...rt(75000, { id: 'B' }), ack: cmds(s)[0].id })
  assert.deepEqual([cmds(s)[1].r, cmds(s)[1].a], ['B', 0])
  assert.equal(s.box.restLeft(), null)
})

test('a skip waiting for its answer does not touch the rest of a later set', () => {
  const r = resting(60000)
  r.box.addRest(15); r.box.skipRest()
  r.box.onMessage({ ...rt(90000, { id: 'C' }), s: 'ws|0|bench|3|4' })
  assert.equal(r.box.restLeft(), 90000)
  assert.equal(cmds(r).length, 1)
})

test('nothing is logged while resting, and changed numbers stay', () => {
  const r = resting(20000)
  r.time += 2000
  r.box.step('w', 1)
  assert.equal(r.box.log(1), false)
  r.wait(30000)
  r.box.onMessage(NEXT)
  assert.equal(r.box.w, 82.5)
  assert.equal(r.box.log(1), true)
  assert.equal(r.logs()[0].w, 82.5)
})

test('a paused rest stands still', () => {
  const r = resting(30000, { id: 'Ap30', p: 1 })
  r.wait(50000)
  assert.equal(r.box.restLeft(), 30000)
  assert.deepEqual(r.buzzes, [])
})

test('a paused rest resumes from the watch at once, and the phone follows', () => {
  const r = resting(30000, { id: 'Ap30', p: 1 })
  r.box.resumeRest()
  assert.deepEqual(cmds(r), [{ t: 'rest', k: 'K', id: 'id1', r: 'Ap30', a: 0, x: 1 }])
  r.wait(5000)
  assert.equal(r.box.restLeft(), 25000)
  r.box.onMessage(rt(30000, { id: 'Ap30', p: 1 }))   // the state from before the phone heard it
  r.wait(1000)
  assert.equal(r.box.restLeft(), 24000)
  r.box.onMessage({ ...rt(24000, { id: 'B' }), ack: 'id1' })
  r.wait(14000)
  assert.deepEqual(r.buzzes, ['nudge'])
  r.wait(10000)
  assert.deepEqual(r.buzzes, ['nudge', 'end'])
})

test('a resume is repeated until answered, and time added meanwhile goes to the running rest', () => {
  const r = resting(30000, { id: 'Ap30', p: 1 })
  r.box.resumeRest()
  r.box.resumeRest()
  r.box.addRest(15)
  assert.equal(r.box.restLeft(), 45000)
  r.wait(9000)
  assert.ok(cmds(r).length >= 2)
  assert.equal(new Set(cmds(r).map(m => JSON.stringify(m))).size, 1)
  r.box.onMessage({ ...rt(21000, { id: 'B' }), ack: 'id1' })
  assert.deepEqual(cmds(r).at(-1), { t: 'rest', k: 'K', id: 'id2', r: 'B', a: 15 })
  assert.equal(r.box.restLeft(), 36000)
})

test('resume is only for a paused rest, and a skip after it is still a skip', () => {
  const r = resting(30000)
  r.box.resumeRest()
  assert.deepEqual(cmds(r), [])
  const p = resting(30000, { id: 'Ap30', p: 1 })
  p.box.resumeRest()
  p.box.skipRest()
  assert.equal(p.box.restLeft(), null)
  p.box.onMessage({ ...rt(30000, { id: 'B' }), ack: 'id1' })
  assert.deepEqual(cmds(p).at(-1), { t: 'rest', k: 'K', id: 'id2', r: 'B', a: 0 })
  assert.equal(p.box.restLeft(), null)
})

test('logging the next set on the phone or ending the workout drops the rest quietly', () => {
  const r = resting(60000)
  r.box.onMessage({ t: 'st', a: 0, k: 'K' })
  assert.equal(r.box.restLeft(), null)
  assert.equal(r.box.since(), null)
  assert.deepEqual(r.buzzes, [])
})

test('the clock rounds up', () => {
  assert.deepEqual([0, 1, 1000, 59001, 95000].map(clock), ['0:00', '0:01', '0:01', '1:00', '1:35'])
})

const F = { s: 'ws|0|bench|0|4', x: 'Bench', n: [1, 4], p: [1, 5], w: 80, ws: 2.5, r: 8, rs: 1, ek: 'rir', e: 2, u: 'kg' }
const WITH_F = { ...ST, f: F }

test('fix sends the changed values of the last set, and only once the phone says so is it fixed', () => {
  const r = rig(); r.box.onMessage(WITH_F)
  assert.equal(r.box.openFix(), true)
  r.box.fixStep('w', -1); r.box.fixStep('r', 1); r.box.fixRate(2)   // a second tap on the rating takes it away
  assert.equal(r.box.sendFix(), true)
  assert.equal(r.box.fx, null)
  assert.deepEqual(r.sent.at(-1), { t: 'fix', k: 'K', id: 'id1', s: F.s, w: 77.5, r: 9, e: null, ek: 'rir' })
  assert.equal(JSON.parse(r.file).t, 'fix')
  assert.deepEqual(statusOf(r.box), ['Fixing 77.5 × 9…', 'wait'])
  assert.equal(r.box.canLog(), false)
  r.box.onMessage({ ...WITH_F, ack: 'id1' })
  assert.deepEqual(statusOf(r.box), ['Fixed 77.5 × 9', 'ok'])
})

test('a fix that changes nothing sends nothing', () => {
  const r = rig(); r.box.onMessage(WITH_F)
  r.box.openFix(); r.box.fixStep('w', 1); r.box.fixStep('w', -1)
  assert.equal(r.box.sendFix(), true)
  assert.equal(r.sent.filter(m => m.t === 'fix').length, 0)
  assert.equal(r.box.pending, null)
})

test('undo sends only the set, and a refusal says why', () => {
  const r = rig(); r.box.onMessage(WITH_F)
  r.box.openFix()
  assert.equal(r.box.undo(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'undo', k: 'K', id: 'id1', s: F.s })
  assert.deepEqual(statusOf(r.box), ['Undoing…', 'wait'])
  r.box.onMessage({ ...ST, rej: ['id1', 'undone'] })
  assert.equal(r.box.pending, null)
  assert.equal(statusOf(r.box)[0], 'Not ticked on the phone')
})

test('fix and undo are for the set Fix was opened for, and need one', () => {
  const r = rig(); r.box.onMessage(ST)
  assert.equal(r.box.canFix(), false)
  assert.equal(r.box.openFix(), false)
  r.box.onMessage(WITH_F); r.box.openFix()
  r.box.onMessage({ ...WITH_F, f: { ...F, s: 'ws|0|bench|1|4' } })   // another set was ticked meanwhile
  assert.equal(r.box.sendFix(), false)
  assert.equal(r.box.undo(), false)
  r.box.onMessage({ ...WITH_F, a: 2 }); r.box.openFix()               // after the last set
  assert.equal(r.box.undo(), true)
})

test('a kept undo survives the app being closed and is sent again unchanged', () => {
  const r = rig(); r.box.onMessage(WITH_F); r.box.openFix(); r.box.undo()
  const r2 = rig(r.file); r2.box.onMessage(WITH_F); r2.wait(5000)
  assert.ok(r2.sent.some(m => m.t === 'undo' && m.id === 'id1' && m.s === F.s && !('w' in m)))
})

test('skip is for a set the watch can log', () => {
  const r = ready()
  r.box.onMessage({ ...ST, s: 'ws|0|bench|0|4', no: 1 }); r.time += 1000
  assert.equal(r.box.skipWarm(), false)
  r.box.onMessage({ ...ST, wu: 1 }); r.time += 1000
  assert.equal(r.box.skipWarm(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'skip', k: 'K', id: 'id1', s: ST.s })
  assert.deepEqual(statusOf(r.box), ['Skipping…', 'wait'])
  r.box.onMessage({ ...NEXT, ack: 'id1' })
  assert.deepEqual(statusOf(r.box), ['Warm-up skipped', 'ok'])
})

test('an undo that stops the rest shows no time over it', () => {
  const r = rig(); r.box.onMessage({ ...WITH_F, rt: { id: 'R1', l: 60000, T: 90000 } })
  r.box.openFix(); r.box.undo()
  r.box.onMessage({ ...ST, s: F.s, ack: 'id1' })
  r.wait(3000)
  assert.equal(r.box.restLeft(), null)
  assert.equal(r.box.since(), null)
})

test('a side is its own set: new values, its name in the status, and only s on the wire', () => {
  const L = { ...ST, s: ST.s + '|L', sd: 'L' }
  const r = rig(); r.box.onMessage(L); r.time += 1000
  r.box.step('r', 1)
  assert.equal(r.box.log(1), true)
  assert.deepEqual(r.logs(), [{ t: 'log', k: 'K', id: 'id1', s: L.s, w: 80, r: 9, e: 1, ek: 'rir' }])
  assert.deepEqual(statusOf(r.box), ['Saving 80 × 9 left…', 'wait'])
  const R = { ...ST, s: ST.s + '|R', sd: 'R', r: 9, f: { ...L, r: 9, e: 1 } }
  r.box.onMessage({ ...R, ack: 'id1' })
  assert.deepEqual(statusOf(r.box), ['Saved 80 × 9 left', 'ok'])
  assert.equal(r.box.r, 9)
  r.box.openFix(); r.box.fixStep('r', -1)
  assert.equal(r.box.sendFix(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'fix', k: 'K', id: 'id2', s: L.s, w: 80, r: 8, e: 1, ek: 'rir' })
  assert.deepEqual(statusOf(r.box), ['Fixing 80 × 8 left…', 'wait'])
})

const HOLD = { ...ST, s: 'ws|1|plank|0|3', x: 'Plank', n: [1, 3], w: 0, ws: 2.5, r: 30, rs: 5, ek: 'none', tm: 1, bw: 1 }
const holding = () => { const r = rig(); r.box.onMessage(HOLD); r.time += 1000; return r }

test('a hold counts down here and is logged as planned at its end, with a buzz', () => {
  const r = holding()
  assert.equal(r.box.log(null), false)              // a hold is started, not ticked
  r.box.step('r', 1)
  assert.equal(r.box.r, 35)
  assert.equal(r.box.startHold(), true)
  assert.equal(r.box.startHold(), false)
  assert.equal(r.box.canLog(), false)
  r.wait(20000)
  assert.equal(r.box.holdLeft(), 15000)
  assert.deepEqual(r.logs(), [])
  r.wait(15000)
  assert.equal(r.box.hold, null)
  assert.deepEqual(r.buzzes, ['end'])
  assert.deepEqual(r.logs(), [{ t: 'log', k: 'K', id: 'id1', s: HOLD.s, w: 0, r: 35, e: null, ek: 'none' }])
  r.box.onMessage({ ...HOLD, ack: 'id1', s: 'ws|1|plank|1|3' })
  assert.deepEqual(statusOf(r.box), ['Saved 0:35', 'ok'])
})

test('done early logs the seconds held so far; cancel logs nothing', () => {
  const r = holding()
  r.box.startHold()
  r.time += 12400
  assert.equal(r.box.endHold(true), true)
  assert.equal(r.logs()[0].r, 12)
  r.box.onMessage({ ...HOLD, ack: 'id1', s: 'ws|1|plank|1|3', w: 5 })
  r.time += 1000
  r.box.startHold()
  r.time += 300
  r.box.endHold(true)
  assert.equal(r.logs()[1].r, 1)                    // never 0 seconds
  r.box.onMessage({ ...HOLD, ack: 'id2', s: 'ws|1|plank|2|3', w: 5, sd: 'L' })
  assert.equal(statusOf(r.box)[0], 'Saved 5 · 0:01')
  r.time += 1000
  r.box.startHold()
  assert.equal(r.box.endHold(false), true)
  assert.equal(r.box.hold, null)
  assert.equal(r.logs().length, 2)
})

test('a hold the phone ticked meanwhile is dropped, unlogged', () => {
  const r = holding()
  r.box.startHold()
  r.box.onMessage({ ...HOLD, s: 'ws|1|plank|1|3' })
  assert.equal(r.box.hold, null)
  r.wait(40000)
  assert.deepEqual(r.logs(), [])
})

test('seconds step by 5, from 5 to an hour, in Fix too', () => {
  const r = holding()
  for (let i = 0; i < 10; i++) r.box.step('r', -1)
  assert.equal(r.box.r, 5)
  r.box.r = 3595; r.box.step('r', 1); r.box.step('r', 1)
  assert.equal(r.box.r, 3600)
  r.box.onMessage({ ...HOLD, f: { ...HOLD, r: 40 } })
  r.box.openFix()
  r.box.fixStep('r', 1)
  assert.equal(r.box.fx.r, 45)
  r.box.sendFix()
  assert.deepEqual(statusOf(r.box), ['Fixing 0:45…', 'wait'])
})

test('a --dev report waits for the key, then goes out once, without asking for an answer', () => {
  const r = rig()
  r.box.dbg({ page: 'open' })
  assert.deepEqual(r.sent.filter(m => m.t === 'dbg'), [])
  r.box.onMessage(ST)
  r.box.dbg({ buzz: 'end' })
  assert.deepEqual(r.sent.filter(m => m.t === 'dbg'), [
    { t: 'dbg', k: 'K', ev: { at: 1000, page: 'open' } },
    { t: 'dbg', k: 'K', ev: { at: 1000, buzz: 'end' } }
  ])
  r.wait(60000)
  assert.equal(r.sent.filter(m => m.t === 'dbg').length, 2)
})

const LS = [['Bench', 1, 4, 'chest', 0, 1, 'p1m.png', 'bench'], ['Row', 0, 3, 'back', 1, 1, '', 'row'], ['Curl', 3, 3, '', 2, 0, '', 'curl']]
const LISTED = { ...ST, ss: 'ws', ls: LS }

test('goes to an exercise and adds a set to one, through the phone', () => {
  const r = rig(); r.box.onMessage(LISTED); r.time += 1000
  assert.equal(r.box.go(1), true)
  assert.deepEqual(r.sent.at(-1), { t: 'go', k: 'K', id: 'id1', x: 'ws|1|row' })
  assert.equal(statusOf(r.box)[0], 'Going to Row…')
  assert.equal(r.box.add(2), false)             // one at a time
  r.box.onMessage({ ...LISTED, s: 'ws|1|row|0|3', p: [2, 3], ack: 'id1' })
  assert.equal(r.box.add(2), true)
  assert.deepEqual(r.sent.at(-1), { t: 'add', k: 'K', id: 'id2', x: 'ws|2|curl' })
  r.box.onMessage({ ...LISTED, ack: 'id2' })
  assert.equal(statusOf(r.box)[0], 'Set added')
  assert.equal(r.box.go(9), false)
})

test('looks at another exercise without changing the phone, and logs a set of it there', () => {
  const r = rig(); r.box.onMessage(LISTED); r.time += 1000
  r.box.look(1)
  assert.deepEqual(r.sent.at(-1), { t: 'pk', k: 'K', x: 'ws|1|row' })
  assert.equal(r.sent.filter(m => m.t === 'go').length, 0)
  assert.equal(r.box.looking(), true)
  assert.equal(r.box.log(1), false)            // nothing to log until its set is here
  assert.equal(r.box.st.s, ST.s)
  const PV = { t: 'pv', ex: 'ws|1|row', a: 1, s: 'ws|1|row|0|3', x: 'Row', n: [1, 3], p: [2, 3], w: 50, ws: 2.5, r: 10, rs: 1, ek: 'rir', e: null, u: 'kg' }
  r.box.onMessage(PV)
  assert.equal(r.box.looking(), false)
  assert.equal(r.box.st.s, 'ws|1|row|0|3')
  assert.deepEqual(r.box.st.ls, LS)            // the workout's own fields stay
  assert.equal(r.box.st.x, 'Row')
  assert.equal(r.box.current(), 0)
  assert.equal(r.box.w, 50)
  // The phone says something else meanwhile: still looking, and asked again.
  r.box.onMessage({ ...LISTED, rt: { id: '9', l: 5000, T: 9000 } })
  assert.equal(r.box.st.s, 'ws|1|row|0|3')
  assert.deepEqual(r.sent.at(-1), { t: 'pk', k: 'K', x: 'ws|1|row' })
  r.box.onMessage({ ...LISTED })
  r.time += 1000
  assert.equal(r.box.log(2), true)
  assert.equal(r.logs().at(-1).s, 'ws|1|row|0|3')
  // Saved: the phone made Row current, and the watch follows the phone again.
  r.box.onMessage({ ...LISTED, s: 'ws|1|row|1|3', p: [2, 3], ack: r.logs().at(-1).id })
  assert.equal(r.box.lk, null)
  assert.equal(r.box.st.s, 'ws|1|row|1|3')
})

test('skips a warm-up of the exercise looked at, and stays on that exercise', () => {
  const r = rig(); r.box.onMessage(LISTED); r.time += 1000
  r.box.look(1)
  r.box.onMessage({ t: 'pv', ex: 'ws|1|row', a: 1, s: 'ws|1|row|0|3', x: 'Row', n: [1, 1], p: [2, 3], w: 20, ws: 2.5, r: 10, rs: 1, ek: 'none', e: null, u: 'kg', wu: 1 })
  r.time += 1000
  assert.equal(r.box.skipWarm(), true)
  const id = r.sent.at(-1).id
  r.box.onMessage({ ...LISTED, ack: id })        // the phone's current one is still the first
  assert.ok(r.box.lk)
  assert.equal(r.box.looking(), true)            // the skipped set is gone: waiting for the next
  assert.deepEqual(r.sent.at(-1), { t: 'pk', k: 'K', x: 'ws|1|row' })
  r.box.onMessage({ t: 'pv', ex: 'ws|1|row', a: 1, s: 'ws|1|row|0|2', x: 'Row', n: [1, 2], p: [2, 3], w: 50, ws: 2.5, r: 10, rs: 1, ek: 'rir', e: null, u: 'kg' })
  assert.equal(r.box.st.s, 'ws|1|row|0|2')
})

test('looking back at the current exercise stops looking', () => {
  const r = rig(); r.box.onMessage(LISTED); r.time += 1000
  r.box.look(1)
  r.box.look(0)
  assert.equal(r.box.lk, null)
  assert.equal(r.box.st.s, ST.s)
  r.box.look(1)
  r.box.onMessage({ ...LISTED, s: 'ws|1|row|0|3', p: [2, 3] })   // changed to it on the phone
  assert.equal(r.box.lk, null)
})

test('finishes the workout, and says how many sets it saved', () => {
  const r = rig(); r.box.onMessage(LISTED); r.time += 1000
  assert.equal(r.box.finish(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'fin', k: 'K', id: 'id1', x: 'ws' })
  r.box.onMessage({ t: 'st', a: 0, k: 'K', ack: 'id1' })
  assert.deepEqual(r.box.sum, { n: 4 })
})

test('starts the workout of the day', () => {
  const r = rig(); r.box.onMessage({ t: 'st', a: 0, k: 'K', td: { x: 'Push', n: 5, r: 'r1,r2' } })
  assert.equal(r.box.start(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'start', k: 'K', id: 'id1', r: 'r1,r2' })
  r.box.onMessage({ ...LISTED, ack: 'id1' })
  assert.equal(r.box.pending, null)
  assert.equal(r.box.start(), false)            // one is running now
})

test('skips any set, and fixes an older one', () => {
  const r = rig(); r.box.onMessage({ ...LISTED, f: { ...ST, s: 'ws|0|bench|0|4', w: 80, r: 8, e: 2 } }); r.time += 1000
  assert.equal(r.box.skipWarm(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'skip', k: 'K', id: 'id1', s: ST.s })
  r.box.onMessage({ ...LISTED, ack: 'id1', f: { ...ST, s: 'ws|0|bench|0|4', w: 80, r: 8, e: 2 } })
  assert.equal(statusOf(r.box)[0], 'Set skipped')
  r.box.askOlder()
  assert.deepEqual(r.sent.at(-1), { t: 'old', k: 'K' })
  const old = { ...ST, s: 'ws|1|row|0|3', x: 'Row', w: 50, r: 10, e: 1 }
  r.box.onMessage({ t: 'ol', o: [old] })
  assert.deepEqual(r.box.older, [old])
  assert.equal(r.box.openFix(old), true)
  r.box.fixStep('r', -1)
  assert.equal(r.box.sendFix(), true)
  assert.deepEqual(r.sent.at(-1), { t: 'fix', k: 'K', id: 'id2', s: 'ws|1|row|0|3', w: 50, r: 9, e: 1, ek: 'rir' })
})

test('buzzes twice for a set that comes at once: the other side, the next of a combo', () => {
  const side = { ...ST, s: 'ws|0|db|0|3|L', sd: 'L' }
  const r = rig(); r.box.onMessage(side); r.time += 1000
  r.box.log(2)
  r.box.onMessage({ ...side, s: 'ws|0|db|0|3|R', sd: 'R', ack: 'id1' })
  assert.deepEqual(r.buzzes, ['next'])
  const combo = { ...ST, cb: [1, 2] }
  const c = rig(); c.box.onMessage(combo); c.time += 1000
  c.box.log(2)
  c.box.onMessage({ ...combo, s: 'ws|1|fly|0|3', cb: [2, 2], ack: 'id1' })
  assert.deepEqual(c.buzzes, ['next'])
  const rest = rig(); rest.box.onMessage(combo); rest.time += 1000
  rest.box.log(2)
  rest.box.onMessage({ ...combo, s: 'ws|0|bench|2|4', ack: 'id1', rt: { id: 'r1', l: 60000, T: 90000 } })
  assert.deepEqual(rest.buzzes, [])
})

test('a left/right set can start with the right side, and switch back', () => {
  const L = { ...ST, s: 'ws|0|sldl|0|3|L', sd: 'L', w: 20, r: 10, l: [20, 10, 2], o: { w: 22.5, r: 9, e: null, l: [22.5, 9, 1] } }
  const r = rig(); r.box.onMessage(L); r.time += 1000
  assert.equal(r.box.canSwitch(), true)
  assert.equal(r.box.switchSide(), true)
  assert.equal(r.box.st.sd, 'R')
  assert.equal(r.box.st.s, 'ws|0|sldl|0|3|R')
  assert.deepEqual([r.box.w, r.box.r, r.box.st.l], [22.5, 9, [22.5, 9, 1]])
  r.box.onMessage(L)                          // the phone says the same again: still the right
  assert.equal(r.box.st.sd, 'R')
  r.box.step('r', 1)
  assert.equal(r.box.switchSide(), true)      // back to the left; reps changed here stay
  assert.deepEqual([r.box.st.sd, r.box.w, r.box.r], ['L', 20, 10])
  r.box.switchSide()
  r.time += 1000                              // a double tap does not log a set just switched to
  assert.equal(r.box.log(2), true)
  assert.deepEqual(r.logs()[0], { t: 'log', k: 'K', id: 'id1', s: 'ws|0|sldl|0|3|R', w: 22.5, r: 9, e: 2, ek: 'rir' })
  // Right done: the phone shows the left, with nothing to switch to.
  r.box.onMessage({ ...L, o: undefined, ack: 'id1' })
  assert.equal(r.box.st.sd, 'L')
  assert.equal(r.box.canSwitch(), false)
  assert.equal(r.box.switchSide(), false)
})

test('a set without sides does not switch', () => {
  const r = ready()
  assert.equal(r.box.canSwitch(), false)
  assert.equal(r.box.switchSide(), false)
})
