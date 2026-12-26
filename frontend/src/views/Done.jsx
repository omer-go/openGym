import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { ADD_GROUPS } from '../lib/add-exercise.js'
import { ACTIVITY_GROUPS } from '../lib/activities.js'
import { doneBest, doneExercises, doneWorkouts, sortDone } from '../lib/done-exercises.js'
import { exOr, searchExercises } from '../lib/exercises.js'
import { groupOfExercise } from '../lib/muscle-colors.js'
import { repsUnit } from '../lib/history.js'
import { exCount, fmtDate, fmtNum } from '../lib/format.js'
import { t, tn, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { tappable, useRevealActiveChip } from '../lib/use-sheet-keyboard.js'
import { exerciseHistorySheet } from '../sheets.jsx'
import { Thumb } from '../components/Media.jsx'
import Icon from '../components/Icon.jsx'
import { SearchField, Segmented } from '../components/ui.jsx'

// Exercises you've done (/library/done): every exercise you have logged, whatever your gym or
// list, by day, by how often or by muscle. A tap opens the exercise's history.

const OTHER = { id: 'other', n: 'Other' }   // no muscle group: a custom or since-removed exercise
const GROUPS = [...ADD_GROUPS, ...ACTIVITY_GROUPS, OTHER]

export default function Done() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const [by, setBy] = useState('recent')
  const [q, setQ] = useState('')
  const [group, setGroup] = useState('')
  const strip = useRef(null)
  const done = doneExercises(S)
  const all = useMemo(() => [...done.values()].map(x => {
    const ex = exOr(x.id), id = groupOfExercise(ex)
    return { ...x, ex, group: GROUPS.some(g => g.id === id) ? id : OTHER.id, top: doneBest(S, x) }
  }), [done, S.customEx])
  const workouts = useMemo(() => doneWorkouts(done), [done])
  const chips = GROUPS.map(g => ({ ...g, count: all.filter(x => x.group === g.id).length })).filter(g => g.count)
  // A group with nothing left in it (its last workout deleted) is no filter.
  const on = chips.some(g => g.id === group) ? group : ''
  useRevealActiveChip(strip, on)
  const hit = q.trim() ? new Set(searchExercises(all.map(x => x.ex), q).map(e => e.id)) : null
  const list = sortDone(all.filter(x => (!on || x.group === on) && (!hit || hit.has(x.id))), by === 'most' ? 'most' : 'recent')
  const groupName = id => t(GROUPS.find(g => g.id === id).n)
  // By day or by muscle the list comes in sections, the most done is one run.
  const sections = []
  if (by === 'muscle') chips.forEach(g => { const rows = list.filter(x => x.group === g.id); if (rows.length) sections.push({ id: g.id, n: t(g.n), rows }) })
  else if (by === 'most') sections.push({ id: 'most', rows: list })
  else list.forEach(x => {
    if (sections.at(-1)?.id !== x.d) sections.push({ id: x.d, n: fmtDate(x.d), rows: [] })
    sections.at(-1).rows.push(x)
  })
  const unitOf = ({ metric: m, perSide }) => (m === 'weight' ? S.unit : m === 'reps' ? repsUnit(perSide) : m === 'sec' ? 's' : t('min'))
  const row = x => {
    const times = x.count === 1 ? t('Once') : t('{0} times', fmtNum(x.count))
    return <div key={x.id} className="item" {...tappable(() => exerciseHistorySheet(x.id))}>
      <Thumb ex={x.ex} />
      <div className="grow"><div className={`tt ${exerciseNameClass(x.ex)}`}>{exerciseNameFor(x.ex)}</div>
        <div className="ss">{by === 'recent' ? groupName(x.group) + ' · ' + times : times + ' · ' + fmtDate(x.d)}</div></div>
      {x.top && <span className="dn-best"><b>{fmtNum(x.top.best)} {unitOf(x.top)}</b><span>{t('best')}</span></span>}
    </div>
  }
  return <>
    <div className="hdr"><button className="iconbtn" onClick={() => ((window.history.state?.idx || 0) > 0 ? nav(-1) : nav('/library', { replace: true }))} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12, minWidth: 0 }}><h1>{t('Exercises you’ve done')}</h1>
        {all.length > 0 && <div className="sub">{exCount(all.length)} · {tn('{0} workout', '{0} workouts', workouts)}</div>}</div></div>
    {!all.length ? <div className="empty"><div className="ico"><Icon name="history" /></div>{t('Nothing logged yet. Every exercise you log in a workout shows up here.')}</div> : <>
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={t('Search…')} />
      <Segmented className="dn-by" value={by} onChange={setBy} options={[
        { value: 'recent', label: t('Recent') }, { value: 'most', label: t('Most done') }, { value: 'muscle', label: t('Muscle') }]} />
      <div className="chips" ref={strip}>
        <button className={'chip nocap' + (!on ? ' on' : '')} aria-pressed={!on} onClick={() => setGroup('')}>{t('All')}</button>
        {chips.map(g => <button key={g.id} className={'chip nocap' + (on === g.id ? ' on' : '')} aria-pressed={on === g.id} onClick={() => setGroup(g.id)}>{t(g.n)} <span className="dim">{fmtNum(g.count)}</span></button>)}
      </div>
      {!list.length && <div className="empty"><div className="ico"><Icon name="magnifier" /></div>{t('No exercises match')}</div>}
      {sections.filter(s => s.rows.length).map(s => <section key={s.id} className="dn-sec">
        {s.n && <h4 className="sec">{s.n}{by === 'muscle' && <> <span className="dim">{fmtNum(s.rows.length)}</span></>}</h4>}
        <div className="list">{s.rows.map(row)}</div>
      </section>)}
    </>}
  </>
}
