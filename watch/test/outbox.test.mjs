import test from 'node:test'
import assert from 'node:assert/strict'
import { createOutbox, statusOf } from '../app/lib/outbox.js'

const ST = { t: 'st', a: 1, k: 'K', s: 'ws|0|bench|1|4', x: 'Bench', n: [2, 4], p: [1, 5], w: 80, ws: 2.5, r: 8, rs: 1, ek: 'rir', e: null, u: 'kg' }
const NEXT = { ...ST, s: 'ws|0|bench|2|4', n: [3, 4] }

function rig(saved = '') {
  const r = { sent: [], file: saved, time: 1000, n: 0, ok: true }
  r.box = createOutbox({
    send: m => { r.sent.push(m); return true },
    save: t => { if (r.ok) r.file = t; return r.ok },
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
