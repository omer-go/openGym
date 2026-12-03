import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const t = vi.hoisted(() => ({ handled: [], bytes: [], moved: [], nudges: [], sub: null, S: null, flush: true, sent: [], hear: null, failSend: false, timer: null, added: [], skipped: 0, resumed: 0, ui: null, gate: null, work: null, rests: [] }))
vi.mock('./mobile.js', () => ({ MOBILE: true, isAndroid: async () => true, onAppActive: () => {} }))
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    config: async () => ({ enabled: true }),
    nudge: async n => { t.nudges.push(n) },
    send: async ({ json }) => { await t.gate; if (t.failSend) throw new Error('no link'); t.sent.push(JSON.parse(json)) },
    sendBytes: async ({ b64 }) => { t.bytes.push(b64) },
    handled: async () => { t.handled.push(t.sent.length) },
    addListener: async (_, fn) => { t.hear = fn; return { remove() {} } }
  })
}))
vi.mock('../store/useStore.js', () => {
  const api = {
    get S() { return t.S },
    ready: true,
    update(fn) { const S = structuredClone(t.S); fn(S); t.S = S },
    flushMirror: async () => t.flush
  }
  return { useStore: { getState: () => api, subscribe: fn => { t.sub = fn; return () => {} } } }
})
vi.mock('../store/useUI.js', () => ({
  useUI: {
    getState: () => ({
      timer: t.timer, work: t.work, startRest(...a) { t.rests.push(a) }, stopWork() { t.work = null },
      resumeRest() { t.resumed++; const { paused, ...r } = t.timer; t.timer = { ...r, endsAt: Date.now() + r.left * 1000 } },
      stopRest() { t.skipped++; t.timer = null },
      addRest(s) { t.added.push(s); t.timer = { ...t.timer, endsAt: t.timer.endsAt + s * 1000 } }
    }),
    subscribe: fn => { t.ui = fn; return () => {} }
  }
}))

const settle = () => new Promise(r => setTimeout(r, 20))
const tell = async m => { t.hear({ json: JSON.stringify(m) }); await settle() }
const answers = () => t.sent.filter(m => m.ack || m.rej)
const doneCount = () => t.S.active.entries[0].sets.filter(s => s.done).length
const log = (x = {}) => ({ t: 'log', id: 'a-1', s: 's1|0|c_a|0|2', w: 62.5, r: 7, e: 2, ek: 'rir', ...x })

let stop
const boot = async () => {
  vi.resetModules()
  stop = (await import('./watch-bridge.js')).startWatchLink({
    finish() { t.moved.push('finish'); t.S = { ...t.S, active: null } },
    start(ids) { t.moved.push(ids); t.S = { ...t.S, active: { id: 's2', start: 2, cur: 0, entries: [{ id: 'c_a', target: { mode: 'reps', reps: 5 }, sets: [{ w: 0, r: 5, done: false }] }] } } }
  })
  await vi.waitFor(() => expect(t.hear).toBeTruthy())
  await settle()
  t.sent = []
}

describe('watch bridge', () => {
  beforeEach(async () => {
    const kept = {}
    vi.stubGlobal('localStorage', { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v) } })
    Object.assign(t, { handled: [], bytes: [], moved: [], nudges: [], work: null, rests: [], timer: null, added: [], skipped: 0, resumed: 0, flush: true, failSend: false, hear: null })
    const set = () => ({ w: 60, r: 8, done: false })
    t.S = { unit: 'kg', effort: 'rir', restSec: 90, workouts: [], active: { id: 's1', start: 1, cur: 0, entries: [
      { id: 'c_a', target: { mode: 'reps', sets: 2, reps: 8, weight: 60, inc: 2.5 }, sets: [set(), set()] }
    ] } }
    await boot()
  })
  afterEach(() => { stop(); vi.unstubAllGlobals() })

  it('logs a set and confirms it', async () => {
    await tell(log())
    expect(t.S.active.entries[0].sets[0]).toMatchObject({ w: 62.5, r: 7, rir: 2, done: true })
    expect(answers()).toMatchObject([{ ack: 'a-1', a: 1, s: 's1|0|c_a|1|2' }])
  })
  it('confirms nothing until it is on the disk, then on the next try, once', async () => {
    t.flush = false
    await tell(log())
    expect(answers()).toEqual([])
    t.flush = true
    await tell(log())
    expect(answers()).toMatchObject([{ ack: 'a-1' }])
    expect(doneCount()).toBe(1)
  })
  it('confirms a repeat without logging it again, also after a restart', async () => {
    await tell(log())
    await tell(log())
    expect(doneCount()).toBe(1)
    stop(); t.hear = null
    await boot()
    await tell(log())
    expect(answers()).toMatchObject([{ ack: 'a-1' }])
    expect(doneCount()).toBe(1)
  })
  it('confirms again when the first confirmation did not go out', async () => {
    t.failSend = true
    await tell(log())
    expect(answers()).toEqual([])
    t.failSend = false
    await tell(log())
    expect(answers()).toMatchObject([{ ack: 'a-1' }])
    expect(doneCount()).toBe(1)
  })
  it('takes the same set from a second id as done, not as another set', async () => {
    await tell(log())
    await tell(log({ id: 'a-2' }))
    expect(answers().at(-1)).toMatchObject({ rej: ['a-2', 'done'] })
    expect(doneCount()).toBe(1)
  })
  it('answers a hello with what to show', async () => {
    await tell({ t: 'hi' })
    expect(t.sent).toMatchObject([{ t: 'st', a: 1, w: 60, r: 8 }])
  })

  describe('moving about the workout', () => {
    const two = () => { t.S.active.entries.push({ id: 'c_b', target: { mode: 'reps', reps: 5 }, sets: [{ w: 20, r: 5, done: false }] }) }
    it('goes to another exercise, once', async () => {
      two()
      await tell({ t: 'go', id: 'g-1', x: 's1|1|c_b' })
      await tell({ t: 'go', id: 'g-1', x: 's1|1|c_b' })
      expect(t.S.active.cur).toBe(1)
      expect(answers()).toMatchObject([{ ack: 'g-1', p: [2, 2] }, { ack: 'g-1' }])
    })
    it('adds a set and goes there', async () => {
      two()
      await tell({ t: 'add', id: 'd-1', x: 's1|1|c_b' })
      expect(t.S.active.entries[1].sets).toHaveLength(2)
      expect(answers()).toMatchObject([{ ack: 'd-1', p: [2, 2], n: [1, 2] }])
      await tell({ t: 'add', id: 'd-2', x: 's1|1|c_x' })
      expect(answers().at(-1)).toMatchObject({ rej: ['d-2', 'stale'] })
    })
    it('finishes the workout through the Finish of the phone', async () => {
      await tell({ t: 'fin', id: 'f-9', x: 's1' })
      expect(t.moved).toEqual(['finish'])
      expect(answers()).toMatchObject([{ ack: 'f-9', a: 0 }])
    })
    it('starts the workout of the day', async () => {
      t.S = { ...t.S, active: null, routines: [{ id: 'r1', name: 'Push', ex: [{ id: '1' }] }], week: { [new Date().getDay()]: ['r1'] }, dayPlan: {}, queue: { ids: [] } }
      await tell({ t: 'hi' })
      expect(t.sent.at(-1)).toMatchObject({ a: 0, td: { x: 'Push', n: 1, r: 'r1' } })
      await tell({ t: 'start', id: 's-1', r: 'r1' })
      expect(t.moved).toEqual([['r1']])
      expect(answers()).toMatchObject([{ ack: 's-1', a: 1 }])
    })
    it('says it has handled a message once its answer is out, so the next one can come', async () => {
      await tell(log())
      expect(answers()).toHaveLength(1)
      expect(t.handled.at(-1)).toBe(t.sent.length)
    })
    it('sends the older sets when asked', async () => {
      await tell(log())
      await tell({ t: 'old' })
      expect(t.sent.at(-1)).toMatchObject({ t: 'ol', o: [{ s: 's1|0|c_a|0|2', w: 62.5, r: 7, e: 2 }] })
    })
    describe('how-tos', () => {
      afterEach(() => vi.doUnmock('./watch-pics.js'))
      const withHowTo = async () => {
        vi.doMock('./watch-pics.js', async orig => ({
          ...(await orig()),
          picOf: n => ({ id: n, figure: 'male' }),
          howToBytes: async () => ({ bytes: new Uint8Array(12000), f: [6000, 6000], d: [500, 500], size: 180 })
        }))
        await boot()
      }
      const heads = () => t.sent.filter(m => m.t === 'pi').map(m => m.n)
      it('stops its pieces while the workout has something to say', async () => {
        await withHowTo()
        await tell({ t: 'pic', n: 'hA' })
        await tell({ t: 'hi' })
        const early = t.bytes.length
        await new Promise(r => setTimeout(r, 600))
        expect(t.bytes.length).toBe(early)
        expect(early).toBeLessThan(4)
        await vi.waitFor(() => expect(t.bytes.length).toBe(4), { timeout: 3000 })
      }, 6000)
      it('drops a how-to the watch no longer wants for the one it asks for', async () => {
        await withHowTo()
        await tell({ t: 'pic', n: 'hA' })
        await tell({ t: 'pic', n: 'hB' })
        // Booting sent the workout, so the pieces wait a moment first.
        await vi.waitFor(() => expect(heads().at(-1)).toBe('hB'), { timeout: 3000 })
        await vi.waitFor(() => expect(t.bytes.length).toBeGreaterThanOrEqual(4), { timeout: 3000 })
        await new Promise(r => setTimeout(r, 300))
        expect(t.bytes.length).toBeLessThan(8)
      }, 8000)
    })
    it('says there is no picture of an exercise it does not have', async () => {
      await tell({ t: 'pic', n: 'h1029m' })
      expect(t.sent.at(-1)).toEqual({ t: 'pi', n: 'h1029m', z: 0 })
      expect(t.bytes).toEqual([])
    })
  })

  describe('fix, undo and skip', () => {
    const rows = () => t.S.active.entries[0].sets
    it('fixes the set just logged, once, and leaves the rows below alone', async () => {
      await tell(log())
      const fix = { ...log(), t: 'fix', id: 'f-1', s: 's1|0|c_a|0|2', w: 65, r: 6, e: 1 }
      await tell(fix)
      await tell(fix)
      expect(rows()[0]).toMatchObject({ w: 65, r: 6, rir: 1, done: true })
      expect(rows()[1].w).toBe(62.5)
      expect(answers().map(a => a.ack)).toEqual(['a-1', 'f-1', 'f-1'])
    })
    it('unticks it and stops the rest it started', async () => {
      await tell(log())
      t.timer = { left: 60, total: 90, endsAt: Date.now() + 60000, forIdx: 0, forSet: 0 }
      await tell({ t: 'undo', id: 'u-1', s: 's1|0|c_a|0|2' })
      expect(doneCount()).toBe(0)
      expect(t.skipped).toBe(1)
      expect(answers().at(-1)).toMatchObject({ ack: 'u-1', a: 1, s: 's1|0|c_a|0|2' })
      await tell({ t: 'undo', id: 'u-2', s: 's1|0|c_a|0|2' })
      expect(answers().at(-1)).toMatchObject({ rej: ['u-2', 'undone'] })
    })
    it('skips a warm-up', async () => {
      rows().unshift({ w: 20, r: 10, done: false, phase: 'warmup' })
      await tell({ t: 'skip', id: 's-1', s: 's1|0|c_a|0|3' })
      await tell({ t: 'skip', id: 's-1', s: 's1|0|c_a|0|3' })
      expect(rows().length).toBe(2)
      expect(answers().map(a => a.ack)).toEqual(['s-1', 's-1'])
    })
  })

  describe('left and right', () => {
    const half = () => ({ w: 60, r: 8, done: false })
    const row0 = () => t.S.active.entries[0].sets[0]
    beforeEach(() => { t.S.active.entries[0].sets = [0, 1].map(() => ({ w: 60, r: 16, done: false, sides: { L: half(), R: half() } })) })
    it('logs each side apart, and Right comes next', async () => {
      await tell(log({ s: 's1|0|c_a|0|2|L', r: 9 }))
      expect(row0().sides.L).toMatchObject({ r: 9, done: true })
      expect(row0().done).toBe(false)
      expect(answers().at(-1)).toMatchObject({ ack: 'a-1', s: 's1|0|c_a|0|2|R', sd: 'R', r: 9 })
      await tell(log({ id: 'a-2', s: 's1|0|c_a|0|2|R', r: 7 }))
      expect(row0()).toMatchObject({ done: true, r: 16 })
      expect(answers().at(-1)).toMatchObject({ ack: 'a-2', s: 's1|0|c_a|1|2|L' })
    })
    it('unticks only the side it names', async () => {
      await tell(log({ s: 's1|0|c_a|0|2|L' }))
      await tell(log({ id: 'a-2', s: 's1|0|c_a|0|2|R' }))
      await tell({ t: 'undo', id: 'u-1', s: 's1|0|c_a|0|2|R' })
      expect([row0().sides.L.done, row0().sides.R.done]).toEqual([true, false])
      expect(answers().at(-1)).toMatchObject({ ack: 'u-1', s: 's1|0|c_a|0|2|R' })
    })
  })

  describe('timed holds', () => {
    const hold = side => ({ sec: 30, w: 0, done: false, ...(side ? { side } : {}) })
    beforeEach(() => { t.S.active.entries[0] = { id: 'c_a', target: { mode: 'time', sets: 2, sec: 30, side: true, bodyweight: true }, sets: [hold('L'), hold('R'), hold('L'), hold('R')] } })
    const held = (x = {}) => log({ s: 's1|0|c_a|0|4', w: 0, r: 41, e: null, ek: 'none', ...x })
    it('logs the seconds held, ends the phone hold on that row, and pauses to switch sides', async () => {
      t.work = { left: 5, total: 30, endsAt: Date.now() + 5000, owner: { idx: 0, i: 0 } }
      await tell(held())
      expect(t.S.active.entries[0].sets[0]).toMatchObject({ sec: 41, done: true })
      expect(t.work).toBe(null)
      expect(t.rests).toEqual([[10, 0, { forSet: 0, kind: 'switch' }]])
      expect(answers().at(-1)).toMatchObject({ ack: 'a-1', s: 's1|0|c_a|1|4', sd: 'R', r: 41, tm: 1 })
    })
    it('leaves a phone hold on another row running', async () => {
      t.work = { left: 5, total: 30, endsAt: Date.now() + 5000, owner: { idx: 0, i: 2 } }
      await tell(held())
      expect(t.work).not.toBe(null)
    })
  })

  describe('rest', () => {
    const start = () => { t.timer = { left: 60, total: 90, endsAt: Date.now() + 60000 } }
    const later = () => new Promise(r => setTimeout(r, 320))
    it('is sent along with the set, without another message each second', async () => {
      start()
      t.ui({ timer: t.timer }, { timer: null })
      await later()
      expect(t.sent).toMatchObject([{ t: 'st', a: 1, rt: { id: String(t.timer.endsAt), T: 90000 } }])
      const was = t.timer
      t.timer = { ...was, left: 59 }
      t.ui({ timer: t.timer }, { timer: was })
      await later()
      expect(t.sent.length).toBe(1)
      t.ui({ timer: t.timer }, { timer: null })
      await later()
      expect(t.sent.length).toBe(1)
      t.ui({ timer: null }, { timer: t.timer })
      t.timer = null
      await later()
      expect(t.sent.at(-1).rt).toBe(undefined)
    })
    it('is not sent twice when a hello is still on its way out', async () => {
      start()
      t.ui({ timer: t.timer }, { timer: null })
      await new Promise(r => setTimeout(r, 240))
      let open
      t.gate = new Promise(r => { open = r })
      t.hear({ json: JSON.stringify({ t: 'hi' }) })
      await later()
      open()
      t.gate = null
      await settle()
      expect(t.sent.length).toBe(1)
    })
    it('gets longer once, however often the watch asks', async () => {
      start()
      const m = { t: 'rest', id: 'b-1', r: String(t.timer.endsAt), a: 15 }
      await tell(m)
      await tell(m)
      expect(t.added).toEqual([15])
      expect(answers()).toMatchObject([{ ack: 'b-1' }, { ack: 'b-1', rt: { id: String(t.timer.endsAt) } }])
    })
    it('is resumed once, however often the watch asks, and not skipped', async () => {
      t.timer = { left: 40, total: 90, endsAt: 1, paused: true }
      const m = { t: 'rest', id: 'b-1', r: '1p40', a: 0, x: 1 }
      await tell(m)
      await tell(m)
      expect([t.resumed, t.skipped]).toEqual([1, 0])
      expect(answers()).toMatchObject([{ ack: 'b-1', rt: { id: String(t.timer.endsAt), l: expect.any(Number) } }, { ack: 'b-1' }])
      expect(answers()[0].rt.p).toBe(undefined)
    })
    it('is skipped, and a late skip leaves the next one alone', async () => {
      start()
      const m = { t: 'rest', id: 'b-1', r: String(t.timer.endsAt), a: 0 }
      await tell(m)
      t.timer = { left: 90, total: 90, endsAt: Date.now() + 90000 }
      await tell(m)
      expect(t.skipped).toBe(1)
      expect(answers().map(a => !!a.rt)).toEqual([false, true])
    })
  })
  it('asks to open the watch app when a workout starts, and takes it back once the watch is open', async () => {
    const was = t.S
    t.S = { ...was, active: null }
    t.sub({ S: t.S, ready: true }, { S: was, ready: true })
    await new Promise(r => setTimeout(r, 300))
    // The workout running at start was not news, but its end takes back a notice that a page
    // reloaded since may have posted.
    expect(t.nudges).toEqual([{}])
    t.nudges = []
    t.S = was
    t.sub({ S: t.S, ready: true }, { S: { ...was, active: null }, ready: true })
    await new Promise(r => setTimeout(r, 300))
    expect(t.nudges).toEqual([{ title: 'Workout started', text: 'Open openGym on the watch' }])
    await tell({ t: 'hi' })
    expect(t.nudges.at(-1)).toEqual({})
    await tell({ t: 'hi' })
    expect(t.nudges).toHaveLength(3)
    expect(t.nudges.at(-1)).toEqual({})
  })
  it('takes the notice back when the workout ends before the watch opens', async () => {
    const was = t.S
    t.S = { ...was, active: null }
    await tell({ t: 'hi' })
    t.nudges = []
    t.S = was
    t.sub({ S: t.S, ready: true }, { S: { ...was, active: null }, ready: true })
    await new Promise(r => setTimeout(r, 300))
    expect(t.nudges).toHaveLength(1)
    t.S = { ...was, active: null }
    t.sub({ S: t.S, ready: true }, { S: was, ready: true })
    await new Promise(r => setTimeout(r, 300))
    expect(t.nudges).toEqual([{ title: 'Workout started', text: 'Open openGym on the watch' }, {}])
  })

})
