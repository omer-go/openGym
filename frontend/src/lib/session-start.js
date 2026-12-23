// How a session's exercise entries are built from a routine. Shared by the live start and by
// "log a past workout", which is the same screen pointed at another day — both must walk up
// to identical entries, or the two paths drift apart the first time a prescription rule changes.
// Imports both history.js and progression.js (which itself imports history.js); nothing in
// either imports this file, so there is no cycle.
import { buildSets, applyIntensifierPlan, modeOf, barFloor } from './history.js'
import { isWarmupRow } from './workout-model.js'
import { nextPrescription, applyPrescription, defaultIncrement, weightIncrement, plannedOf } from './progression.js'
import { dropGrid } from './plates.js'
import { backoffStepOf, applyBackoff } from './backoff.js'
import { bellsChosen, dbLoadFor, historyAs, isBellEx, ownedWeightsFor } from './dumbbells.js'
import { withInferredWeight } from './infer-weight.js'
import { EXIDX } from './exercises.js'

/**
 * Where a planned session's reps come from (Settings → During a workout). 'plan', the default:
 * the routine's own sets × reps, with history and the progression policy deciding the weight —
 * and a policy that moves reps (double progression, bodyweight, a timed hold) still moving them
 * from there. 'last': the reps you logged last time, the way every planned session opened before
 * this setting existed. A profile saved before it, or one that never chose, reads as 'plan'.
 */
export const startsFromLast = st => st?.startFrom === 'last'

/**
 * One planned exercise, built the way a session builds it: the prescription, the rows it opens
 * with and the target it is judged against. The session start, a mid-session edit of the
 * exercise, and an exercise added to or swapped into a planned session all build through here,
 * so an entry cannot come out differently depending on where it was made. `routine` is the one
 * the exercise is planned in: its own history comes first (#216) and its policy applies.
 * `noProg` builds the routine's own numbers with no prescription, as an excluded routine does.
 * `typed` is a weight set by hand in a running session (the exercise's settings sheet): the
 * prescription keeps its say on reps and sets, but the open rows go to the weight you chose.
 * `start`: a generated day's lift, which opens at a light weight when nothing like it is logged.
 */
export function buildPlannedEntry(stored, cfg0, routine, { noProg = false, typed = null, typedReps = null, start = false } = {}) {
  // A lift never logged opens at a weight read off a similar one you have (lib/infer-weight.js):
  // a dumbbell bench from your barbell bench. A weight the routine sets is its own.
  const { cfg, guess } = typed != null ? { cfg: cfg0, guess: null } : withInferredWeight(stored, cfg0, { start })
  // What a dumbbell weight means for this exercise today (lib/dumbbells.js): the history it
  // progresses from is read in that meaning, so a switch from "40 total" to per bell opens at
  // 20, not at 40 a hand. Only a switch between the two explicit meanings converts anything.
  const meaning = dbLoadFor(stored, cfg)
  const st = historyAs(stored, cfg.id, meaning)
  // `plan` is kept on the entry purely so the workout can explain the number it chose.
  const prescribed = noProg ? { policy: 'off', kind: 'off' } : nextPrescription(st, cfg, routine)
  // Without it the prescription read the weight off history again and dropped the one just set.
  // `typedReps`: the reps picked in that sheet are today's too. Left to the prescription, a new
  // weight with a rep range opened at its bottom: 10 picked over a 10–15 range read as 5–10, and
  // the session asked for 5.
  // They are today's only: the plan (`planned` below) keeps the range in `cfg`.
  // Only where the session would have opened at other reps: a rule that leaves the reps to the plan
  // (linear) already opens at the picked ones, and keeps its own word for the weight.
  const { rowReps, ...oneAim } = prescribed
  const perRow = Array.isArray(rowReps) && rowReps.length > 0
  const ownReps = typedReps > 0 && modeOf(cfg) === 'reps'
    && (perRow ? rowReps.some(r => r !== typedReps) : (prescribed.reps ?? cfg.reps) !== typedReps)
  const plan = (typed != null || ownReps) && prescribed.kind !== 'off' && modeOf(cfg) === 'reps'
    // Triple progression's aim per set gives way to the one count picked for all of them.
    ? { ...(ownReps ? oneAim : prescribed), kind: 'hold',
      ...(typed != null ? { weight: typed } : {}),
      ...(ownReps ? { reps: typedReps, typedReps } : {}),
      why: typed != null && ownReps ? ['Your weight and reps for today, set by you.']
        : typed != null ? ['Your weight for today, set by you.'] : ['Your reps for today, set by you.'] }
    : guess && prescribed.kind === 'first' ? { ...prescribed, why: [guess.reach === 3 ? 'Never logged, and nothing like it either, so this is a light weight to start from. Change it after the first set if it is too easy.' : guess.reach === 2 ? 'Never logged, so this is a guess from your {0}, a different lift for the same muscles ({1} {2} est. max here), started well under it.' : guess.reach === 1 ? 'Never logged, so this is a guess from your {0}, a close variant ({1} {2} est. max here), started a bit under it.' : 'Never logged, so this starts from your {0} ({1} {2} est. max), a little lighter.', EXIDX[guess.from]?.n || guess.from, guess.est, st.unit || 'kg'] }
      // Built without a prescription, the pick is only kept, for the sheet to open on again.
      : ownReps ? { ...prescribed, typedReps } : prescribed
  // The warm-up ramp and the prescription snap to the exercise's own increment (1.25 kg
  // plates exist), not the unit default; a timed exercise's `inc` is seconds, so it keeps the
  // default for its optional load.
  const step = modeOf(cfg) === 'reps' ? weightIncrement(cfg, st.unit) : defaultIncrement(cfg.id, st.unit)
  const planReps = !startsFromLast(st)
  // Warm-ups ramp over the dumbbells you own when the profile lists them (issue #376): a rung
  // lands on the heaviest bell under it, never on a weight in between that no rack holds.
  const ramp = (modeOf(cfg) === 'reps' && ownedWeightsFor(st, cfg)) || step
  // Back-off sets step down from the top set by the exercise's own step (lib/backoff.js).
  const backoffStep = modeOf(cfg) === 'reps' && backoffStepOf(cfg, st.unit) ? step : 0
  const built = applyPrescription(buildSets(st, ownReps && plan.kind === 'off' ? { ...cfg, reps: typedReps } : cfg, { step: ramp, rid: routine?.id, useTarget: plan.kind === 'off', planReps }), plan, ramp, barFloor(st, cfg.id))
  const rows = backoffStep ? applyBackoff(built, backoffStep) : built
  const sets = applyIntensifierPlan(rows, cfg, dropGrid(st, cfg))
  const target = { ...cfg }
  // Stamped on the session, so the meaning it was logged with stays with it (dumbbells.js).
  if (meaning !== 'as') target.dbLoad = meaning
  // And how many bells it is lifted with, when that was chosen (a per-side lift: one, or two).
  const bells = isBellEx(cfg.id) ? bellsChosen(stored, cfg) : null
  if (bells) target.bells = bells
  if (plan.weight != null) target.weight = plan.weight
  if (plan.reps != null) target.reps = plan.reps
  else if (ownReps) target.reps = typedReps
  if (plan.sec != null) target.sec = plan.sec
  if (plan.sets != null) target.sets = plan.sets
  // Triple progression's per-set aim (progression.js readSession grades by it). Only a session
  // whose prescription set it carries one: a config that picked one up from a copied target
  // must not have a later session graded against an old day's aims.
  if (Array.isArray(plan.rowReps)) target.rowReps = plan.rowReps
  else delete target.rowReps
  // The step the back-off sets were built with, kept on the session so reading it back
  // (progression.js readSession) holds each set to its own weight even after the plan changes.
  if (backoffStep) target.backoffStep = backoffStep
  else delete target.backoffStep
  // Rows that opened at last session's reps rather than the plan's ("Your last session", and no
  // policy that decided reps), so the workout card can say where the number came from. Written
  // only when true, and never saved with the finished workout.
  const carried = !planReps && plan.kind !== 'off' && plan.reps == null && modeOf(cfg) === 'reps'
    && rows.some(s => !isWarmupRow(s) && s.r !== cfg.reps)
  // `planned` is what the routine asked for, kept apart from the target the prescription moved,
  // so the next session can tell an edited plan from a progressed one (nextPrescription).
  return { target, plan, sets, planned: plannedOf(cfg0), ...(carried ? { carried: true } : {}) }
}

/**
 * A lift added to a one-tap workout, or swapped into one, built on the workout's own progression the
 * way the lifts it picked are (generate.js generatedEntries). `cfg` is the config it goes in with and
 * `seed` the one the workout's setup gave it (generate.js sessionConfig), which the settings sheet
 * opened on. The seed's weight is a placeholder, not a choice: left as it was, the prescription
 * decides the weight and the reps from history; changed in the sheet, it is the weight for today
 * (buildPlannedEntry `typed`). Taken as typed whole, the entry showed the placeholder as its target:
 * 0 lb at the top of the rep range.
 * `picked`: today's reps as the sheet hands them over for a lift on a rep range (null for none
 * picked); the reps in `cfg` are then the top of its range, and no pick.
 */
export function buildSetupEntry(stored, cfg, seed, picked) {
  const typed = seed && (cfg.weight || 0) !== (seed.weight || 0) ? (cfg.weight || 0) : null
  // Reps changed from the seed's are picked, as a weight is (buildPlannedEntry `typedReps`).
  const typedReps = picked !== undefined ? picked : seed && cfg.reps > 0 && cfg.reps !== seed.reps ? cfg.reps : null
  return buildPlannedEntry(stored, cfg, null, { typed, typedReps })
}

/** `cfg` opened at today's picked `reps`, for a lift built from its own numbers alone; as it is with none. */
export const atReps = (cfg, reps) => (reps > 0 ? { ...cfg, reps } : cfg)

/**
 * buildPlannedEntry's options for a lift put into a planned session from its settings sheet with
 * `reps` picked for today: those reps, at the weight the sheet showed beside them. None picked,
 * the routine's rule decides both.
 */
export const pickedToday = (cfg, reps) => (reps > 0 ? { typedReps: reps, typed: cfg.weight > 0 ? cfg.weight : null } : {})

/**
 * What an exercise's settings sheet opens with in a running session: the entry's target with the
 * sets and reps (the range, the seconds) its routine planned put back in place of today's.
 *
 * The sheet edits the plan. Today's target is the prescription, and a double-progression aim, a
 * bodyweight climb or a set the rep ceiling added has moved it off the plan. Opened at those
 * numbers, a save that changed nothing stamped them as the plan, and the next build read that as
 * an edit: "Plan changed", the raise undone within the session, the climb started again the next
 * time (#275). The weight stays today's, the one on the bar. An entry built before plans were
 * stamped has only its target.
 */
export function plannedConfigOf(entry) {
  const out = { ...(entry?.target || {}) }
  const planned = entry?.planned
  if (!planned) return out
  for (const key of ['sets', 'reps', 'repsMin', 'sec']) {
    if (planned[key] != null) out[key] = planned[key]
    // A plan with no range has no bottom to keep.
    else if (key === 'repsMin') delete out.repsMin
  }
  return out
}

/**
 * Whether an entry is rebuilt the way an excluded routine builds its exercises: at the routine's
 * own numbers, with no prescription (buildPlannedEntry's `noProg`).
 *
 * `entry.noProg` comes from two places. A deload or rehab routine freezes it onto every exercise
 * it starts, and those are built without a prescription. An exercise's ⋯ menu sets it by hand for
 * one session, and that only stops the session from counting: its rows stay at the prescription.
 * Read as the first kind, a hand-set flag made a rebuild (Progression settings saved, a swap) drop
 * today's 102.5 to the routine's own 60, and its Undo then let those 60 count as progress. So only
 * an entry whose routine is itself kept out is built that way.
 */
export const builtOutOfProgression = (entry, routine) => entry?.noProg === true && routine?.excludeFromProgression === true

// Returns a bare array of session entries. "Excluded from progression" is per-entry now
// (`entry.noProg`, written only when true) rather than a wrapper flag — a rehab routine merged
// into real work must exclude only its own exercises. The merge helper (lib/session-merge.js)
// stamps `entry.rid`, so the single-routine and combined paths share this builder unchanged; it
// only reads the routine's id, to start each exercise from that routine's own history (#216).
export function buildSessionEntries(st, r) {
  // The prescription is applied as the session is built, so you walk up to the bar with the
  // right weight already on the screen instead of being told about it afterwards.
  const noProg = r?.excludeFromProgression === true
  return (r ? r.ex : []).map(cfg => {
    const built = buildPlannedEntry(st, cfg, r, { noProg })
    return { id: cfg.id, sg: cfg.sg, ...built, ...(noProg ? { noProg: true } : {}) }
  })
}
