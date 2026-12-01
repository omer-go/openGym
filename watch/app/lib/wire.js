// How messages travel between the watch app and Gadgetbridge: a 16-byte header and a body.
export const APP_ID = 3266002
export const WATCH_PORT = 20
export const PHONE_PORT = 1004
export const TYPE_OPEN = 1
export const TYPE_CLOSE = 2
export const TYPE_MESSAGE = 4

export function utf8Encode(s) {
  const out = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00)
    }
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return out
}

export function utf8Decode(bytes) {
  let s = ''
  let i = 0
  while (i < bytes.length) {
    const b = bytes[i++]
    let c
    if (b < 0x80) c = b
    else if (b >= 0xc0 && b < 0xe0 && i < bytes.length) c = ((b & 31) << 6) | (bytes[i++] & 63)
    else if (b >= 0xe0 && b < 0xf0 && i + 1 < bytes.length) c = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)
    else if (b >= 0xf0 && i + 2 < bytes.length) c = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)
    else return null
    if (c < 0x20 && c !== 10 && c !== 13 && c !== 9) return null
    s += String.fromCodePoint(c)
  }
  return s
}

function frame(type, port2, body) {
  const buf = new ArrayBuffer(16 + body.length)
  const v = new DataView(buf)
  v.setUint8(0, 1)
  v.setUint8(1, 1)
  v.setUint16(2, type, true)
  v.setUint16(4, WATCH_PORT, true)
  v.setUint16(6, port2, true)
  v.setUint32(8, APP_ID, true)
  v.setUint32(12, 0, true)
  new Uint8Array(buf).set(body, 16)
  return buf
}

export const openFrame = () => frame(TYPE_OPEN, 0, [APP_ID & 0xff])
export const closeFrame = port => frame(TYPE_CLOSE, port, [APP_ID & 0xff])
export const messageFrame = (port, msg) => frame(TYPE_MESSAGE, port, utf8Encode(JSON.stringify(msg)))

/** { type, port2, body } or null when it is not a frame. size: what of data counts, when given. */
export function readFrame(data, size) {
  const bytes = new Uint8Array(data)
  const n = typeof size === 'number' && size > 0 && size <= bytes.length ? size : bytes.length
  if (n < 16 || bytes[0] !== 1 || bytes[1] !== 1) return null
  const v = new DataView(data)
  return { type: v.getUint16(2, true), port2: v.getUint16(6, true), body: bytes.slice(16, n) }
}
