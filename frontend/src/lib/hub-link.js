// The health hub upload (android: HubPlugin, HubUploader). The phone sends workouts, the watch
// database Gadgetbridge exports and the weigh-ins in Health Connect to the owner's own hub. All
// of it happens natively, on a schedule, so it keeps going while the app is closed; this side
// only nudges it when the app comes to the front, so what was just logged is not half an hour
// late. Off until a hub is set, and absent everywhere but the Android app.
import { MOBILE, isAndroid, onAppActive } from './mobile.js'

// Wrapped in an object, as in health-sync.js: a Capacitor plugin proxy answers `then`, so a
// promise resolved with the bare proxy never settles.
let pluginP = null
const plugin = () => pluginP || (pluginP = (async () => {
  if (!MOBILE || !(await isAndroid())) return null
  const { registerPlugin } = await import('@capacitor/core')
  return { Hub: registerPlugin('Hub') }
})().catch(() => null))

// What each part did: { configured, workouts, watch, body }, or null where there is no hub link.
export async function hubSyncNow() {
  const p = await plugin()
  if (!p) return null
  try { return await p.Hub.syncNow() } catch (e) { return null }
}

export async function hubStatus() {
  const p = await plugin()
  if (!p) return null
  try { return await p.Hub.status() } catch (e) { return null }
}

// At launch and whenever the app returns to the front. A minute apart at most: the state file is
// written a moment after a change, and nothing here is worth a request per tap.
const MIN_GAP_MS = 60 * 1000
let last = 0
export function initHubLink(now = () => Date.now()) {
  const nudge = () => {
    if (now() - last < MIN_GAP_MS) return
    last = now()
    hubSyncNow()
  }
  nudge()
  onAppActive(nudge)
}

// For tests.
export function _resetHubLink() { pluginP = null; last = 0 }
