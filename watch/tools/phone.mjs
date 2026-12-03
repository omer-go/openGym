#!/usr/bin/env node
// Drives the openGym Android app from the computer, over adb and the debug WebView's DevTools,
// without touching its screen. Needs a debug build (its WebView can be inspected) and
// globalThis.openGymDebug (frontend/src/main.jsx). Node 22 or newer: fetch and WebSocket built in.
//
//   OPENGYM_SERIAL=<adb serial> node watch/tools/phone.mjs <command>
//
//   sent [n]          the last n messages the app sent to the watch (default 3), secret left out
//   active            the workout running: name, exercises, sets done
//   events            follows the log: what the app and a --dev watch build report
//   eval <js>         any expression in the page, awaited, printed as JSON
//   watch <json>      a message as if from the watch, then what was sent back. Past the secret.
//   start [routine]   starts a workout (a routine id, or none for freestyle), no weigh-in
//   discard           drops the running workout
//   open              opens the app
//   link              turns the watch link on with a made-up address (an emulator has no watch)
//
// Only `sent`, `active`, `events`, `eval` and `watch {"t":"hi"}` run on a real phone. The rest
// changes the workout data, or takes the screen, so it runs on an emulator only (a serial
// "emulator-…"): a phone's openGym holds someone's history.
import { execFileSync, spawn } from 'node:child_process'

const PKG = process.env.OPENGYM_PKG || 'ch.duartesantos.opengym.test'
const SERIAL = process.env.OPENGYM_SERIAL
const [cmd, ...args] = process.argv.slice(2)

function die(msg) { console.error(msg); process.exit(1) }
if (!cmd) die('usage: phone.mjs sent|active|events|eval|watch|start|discard|open (see the top of the file)')
if (!SERIAL) die('Set OPENGYM_SERIAL to the adb serial (adb devices).')
const emulator = SERIAL.startsWith('emulator-')
const adb = (...a) => execFileSync('adb', ['-s', SERIAL, ...a], { encoding: 'utf8' }).trim()

function onlyOnEmulator(what) {
  if (!emulator) die(`${what} changes the app's data or screen: emulator only, not ${SERIAL}.`)
}

async function page(expr) {
  const pid = adb('shell', 'pidof', PKG).split(/\s+/)[0]
  if (!pid) die(`${PKG} is not running on ${SERIAL}.` + (emulator ? ' phone.mjs open starts it.' : ''))
  const sock = `webview_devtools_remote_${pid}`
  if (!adb('shell', 'cat', '/proc/net/unix').includes('@' + sock)) die(`No inspectable WebView in ${PKG}: a release build?`)
  const port = adb('forward', 'tcp:0', 'localabstract:' + sock)
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
    const target = targets.find(t => t.type === 'page')
    if (!target) die('The WebView has no page.')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('DevTools refused the connection')) })
    const reply = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('no answer in 15 s')), 15000)
      ws.onmessage = e => {
        const m = JSON.parse(e.data)
        if (m.id === 1) { clearTimeout(timer); ok(m) }
      }
      ws.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate',
        params: { expression: `(async () => { const D = globalThis.openGymDebug; if (!D) throw new Error('no openGymDebug: an older build'); return ${expr} })()`, awaitPromise: true, returnByValue: true }
      }))
    })
    ws.close()
    if (reply.result?.exceptionDetails) die('In the page: ' + (reply.result.exceptionDetails.exception?.description || reply.result.exceptionDetails.text))
    return reply.result?.result?.value
  } finally {
    try { adb('forward', '--remove', 'tcp:' + port) } catch { /* gone already */ }
  }
}

const show = v => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2))
const sentAfter = at => `D.watchSent().filter(([t]) => t >= ${at}).map(([t, j]) => [new Date(t).toISOString().slice(11, 23), JSON.parse(j)])`

switch (cmd) {
  case 'sent': {
    const n = Number(args[0]) || 3
    show(await page(`D.watchSent().slice(-${n}).map(([t, j]) => [new Date(t).toISOString().slice(11, 23), JSON.parse(j)])`))
    break
  }
  case 'active':
    show(await page(`(a => a && { name: a.name, cur: a.cur, entries: a.entries.map(e => [e.id, e.sets.filter(s => s.done).length + '/' + e.sets.length]) })(D.useStore.getState().S.active)`))
    break
  case 'eval':
    show(await page(args.join(' ')))
    break
  case 'watch': {
    let msg
    try { msg = JSON.parse(args.join(' ')) } catch { die('watch takes JSON, e.g. {"t":"hi"}') }
    if (msg.t !== 'hi') onlyOnEmulator(`A "${msg.t}" message`)
    const at = Date.now() - 1000
    show(await page(`D.injectWatch(${JSON.stringify(msg)}).then(() => new Promise(r => setTimeout(r, 600))).then(() => ${sentAfter(at)})`))
    break
  }
  case 'start':
    onlyOnEmulator('start')
    await page(`(D.beginWorkout(${args[0] ? JSON.stringify([args[0]]) : '[]'}, null), true)`)
    show(await page(`D.useStore.getState().S.active?.name ?? null`))
    break
  case 'discard':
    onlyOnEmulator('discard')
    show(await page(`(D.discard(), location.hash = '#/home', D.useStore.getState().S.active)`))
    break
  case 'link':
    onlyOnEmulator('link')
    show(await page(`D.setWatchConfig({ enabled: true, device: '02:00:00:00:00:01' })`))
    break
  case 'open':
    onlyOnEmulator('open')
    execFileSync('adb', ['-s', SERIAL, 'shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1'], { stdio: 'ignore' })
    break
  case 'events': {
    // Capacitor/Console carries console.* of the page, [watch] the --dev watch build's reports.
    const p = spawn('adb', ['-s', SERIAL, 'logcat', '-v', 'time', '-T', '1', 'Capacitor/Console:I', '*:S'], { stdio: ['ignore', 'pipe', 'inherit'] })
    p.stdout.setEncoding('utf8')
    let rest = ''
    p.stdout.on('data', d => {
      const lines = (rest + d).split('\n')
      rest = lines.pop()
      for (const l of lines) if (l.includes('[watch]')) console.log(l.replace(/^(\S+ \S+).*?\[watch\] /, '$1 '))
    })
    break
  }
  default:
    die('unknown command: ' + cmd)
}
