// The weight trend: where the weigh-ins are heading, a week at a time. Pure.
//
// One weigh-in says little (water, salt and the last meal move it more than a week of training
// does), so the number shown is the average of the last seven days and the pace is the slope of
// a line through the last four weeks of weigh-ins. The pace is named, not judged: 'gentle' is a
// loss a body keeps up with, 'fast' one that costs muscle and, while breastfeeding, milk supply.

const DAY = 864e5
const KG = { kg: 1, lb: 2.20462 }
/** A loss faster than this many kg a week is 'fast': half a kilo while breastfeeding, else 0.9. */
export const FAST_KG = { breastfeeding: 0.5, other: 0.9 }
/** A change smaller than this many kg a week reads as steady. */
export const STEADY_KG = 0.1
const SPAN = 28, MIN_POINTS = 3, MIN_DAYS = 7

const timeOf = b => (Number.isFinite(b?.t) ? b.t : Date.parse(b?.d + 'T12:00:00'))

/**
 * `{ avg, n, perWeek, pace, toGo }` from `bodyweight` ([{ d, w, t }]) in its own unit, or null
 * with no weigh-in. `avg` is the mean of the last seven days' weigh-ins (the latest one when
 * there is none that recent), `perWeek` the change a week over the last four weeks (null with
 * fewer than three weigh-ins or under a week of them), `pace` 'fast', 'gentle', 'steady' or 'up'
 * (null without a `perWeek`), `toGo` the distance to `target` (null without one).
 */
export function weightTrend(bodyweight, { now = Date.now(), unit = 'kg', breastfeeding = false, target = null } = {}) {
  const all = (Array.isArray(bodyweight) ? bodyweight : []).filter(b => Number(b?.w) > 0 && Number.isFinite(timeOf(b)) && timeOf(b) <= now + DAY)
    .map(b => ({ t: timeOf(b), w: Number(b.w) })).sort((a, b) => a.t - b.t)
  if (!all.length) return null
  const week = all.filter(b => b.t > now - 7 * DAY)
  const shown = week.length ? week : all.slice(-1)
  const avg = shown.reduce((sum, b) => sum + b.w, 0) / shown.length
  const pts = all.filter(b => b.t > now - SPAN * DAY)
  let perWeek = null
  if (pts.length >= MIN_POINTS && pts[pts.length - 1].t - pts[0].t >= MIN_DAYS * DAY) {
    const mt = pts.reduce((sum, b) => sum + b.t, 0) / pts.length, mw = pts.reduce((sum, b) => sum + b.w, 0) / pts.length
    const den = pts.reduce((sum, b) => sum + (b.t - mt) ** 2, 0)
    perWeek = den ? pts.reduce((sum, b) => sum + (b.t - mt) * (b.w - mw), 0) / den * 7 * DAY : null
  }
  const k = KG[unit] || 1
  const fast = (breastfeeding ? FAST_KG.breastfeeding : FAST_KG.other) * k
  const pace = perWeek == null ? null : perWeek < -fast ? 'fast' : perWeek <= -STEADY_KG * k ? 'gentle' : perWeek < STEADY_KG * k ? 'steady' : 'up'
  return { avg, n: shown.length, perWeek, pace, toGo: Number(target) > 0 ? avg - Number(target) : null }
}
