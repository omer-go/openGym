import test from 'node:test'
import assert from 'node:assert/strict'
import { messageFrame, readFrame, utf8Decode, utf8Encode, TYPE_MESSAGE } from '../app/lib/wire.js'

test('a message comes back as it was sent', () => {
  const msg = { t: 'st', x: 'Développé couché ½ 杠铃 💪' }
  const f = readFrame(messageFrame(1004, msg))
  assert.equal(f.type, TYPE_MESSAGE)
  assert.equal(f.port2, 1004)
  assert.deepEqual(JSON.parse(utf8Decode(f.body)), msg)
})

test('what is not a frame is null', () => {
  assert.equal(readFrame(new ArrayBuffer(4)), null)
  assert.equal(readFrame(new ArrayBuffer(20)), null)
  assert.equal(utf8Decode([0xff, 0xff]), null)
})

test('utf8 matches the platform', () => {
  const s = 'a½杠💪'
  assert.deepEqual(utf8Encode(s), [...new TextEncoder().encode(s)])
})
