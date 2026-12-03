import { describe, expect, it } from 'vitest'
import { inflateSync } from 'node:zlib'
import { joinFrames, palettePng, pickFrames, picName, picOf, pieces, squeeze } from './watch-pics.js'

describe('watch pictures', () => {
  it('names a picture by exercise and figure, and none for an exercise without one', () => {
    expect(picName('1029', 'male')).toBe('h1029m')
    expect(picName('1029', 'female')).toBe('h1029f')
    expect(picName('c_mine', 'male')).toBe('')
    expect(picOf('h1029f', ['0001', '1029'])).toEqual({ id: '1029', figure: 'female' })
    expect(picOf('h9999m', ['1029'])).toBe(null)
  })
  it('cuts the bytes in pieces that say where they go', () => {
    const bytes = Uint8Array.from({ length: 7000 }, (_, i) => i & 255)
    const ps = pieces(bytes)
    expect(ps.map(p => p.length)).toEqual([3005, 3005, 1005])
    expect([...ps[1].subarray(0, 5)]).toEqual([68, 3000 & 255, 3000 >> 8, 0, 0])
    const back = new Uint8Array(7000)
    for (const p of ps) back.set(p.subarray(5), p[1] | (p[2] << 8) | (p[3] << 16) | (p[4] << 24))
    expect(back).toEqual(bytes)
    expect(pieces(new Uint8Array(0))).toEqual([])
  })
  it('takes frames spread over the loop, and puts them one after the other', () => {
    expect(pickFrames(3)).toEqual([0, 1, 2])
    expect(pickFrames(40, 8)).toEqual([0, 5, 10, 15, 20, 25, 30, 35])
    expect(pickFrames(0)).toEqual([])
    const j = joinFrames([Uint8Array.from([1, 2]), Uint8Array.from([3])])
    expect(j.f).toEqual([2, 1])
    expect([...j.bytes]).toEqual([1, 2, 3])
  })
  it('shows a frame that repeats the one before once, for longer', () => {
    const a = Uint8Array.from([1]), b = Uint8Array.from([2])
    expect(squeeze([a, a, a, b, b, a], 250)).toEqual({ frames: [a, b, a], d: [750, 500, 250] })
  })
  it('writes a PNG with a palette that gives back the colours', async () => {
    const w = 3, h = 2
    const px = Uint8Array.from([255, 255, 255, 255, 10, 20, 30, 255, 10, 20, 30, 255, 200, 0, 0, 255, 255, 255, 255, 255, 0, 0, 200, 255])
    const b = await palettePng(px, w, h)
    expect([...b.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const chunks = {}
    for (let at = 8; at < b.length;) {
      const n = new DataView(b.buffer, b.byteOffset + at).getUint32(0)
      chunks[String.fromCharCode(...b.subarray(at + 4, at + 8))] = b.subarray(at + 8, at + 8 + n)
      at += 12 + n
    }
    expect([...chunks.IHDR.subarray(8, 10)]).toEqual([8, 3])
    const raw = inflateSync(chunks.IDAT)
    const back = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) back.push(...chunks.PLTE.subarray(raw[y * (w + 1) + 1 + x] * 3, raw[y * (w + 1) + 1 + x] * 3 + 3))
    expect(back).toEqual([...px].filter((_, i) => i % 4 !== 3))
    expect(chunks.IEND.length).toBe(0)
  })
})
