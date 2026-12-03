import test from 'node:test'
import assert from 'node:assert/strict'
import { createPics, frameFile } from '../app/lib/pics.js'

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

test('asks for the first how-to missing, one at a time, and keeps its frames when all of it came', () => {
  const r = rig()
  r.pics.want(['', 'a', 'b'], 'K')
  r.pics.want(['a', 'b'], 'K')
  assert.deepEqual(r.sent, [{ t: 'pic', k: 'K', n: 'a' }])
  assert.equal(r.pics.progress('a'), 0)
  r.pics.onStart({ t: 'pi', n: 'a', z: 5, f: [2, 3], d: [1000, 3], s: 180 })
  assert.equal(r.pics.onPiece(piece(3, [4, 5])), null)
  assert.equal(r.pics.onPiece(piece(3, [4, 5])), null)   // twice is once
  assert.equal(r.pics.progress('a'), 0.4)
  assert.equal(r.pics.onPiece(piece(0, [1, 2, 3])), 'a')
  assert.deepEqual([...r.files[frameFile('a', 0)]], [1, 2])
  assert.deepEqual([...r.files[frameFile('a', 1)]], [3, 4, 5])
  assert.deepEqual(r.pics.info('a'), { frames: 2, size: 180, d: [1000, 400] })   // 3 ms is no time
  assert.equal(r.pics.progress('a'), null)
  assert.deepEqual(JSON.parse(r.list), [['a', 2, 180, [1000, 400]]])
  r.pics.want(['a', 'b'], 'K')
  assert.deepEqual(r.sent.at(-1), { t: 'pic', k: 'K', n: 'b' })
})

test('one frame when the phone names none', () => {
  const r = rig()
  r.pics.want(['a'], 'K')
  r.pics.onStart({ t: 'pi', n: 'a', z: 2 })
  assert.equal(r.pics.onPiece(piece(0, [7, 8])), 'a')
  assert.deepEqual(r.pics.info('a'), { frames: 1, size: 250, d: [400] })
})

test('frames that do not add up are no how-to', () => {
  const r = rig()
  r.pics.want(['a'], 'K')
  r.pics.onStart({ t: 'pi', n: 'a', z: 5, f: [2, 2] })
  assert.equal(r.pics.onPiece(piece(0, [1, 2, 3, 4, 5])), null)
  assert.ok(r.pics.none('a'))
})

test('asks again for one that did not all come, and never for one the phone has not', () => {
  const r = rig()
  r.pics.want(['a'], 'K')
  r.pics.onStart({ t: 'pi', n: 'a', z: 5 })
  r.pics.onPiece(piece(0, [1, 2]))
  r.time += 9000
  r.pics.want(['a'], 'K')
  assert.equal(r.sent.length, 2)
  r.pics.onStart({ t: 'pi', n: 'a', z: 0 })
  assert.ok(r.pics.none('a'))
  r.time += 9000
  r.pics.want(['a'], 'K')
  assert.equal(r.sent.length, 2)
})

test('keeps 12, dropping the oldest with all its frames, and remembers them', () => {
  const r = rig()
  for (let i = 0; i < 13; i++) {
    r.pics.want(['p' + i], 'K')
    r.pics.onStart({ t: 'pi', n: 'p' + i, z: 2, f: [1, 1] })
    r.pics.onPiece(piece(0, [i, i]))
  }
  assert.equal(r.pics.has('p0'), false)
  assert.equal(r.files[frameFile('p0', 0)], undefined)
  assert.equal(r.files[frameFile('p0', 1)], undefined)
  assert.ok(r.pics.has('p12'))
  assert.ok(rig(r.list).pics.has('p5'))
  // A list from before frames: nothing kept, nothing broken.
  assert.equal(rig('["a.png"]').pics.has('a.png'), false)
})

test('a how-to on its way gives way to another wanted, and goes on when none is', () => {
  const r = rig()
  r.pics.want(['a'], 'K')
  r.pics.onStart({ t: 'pi', n: 'a', z: 4 })
  r.pics.onPiece(piece(0, [1, 2]))
  r.pics.want([], 'K')
  assert.equal(r.sent.length, 1)
  assert.equal(r.pics.progress('a'), 0.5)
  r.pics.want(['b'], 'K')
  assert.deepEqual(r.sent.at(-1), { t: 'pic', k: 'K', n: 'b' })
  assert.equal(r.pics.progress('a'), null)
  assert.equal(r.pics.onPiece(piece(2, [3, 4])), null)   // a's last piece, too late
})
