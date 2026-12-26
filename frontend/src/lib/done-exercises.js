import { metricEntriesForExercise, workoutAt } from './history.js'
import { exerciseHistory } from './exercise-history.js'

// Which exercises you have logged (the Exercises tab: its "Exercises you've done" page, and the
// checks on your list, the swipe cards and All exercises). An exercise counts once a saved workout
// holds a completed working set of it: warm-ups and sets left unticked don't, and neither your gym
// nor your list has a say. A workout counts once however often the exercise comes up in it, and
// the count is the one the history sheet gives (exercise-history.js reads a session the same way).

const NONE = new Map()
const memo = new WeakMap()   // workouts array → Map; every state change clones the array

/** Map of exercise id → { id, count, d, t, workouts }: how often, and the day and time it was last done. */
export function doneExercises(S) {
  const list = S?.workouts
  if (!Array.isArray(list) || !list.length) return NONE
  if (memo.has(list)) return memo.get(list)
  const out = new Map()
  for (const w of list) {
    // Stored order is not always the order things happened in, so the latest goes by time.
    const t = workoutAt(w) || 0
    for (const id of new Set((w?.entries || []).map(e => e?.id).filter(Boolean))) {
      const entries = metricEntriesForExercise(w, id), mode = entries.at(-1)?.mode
      if (!entries.some(e => e.mode === mode && e.rows.length)) continue
      const x = out.get(id) || { id, count: 0, d: w.d, t: -Infinity, workouts: [] }
      x.count++
      x.workouts.push(w)
      if (t > x.t) { x.t = t; x.d = w.d }
      out.set(id, x)
    }
  }
  memo.set(list, out)
  return out
}

/** The most recent day anything was logged, or null. */
export const lastDone = done => [...done.values()].reduce((a, x) => (!a || x.t > a.t ? x : a), null)?.d || null

/** How many workouts the exercises in `done` were logged in. */
export const doneWorkouts = done => new Set([...done.values()].flatMap(x => x.workouts)).size

const newest = (a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0)

/** The logged exercises in order: 'recent' (the last day first) or 'most' (the most often first). */
export const sortDone = (list, by) => [...list].sort(by === 'most'
  ? (a, b) => b.count - a.count || newest(a, b) || b.t - a.t
  : (a, b) => newest(a, b) || b.count - a.count || b.t - a.t)

/** The best you have logged of it, as its history sheet says it: { metric, best }, `perSide` when its reps are one side's, or null when there is none. */
export function doneBest(S, x) {
  const h = exerciseHistory({ ...S, workouts: x.workouts }, x.id, { limit: 1 })
  return h.best > 0 ? { metric: h.metric, best: h.best, ...(h.perSide ? { perSide: true } : {}) } : null
}
