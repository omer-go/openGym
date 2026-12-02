// Android: whether the app itself is on screen. The watch link shows a hidden page as visible for
// a moment so that it answers (WatchLinkPlugin.java); document.hidden says "visible" then, while
// the end of a rest is still the native alarm's to announce.
import { MOBILE, isAndroid } from './mobile.js'

let front = true
export const appInFront = () => front

if (MOBILE) {
  (async () => {
    if (!(await isAndroid())) return
    const { App } = await import('@capacitor/app')
    App.addListener('appStateChange', ({ isActive }) => { front = isActive })
  })().catch(() => {})
}
