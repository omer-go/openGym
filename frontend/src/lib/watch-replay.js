// The replay of saved workouts through the watch: what a workout logged on the phone takes on the
// watch, set by set, and whether the watch can log it the same way. Pure: watch-replay.test.js
// runs it against the real watch logic (watch/app/lib/outbox.js) and the real phone side
// (watch-bridge.js, watch-link.js).
import { isSideSet, isWarmupRow, hasCompletedWork, isDropSet, isRestPauseSet } from './workout-model.js'
import { EFFORT } from './history.js'

const list = v => (Array.isArray(v) ? v : [])
const n = v => Number(v) || 0

/**
 * The live session a saved workout started from, as near as the saved workout tells: the same
 * exercises and rows, none ticked, the work sets at the plan's weight and reps (the target), so
 * the watch has to change them where the workout did. Sets done beyond the plan's count at the end
 * of an exercise are left out: the watch adds them.
 */
export function sessionOf(w, id = 'replay') {
  const entries = list(w.entries).map(e => {
    const tg = e.target || {}
    let rows = list(e.sets)
    const work = rows.filter(s => !isWarmupRow(s))
    const plan = Number.isInteger(tg.sets) && tg.sets > 0 ? tg.sets : null
    let extra = 0
    if (plan && work.length > plan) {
      const tail = rows.slice(rows.length - (work.length - plan))
      if (tail.every(s => !isWarmupRow(s) && hasCompletedWork(s) && !isSideSet(s) && !isDropSet(s) && !isRestPauseSet(s))) {
        extra = tail.length
        rows = rows.slice(0, rows.length - extra)
      }
    }
    return { id: e.id, target: e.target, ...(e.sg ? { sg: e.sg } : {}), ...(e.rid ? { rid: e.rid } : {}), sets: rows.map(s => planRow(s, tg)), extra }
  })
  return { id, start: w.start || 1, cur: 0, entries: entries.map(({ extra, ...e }) => e), extras: entries.map(e => e.extra) }
}

const PLAN_KEYS = ['warmup', 'phase', 'side', 'type', 'drops', 'bursts']
function planRow(s, tg) {
  const row = {}
  for (const k of PLAN_KEYS) if (s[k] !== undefined) row[k] = s[k]
  const warm = isWarmupRow(s)
  const w = warm || tg.weight == null ? n(s.w) : n(tg.weight)
  const r = warm || tg.reps == null ? n(s.r) : n(tg.reps)
  if (isSideSet(s)) {
    const side = x => ({ w: warm || tg.weight == null ? n(x.w) : n(tg.weight), r: warm || tg.reps == null ? n(x.r) : n(tg.reps), done: false })
    row.sides = { L: side(s.sides.L), R: side(s.sides.R) }
  }
  row.w = w
  row.r = r
  if (s.sec != null) row.sec = tg.sec != null ? n(tg.sec) : n(s.sec)
  if (s.min != null) row.min = s.min
  row.done = false
  return row
}

/**
 * What to log, in the order it was logged: { idx, i, sd, w, r, e, sec, at }. A left/right row is
 * two, a side each. Rows never ticked are not in it.
 */
export function stepsOf(w, effort = 'rir') {
  const f = EFFORT[effort]?.f
  const out = []
  list(w.entries).forEach((e, idx) => list(e.sets).forEach((s, i) => {
    if (isSideSet(s)) {
      for (const sd of ['L', 'R']) {
        const x = s.sides[sd]
        if (x.done) out.push({ idx, i, sd, w: n(x.w), r: n(x.r), e: f && x[f] != null ? x[f] : null, at: n(x.at || s.at) })
      }
    } else if (s.done) {
      out.push({ idx, i, w: n(s.w), r: n(s.r), e: f && s[f] != null ? s[f] : null, sec: s.sec != null ? n(s.sec) : undefined, at: n(s.at) })
    }
  }))
  // By the time each was ticked; rows saved without one keep their place.
  return out.map((x, k) => ({ ...x, k })).sort((a, b) => (a.at && b.at ? a.at - b.at : 0) || a.k - b.k).map(({ k, ...x }) => x)
}

/**
 * The rows ticked in two versions of the same workout, compared exercise by exercise, in order:
 * the list of differences, each { idx, row, field, want, got }. Only what was logged counts.
 */
export function compareDone(want, got, effort = 'rir') {
  const f = EFFORT[effort]?.f
  const diffs = []
  list(want.entries).forEach((e, idx) => {
    const a = list(e.sets).filter(hasCompletedWork)
    const b = list(got.entries?.[idx]?.sets).filter(hasCompletedWork)
    if (a.length !== b.length) diffs.push({ idx, row: -1, field: 'sets', want: a.length, got: b.length })
    a.forEach((x, row) => {
      const y = b[row]
      if (!y) return
      const cmp = (field, p, q) => { if (p !== q) diffs.push({ idx, row, field, want: p, got: q }) }
      if (isSideSet(x)) {
        for (const sd of ['L', 'R']) {
          const p = x.sides[sd], q = isSideSet(y) ? y.sides[sd] : {}
          cmp(sd + '.done', !!p.done, !!q.done)
          cmp(sd + '.w', n(p.w), n(q.w))
          cmp(sd + '.r', n(p.r), n(q.r))
          if (f && !isWarmupRow(x)) cmp(sd + '.' + f, p[f] ?? null, q[f] ?? null)
        }
        return
      }
      cmp('w', n(x.w), n(y.w))
      if (x.sec != null) cmp('sec', n(x.sec), n(y.sec))
      else cmp('r', n(x.r), n(y.r))
      if (f && !isWarmupRow(x) && x.sec == null) cmp(f, x[f] ?? null, y[f] ?? null)
    })
  })
  return diffs
}
