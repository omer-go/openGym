import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { MOBILE } from './lib/mobile.js'
import { useStore } from './store/useStore.js'
import { startMediaSync } from './lib/media-sync.js'
import { startNativeKeyboard } from './lib/native-keyboard.js'
import './index.css'

// App.jsx restores per-route scroll itself; the browser's own attempt races it.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

createRoot(document.getElementById('root')).render(
  <StrictMode><App /></StrictMode>
)

// The photos and videos of custom exercises, in every build (the phone and the demo included):
// uploads of what the server lacks, the local clean-up, and the plan's files kept offline.
startMediaSync(useStore)

// Android 15 does not resize the page for the soft keyboard; the app says how much it covers and
// this keeps the focused field above it. Idle everywhere else.
startNativeKeyboard()

// For watch/tools/phone.mjs, which drives the app over adb and the WebView's DevTools: the stores,
// starting and dropping a workout, and the watch link. Only page code and adb can reach it.
if (MOBILE) {
  Promise.all([import('./lib/watch-bridge.js'), import('./sheets.jsx'), import('./store/useUI.js')]).then(([w, sh, ui]) => {
    globalThis.openGymDebug = {
      useStore, useUI: ui.useUI, beginWorkout: sh.beginWorkout,
      discard: () => { useStore.getState().update(s => { s.active = null }); ui.useUI.getState().stopRest(); ui.useUI.getState().stopWork?.() },
      injectWatch: w.injectWatch, watchSent: w.watchSent, setWatchConfig: w.setWatchConfig
    }
  }).catch(() => {})
}

// Not in the mobile build: the native shell already serves everything from disk.
if (!MOBILE && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {})
  // The plan's exercise media, kept by the worker for a workout opened without a network (#281).
  // It only fetches ahead while the page runs as the installed app; a tab keeps what it has shown.
  import('./lib/media-prefetch.js').then(m => m.startMediaPrefetch(useStore)).catch(() => {})
}
