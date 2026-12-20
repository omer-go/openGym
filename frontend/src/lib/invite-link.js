// An invite as a link, so the person invited taps once instead of typing sixteen characters:
//   https://host/#/join?code=EB89…&gym=barbell,cable,…
// The code prefills the sign-up sheet. `gym` is optional: the equipment of the place they will
// train at (the inviter's own profile), so their library and routines are already filtered to
// it on day one. Both ride in the fragment, which a browser never sends to a server.

import { ALL_EQUIPMENT, newProfile } from './equipment.js'

const CODE = /^[A-Z0-9]{4,40}$/

/** The link for an invite code; `equipment` adds the inviter's gym. '' for a code that is not one. */
export function inviteLink(origin, code, equipment) {
  const c = String(code || '').trim().toUpperCase()
  if (!CODE.test(c)) return ''
  const gym = (equipment || []).filter(e => ALL_EQUIPMENT.includes(e))
  return String(origin || '').replace(/\/+$/, '') + '/#/join?code=' + c
    + (gym.length ? '&gym=' + gym.map(encodeURIComponent).join(',') : '')
}

/** What a location hash invites to: { code, equipment } — null when it is not an invite link. */
export function parseInvite(hash) {
  const m = /^#?\/join\?(.*)$/.exec(String(hash || ''))
  if (!m) return null
  const q = new URLSearchParams(m[1])
  const code = (q.get('code') || '').trim().toUpperCase()
  if (!CODE.test(code)) return null
  const equipment = [...new Set((q.get('gym') || '').split(',').map(s => s.trim()).filter(e => ALL_EQUIPMENT.includes(e)))]
  return { code, equipment }
}

/** Add the invite's gym to a state as its active equipment profile, filter on. Mutates and
 *  returns `S`; a state that already has a profile is left alone (it is someone's own setup). */
export function applyGym(S, equipment, name = 'My gym') {
  if (!equipment?.length || (S.equipProfiles || []).length) return S
  const p = newProfile(name)
  p.equipment = [...equipment]
  S.equipProfiles = [p]
  S.activeEquipId = p.id
  S.equipFilterOn = true
  return S
}
