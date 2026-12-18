// "Why these numbers": what the (i) beside an exercise's plan line shows. The prescription itself
// is decided in progression.js when the session is built (entry.plan); this reads the same
// history back so the sheet can show what the decision was made from — the rule, the rep range,
// the last sessions set by set with their reps in reserve, and the figure the rule took from them.
// Pure: no React, no store.
import { sessionsFor, heldReps, reserveOf, POLICY_NAME, POLICY_DESC } from './progression.js'
import { modeOf, isPerSide } from './history.js'
import { historyAs, dbLoadFor } from './dumbbells.js'

const round1 = v => Math.round(v * 10) / 10
const FELL_SHORT = 'Fell short at your limit, so {0} reps in every set this time.'

/**
 * The explanation for one session entry, or null when no rule decided it (a freestyle add, a
 * session kept out of progression). `H` is the history the entry was built from (backfill.js
 * sessionHistory). Sessions come newest first, at most `n` of them.
 *
 * { policy, label, desc, why, today: { sets, weight, reps, sec }, range: { from, to } | null,
 *   perSide, unit, facts: [template...], sessions: [{ d, weight, goal, ok, rows: [{ w, r, rir }] }] }
 */
export function explainPlan(H, entry, routine = null, n = 3) {
  const plan = entry?.plan
  if (!plan || !plan.why || plan.kind === 'off' || plan.policy === 'off' || !POLICY_NAME[plan.policy]) return null
  const target = entry.target || {}
  const cfg = { ...target, id: entry.id }
  const mode = modeOf(cfg)
  const unit = H?.unit || 'kg'
  // Read in the dumbbell meaning the session logs in, as the prescription was (session-start.js).
  const st = historyAs(H, entry.id, dbLoadFor(H, cfg))
  const all = sessionsFor(st || { workouts: [] }, entry.id, cfg, entry.rid || routine?.id || undefined).filter(s => s.mode === mode)
  const last = all[all.length - 1]
  const planned = entry.planned || {}
  const range = mode === 'reps' && planned.repsMin > 0 && planned.reps > planned.repsMin
    ? { from: planned.repsMin, to: planned.reps } : null
  const sets = Math.max(1, target.sets || planned.sets || 1)

  const facts = []
  if (range && (plan.policy === 'double' || plan.policy === 'triple')) facts.push(['The weight goes up once every set reaches {0} reps.', range.to])
  if (plan.policy === 'linear') facts.push(['The weight goes up after every session where every set makes its reps.'])
  if (last && mode === 'reps' && last.weight > 0) {
    const at = (last.rows || []).filter(x => x.w >= last.weight - 0.05)
    if (at.length) facts.push(['Last time at {0} {1}: weakest set {2} reps.', last.weight, unit, Math.min(...at.map(x => x.r))])
    const left = reserveOf(last)
    if (left != null) facts.push(['Fewest reps in reserve in a set last time: {0}.', left])
    if (plan.why[0] === FELL_SHORT) {
      const avg = heldReps(last, sets)
      if (avg != null) facts.push(['Your sets at {0} {1} averaged {2} reps, so {3} is what every set can make.', last.weight, unit, round1(avg), plan.reps])
    }
  }

  return {
    policy: plan.policy,
    label: POLICY_NAME[plan.policy],
    desc: POLICY_DESC[plan.policy] || null,
    why: plan.why,
    today: { sets, weight: target.weight ?? null, reps: mode === 'reps' ? target.reps ?? null : null, sec: mode === 'time' ? target.sec ?? null : null },
    range,
    perSide: isPerSide(cfg),
    mode,
    unit,
    facts,
    sessions: all.slice(-n).reverse().map(s => ({
      d: s.d, weight: s.weight, goal: s.goal, ok: !!s.ok,
      rows: (s.rows || []).map(x => ({ w: x.w, r: x.r, rir: x.rir })),
      held: s.held || null,
    })),
  }
}
