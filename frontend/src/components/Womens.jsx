import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { isoOf, todayISO } from '../lib/format.js'
import { exOr, imgSrc } from '../lib/exercises.js'
import {
  PHASES, PHASE, SYMPTOMS, WOMENS_DAYS, STAY_WEEKS, applyCheckin, applyPhase, buildPhase, checkinResult, endWomens,
  needsPhysio, nextRoutine, phaseStatus, startPhase, weeksSince,
} from '../lib/womens.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { startFlow, confirmSheet, menuSheet } from '../sheets.jsx'
import { Button, Check, Segmented, Stepper } from './ui.jsx'
import { Thumb } from './Media.jsx'
import Icon from './Icon.jsx'

// The women's programs (lib/womens.js): the two entries under Plan → Program, the setup before
// one starts, Home's phase card and the check-in a phase ends with.

const update = fn => useStore.getState().update(fn)
const ui = () => useUI.getState()
// applyPhase and applyCheckin return a new state; the store's update edits its copy in place.
const put = (s, next) => { s.routines = next.routines; s.week = next.week; s.women = next.women }

const SYMPTOM_TEXT = {
  leak: 'Leaking when you cough, sneeze, jump or lift',
  heavy: 'Heaviness or bulging in the pelvis',
  doming: 'A ridge or doming down the middle of the belly',
  pain: 'Pain in the back, pelvis or scar',
}
const PHYSIO = 'This is common after a birth and it is treatable. A pelvic health physiotherapist is the right person to see; the app can\'t assess it.'

function Symptoms({ value, onChange }) {
  const toggle = s => onChange(value.includes(s) ? value.filter(x => x !== s) : [...value, s])
  return <div className="list">{SYMPTOMS.map(s => <div key={s} className="item" role="button" data-symptom={s} {...tappable(() => toggle(s))}>
    <Check checked={value.includes(s)} onChange={() => toggle(s)} label={t(SYMPTOM_TEXT[s])} />
    <div className="grow"><div className="tt">{t(SYMPTOM_TEXT[s])}</div></div>
  </div>)}</div>
}

/** The four phases as a list, the one running or starting marked. */
function PhaseList({ at, first }) {
  return <div className="wm-phases">{PHASES.map((p, i) => {
    const before = PHASES.indexOf(at) > i
    return <div key={p} className={'wm-phase' + (p === at ? ' now' : '') + (before ? ' past' : '')} data-phase={p}>
      <b>{i + 1}</b>
      <div className="grow"><div className="tt">{t(PHASE[p].n)}{PHASE[p].weeks > 0 && <span className="muted"> · {t('{0} weeks', PHASE[p].weeks)}</span>}</div>
        <div className="ss">{t(PHASE[p].sub)}</div></div>
      {p === at && first && <span className="tag wm-tag">{t('Start here')}</span>}
      {before && first && <span className="tag">{t('Skipped')}</span>}
    </div>
  })}</div>
}

function RoutinePreview({ routine }) {
  return <>
    <h4 className="sec">{routine.name}</h4>
    <div className="list">{routine.ex.map((e, i) => {
      const ex = exOr(e.id)
      return <div key={i} className="item">
        <Thumb ex={ex} />
        <div className="grow"><div className={'tt ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</div><div className="ss">{e.sets} × {e.reps}</div></div>
      </div>
    })}</div>
  </>
}

/* ============================ setup ============================ */

function Setup({ postpartum, close }) {
  const S = useStore(s => s.S)
  const had = S.women?.intake || {}
  const [step, setStep] = useState(0)
  const [experience, setExperience] = useState(had.experience || 'new')
  const [figure, setFigure] = useState('female')
  const [weeks, setWeeks] = useState(() => weeksSince(had.born) ?? 12)
  const [birth, setBirth] = useState(had.birth || 'vaginal')
  const [cleared, setCleared] = useState(had.cleared ?? true)
  const [symptoms, setSymptoms] = useState(had.symptoms || [])
  const [breastfeeding, setBreastfeeding] = useState(!!had.breastfeeding)
  const [days, setDays] = useState(S.women?.days || 3)
  const today = todayISO()
  const intake = useMemo(() => ({
    experience,
    ...(postpartum && { born: isoOf(new Date(Date.parse(today) - weeks * 7 * 864e5)), birth, cleared, symptoms, breastfeeding }),
  }), [experience, postpartum, weeks, birth, cleared, symptoms, breastfeeding, today])
  const phase = startPhase(intake, today)
  const preview = useMemo(() => buildPhase(phase, days), [phase, days])
  const steps = postpartum ? ['you', 'birth', 'plan'] : ['you', 'plan']
  const last = step === steps.length - 1
  // The drawings are hers once she leaves the first step, so the plan's pictures already show them.
  const forward = () => {
    if (steps[step] === 'you') update(s => { s.body = figure; s.exFigure = figure })
    setStep(step + 1)
  }

  const start = () => {
    const go = () => {
      update(s => {
        s.body = figure; s.exFigure = figure
        put(s, applyPhase({ ...s, women: s.women || null }, phase, { days, today, patch: { intake, checkins: [] } }))
      })
      ui().toast(t('Program started. Home shows your next workout.'))
    }
    close()
    if (S.program) confirmSheet({ title: t('Replace your program?'), message: t('The program running now ends. Your workouts stay as they are.'), confirmText: t('Replace'), onConfirm: () => { update(s => { s.program = null }); go() } })
    else go()
  }

  const you = <>
    <h4 className="sec">{t('Lifting experience')}</h4>
    <Segmented value={experience} onChange={setExperience} options={[{ value: 'new', label: t('New to it') }, { value: 'some', label: t('Some') }, { value: 'regular', label: t('Regular') }]} />
    <h4 className="sec">{t('How-to drawings')}</h4>
    <Segmented value={figure} onChange={setFigure} options={[{ value: 'female', label: t('Female') }, { value: 'male', label: t('Male') }]} />
    <div className="wm-how">{['1760', '3013', '0861'].map(id => <img key={id} className="thumb" src={imgSrc(exOr(id), figure)} alt="" />)}</div>
    <div className="muted small" style={{ marginTop: 8 }}>{t('The how-to pictures and the muscle map show a woman wherever an exercise is drawn on both figures.')}</div>
  </>
  const after = <>
    <div className="muted small">{t('So the plan starts at the right place. Your answers stay with your own data.')}</div>
    <h4 className="sec">{t('Weeks since the birth')}</h4>
    <Stepper value={weeks} step={1} min={0} max={104} decimal={false} ariaLabel={t('Weeks since the birth')} onChange={setWeeks} />
    <h4 className="sec">{t('Birth')}</h4>
    <Segmented value={birth} onChange={setBirth} options={[{ value: 'vaginal', label: t('Vaginal') }, { value: 'csection', label: t('C-section') }]} />
    <h4 className="sec">{t('Has your doctor or midwife cleared you to exercise?')}</h4>
    <Segmented value={cleared ? 'yes' : 'no'} onChange={v => setCleared(v === 'yes')} options={[{ value: 'yes', label: t('Yes') }, { value: 'no', label: t('Not yet') }]} />
    <h4 className="sec">{t('Any of these right now?')}</h4>
    <Symptoms value={symptoms} onChange={setSymptoms} />
    {needsPhysio(symptoms) && <div className="plan-note" data-physio>{t(PHYSIO)}</div>}
    <div className="list" style={{ marginTop: 14 }}><div className="item" role="button" {...tappable(() => setBreastfeeding(v => !v))}>
      <Check checked={breastfeeding} onChange={setBreastfeeding} label={t('Breastfeeding')} />
      <div className="grow"><div className="tt">{t('Breastfeeding')}</div><div className="ss">{t('Only sets how fast a weight loss counts as gentle.')}</div></div>
    </div></div>
  </>
  const plan = <>
    <div className="muted small" data-start-phase={phase}>{postpartum
      ? t('You start in phase {0}, {1}. Each phase ends with a short check-in; it never moves on by date alone.', PHASES.indexOf(phase) + 1, t(PHASE[phase].n))
      : t('You start in phase {0}, {1}.', PHASES.indexOf(phase) + 1, t(PHASE[phase].n))}</div>
    <div style={{ marginTop: 10 }}><PhaseList at={phase} first /></div>
    <h4 className="sec">{t('Days a week')}</h4>
    <Segmented value={days} onChange={setDays} options={WOMENS_DAYS.map(n => ({ value: n, label: String(n) }))} />
    <div className="muted small" style={{ marginTop: 6 }}>{t('Walks on the days between: about {0} minutes a week in this phase.', PHASE[phase].walk)}</div>
    {preview.routines.map(r => <RoutinePreview key={r.id} routine={r} />)}
    <div className="muted small" style={{ marginTop: 10 }}>{t('Left out for now: crunches, sit-ups, planks, leg raises, jumping and running. They come back in the last phase.')}</div>
  </>
  const body = { you, birth: after, plan }[steps[step]]
  const title = { you: t('About you'), birth: t('After pregnancy'), plan: t('Your plan') }[steps[step]]
  return <div className="wd-fit" data-womens-setup={steps[step]}>
    <div style={{ flex: 'none' }}>
      <div className="wm-dots" aria-hidden="true">{steps.map((s, i) => <i key={s} className={i <= step ? 'on' : ''} />)}</div>
      <h3>{title}</h3>
    </div>
    <div key={steps[step]} className="wd-scroll sheet-scroll plan-build">{body}</div>
    <div className="wd-foot">
      <Button variant="primary" onClick={last ? start : forward}>{last ? t('Start program') : t('Next')}</Button>
      {step > 0 && <Button variant="plain" style={{ marginTop: 6 }} onClick={() => setStep(step - 1)}>{t('Back')}</Button>}
    </div>
  </div>
}
export const womensSetupSheet = postpartum => ui().openSheet(close => <Setup postpartum={postpartum} close={close} />)

/* ============================ Plan → Program ============================ */

/** The women's programs to start, above the splits; the one running says so. */
export function WomensPrograms() {
  const women = useStore(s => s.S.women)
  const running = women && PHASE[women.phase]
  const row = (key, name, sub, postpartum) => <div key={key} className="item" role="button" data-womens={key} {...tappable(() => womensSetupSheet(postpartum))}>
    <div className="grow">
      <div className="tt">{name}{running && !!women.intake?.born === postpartum && <span className="muted"> · {t('running')}</span>}</div>
      <div className="ss">{sub}</div>
    </div>
    <Icon name="chevronRight" className="menu-chev" />
  </div>
  return <>
    <h4 className="sec" style={{ marginTop: 18 }}>{t('For women')}</h4>
    <div className="list">
      {row('postpartum', t('After pregnancy'), t('A gentle return in 4 phases, starting with deep core and pelvic floor'), true)}
      {row('tone', t('Tone & strength'), t('Legs, glutes, back and core first, for beginners and up'), false)}
    </div>
  </>
}

/* ============================ check-in ============================ */

function Checkin({ close }) {
  const S = useStore(s => s.S)
  const w = S.women
  const [symptoms, setSymptoms] = useState([])
  const [feel, setFeel] = useState('right')
  const [cleared, setCleared] = useState(!!w?.intake?.cleared)
  if (!w) return null
  const reconnect = w.phase === 'reconnect'
  const r = checkinResult(w.phase, { symptoms, feel, cleared })
  const done = () => {
    update(s => {
      if (reconnect && s.women.intake) s.women.intake = { ...s.women.intake, cleared }
      put(s, applyCheckin(s, { symptoms, feel, cleared }, todayISO()))
    })
    close()
    ui().toast(r.stay ? t('Staying in {0}. The app asks again in {1} weeks.', t(PHASE[w.phase].n), STAY_WEEKS) : t('Phase {0}, {1}, starts with your next workout.', PHASES.indexOf(r.phase) + 1, t(PHASE[r.phase].n)))
  }
  return <div className="wd-fit" data-womens-checkin>
    <div style={{ flex: 'none' }}><h3>{t('Check-in: {0}', t(PHASE[w.phase].n))}</h3></div>
    <div className="wd-scroll sheet-scroll plan-build">
      <div className="muted small">{t('A quick check before the next phase. Staying where you are is always fine.')}</div>
      {reconnect && <>
        <h4 className="sec">{t('Has your doctor or midwife cleared you to exercise?')}</h4>
        <Segmented value={cleared ? 'yes' : 'no'} onChange={v => setCleared(v === 'yes')} options={[{ value: 'yes', label: t('Yes') }, { value: 'no', label: t('Not yet') }]} />
      </>}
      <h4 className="sec">{t('In the last two weeks, any of these?')}</h4>
      <Symptoms value={symptoms} onChange={setSymptoms} />
      <h4 className="sec">{t('How do the workouts feel?')}</h4>
      <Segmented value={feel} onChange={setFeel} options={[{ value: 'easy', label: t('Too easy') }, { value: 'right', label: t('About right') }, { value: 'hard', label: t('Hard') }]} />
      {r.physio && <div className="plan-note" data-physio><b>{t('Worth getting checked.')}</b> {t(PHYSIO)}</div>}
      <div className="goal-est" data-checkin-result={r.stay ? 'stay' : r.phase}>{r.stay
        ? t('You stay in {0} for {1} more weeks. The lifts keep progressing.', t(PHASE[w.phase].n), STAY_WEEKS)
        : t('Next: phase {0}, {1}.', PHASES.indexOf(r.phase) + 1, t(PHASE[r.phase].n))}</div>
    </div>
    <div className="wd-foot">
      <Button variant="primary" onClick={done}>{r.stay ? t('Stay in {0}', t(PHASE[w.phase].n)) : t('Start {0}', t(PHASE[r.phase].n))}</Button>
    </div>
  </div>
}
export const womensCheckinSheet = () => ui().openSheet(close => <Checkin close={close} />)

/* ============================ Home ============================ */

const endSheet = () => confirmSheet({
  title: t('End the program?'),
  message: t('Its routines and your weekly plan stay as ordinary ones. Your workouts stay as they are.'),
  confirmText: t('End program'), danger: true,
  onConfirm: () => update(s => { s.women = endWomens(s).women }),
})

/** Home's card while a women's program runs: the phase, the next workout, the check-in when due. */
export function WomensCard() {
  const S = useStore(s => s.S)
  const st = useMemo(() => phaseStatus(S), [S])
  const next = useMemo(() => nextRoutine(S), [S])
  if (!st) return null
  const p = PHASE[st.phase]
  const menu = () => menuSheet({
    title: t(p.n),
    items: [
      { icon: 'clipboard', label: t('Check in now'), sub: t('Move on, or stay, before the weeks are up'), onClick: womensCheckinSheet },
      { icon: 'pencil', label: t('Change the setup'), sub: t('Your answers and days a week'), onClick: () => womensSetupSheet(!!S.women.intake?.born) },
      { icon: 'xmark', label: t('End program'), danger: true, onClick: endSheet },
    ],
  })
  return <div className="card wm-card" data-womens-card={st.phase}>
    <div className="row between" style={{ marginBottom: 8 }}>
      <div style={{ minWidth: 0 }}>
        <div className="eyebrow">{t('Phase {0} · {1}', PHASES.indexOf(st.phase) + 1, t(p.n))}</div>
        <div className="small muted">{st.weeks ? t('Week {0} of {1}', st.week, st.weeks) : t('Week {0}', st.week)} · {tn('{0} workout', '{0} workouts', st.done)}</div>
      </div>
      <button className="iconbtn" style={{ width: 30, height: 30, fontSize: 15 }} onClick={menu} aria-label={t('Program options')}><Icon name="more" /></button>
    </div>
    {st.weeks > 0 && <div className="wm-bar" aria-hidden="true"><i style={{ width: Math.min(100, Math.round(100 * (st.due ? 1 : (st.week - 1) / st.weeks))) + '%' }} /></div>}
    {st.due && <div className="plan-note" style={{ marginBottom: 10 }} data-checkin-due>
      <div>{st.phase === 'reconnect' ? t('Time for a check-in: are you cleared to start training?') : t('{0} is done. A short check-in opens the next phase.', t(p.n))}</div>
      <Button size="sm" variant="tinted" style={{ marginTop: 8 }} onClick={womensCheckinSheet}>{t('Check in')}</Button>
    </div>}
    {next ? <div className="gen-tile kind next-tile" style={{ '--kind': 'var(--acc)' }} role="button" aria-label={t('Start {0}', next.name)} data-womens-next {...tappable(() => startFlow([next.id]))}>
      <div className="row" style={{ gap: 10 }}>
        <span className="wm-stack">{next.ex.slice(0, 3).map((e, i) => <Thumb key={i} ex={exOr(e.id)} />)}</span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="tt">{next.name}</div>
          <div className="ss" style={{ marginTop: 2 }}>{tn('{0} exercise', '{0} exercises', next.ex.length)}</div>
        </div>
        <span className="tag wm-tag">{t('Start')}</span>
      </div>
    </div> : <div className="muted small">{t('This phase has no routines left. Set the program up again from Plan.')}</div>}
    {!st.due && st.weeks > 0 && st.week === st.weeks && st.left > 0 && <div className="muted small" style={{ marginTop: 10 }} data-checkin-left>{t('Workouts to go before the check-in: {0}.', st.left)}</div>}
    <div className="muted small" style={{ marginTop: 10 }}>{t('Walking goal in this phase: about {0} minutes a week.', p.walk)}</div>
  </div>
}
