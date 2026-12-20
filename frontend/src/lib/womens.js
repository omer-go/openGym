// The women's programs: a return to training after a pregnancy in four phases, each a small set
// of routines on a fixed week. Pure: reads answers and state, returns phases, routines and what a
// check-in decides; never writes.
//
// Why fixed routines and not the planner (planner.js): what a phase may contain is a safety rule,
// not a preference. The early phases leave out crunches, sit-ups, planks, leg raises and impact
// (KEPT_OUT), and a generated day can't promise that. The lifts progress the way any routine's do.
//
// The phases, in order (PHASES):
//   reconnect   breathing, pelvic floor, bridges; until cleared to exercise
//   rebuild     body weight, bands and light machines, deep core; 4 weeks
//   strengthen  dumbbells and machines, full body A / B; 6 weeks
//   tone        lower / upper / glutes, open-ended
//
// A phase never moves on by date alone: when its weeks are done a check-in asks about symptoms
// (SYMPTOMS) and how the workouts feel, and checkinResult decides. Any symptom keeps the phase.
// The app asks and adapts; it does not assess, so a symptom also says to see a pelvic health
// physiotherapist.
//
// `S.women`: { phase, phaseAt, days, intake, checkins, routineIds }. `intake` is the setup's
// answers: { born (ISO day), birth, cleared, symptoms, experience, breastfeeding }.
import { uid, isoOf } from './format.js'
import { EXIDX } from './exercises.js'

export const PHASES = ['reconnect', 'rebuild', 'strengthen', 'tone']
/** Each phase: its name and one line (English, i18n keys where shown), its weeks (0: no end of its own) and the walking minutes a week it aims for. */
export const PHASE = {
  reconnect: { n: 'Reconnect', sub: 'Breathing, pelvic floor, walks', weeks: 0, walk: 60 },
  rebuild: { n: 'Rebuild', sub: 'Body weight and bands, deep core', weeks: 4, walk: 90 },
  strengthen: { n: 'Strengthen', sub: 'Dumbbells and machines, full body', weeks: 6, walk: 120 },
  tone: { n: 'Tone & strength', sub: 'Lower, upper and glutes', weeks: 0, walk: 150 },
}
export const SYMPTOMS = ['leak', 'heavy', 'doming', 'pain']
export const BIRTHS = ['vaginal', 'csection']
export const EXPERIENCE = ['new', 'some', 'regular']
export const FEEL = ['easy', 'right', 'hard']
export const WOMENS_DAYS = [2, 3, 4]

// Weeks after the birth before loaded training starts, and before the dumbbell phase or the open
// one can be a starting point. General postnatal guidance: a gradual return once a clinician
// agrees, usually from the six-week check and later after a caesarean.
const LOAD_FROM = { vaginal: 6, csection: 8 }
const STRENGTHEN_FROM = 12
const TONE_FROM = 26
/** Weeks a phase is repeated for when a check-in keeps it. */
export const STAY_WEEKS = 2
const DAY = 864e5

const weeksBetween = (from, to) => Math.floor((Date.parse(to) - Date.parse(from)) / (7 * DAY))
/** Whole weeks since the birth, or null when `born` isn't a day. */
export const weeksSince = (born, today = isoOf(new Date())) => (Number.isFinite(Date.parse(born)) ? Math.max(0, weeksBetween(born, today)) : null)
const symptomsOf = list => SYMPTOMS.filter(s => (list || []).includes(s))

/**
 * The phase the setup's answers start in. Not cleared, or too soon after the birth: reconnect.
 * Any symptom, a first-time lifter, or under twelve weeks: rebuild. Past that an experienced
 * lifter starts with the dumbbells, and half a year on with the open phase.
 */
export function startPhase(intake = {}, today = isoOf(new Date())) {
  const weeks = weeksSince(intake.born, today)
  // No birth to go by: a plain beginner program, from the dumbbell phase unless she is new to it.
  if (weeks == null) return intake.experience === 'new' ? 'rebuild' : intake.experience === 'regular' ? 'tone' : 'strengthen'
  if (!intake.cleared || weeks < (LOAD_FROM[intake.birth] || LOAD_FROM.csection)) return 'reconnect'
  if (symptomsOf(intake.symptoms).length || intake.experience === 'new' || !EXPERIENCE.includes(intake.experience) || weeks < STRENGTHEN_FROM) return 'rebuild'
  return weeks >= TONE_FROM && intake.experience === 'regular' ? 'tone' : 'strengthen'
}

/** Whether the answers call for a pelvic health check: any symptom does. */
export const needsPhysio = symptoms => symptomsOf(symptoms).length > 0

const next = phase => PHASES[Math.min(PHASES.length - 1, PHASES.indexOf(phase) + 1)]

/**
 * What a check-in decides: `{ phase, stay, physio, symptoms }`. A symptom keeps the phase and
 * asks for a pelvic health check; workouts that feel hard keep it too; reconnect also waits for
 * the clearance. Otherwise the next phase.
 */
export function checkinResult(phase, { symptoms, feel, cleared = true } = {}) {
  const had = symptomsOf(symptoms)
  const stay = had.length > 0 || feel === 'hard' || (phase === 'reconnect' && !cleared)
  return { phase: stay ? phase : next(phase), stay, physio: had.length > 0, symptoms: had }
}

/** The day the phase running began for check-in purposes: its start, or the last check-in that kept it. */
const countedFrom = w => {
  const kept = (w.checkins || []).filter(c => c.phase === w.phase && c.to === w.phase).map(c => c.d).sort().pop()
  return kept && kept > w.phaseAt ? kept : w.phaseAt
}

/**
 * Where the phase stands: `{ phase, week, weeks, done, left, due }`. `week` counts from 1, `weeks`
 * is the phase's length (STAY_WEEKS after a check-in kept it, 0 for the open phase), `done` the
 * workouts logged in it, `due` whether the check-in is to be asked now. The last phase has none.
 * Weeks alone don't open one: a loaded phase also wants all but one of each week's workouts done
 * (`left`: how many are still to do), so a month away is not a month trained.
 */
export function phaseStatus(S, today = isoOf(new Date())) {
  const w = S?.women
  if (!w || !PHASE[w.phase] || typeof w.phaseAt !== 'string') return null
  const from = countedFrom(w)
  const kept = from !== w.phaseAt
  const weeks = w.phase === 'tone' ? 0 : kept || w.phase === 'reconnect' ? STAY_WEEKS : PHASE[w.phase].weeks
  const elapsed = Math.max(0, weeksBetween(from, today))
  const since = d => (S.workouts || []).filter(x => typeof x?.d === 'string' && x.d >= d).length
  const need = w.phase === 'reconnect' ? 0 : weeks * Math.max(1, (w.days || 3) - 1)
  const left = Math.max(0, need - since(from))
  return { phase: w.phase, week: weeks ? Math.min(weeks, elapsed + 1) : elapsed + 1, weeks, done: since(w.phaseAt), left, due: weeks > 0 && elapsed >= weeks && left === 0 }
}

// ---------------------------------------------------------------- the workouts --
// [key, name, icon, [[exerciseId, sets, reps], …]], as starter.js writes its plans. Every lift
// but the two rehab drills of the first phase is one the catalogue draws on a female figure.
const ROUTINES = {
  reconnect: [
    ['reconnect', 'Reconnect', 'figureStrength', [
      ['8146', 1, 10], // pelvic floor relaxation and deep breathing
      ['3147', 2, 10], // pelvic tilt
      ['9969', 2, 10], // heel slide
      ['3013', 2, 10], // glute bridge on the floor
      ['2150', 2, 12], // band clam
      ['1241', 2, 8], // bird dog
      ['4580', 1, 10], // cat cow
    ]],
  ],
  rebuild: [
    ['rebuild-a', 'Full Body A', 'figureStrength', [
      ['3692', 2, 12], // goblet box squat
      ['2072', 2, 15], // hip thrust, body weight
      ['0861', 2, 12], // seated cable row
      ['0405', 2, 12], // seated dumbbell press
      ['6607', 2, 10], // band lateral walk
      ['0276', 2, 8], // dead bug
    ]],
    ['rebuild-b', 'Full Body B', 'figureStrength', [
      ['0431', 2, 10], // step-up
      ['3335', 2, 15], // dumbbell glute bridge
      ['1047', 2, 12], // close-grip pulldown
      ['5607', 2, 15], // band face pull
      ['3034', 2, 12], // kneeling kickback
      ['1241', 2, 10], // bird dog
      ['3147', 2, 12], // pelvic tilt
    ]],
  ],
  strengthen: [
    ['strengthen-a', 'Full Body A', 'figureStrength', [
      ['1760', 3, 12], // goblet squat
      ['1459', 3, 12], // dumbbell romanian deadlift
      ['0861', 3, 12], // seated cable row
      ['0405', 3, 10], // seated dumbbell press
      ['0597', 2, 15], // hip abduction machine
      ['1202', 2, 10], // pallof press
    ]],
    ['strengthen-b', 'Full Body B', 'figureStrength', [
      ['5121', 3, 12], // dumbbell sumo squat
      ['1060', 3, 12], // hip thrust
      ['0599', 2, 12], // seated leg curl
      ['1047', 3, 12], // close-grip pulldown
      ['0294', 2, 12], // dumbbell curl
      ['2188', 2, 12], // seated triceps extension
      ['0276', 2, 10], // dead bug
    ]],
  ],
  tone: [
    ['tone-lower', 'Lower Body', 'legs', [
      ['2267', 3, 12], // seated leg press
      ['1459', 3, 10], // dumbbell romanian deadlift
      ['0585', 2, 15], // leg extension
      ['0599', 3, 12], // seated leg curl
      ['0598', 2, 15], // hip adduction machine
      ['0417', 3, 15], // standing calf raise
      ['0276', 2, 10], // dead bug
    ]],
    ['tone-upper', 'Upper Body', 'arm', [
      ['1047', 3, 12], // close-grip pulldown
      ['0314', 3, 10], // incline dumbbell press
      ['0861', 3, 12], // seated cable row
      ['0405', 3, 10], // seated dumbbell press
      ['0395', 2, 15], // seated lateral raise
      ['0294', 2, 12], // dumbbell curl
      ['2188', 2, 12], // seated triceps extension
    ]],
    ['tone-glutes', 'Glutes & Core', 'legs', [
      ['1060', 4, 10], // hip thrust
      ['2960', 3, 10], // dumbbell split squat
      ['5121', 3, 12], // dumbbell sumo squat
      ['0597', 3, 15], // hip abduction machine
      ['1202', 2, 10], // pallof press
      ['5047', 2, 8], // side bridge with bent leg
    ]],
  ],
}

// Names that load the belly wall or the pelvic floor too early: no lift of the first three phases
// may match (womens.test.js holds the lists above to it).
export const KEPT_OUT = /crunch|sit-?up|\bplank\b|leg raise|\bv-?up|jump|burpee|\brun\b|sprint|skip|hop\b|mountain climber|hanging|roll-?out|deadlift/i
/** Whether an exercise is one the early phases leave out. A Romanian deadlift with dumbbells is not. */
export const keptOut = ex => !!ex?.n && KEPT_OUT.test(ex.n) && !/romanian/i.test(ex.n)

/** The exercise ids of a phase, each once. */
export const phaseLifts = phase => [...new Set((ROUTINES[phase] || []).flatMap(([, , , list]) => list.map(([id]) => id)))]

// Weekdays (1 is Monday) for 2, 3 and 4 days a week.
const WEEKDAYS = { 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5] }

/**
 * A phase as fresh routines and the weekdays they go on: `{ routines, schedule }`, schedule
 * `[{ day, routineId }]`, the routines taking the days in turn. null for an unknown phase.
 * Lifts the catalogue doesn't have are left out.
 */
export function buildPhase(phase, days = 3) {
  const src = ROUTINES[phase]
  if (!src) return null
  const routines = src.map(([, name, emoji, list]) => ({
    id: uid(), name, emoji, ex: list.filter(([id]) => EXIDX[id]).map(([id, sets, reps]) => ({ id, sets, reps, weight: 0 })),
  }))
  const on = WEEKDAYS[WOMENS_DAYS.includes(days) ? days : 3]
  return { routines, schedule: on.map((day, k) => ({ day, routineId: routines[k % routines.length].id })) }
}

/**
 * `S` with `phase` put on: its routines added, the ones the last phase put there taken away
 * (their logged workouts stay), the fixed week set to the new ones on `days` days, and
 * `S.women` moved to it. `patch` is merged into `S.women` (the setup's answers, a check-in).
 * Returns a new state; the one given is not changed.
 */
export function applyPhase(S, phase, { days = S?.women?.days || 3, today = isoOf(new Date()), patch = {} } = {}) {
  const built = buildPhase(phase, days)
  if (!built) return S
  const old = new Set(S?.women?.routineIds || [])
  const week = {}
  for (const [day, ids] of Object.entries(S?.week || {})) {
    const left = [].concat(ids || []).filter(id => !old.has(id))
    if (left.length) week[day] = left
  }
  for (const { day, routineId } of built.schedule) week[day] = [routineId]
  return {
    ...S,
    routines: [...(S?.routines || []).filter(r => !old.has(r.id)), ...built.routines],
    week,
    women: { checkins: [], ...(S?.women || {}), ...patch, phase, phaseAt: today, days, routineIds: built.routines.map(r => r.id) },
  }
}

/**
 * `S` after a check-in answered `answers` ({ symptoms, feel, cleared }): the answer kept in
 * `S.women.checkins`, and the next phase put on when it opens one (applyPhase).
 */
export function applyCheckin(S, answers, today = isoOf(new Date())) {
  const w = S?.women
  if (!w || !PHASE[w.phase]) return S
  const r = checkinResult(w.phase, answers)
  const checkins = [...(w.checkins || []), { d: today, phase: w.phase, to: r.phase, symptoms: r.symptoms, feel: FEEL.includes(answers?.feel) ? answers.feel : null }]
  if (r.stay) return { ...S, women: { ...w, checkins } }
  return applyPhase({ ...S, women: { ...w, checkins } }, r.phase, { today })
}

/** `S` with the women's program ended: its routines and week stay as ordinary ones. */
export const endWomens = S => ({ ...S, women: null })

/**
 * The routine the next workout is: the one after the phase's routine trained last, the first
 * when none of them has been. A missed day doesn't skip one. null when the program isn't running
 * or its routines are gone.
 */
export function nextRoutine(S) {
  const ids = (S?.women?.routineIds || []).filter(id => (S.routines || []).some(r => r.id === id))
  if (!ids.length) return null
  let last = null
  for (const w of S.workouts || []) {
    const id = [].concat(w?.routineIds ?? w?.routineId ?? []).find(x => ids.includes(x))
    if (id && typeof w.d === 'string' && (!last || w.d > last.d || (w.d === last.d && (w.start || 0) >= (last.start || 0)))) last = { id, d: w.d, start: w.start }
  }
  const id = last ? ids[(ids.indexOf(last.id) + 1) % ids.length] : ids[0]
  return S.routines.find(r => r.id === id)
}
