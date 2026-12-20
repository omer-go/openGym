import { describe, expect, it } from 'vitest'
import { EXIDX } from './exercises.js'
import {
  PHASES, PHASE, STAY_WEEKS, startPhase, checkinResult, phaseStatus, phaseLifts, keptOut, buildPhase,
  applyPhase, applyCheckin, needsPhysio, weeksSince, nextRoutine, logWalk, walkingWeek, walkWorkout, cueOf, STOP, WALK_ID,
} from './womens.js'

const TODAY = '2026-12-19'
const weeksAgo = n => new Date(Date.parse(TODAY) - n * 7 * 864e5).toISOString().slice(0, 10)
const intake = (o = {}) => ({ born: weeksAgo(14), birth: 'vaginal', cleared: true, symptoms: [], experience: 'new', ...o })

describe('the phase the answers start in', () => {
  it('waits in reconnect until she is cleared, however long ago the birth was', () => {
    expect(startPhase(intake({ cleared: false }), TODAY)).toBe('reconnect')
    expect(startPhase(intake({ cleared: false, born: weeksAgo(40), experience: 'regular' }), TODAY)).toBe('reconnect')
  })
  it('waits longer after a caesarean', () => {
    expect(startPhase(intake({ born: weeksAgo(7) }), TODAY)).toBe('rebuild')
    expect(startPhase(intake({ born: weeksAgo(7), birth: 'csection' }), TODAY)).toBe('reconnect')
    expect(startPhase(intake({ born: weeksAgo(5) }), TODAY)).toBe('reconnect')
  })
  it('starts a beginner in rebuild, and anyone with a symptom', () => {
    expect(startPhase(intake(), TODAY)).toBe('rebuild')
    for (const s of ['leak', 'heavy', 'doming', 'pain']) expect(startPhase(intake({ experience: 'regular', born: weeksAgo(40), symptoms: [s] }), TODAY)).toBe('rebuild')
  })
  it('lets an experienced lifter with no symptoms start further on, never before twelve weeks', () => {
    expect(startPhase(intake({ experience: 'some', born: weeksAgo(11) }), TODAY)).toBe('rebuild')
    expect(startPhase(intake({ experience: 'some' }), TODAY)).toBe('strengthen')
    expect(startPhase(intake({ experience: 'regular', born: weeksAgo(30) }), TODAY)).toBe('tone')
    expect(startPhase(intake({ experience: 'some', born: weeksAgo(30) }), TODAY)).toBe('strengthen')
  })
  it('reads an unknown birth type as the careful one and an unknown experience as new', () => {
    expect(startPhase(intake({ born: weeksAgo(7), birth: 'x' }), TODAY)).toBe('reconnect')
    expect(startPhase(intake({ experience: undefined, born: weeksAgo(40) }), TODAY)).toBe('rebuild')
  })
  it('goes by experience alone when there was no birth', () => {
    expect(startPhase({ experience: 'new' }, TODAY)).toBe('rebuild')
    expect(startPhase({ experience: 'some' }, TODAY)).toBe('strengthen')
    expect(startPhase({ experience: 'regular' }, TODAY)).toBe('tone')
  })
  it('counts whole weeks', () => {
    expect(weeksSince(weeksAgo(14), TODAY)).toBe(14)
    expect(weeksSince('nonsense', TODAY)).toBe(null)
  })
})

describe('a check-in', () => {
  it('opens the next phase when nothing is ticked', () => {
    expect(checkinResult('rebuild', { symptoms: [], feel: 'right' })).toEqual({ phase: 'strengthen', stay: false, physio: false, symptoms: [] })
    expect(checkinResult('strengthen', { feel: 'easy' }).phase).toBe('tone')
  })
  it('keeps the phase on any symptom and asks for a pelvic health check', () => {
    for (const s of ['leak', 'heavy', 'doming', 'pain']) {
      const r = checkinResult('rebuild', { symptoms: [s], feel: 'easy' })
      expect(r).toMatchObject({ phase: 'rebuild', stay: true, physio: true })
    }
    expect(needsPhysio(['leak'])).toBe(true)
    expect(needsPhysio(['nonsense'])).toBe(false)
  })
  it('keeps the phase when the workouts feel hard, with no health note', () => {
    expect(checkinResult('rebuild', { feel: 'hard' })).toMatchObject({ phase: 'rebuild', stay: true, physio: false })
  })
  it('keeps reconnect until she is cleared', () => {
    expect(checkinResult('reconnect', { cleared: false }).stay).toBe(true)
    expect(checkinResult('reconnect', { cleared: true }).phase).toBe('rebuild')
  })
  it('has nowhere to go after the last phase', () => {
    expect(checkinResult('tone', {}).phase).toBe('tone')
  })
})

describe('the phase workouts', () => {
  it('uses only exercises the catalogue has', () => {
    for (const p of PHASES) for (const id of phaseLifts(p)) expect(EXIDX[id], `${p} ${id}`).toBeTruthy()
  })
  it('keeps crunches, planks, leg raises and impact out of the first three phases', () => {
    for (const p of ['reconnect', 'rebuild', 'strengthen']) for (const id of phaseLifts(p)) expect(keptOut(EXIDX[id]), `${p}: ${EXIDX[id].n}`).toBe(false)
    expect(keptOut({ n: 'crunch floor' })).toBe(true)
    expect(keptOut({ n: 'front plank' })).toBe(true)
    expect(keptOut({ n: 'jump squat' })).toBe(true)
    expect(keptOut({ n: 'barbell deadlift' })).toBe(true)
    expect(keptOut({ n: 'dumbbell romanian deadlift' })).toBe(false)
  })
  it('is drawn on a female figure, all but the two rehab drills', () => {
    const undrawn = PHASES.flatMap(p => phaseLifts(p)).filter(id => !EXIDX[id].fv && !EXIDX[id].mv)
    expect([...new Set(undrawn)].sort()).toEqual(['8146', '9969'])
  })
  it('puts the routines on the days in turn', () => {
    const three = buildPhase('rebuild', 3)
    expect(three.routines.map(r => r.name)).toEqual(['Full Body A', 'Full Body B'])
    expect(three.schedule.map(s => s.day)).toEqual([1, 3, 5])
    expect(three.schedule.map(s => s.routineId)).toEqual([three.routines[0].id, three.routines[1].id, three.routines[0].id])
    expect(buildPhase('tone', 4).schedule.map(s => s.day)).toEqual([1, 2, 4, 5])
    expect(buildPhase('reconnect', 2).schedule).toHaveLength(2)
    expect(buildPhase('nonsense')).toBe(null)
  })
})

describe('putting a phase on', () => {
  const mine = { id: 'mine', name: 'My routine', ex: [] }
  const S0 = { routines: [mine], week: { 2: ['mine'], 3: ['mine'] }, workouts: [] }

  it('adds its routines, sets the week and keeps what was hers', () => {
    const S = applyPhase(S0, 'rebuild', { today: TODAY, days: 3, patch: { intake: intake() } })
    expect(S.routines.map(r => r.name)).toEqual(['My routine', 'Full Body A', 'Full Body B'])
    expect(S.week[2]).toEqual(['mine'])
    expect(S.week[3]).toEqual([S.women.routineIds[1]])
    expect(S.women).toMatchObject({ phase: 'rebuild', phaseAt: TODAY, days: 3, checkins: [] })
    expect(S0.routines).toHaveLength(1)
  })
  it('swaps the last phase\'s routines for the next one\'s', () => {
    const a = applyPhase(S0, 'rebuild', { today: TODAY })
    const b = applyPhase(a, 'strengthen', { today: weeksAgo(-4) })
    expect(b.routines).toHaveLength(3)
    expect(b.routines.some(r => a.women.routineIds.includes(r.id))).toBe(false)
    expect(Object.values(b.week).flat().some(id => a.women.routineIds.includes(id))).toBe(false)
    expect(b.women.days).toBe(3)
  })
  const trained = (S, n, d) => ({ ...S, workouts: [...(S.workouts || []), ...Array.from({ length: n }, () => ({ d, routineIds: [S.women.routineIds[0]] }))] })
  it('asks for the check-in once the phase\'s weeks and workouts are done, and not before', () => {
    const S = trained(applyPhase(S0, 'rebuild', { today: weeksAgo(3) }), 8, weeksAgo(1))
    expect(phaseStatus(S, TODAY)).toMatchObject({ phase: 'rebuild', week: 4, weeks: PHASE.rebuild.weeks, due: false, left: 0 })
    const month = applyPhase(S0, 'rebuild', { today: weeksAgo(4) })
    expect(phaseStatus(trained(month, 8, weeksAgo(1)), TODAY).due).toBe(true)
    // Four weeks on the calendar with three workouts in them is not the phase done.
    expect(phaseStatus(trained(month, 3, weeksAgo(1)), TODAY)).toMatchObject({ due: false, left: 5 })
    expect(phaseStatus(applyPhase(S0, 'reconnect', { today: weeksAgo(2) }), TODAY).due).toBe(true)
    expect(phaseStatus(applyPhase(S0, 'tone', { today: weeksAgo(30) }), TODAY).due).toBe(false)
    expect(phaseStatus({}, TODAY)).toBe(null)
  })
  it('counts the workouts logged in the phase', () => {
    const on = applyPhase(S0, 'rebuild', { today: weeksAgo(2) })
    const mine = d => ({ d, routineIds: [on.women.routineIds[1]] })
    // Not the one from before the phase, the logged walk or the freestyle session.
    const S = logWalk({ ...on, workouts: [mine(weeksAgo(3)), mine(weeksAgo(1)), mine(TODAY), { d: TODAY, routineIds: [] }] }, 20, Date.parse(TODAY + 'T10:00:00'))
    expect(S.workouts).toHaveLength(5)
    expect(phaseStatus(S, TODAY).done).toBe(2)
  })
  it('moves on after a clean check-in and records it', () => {
    const S = applyCheckin(applyPhase(S0, 'rebuild', { today: weeksAgo(4) }), { symptoms: [], feel: 'right' }, TODAY)
    expect(S.women.phase).toBe('strengthen')
    expect(S.women.phaseAt).toBe(TODAY)
    expect(S.women.checkins).toEqual([{ d: TODAY, phase: 'rebuild', to: 'strengthen', symptoms: [], feel: 'right' }])
  })
  it('stays after a symptom, keeps the routines and asks again two weeks later', () => {
    const before = applyPhase(S0, 'rebuild', { today: weeksAgo(4) })
    const S = applyCheckin(before, { symptoms: ['leak'], feel: 'right' }, TODAY)
    expect(S.women.phase).toBe('rebuild')
    expect(S.women.routineIds).toEqual(before.women.routineIds)
    expect(S.routines).toEqual(before.routines)
    expect(phaseStatus(S, TODAY)).toMatchObject({ due: false, weeks: STAY_WEEKS, week: 1 })
    expect(phaseStatus(S, weeksAgo(-2))).toMatchObject({ due: false, left: 4 })
    expect(phaseStatus(trained(S, 4, weeksAgo(-1)), weeksAgo(-2)).due).toBe(true)
  })
  it('takes the routines in turn, whatever day they were done on', () => {
    const S = applyPhase(S0, 'rebuild', { today: weeksAgo(2) })
    const [a, b] = S.women.routineIds
    expect(nextRoutine(S).id).toBe(a)
    expect(nextRoutine({ ...S, workouts: [{ d: weeksAgo(1), routineIds: [a] }] }).id).toBe(b)
    expect(nextRoutine({ ...S, workouts: [{ d: weeksAgo(1), routineIds: [a] }, { d: TODAY, routineIds: [b] }, { d: TODAY, routineIds: ['mine'] }] }).id).toBe(a)
    expect(nextRoutine({ ...S, routines: [] })).toBe(null)
    expect(nextRoutine({})).toBe(null)
  })
})

describe('cues and walking', () => {
  it('gives every lift of every phase a cue, with the stop sign until the last phase', () => {
    for (const p of PHASES) for (const id of phaseLifts(p)) expect(cueOf(id), `${p} ${id}`).not.toBe('')
    const gentle = buildPhase('rebuild').routines[0].ex[0].note
    expect(gentle.endsWith(STOP)).toBe(true)
    expect(buildPhase('tone').routines[0].ex[0].note.includes(STOP)).toBe(false)
    expect(cueOf('nonsense')).toBe('')
  })
  it('logs a walk as a finished cardio workout', () => {
    const now = Date.parse(TODAY + 'T10:00:00')
    const w = walkWorkout(20, now)
    expect(w).toMatchObject({ d: TODAY, end: now, start: now - 20 * 60000, walk: true, routineIds: [] })
    expect(w.entries).toEqual([{ id: WALK_ID, mode: 'cardio', sets: [{ min: 20, speed: 0, done: true }] }])
    expect(EXIDX[WALK_ID].bp).toBe('cardio')
  })
  it('adds up the week\'s cardio minutes against the phase\'s goal', () => {
    const now = Date.parse(TODAY + 'T10:00:00') // a Saturday
    let S = applyPhase({ routines: [], week: {}, workouts: [] }, 'rebuild', { today: TODAY })
    S = logWalk(logWalk(S, 20, now), 30, now - 2 * 864e5)
    S = logWalk(S, 45, now - 9 * 864e5) // last week
    S = { ...S, workouts: [...S.workouts, { d: TODAY, entries: [{ id: '2259', sets: [{ min: 10, done: true }] }, { id: '1760', sets: [{ r: 10, done: true }] }] }] }
    expect(walkingWeek(S, now)).toEqual({ minutes: 60, goal: PHASE.rebuild.walk })
    expect(walkingWeek({}, now)).toEqual({ minutes: 0, goal: 0 })
  })
})

describe('equipment', () => {
  // A commercial gym without bands: every lift of every phase must be doable there, so the
  // equipment filter never has to swap one (and with it, the guarantee of what is kept out).
  const GYM = ['assisted', 'barbell', 'bench', 'cable', 'dumbbell', 'ez barbell', 'leverage machine', 'olympic barbell', 'pull-up bar', 'rope', 'sled machine', 'smith machine', 'trap bar']
  it('every lift of every phase is available in a gym with no bands', async () => {
    const { eqAvailable } = await import('./equipment.js')
    const { EXIDX } = await import('./exercises.js')
    for (const p of PHASES) for (const id of phaseLifts(p)) expect(eqAvailable(GYM, EXIDX[id]), p + ' ' + EXIDX[id].n).toBe(true)
  })
})
