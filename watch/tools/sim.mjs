#!/usr/bin/env node
// The watch app in the Zepp OS simulator, with a fake phone in place of Gadgetbridge and openGym:
// what the phone would send goes in by hand, what the watch sends comes out. Drives the simulator
// over its DevTools port, without its window. Node 22 or newer.
//
//   node watch/tools/sim.mjs push            builds a --dev copy with the fake phone and puts it on the
//                                            simulated watch; keeps running, and pushes again on each
//                                            change under watch/app. ZEUS: the zeus command.
//   node watch/tools/sim.mjs send <json>     a message as if from the phone ({"t":"st",...}; k "sim"
//                                            when left out)
//   node watch/tools/sim.mjs press <name>    a button, by the names of watch.py act
//   node watch/tools/sim.mjs got [n]         the last n messages from the watch (default 5)
//   node watch/tools/sim.mjs shot <out.png>  the watch's screen
//   node watch/tools/sim.mjs pic <name> <png>…  a how-to the watch asked for, its frames, as the phone
//                                            sends it (each frame shown for half a second)
//
// The simulator must be running with a watch started (its Emulator button) and signed in to a Zepp
// account. Messages the phone sends are in README.md ("Messages"); `phone.mjs sent` prints real ones.
import { cpSync, existsSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, watch, writeFileSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const APP = join(here, '..', 'app')
const [cmd, ...args] = process.argv.slice(2)
const die = msg => { console.error(msg); process.exit(1) }
const sleep = ms => new Promise(r => setTimeout(r, ms))

const portFile = join(homedir(), 'Library', 'Application Support', 'simulator', 'DevToolsActivePort')

// One DevTools session on the page titled `title`; with worker, on its first worker instead.
async function devtools(title, worker) {
  if (!existsSync(portFile)) die('The Zepp OS simulator is not running.')
  const port = readFileSync(portFile, 'utf8').split('\n')[0]
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.title === title)
  if (!target) die(title === 'app-side-service' ? 'No watch app running in the simulator: sim.mjs push.' : 'The simulator has no window.')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('DevTools refused the connection')) })
  let id = 0
  const waiting = {}
  const attached = []
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.method === 'Target.attachedToTarget') attached.push(m.params.sessionId)
    if (m.id) waiting[m.id]?.(m)
  }
  const call = (method, params, sessionId) => new Promise(ok => { waiting[++id] = ok; ws.send(JSON.stringify({ id, method, params, sessionId })) })
  let session
  if (worker) {
    await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    for (let i = 0; i < 20 && !attached.length; i++) await sleep(100)
    if (!attached.length) die('The watch app has no phone side running: sim.mjs push.')
    session = attached[attached.length - 1]
  }
  return {
    call: (method, params) => call(method, params, session),
    async eval(expr) {
      const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, session)
      if (r.result?.exceptionDetails) die('In the simulator: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text))
      return r.result?.result?.value
    },
    close: () => ws.close()
  }
}

async function phone(expr) {
  const d = await devtools('app-side-service', true)
  if (!(await d.eval('typeof fakePhone'))?.startsWith('object')) die('This build has no fake phone: sim.mjs push.')
  const v = await d.eval(expr)
  d.close()
  return v
}

// A copy of the app as a --dev build, with the fake phone as its phone side.
function copyApp(to) {
  for (const f of ['app.js', 'app.json', 'package.json', 'app-side', 'assets', 'lib', 'page']) cpSync(join(APP, f), join(to, f), { recursive: true })
  writeFileSync(join(to, 'lib', 'dev.js'), 'export const DEV = true\n')
  cpSync(join(here, 'sim', 'app-side.js'), join(to, 'app-side', 'index.js'))
}

switch (cmd) {
  case 'push': {
    const dir = mkdtempSync(join(tmpdir(), 'opengym-sim-'))
    copyApp(dir)
    if (existsSync(join(APP, 'node_modules'))) cpSync(join(APP, 'node_modules'), join(dir, 'node_modules'), { recursive: true })
    // zeus asks for the simulator's host and the device: the defaults, then stdin stays open.
    const z = spawn(process.env.ZEUS || 'zeus', ['dev', '-t', 'bip6'], { cwd: dir, stdio: ['pipe', 'inherit', 'inherit'] })
    z.on('error', () => die('No zeus: set ZEUS to the zeus command of @zeppos/zeus-cli.'))
    setTimeout(() => z.stdin.write('\n'), 3000)
    setTimeout(() => z.stdin.write('\n'), 6000)
    let soon = null
    watch(APP, { recursive: true }, () => { clearTimeout(soon); soon = setTimeout(() => copyApp(dir), 300) })
    const stop = () => { z.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(0) }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    z.on('exit', stop)
    break
  }
  case 'send': {
    let msg
    try { msg = JSON.parse(args.join(' ')) } catch { die('send takes JSON, e.g. {"t":"st","a":0}') }
    if (msg.t === 'st' && msg.k === undefined) msg.k = 'sim'
    await phone(`fakePhone.send(${JSON.stringify(JSON.stringify(msg))}), true`)
    break
  }
  case 'press':
    if (!args[0]) die('press takes a button name, e.g. log')
    // A --dev build takes "A" and a name as a press (page/index.js).
    await phone(`fakePhone.send(${JSON.stringify('A' + args[0])}), true`)
    break
  case 'pic': {
    if (!args[1]) die('pic takes the name the watch asked for and PNG files, its frames')
    const frames = args.slice(1).map(f => readFileSync(f))
    const bytes = Buffer.concat(frames)
    const head = { t: 'pi', n: args[0], z: bytes.length, f: frames.map(b => b.length), d: frames.map(() => 500), s: frames[0].readUInt32BE(16) }
    await phone(`fakePhone.send(${JSON.stringify(JSON.stringify(head))}), true`)
    // As the phone does (frontend/src/lib/watch-pics.js): "D", where it goes, up to 3000 bytes.
    for (let at = 0; at < bytes.length; at += 3000) {
      const part = bytes.subarray(at, at + 3000)
      const p = Buffer.alloc(5 + part.length)
      p[0] = 68
      p.writeUInt32LE(at, 1)
      part.copy(p, 5)
      await phone(`fakePhone.sendBytes(${JSON.stringify(p.toString('base64'))}), true`)
    }
    break
  }
  case 'got': {
    const n = Number(args[0]) || 5
    const got = await phone(`fakePhone.got.slice(-${n})`)
    for (const [t, s] of got) console.log(new Date(t).toISOString().slice(11, 23), s)
    break
  }
  case 'shot': {
    if (!args[0]) die('shot takes the file to write, e.g. out.png')
    const downloads = join(homedir(), 'Downloads')
    const before = Date.now()
    const d = await devtools('Huami OS Simulator')
    // Its Screenshot button, then the dialog's: the image goes to ~/Downloads.
    await d.eval(`[...document.querySelectorAll('*')].filter(e => e.children.length === 0 && e.textContent.trim() === 'Screenshot').pop()?.parentElement.click()`)
    const pt = await d.eval(`(() => { const e = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && e.textContent.trim() === 'Screenshot').pop(); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y - 20] })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await d.call('Input.dispatchMouseEvent', { type, x: pt[0], y: pt[1], button: 'left', clickCount: 1 })
    await sleep(800)
    await d.eval(`[...document.querySelectorAll('button')].find(b => /ScreenShoot/.test(b.textContent))?.click()`)
    d.close()
    let file = null
    for (let i = 0; i < 20 && !file; i++) {
      await sleep(300)
      file = readdirSync(downloads).filter(f => /^zepp_screenshot_\d+\.png$/.test(f)).map(f => join(downloads, f)).find(f => statSync(f).mtimeMs >= before - 1000)
    }
    if (!file) die('No screenshot came: is a watch started in the simulator?')
    renameSync(file, args[0])
    console.log(args[0])
    break
  }
  default:
    die('usage: sim.mjs push|send|press|got|shot|pic (see the top of the file)')
}
