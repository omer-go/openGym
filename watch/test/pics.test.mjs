import test from 'node:test'
import assert from 'node:assert/strict'
import { createPics } from '../app/lib/pics.js'

function rig(saved = '') {
  const r = { sent: [], files: {}, list: saved, time: 0 }
  r.pics = createPics({
    send: m => { r.sent.push(m); return true },
    write: (n, b) => { r.files[n] = b.slice(); return true },
    remove: n => { delete r.files[n] },
    read: () => r.list, save: t => { r.list = t }, now: () => r.time
  })
  return r
}
const piece = (at, bytes) => Uint8Array.from([68, at & 255, (at >> 8) & 255, 0, 0, ...bytes])

test('asks for the first picture missing, one at a time, and keeps it when all of it came', () => {
  const r = rig()
  r.pics.want(['', 'a.png', 'b.png'], 'K')
  r.pics.want(['a.png', 'b.png'], 'K')
  assert.deepEqual(r.sent, [{ t: 'pic', k: 'K', n: 'a.png' }])
  r.pics.onStart({ t: 'pi', n: 'a.png', z: 5 })
  assert.equal(r.pics.onPiece(piece(3, [4, 5])), null)
  assert.equal(r.pics.onPiece(piece(3, [4, 5])), null)   // twice is once
  assert.equal(r.pics.onPiece(piece(0, [1, 2, 3])), 'a.png')
  assert.deepEqual([...r.files['a.png']], [1, 2, 3, 4, 5])
  assert.ok(r.pics.has('a.png'))
  assert.deepEqual(JSON.parse(r.list), ['a.png'])
  r.pics.want(['a.png', 'b.png'], 'K')
  assert.deepEqual(r.sent.at(-1), { t: 'pic', k: 'K', n: 'b.png' })
})

test('asks again for one that did not all come, and never for one the phone has not', () => {
  const r = rig()
  r.pics.want(['a.png'], 'K')
  r.pics.onStart({ t: 'pi', n: 'a.png', z: 5 })
  r.pics.onPiece(piece(0, [1, 2]))
  r.time += 9000
  r.pics.want(['a.png'], 'K')
  assert.equal(r.sent.length, 2)
  r.pics.onStart({ t: 'pi', n: 'a.png', z: 0 })
  r.time += 9000
  r.pics.want(['a.png'], 'K')
  assert.equal(r.sent.length, 2)
})

test('keeps 16, dropping the oldest, and remembers them', () => {
  const r = rig()
  for (let i = 0; i < 17; i++) {
    r.pics.want(['p' + i], 'K')
    r.pics.onStart({ t: 'pi', n: 'p' + i, z: 1 })
    r.pics.onPiece(piece(0, [i]))
  }
  assert.equal(r.pics.has('p0'), false)
  assert.equal(r.files.p0, undefined)
  assert.ok(r.pics.has('p16'))
  assert.ok(rig(r.list).pics.has('p5'))
})
