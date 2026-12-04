import { describe, it, expect, vi, beforeEach } from 'vitest'

const sync = vi.fn(async () => ({ configured: true, workouts: 'sent' }))
let mobile = true
let active = null
vi.mock('./mobile.js', () => ({
  get MOBILE() { return mobile },
  isAndroid: async () => true,
  onAppActive: (cb) => { active = cb },
}))
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ syncNow: sync, status: async () => ({ configured: true }) }) }))

import { hubSyncNow, initHubLink, _resetHubLink } from './hub-link.js'

const settle = () => new Promise(r => setTimeout(r, 0))

describe('hub link', () => {
  beforeEach(() => { sync.mockClear(); mobile = true; active = null; _resetHubLink() })

  it('does nothing outside the mobile app', async () => {
    mobile = false
    expect(await hubSyncNow()).toBe(null)
    expect(sync).not.toHaveBeenCalled()
  })

  it('hands back what each part did', async () => {
    expect(await hubSyncNow()).toEqual({ configured: true, workouts: 'sent' })
  })

  it('nudges at launch and on return to the front, a minute apart at most', async () => {
    let t = 1000000
    initHubLink(() => t)
    await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    t += 30 * 1000; active(); await settle()
    expect(sync).toHaveBeenCalledTimes(1)
    t += 31 * 1000; active(); await settle()
    expect(sync).toHaveBeenCalledTimes(2)
  })
})
