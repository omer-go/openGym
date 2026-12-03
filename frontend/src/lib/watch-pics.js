// Exercise pictures for the watch app: the exercise's still, shrunk to a PNG the size of the
// watch's picture screen, sent in pieces (the watch cuts off a message over 3,584 bytes). The watch
// keeps a picture by its name, so the name says which exercise and which figure it shows.
import { EXIDX, imgSrc, isCustomEx } from './exercises.js'

export const PIC_SIZE = 250
const PIECE = 3000

/** The file name a picture of exercise id goes by on the watch, or '' when it has none to send. */
export function picName(id, figure) {
  const ex = EXIDX[id]
  if (!ex || isCustomEx(ex) || !ex.img) return ''
  return 'p' + String(id).replace(/[^\w-]/g, '').slice(0, 24) + (figure === 'female' ? 'f' : 'm') + '.png'
}

/** The exercise whose picture `name` is, and the figure: { id, figure } or null. */
export function picOf(name, ids) {
  for (const id of ids) {
    for (const figure of ['male', 'female']) if (picName(id, figure) === name) return { id, figure }
  }
  return null
}

/** The bytes in pieces as the watch takes them: "D", where they go (4 bytes, little endian), them. */
export function pieces(bytes, size = PIECE) {
  const out = []
  for (let at = 0; at < bytes.length; at += size) {
    const part = bytes.subarray(at, Math.min(bytes.length, at + size))
    const p = new Uint8Array(5 + part.length)
    p[0] = 68
    p[1] = at & 255; p[2] = (at >>> 8) & 255; p[3] = (at >>> 16) & 255; p[4] = (at >>> 24) & 255
    p.set(part, 5)
    out.push(p)
  }
  return out
}

export const toBase64 = bytes => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The PNG of exercise id's still, fitted into a square on white, or null when it cannot be had. */
export async function pictureBytes(id, figure, size = PIC_SIZE) {
  const ex = EXIDX[id]
  if (!ex || isCustomEx(ex)) return null
  try {
    // Fetched, not drawn from an <img>: a picture from another origin would taint the canvas.
    const res = await fetch(imgSrc(ex, figure))
    if (!res.ok) return null
    const bmp = await createImageBitmap(await res.blob())
    const c = document.createElement('canvas')
    c.width = size
    c.height = size
    const g = c.getContext('2d')
    g.fillStyle = '#fff'
    g.fillRect(0, 0, size, size)
    const k = Math.min(size / bmp.width, size / bmp.height)
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k)
    g.drawImage(bmp, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h)
    const blob = await new Promise(r => c.toBlob(r, 'image/png'))
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null
  } catch {
    return null
  }
}
