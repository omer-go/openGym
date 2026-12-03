// The how-to of an exercise for the watch app: a few frames of its animation (an MP4 loop, or an
// animated WebP in the Android release), each a PNG the size of the watch's picture screen at most,
// sent one after the other in pieces (the watch cuts off a message over 3,584 bytes). The watch
// keeps a how-to by its name, so the name says which exercise and which figure it shows. When the
// animation cannot be read, its still goes as a single frame.
import { EXIDX, gifSrc, imgSrc, isCustomEx, isVideoSrc } from './exercises.js'

export const PIC_SIZE = 250
export const FRAMES = 12      // taken from the loop; the same pose twice in a row goes once
export const LOOP_MS = 3000   // when the clip does not say
const PIECE = 3000

/** The name a how-to of exercise id goes by on the watch, or '' when it has none to send. */
export function picName(id, figure) {
  const ex = EXIDX[id]
  if (!ex || isCustomEx(ex) || !(ex.gif || ex.img)) return ''
  return 'h' + String(id).replace(/[^\w-]/g, '').slice(0, 24) + (figure === 'female' ? 'f' : 'm')
}

/** The exercise whose how-to `name` is, and the figure: { id, figure } or null. */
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

/** Frames one after the other: { bytes, f: the size of each }. */
export function joinFrames(frames) {
  const f = frames.map(b => b.length)
  const bytes = new Uint8Array(f.reduce((a, n) => a + n, 0))
  let at = 0
  for (const b of frames) { bytes.set(b, at); at += b.length }
  return { bytes, f }
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
/** The same frame twice in a row goes once, shown for longer: { frames, d: milliseconds each }. */
export function squeeze(frames, ms) {
  const out = [], d = []
  for (const b of frames) {
    if (out.length && same(out[out.length - 1], b)) d[d.length - 1] += ms
    else { out.push(b); d.push(ms) }
  }
  return { frames: out, d: d.map(Math.round) }
}

// PNG with a palette: the drawings have few colours, and the watch has little time to take them in.
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  let c = 0xffffffff
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8)
  v.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0)
  return out
}
async function zlib(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(s).arrayBuffer())
}

/**
 * RGBA pixels (alpha left out: they sit on white) as a PNG of at most 256 colours. The colours
 * used most, to 5 bits each, are the palette, each the average of what fell in it; every other
 * colour takes the nearest of them.
 */
export async function palettePng(rgba, w, h) {
  const n = w * h
  const bin = new Uint16Array(n)
  const count = new Uint32Array(32768), sum = new Float64Array(32768 * 3)
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    bin[i] = k
    count[k]++
    sum[k * 3] += r; sum[k * 3 + 1] += g; sum[k * 3 + 2] += b
  }
  const used = []
  for (let k = 0; k < 32768; k++) if (count[k]) used.push(k)
  used.sort((a, b) => count[b] - count[a])
  const pal = used.slice(0, 256).map(k => [0, 1, 2].map(j => Math.round(sum[k * 3 + j] / count[k])))
  const index = new Int16Array(32768).fill(-1)
  pal.forEach((_, i) => { index[used[i]] = i })
  for (const k of used.slice(256)) {
    const r = sum[k * 3] / count[k], g = sum[k * 3 + 1] / count[k], b = sum[k * 3 + 2] / count[k]
    let best = 0, bd = Infinity
    pal.forEach((p, i) => {
      const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2
      if (d < bd) { bd = d; best = i }
    })
    index[k] = best
  }
  // Each row: filter 0, then its indexes.
  const raw = new Uint8Array(h * (w + 1))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = index[bin[y * w + x]]
  const head = new Uint8Array(13)
  const hv = new DataView(head.buffer)
  hv.setUint32(0, w)
  hv.setUint32(4, h)
  head[8] = 8   // bits per index
  head[9] = 3   // a palette
  const plte = new Uint8Array(pal.length * 3)
  pal.forEach((p, i) => plte.set(p, i * 3))
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', plte),
    chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array(0))]
  return joinFrames(parts).bytes
}

/** Which of `count` frames to take, `want` of them spread over the loop. */
export function pickFrames(count, want = FRAMES) {
  if (!(count > 0)) return []
  if (count <= want) return Array.from({ length: count }, (_, i) => i)
  return Array.from({ length: want }, (_, i) => Math.floor((i * count) / want))
}

export const toBase64 = bytes => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

// A canvas `size` square on white, with `src` (w × h) fitted into it.
function square(size, src, w, h) {
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, size, size)
  const k = Math.min(size / w, size / h)
  const dw = Math.round(w * k), dh = Math.round(h * k)
  g.drawImage(src, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh)
  return c
}
// Not canvas.toBlob: it took a second a frame in Chrome, and gives a PNG of full colour.
const png = c => palettePng(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height)
// No larger than the drawing itself: the watch shows a small one in the middle.
const sizeFor = (w, h) => Math.max(1, Math.min(PIC_SIZE, Math.round(Math.max(w, h))))
const once = (el, ev, ms = 4000) => new Promise((ok, fail) => {
  const t = setTimeout(() => fail(new Error(ev)), ms)
  el.addEventListener(ev, () => { clearTimeout(t); ok() }, { once: true })
})

// An MP4 loop: seeks to each frame's time and draws it.
async function videoFrames(blob) {
  const url = URL.createObjectURL(blob)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  try {
    const ready = once(v, 'loadeddata')
    v.src = url
    await ready
    const d = v.duration
    if (!(d > 0) || !v.videoWidth) return null
    const size = sizeFor(v.videoWidth, v.videoHeight)
    const out = []
    const ms = (d * 1000) / FRAMES
    for (let i = 0; i < FRAMES; i++) {
      const sought = once(v, 'seeked')
      v.currentTime = Math.min(d - 0.01, ((i + 0.5) * d) / FRAMES)
      await sought
      const b = await png(square(size, v, v.videoWidth, v.videoHeight))
      if (!b) return null
      out.push(b)
    }
    return { ...squeeze(out, ms), size }
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

// An animated image (WebP, GIF): its own frames, through the browser's image decoder.
async function imageFrames(blob, type) {
  if (!type || typeof ImageDecoder === 'undefined' || !(await ImageDecoder.isTypeSupported(type))) return null
  const dec = new ImageDecoder({ data: await blob.arrayBuffer(), type })
  try {
    await dec.tracks.ready
    const count = dec.tracks.selectedTrack?.frameCount || 1
    const out = [], d = []
    let size = 0
    const picked = pickFrames(count)
    // Each frame taken stands for those up to the next; their durations are in microseconds.
    let total = 0
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i })
      try {
        total += image.duration || 0
        if (picked.indexOf(i) < 0) continue
        size = size || sizeFor(image.displayWidth, image.displayHeight)
        out.push(await png(square(size, image, image.displayWidth, image.displayHeight)))
      } finally { image.close() }
    }
    if (!out.length) return null
    const ms = (total ? total / 1000 : LOOP_MS) / out.length
    return { ...squeeze(out, ms), size }
  } finally { dec.close() }
}

async function stillFrame(ex, figure) {
  const res = await fetch(imgSrc(ex, figure))
  if (!res.ok) return null
  const bmp = await createImageBitmap(await res.blob())
  const size = sizeFor(bmp.width, bmp.height)
  return { frames: [await png(square(size, bmp, bmp.width, bmp.height))], d: [LOOP_MS], size }
}

/**
 * The how-to of exercise id as the watch takes it: { bytes, f: the size of each frame, d: how long
 * each shows (ms), size: how wide a frame is }, or null when it cannot be had. Fetched, not drawn
 * from an <img>: media from another origin would taint the canvas. The last few are kept, so a
 * watch that asks again has its answer at once.
 */
const made = new Map()
export async function howToBytes(id, figure) {
  const key = id + '|' + figure
  if (made.has(key)) return made.get(key)
  const h = await makeHowTo(id, figure)
  if (h) {
    made.set(key, h)
    if (made.size > 6) made.delete(made.keys().next().value)
  }
  return h
}

async function makeHowTo(id, figure) {
  const ex = EXIDX[id]
  if (!ex || isCustomEx(ex)) return null
  let got = null
  if (ex.gif) {
    try {
      const src = gifSrc(ex, figure)
      const res = await fetch(src)
      if (res.ok) {
        const blob = await res.blob()
        // A local file may come without its type.
        const type = blob.type || (/\.webp$/i.test(src) ? 'image/webp' : /\.gif$/i.test(src) ? 'image/gif' : '')
        got = isVideoSrc(src) || type.startsWith('video/') ? await videoFrames(blob) : await imageFrames(blob, type)
      }
    } catch { got = null }
  }
  if (!got && ex.img) {
    try { got = await stillFrame(ex, figure) } catch { got = null }
  }
  if (!got) return null
  return { ...joinFrames(got.frames), d: got.d, size: got.size }
}
