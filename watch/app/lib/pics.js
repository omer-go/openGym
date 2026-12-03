// Exercise pictures the phone sends, kept in files by name. No watch APIs in here, so it runs under
// node (watch/test). The phone sends one picture when asked: {"t":"pi", n, z} with its name and
// size (0: it has none), then pieces of bytes, "D" and where they go (4 bytes, little endian).
const WAIT_MS = 8000   // a picture not all here by then is asked for again
const KEEP = 16        // pictures kept; the oldest goes first

/**
 * io: send(object) → whether it went out, write(name, bytes) → whether it was kept, remove(name),
 * read() → the saved list of names ('' for none), save(text), now().
 */
export function createPics(io) {
  let names = []
  try { const v = JSON.parse(io.read() || '[]'); if (Array.isArray(v)) names = v.filter(n => typeof n === 'string') } catch (e) { /* none kept */ }
  const none = {}      // names the phone has no picture for, not asked again
  let asked = null     // { n, at }
  let up = null        // { n, z, got, bytes }

  const pics = {}
  pics.has = n => names.indexOf(n) >= 0

  function keep(n) {
    names = names.filter(x => x !== n)
    names.push(n)
    while (names.length > KEEP) io.remove(names.shift())
    io.save(JSON.stringify(names))
  }

  /** Asks for the first picture of `want` not here yet, unless one is on its way. k: the secret. */
  pics.want = (want, k) => {
    if (!k) return
    const now = io.now()
    if (asked && now - asked.at < WAIT_MS) return
    asked = null
    up = null
    for (const n of want) {
      if (!n || pics.has(n) || none[n]) continue
      if (io.send({ t: 'pic', k: k, n: n })) asked = { n: n, at: now }
      return
    }
  }

  /** The start of a picture. */
  pics.onStart = msg => {
    if (!asked || msg.n !== asked.n) return
    if (!(msg.z > 0) || msg.z > 200000) { none[msg.n] = true; asked = null; return }
    up = { n: msg.n, z: msg.z, got: 0, seen: {}, bytes: new Uint8Array(msg.z) }
    asked.at = io.now()
  }

  /** A piece. Returns the name of the picture it completed, or null. */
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
    if (!io.write(u.n, u.bytes)) return null
    keep(u.n)
    return u.n
  }
  return pics
}
