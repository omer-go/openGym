// @vitest-environment happy-dom
// Reps picked in a running workout are today's reps. They used to be saved as the top of the lift's
// rep range as well: swap in a 12–20 lift, pick 15, and it read "Plan: 12–15" (pick 10 and then 15,
// "7–15"), and the next session said "Plan changed". Every test drives the real settings sheet.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { exConfigSheet, swapActiveWorkoutExercise } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'
import { EXDB } from './lib/exercises.js'
import { genDefaults, sessionConfig } from './lib/generate.js'
import { buildPlannedEntry } from './lib/session-start.js'
import { buildCompletedWorkout } from './lib/finish-workout.js'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'

const CRUNCH = EXDB.find(e => /lever seated crunch/i.test(e.n))
const FROM = EXDB.find(e => e.id === '0025')
const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []

function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const work = e => e.sets.filter(s => !s.warmup && s.t !== 'warmup' && s.type !== 'warmup')
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const group = (host, name) => [...host.querySelectorAll('[role=group]')].find(g => g.getAttribute('aria-label') === name)
const pickReps = (host, n) => act(() => button(group(host, 'Reps'), String(n)).click())
const lit = host => [...group(host, 'Reps').querySelectorAll('[aria-pressed=true]')].map(b => b.textContent)
const saveButton = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent.startsWith(label))
const entryNow = () => useStore.getState().S.active.entries[0]

/** A workout of one bench press: one-tap (`gen`), or a routine's when `routine` is given. */
function install({ routine = null, workouts = [], gen = true } = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'lb', workouts, routines: routine ? [routine] : [] })
  S.active = {
    id: 'w', d: '2026-12-20', start: Date.now(), name: 'Full body', bw: null, cur: 0, routineId: routine?.id || null,
    ...(gen && !routine ? { gen: { type: 'full', setup: genDefaults('full') } } : {}),
    entries: [{ id: FROM.id, ...(routine ? { rid: routine.id } : {}), target: { mode: 'reps', sets: 2, reps: 10, weight: 100 }, sets: [{ w: 100, r: 10, done: false }] }],
  }
  useStore.setState({ S, user: null })
}
/** Opens the swap's settings sheet for the crunch, the way a tap on its row does. */
function openSwap() {
  swapActiveWorkoutExercise(0)
  const picker = useUI.getState().sheets.at(-1)
  const view = picker.render(picker.close)
  act(() => view.props.onPick(CRUNCH))
  return render(useUI.getState().sheets.at(-1))
}
const logged = (w, r, cfg) => ({
  id: 'old', d: '2026-12-13', start: 1, end: 2, name: 'Full body',
  entries: [{ id: CRUNCH.id, target: { ...cfg, id: CRUNCH.id, weight: w, reps: r }, planned: { sets: cfg.sets, reps: cfg.reps, repsMin: cfg.repsMin }, topW: w, sets: Array.from({ length: cfg.sets }, () => ({ w, r, done: true })) }],
})
const setupConfig = () => sessionConfig(useStore.getState().S, CRUNCH.id, useStore.getState().S.active)

beforeEach(() => {
  localStorage.clear()
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  bindUI(useUI)
  useUI.setState({ sheets: [], timer: null, work: null })
  document.body.innerHTML = ''
  install()
})
afterEach(() => act(() => mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() })))

describe('reps picked for a lift swapped into a one-tap workout', () => {
  it('are what the rows open at, and the range stays the workout\'s own', () => {
    const cfg = setupConfig()
    expect(cfg.repsMin).toBeLessThan(cfg.reps)
    const host = openSwap()
    // Nothing picked yet: no count is lit and the button shows the range.
    expect(lit(host)).toEqual([])
    expect(saveButton(host, 'Use in this workout').dataset.sum).toContain(`${cfg.repsMin}–${cfg.reps}`)
    // The screenshot's "7–15": 10 took the floor down, 15 then set the top.
    pickReps(host, 10)
    pickReps(host, 15)
    expect(lit(host)).toEqual(['15'])
    expect(saveButton(host, 'Use in this workout').dataset.sum).toMatch(/× 15$/)
    act(() => saveButton(host, 'Use in this workout').click())
    const e = entryNow()
    expect(e.id).toBe(CRUNCH.id)
    expect(e.planned).toMatchObject({ reps: cfg.reps, repsMin: cfg.repsMin })
    expect(work(e).every(s => s.r === 15)).toBe(true)
    expect(e.target.reps).toBe(15)
  })

  it('do not make the next session start over from a "changed" plan', () => {
    const cfg = setupConfig()
    install({ workouts: [logged(130, 14, cfg)] })
    const host = openSwap()
    act(() => host.querySelector('.wcard, .sug').click())
    const e = entryNow()
    expect(e.planned).toMatchObject({ reps: cfg.reps, repsMin: cfg.repsMin })
    expect(work(e).map(s => [s.w, s.r])).toEqual(work(e).map(() => [130, 15]))

    const S = clone(useStore.getState().S)
    S.active.entries[0].sets.forEach(s => { s.done = true })
    S.workouts.push(buildCompletedWorkout(S.active, { end: S.active.start + 1 }))
    const next = buildPlannedEntry(S, { ...cfg, id: CRUNCH.id }, null)
    expect(next.plan.why[0]).not.toContain('Plan changed')
    expect(next.target).toMatchObject({ weight: 130, reps: 16 })
  })

  it('leave the range alone when none are picked', () => {
    const cfg = setupConfig()
    const host = openSwap()
    act(() => saveButton(host, 'Use in this workout').click())
    expect(entryNow().planned).toMatchObject({ reps: cfg.reps, repsMin: cfg.repsMin })
  })
})

describe('reps picked for a lift swapped into a routine on double progression', () => {
  it('are today\'s, inside the slot\'s range', () => {
    install({ routine: { id: 'r', name: 'R', prog: 'double', ex: [{ id: FROM.id, sets: 2, reps: 12, repsMin: 8 }] } })
    const host = openSwap()
    pickReps(host, 6)
    act(() => saveButton(host, 'Use in this workout').click())
    const e = entryNow()
    expect(e.planned.repsMin).toBeGreaterThan(6)
    expect(e.planned.reps).toBeGreaterThan(e.planned.repsMin)
    expect(work(e).every(s => s.r === 6)).toBe(true)
  })
})

describe('the settings sheet of a lift on a rep range', () => {
  const cfg = { mode: 'reps', sets: 3, reps: 20, repsMin: 12, prog: 'double', weight: 130 }
  const open = (extra, live) => {
    const saved = []
    exConfigSheet(CRUNCH, { ...cfg, ...extra }, (...a) => saved.push(a), null, null, undefined, undefined, undefined, live)
    return { host: render(useUI.getState().sheets.at(-1)), saved }
  }

  it('in a workout, lights today\'s reps and hands a pick over apart from the range', () => {
    const { host, saved } = open({}, { reps: 14 })
    expect(lit(host)).toEqual(['14'])
    pickReps(host, 15)
    act(() => saveButton(host, 'Save').click())
    expect(saved[0][0]).toMatchObject({ reps: 20, repsMin: 12 })
    expect(saved[0][1]).toBe(15)
  })

  it('in a workout, says so when none were picked', () => {
    const { host, saved } = open({}, { reps: 14 })
    act(() => saveButton(host, 'Save').click())
    expect(saved[0][0]).toMatchObject({ reps: 20, repsMin: 12 })
    expect(saved[0][1]).toBeNull()
  })

  it('hands a per-side pick over as both sides\' total', () => {
    const { host, saved } = open({ side: true, reps: 40, repsMin: 24 }, { reps: 28 })
    expect(lit(host)).toEqual(['14'])
    pickReps(host, 15)
    act(() => saveButton(host, 'Save').click())
    expect(saved[0][0]).toMatchObject({ reps: 40, repsMin: 24, side: true })
    expect(saved[0][1]).toBe(30)
  })

  it('in a routine, still picks the top of the range', () => {
    const { host, saved } = open({})
    pickReps(host, 15)
    act(() => saveButton(host, 'Save').click())
    expect(saved).toEqual([[expect.objectContaining({ reps: 15, repsMin: 12 })]])
  })
})
