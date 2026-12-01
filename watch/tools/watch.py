#!/usr/bin/env python3
"""Drive the openGym watch app from a computer, through the Gadgetbridge debug build (adb only).
Environment: WATCH_DEVICE, the watch's address; WATCH_SERIAL, the phone's adb serial.
watch.py shot [out.bmp] | install <zab> | act <name>  (act needs an app built with tools/build.sh --dev)"""
import base64, os, re, subprocess, sys, time
P = 'nodomain.freeyourgadget.gadgetbridge'
DEV = os.environ.get('WATCH_DEVICE', '')
DIR = f'/sdcard/Android/data/{P}/files'
SERIAL = os.environ.get('WATCH_SERIAL', '')

def adb(*a):
    r = subprocess.run(['adb', *(['-s', SERIAL] if SERIAL else []), *a], capture_output=True, text=True)
    if r.returncode: sys.exit(r.stderr or r.stdout)
    return r.stdout

def receiver(action, *extra):
    out = adb('shell', 'am', 'broadcast', '-n', f'{P}/.debugbridge.AdbReceiver', '-a', f'{P}.adb.{action}', '--es', 'device', DEV, *extra)
    m = re.search(r'data="([^"]*)"', out)
    res = m.group(1) if m else out.strip()
    if not res.startswith('ok'): sys.exit(res)
    return res

def message(body):
    out = adb('shell', 'am', 'broadcast', '-a', f'{P}.command.SEND_WATCH_APP_MESSAGE', '-p', P, '--es', 'device', DEV, '--es', 'appId', '3266002', '--es', 'payload', base64.b64encode(body).decode())
    if 'completed' not in out: sys.exit(out)

def shots():
    return set(re.findall(r'screenshot_[\d-]+\.bmp', adb('shell', 'ls', DIR)))

def shot(out='watch.bmp'):
    before = shots()
    receiver('SCREENSHOT')
    for _ in range(40):
        time.sleep(0.5)
        new = sorted(shots() - before)
        if new:
            time.sleep(0.5)
            adb('pull', f'{DIR}/{new[-1]}', out)
            adb('shell', 'rm', f'{DIR}/{new[-1]}')
            png = os.path.splitext(out)[0] + '.png'
            subprocess.run(['sips', '-s', 'format', 'png', out, '--out', png], capture_output=True)
            return print(png)
    sys.exit('no screenshot arrived in 20 s')

def install(zab):
    adb('push', zab, f'{DIR}/watch-test.zab')
    try:
        print(receiver('INSTALL', '--es', 'file', 'watch-test.zab'))
        time.sleep(10)
    finally:
        adb('shell', 'rm', '-f', f'{DIR}/watch-test.zab')

cmd, args = (sys.argv[1], sys.argv[2:]) if len(sys.argv) > 1 else ('', [])
todo = {'shot': shot, 'install': install, 'act': lambda a: message(b'A' + a.encode())}
if cmd not in todo or not DEV: sys.exit(__doc__)
todo[cmd](*args)
