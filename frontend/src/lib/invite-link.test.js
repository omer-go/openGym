import { describe, expect, it } from 'vitest'
import { activeProfile, eqAvailable } from './equipment.js'
import { applyGym, inviteLink, parseInvite } from './invite-link.js'

const GYM = ['barbell', 'cable', 'dumbbell', 'leverage machine', 'bench', 'pull-up bar', 'ez barbell']

describe('invite link', () => {
  it('round-trips the code and the gym, spaces in names included', () => {
    const link = inviteLink('https://gym.example/', 'eb89f16663cd61db', GYM)
    expect(link.startsWith('https://gym.example/#/join?code=EB89F16663CD61DB&gym=')).toBe(true)
    expect(link).not.toMatch(/ /)
    expect(parseInvite(new URL(link).hash)).toEqual({ code: 'EB89F16663CD61DB', equipment: GYM })
  })

  it('is just the code without a gym, and nothing for a code that is not one', () => {
    expect(inviteLink('https://gym.example', 'ABCD1234')).toBe('https://gym.example/#/join?code=ABCD1234')
    expect(parseInvite('#/join?code=ABCD1234')).toEqual({ code: 'ABCD1234', equipment: [] })
    expect(inviteLink('https://gym.example', '<script>')).toBe('')
    expect(inviteLink('https://gym.example', '')).toBe('')
  })

  it('reads only invite links, and only equipment the app knows', () => {
    expect(parseInvite('#/home')).toBe(null)
    expect(parseInvite('#/join')).toBe(null)
    expect(parseInvite('#/join?code=no%20good')).toBe(null)
    expect(parseInvite('#/join?code=ABCD1234&gym=barbell,warp%20drive,barbell,')).toEqual({ code: 'ABCD1234', equipment: ['barbell'] })
  })

  it('makes the gym the active profile with the filter on, once', () => {
    const S = applyGym({ equipProfiles: [], equipFilterOn: false, activeEquipId: null }, GYM)
    expect(S.equipProfiles).toHaveLength(1)
    expect(activeProfile(S).equipment).toEqual(GYM)
    expect(eqAvailable(activeProfile(S).equipment, { eq: 'cable' })).toBe(true)
    expect(eqAvailable(activeProfile(S).equipment, { eq: 'band' })).toBe(false)
    const id = S.activeEquipId
    applyGym(S, ['band'])
    expect(S.equipProfiles).toHaveLength(1)
    expect(S.activeEquipId).toBe(id)
    expect(applyGym({ equipProfiles: [] }, []).equipProfiles).toEqual([])
  })
})
