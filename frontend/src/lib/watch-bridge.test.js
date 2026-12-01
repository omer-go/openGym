import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const t = vi.hoisted(() => ({ S: null, flush: true, sent: [], hear: null, failSend: false }))
vi.mock('./mobile.js', () => ({ MOBILE: true, isAndroid: async () => true, onAppActive: () => {} }))
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    config: async () => ({ enabled: true }),
    send: async ({ json }) => { if (t.failSend) throw new Error('no link'); t.sent.push(JSON.parse(json)) },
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
  return { useStore: { getState: () => api, subscribe: () => () => {} } }
})
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ stopRest() {}, startRest() {} }) } }))

const settle = () => new Promise(r => setTimeout(r, 20))
const tell = async m => { t.hear({ json: JSON.stringify(m) }); await settle() }
const answers = () => t.sent.filter(m => m.ack || m.rej)
const doneCount = () => t.S.active.entries[0].sets.filter(s => s.done).length
const log = (x = {}) => ({ t: 'log', id: 'a-1', s: 's1|0|c_a|0|2', w: 62.5, r: 7, e: 2, ek: 'rir', ...x })

let stop
const boot = async () => {
  vi.resetModules()
  stop = (await import('./watch-bridge.js')).startWatchLink()
  await vi.waitFor(() => expect(t.hear).toBeTruthy())
  await settle()
  t.sent = []
}

describe('watch bridge', () => {
  beforeEach(async () => {
    const kept = {}
    vi.stubGlobal('localStorage', { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v) } })
    Object.assign(t, { flush: true, failSend: false, hear: null })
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
})
