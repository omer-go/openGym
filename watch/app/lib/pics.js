// The how-to of each exercise, as the phone sends it: a few frames of its animation, kept in files
// by name. No watch APIs in here, so it runs under node (watch/test). The phone sends one when
// asked: {"t":"pi", n, z, f, d, s} with its name, its size in bytes (0: it has none), the size of
// each frame (they come one after the other), how long each shows (ms) and how wide a frame is,
// then pieces of bytes, "D" and where they go (4 bytes, little endian). Frame i is kept as
// `<name>_<i>.png`.
const WAIT_MS = 8000   // a how-to not all here by then is asked for again
const KEEP = 12        // how-tos kept; the oldest goes first
const MAX_FRAMES = 16
const MAX_BYTES = 400000
const FRAME_MS = 400

export const frameFile = (n, i) => n + '_' + i + '.png'

/**
 * io: send(object) → whether it went out, write(name, bytes) → whether it was kept, remove(name),
 * read() → the saved list ('' for none), save(text), now().
 */
export function createPics(io) {
  // [name, frames, width, ms of each frame], oldest first.
  let kept = []
  try {
    const v = JSON.parse(io.read() || '[]')
    if (Array.isArray(v)) kept = v.filter(x => Array.isArray(x) && typeof x[0] === 'string' && x[1] > 0 && x[2] > 0)
  } catch (e) { /* none kept */ }
  const none = {}      // names the phone has no how-to for, not asked again
  let asked = null     // { n, at }
  let up = null        // { n, z, f, d, s, got, seen, bytes }

  const pics = {}
  const entry = n => kept.find(x => x[0] === n) || null
  pics.has = n => !!entry(n)
  /** { frames, size, d: ms of each frame } of a how-to here, or null. */
  pics.info = n => {
    const e = entry(n)
    if (!e) return null
    const d = Array.isArray(e[3]) && e[3].length === e[1] ? e[3] : new Array(e[1]).fill(FRAME_MS)
    return { frames: e[1], size: e[2], d: d }
  }
  /** The phone said it has none. */
  pics.none = n => !!none[n]
  /** How much of `n` is here, 0 to 1, while it comes; null when it is not on its way. */
  pics.progress = n => up && up.n === n ? up.got / up.z : asked && asked.n === n ? 0 : null

  function keep(n, frames, size, d) {
    const old = entry(n)
    if (old) for (let i = frames; i < old[1]; i++) io.remove(frameFile(n, i))
    kept = kept.filter(x => x[0] !== n)
    kept.push([n, frames, size, d])
    while (kept.length > KEEP) {
      const x = kept.shift()
      for (let i = 0; i < x[1]; i++) io.remove(frameFile(x[0], i))
    }
    io.save(JSON.stringify(kept))
  }

  /**
   * Asks for the first how-to of `want` not here yet, unless it is on its way already. One on its
   * way that is no longer wanted gives way (the phone stops sending it once asked for another);
   * with nothing wanted, it goes on. k: the secret.
   */
  pics.want = (want, k) => {
    if (!k) return
    const now = io.now()
    const first = want.find(n => n && !pics.has(n) && !none[n])
    if (asked && now - asked.at < WAIT_MS && (!first || first === asked.n)) return
    asked = null
    up = null
    for (const n of want) {
      if (!n || pics.has(n) || none[n]) continue
      if (io.send({ t: 'pic', k: k, n: n })) asked = { n: n, at: now }
      return
    }
  }

  /** The start of a how-to. */
  pics.onStart = msg => {
    if (!asked || msg.n !== asked.n) return
    const z = msg.z
    if (!(z > 0) || z > MAX_BYTES) { none[msg.n] = true; asked = null; return }
    const f = Array.isArray(msg.f) ? msg.f : [z]
    let sum = 0
    for (const x of f) sum += x > 0 ? x : NaN
    if (sum !== z || f.length > MAX_FRAMES) { none[msg.n] = true; asked = null; return }
    const d = f.map((x, i) => {
      const ms = Array.isArray(msg.d) ? msg.d[i] : 0
      return ms >= 50 && ms <= 10000 ? Math.round(ms) : FRAME_MS
    })
    up = { n: msg.n, z: z, f: f, d: d, s: msg.s > 0 ? msg.s : 250, got: 0, seen: {}, bytes: new Uint8Array(z) }
    asked.at = io.now()
  }

  /** A piece. Returns the name of the how-to it completed, or null. */
  pics.onPiece = b => {
    if (!up || b.length < 6 || b[0] !== 68) return null
    const at = (b[1] | (b[2] << 8) | (b[3] << 16) | (b[4] << 24)) >>> 0
    const part = b.subarray(5)
    if (at + part.length > up.z || up.seen[at]) return null
    up.seen[at] = true
    up.bytes.set(part, at)
    up.got += part.length
    asked.at = io.now()
    if (up.got < up.z) return null
    const u = up
    up = null
    asked = null
    let from = 0
    for (let i = 0; i < u.f.length; i++) {
      if (!io.write(frameFile(u.n, i), u.bytes.slice(from, from + u.f[i]))) {
        for (let j = 0; j <= i; j++) io.remove(frameFile(u.n, j))
        return null
      }
      from += u.f[i]
    }
    keep(u.n, u.f.length, u.s, u.d)
    return u.n
  }
  return pics
}
