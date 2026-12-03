import { describe, expect, it } from 'vitest'
import { picName, picOf, pieces } from './watch-pics.js'

describe('watch pictures', () => {
  it('names a picture by exercise and figure, and none for an exercise without one', () => {
    expect(picName('1029', 'male')).toBe('p1029m.png')
    expect(picName('1029', 'female')).toBe('p1029f.png')
    expect(picName('c_mine', 'male')).toBe('')
    expect(picOf('p1029f.png', ['0001', '1029'])).toEqual({ id: '1029', figure: 'female' })
    expect(picOf('p9999m.png', ['1029'])).toBe(null)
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
})
