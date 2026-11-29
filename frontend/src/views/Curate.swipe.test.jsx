// @vitest-environment happy-dom
// Your list: a swipe toward the start takes a lift off it, with an Undo; the other side does nothing.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { closeOpenRow } from '../lib/use-swipe-row.js'
import { decide, groupPool, listOf, onList, verdictOf } from '../lib/curate.js'
import { exerciseNameFor } from '../lib/i18n.js'
import Curate from './Curate.jsx'

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(), useLocation: () => ({ state: null }),
  useParams: () => ({ group: 'list' }), useSearchParams: () => [new URLSearchParams(), vi.fn()],
}))
vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))
const detail = vi.hoisted(() => vi.fn())
vi.mock('../sheets.jsx', () => ({ exerciseDetailSheet: detail }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, widthSpy
const S = () => useStore.getState().S
function mount(extra = {}) {
  useStore.setState({ S: { ...structuredClone(DEF), ...extra }, user: null })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(<Curate />))
}
const rowOf = ex => [...host.querySelectorAll('.swrow')].find(r => r.querySelector('.tt').textContent === exerciseNameFor(ex))
const chest = () => listOf(S())[0].list
function pointer(target, type, x) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(e, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: 300 })
  act(() => { target.dispatchEvent(e) })
}
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
function swipe(el, x0, x1) {
  pointer(el, 'pointerdown', x0)
  pointer(el, 'pointermove', (x0 + x1) / 2)
  pointer(el, 'pointermove', x1)
  pointer(el, 'pointerup', x1)
  click(el)
  act(() => vi.advanceTimersByTime(800))
}
const undo = () => act(() => useUI.getState().runToastAction())

beforeEach(() => {
  vi.useFakeTimers()
  detail.mockClear()
  document.documentElement.dir = 'ltr'
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null })
  widthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360)
})
afterEach(() => {
  closeOpenRow(true)
  act(() => root.unmount()); host.remove()
  widthSpy.mockRestore()
  vi.clearAllTimers(); vi.useRealTimers()
})

it('a swipe takes a popular lift off the list without opening it, and Undo puts it back where it was', () => {
  mount()
  const before = chest().map(x => x.id), ex = chest()[1]
  swipe(rowOf(ex), 330, 40)
  expect(chest().map(x => x.id)).not.toContain(ex.id)
  expect(verdictOf(S(), ex.id)).toBe('drop')
  expect(rowOf(ex)).toBeUndefined()
  expect(detail).not.toHaveBeenCalled()
  undo()
  expect(verdictOf(S(), ex.id)).toBe(null)
  expect(chest().map(x => x.id)).toEqual(before)
})

it('a lift you starred goes back to starred on Undo', () => {
  mount()
  const ex = chest()[0]
  act(() => useStore.getState().update(s => { decide(s, ex.id, 'keep') }))
  swipe(rowOf(ex), 330, 40)
  expect(chest().map(x => x.id)).not.toContain(ex.id)
  undo()
  expect(verdictOf(S(), ex.id)).toBe('keep')
})

it('a lift from outside the popular ones comes off by forgetting its star, not dropped', () => {
  mount()
  const ex = groupPool(S(), listOf(S())[0].id).find(x => !onList(x))
  act(() => useStore.getState().update(s => { decide(s, ex.id, 'keep') }))
  expect(onList(ex)).toBe(false)
  swipe(rowOf(ex), 330, 40)
  expect(verdictOf(S(), ex.id)).toBe(null)
  undo()
  expect(verdictOf(S(), ex.id)).toBe('keep')
})

it('Undo leaves a choice made since alone', () => {
  mount()
  const ex = chest()[0]
  swipe(rowOf(ex), 330, 40)
  act(() => useStore.getState().update(s => { decide(s, ex.id, 'keep') }))
  undo()
  expect(verdictOf(S(), ex.id)).toBe('keep')
})

it('a short swipe opens the row and its Remove button takes the lift off', () => {
  mount()
  const ex = chest()[0]
  swipe(rowOf(ex), 330, 250)
  expect(chest()[0].id).toBe(ex.id)
  const btn = rowOf(ex).querySelector('.swpane.del button')
  expect(btn.textContent).toBe('Remove')
  click(btn)
  act(() => vi.advanceTimersByTime(800))
  expect(verdictOf(S(), ex.id)).toBe('drop')
})

it('the other way does nothing, and dropped lifts and Swipe actions off have no swipe', () => {
  mount()
  const ex = chest()[0]
  swipe(rowOf(ex), 60, 330)
  expect(chest()[0].id).toBe(ex.id)
  act(() => useStore.getState().update(s => { decide(s, ex.id, 'drop') }))
  expect(host.querySelectorAll('#yl-dropped .item')).toHaveLength(1)
  expect(host.querySelectorAll('#yl-dropped .swrow')).toHaveLength(0)
  act(() => useStore.getState().update(s => { s.wc = { ...s.wc, swipeSets: false } }))
  expect(host.querySelectorAll('.swrow')).toHaveLength(0)
  expect(host.querySelectorAll('.item').length).toBeGreaterThan(10)
})
