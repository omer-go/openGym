# openGym on the watch

A small Zepp OS app that shows the current set of the workout running on the phone and logs it.
The workout stays on the phone. Android only, through
[Gadgetbridge](https://gadgetbridge.org), with no Zepp account or cloud at run time. Same license
as the rest of openGym.

Built for the Amazfit Bip 6 (390×450).

## What it needs

- A Gadgetbridge with watch app messages
  ([pull request 7290](https://codeberg.org/Freeyourgadget/Gadgetbridge/pulls/7290)), connected to
  the watch, and "Allow watch app messages" on in its Intent API settings.
- openGym for Android, with the watch turned on in Settings and its Bluetooth address filled in.

## Layout

    app/            the Zepp OS app
      lib/outbox.js   what the watch knows and still owes the phone
      lib/wire.js     frames and UTF-8
      page/index.js   the screen
    test/           node --test watch/test/*.mjs
    tools/          build.sh, watch.py
    gadgetbridge/   a debug-only patch that lets adb install this app and take screenshots

The phone side is `frontend/src/lib/watch-link.js` (rules), `watch-bridge.js` (wiring) and
`WatchLink*.java` in `frontend/android`.

## Build

    watch/tools/build.sh          # ZEUS=/path/to/zeus when it is not on the PATH
    watch/tools/build.sh --dev    # also takes button presses sent over adb

Never hand out a `--dev` build. Open the `.zab` from `watch/app/dist` with Gadgetbridge, or use
`watch.py install`. Installing closes the app on the watch; open it again.

`tools/watch.py` needs a debug build of Gadgetbridge with `gadgetbridge/adb-debug.patch`. The patch
only accepts this app, never firmware, and only from adb. Set `WATCH_DEVICE` (the watch's address)
and `WATCH_SERIAL` (the phone's adb serial):

    watch.py shot out.bmp | install app.zab | act w+   (w- r+ r- log, e0 to e5; act needs --dev)

## Messages

JSON in UTF-8. Watch to phone:

    {"t":"hi"}                              show me what is current
    {"t":"log", k, id, s, w, r, e, ek}      log set s

`k` is a secret the phone made up and hands to the watch, so another app on the phone cannot log
sets; `id` is at most 40 of `A-Z a-z 0-9 _ -`; `e` is the rating or null, `ek` which kind it is.

Phone to watch: `{"t":"st", k, a, ...}`, with `a` 0 for no workout, 1 for a set to do, 2 when all
are done. With `a` 1:

| | |
|---|---|
| `s` | the set: session, exercise index, exercise id, set index, set count, joined by `\|` |
| `x` | exercise name |
| `n` | [set, of], warm-ups counted apart; `wu` 1 for a warm-up |
| `p` | [exercise, of] |
| `no` | 1: log this one on the phone. The fields below are then left out |
| `w`, `ws` | weight and its step |
| `r`, `rs` | reps and their step; `side` 1: both sides together |
| `ek`, `e` | `rir`, `rpe` or `none`, and the rating already there |
| `u`, `bw` | unit; 1 for bodyweight |

It also carries `ack: id` for a saved set or `rej: [id, reason]`: `done` already ticked, `stale`
the sets changed, `over` another or no workout, `phone` log it there, `bad` values.

## When a set counts as saved

Only once the phone says so. The watch writes the set to a file before sending it and sends it
again until it gets `ack` or `rej`. The phone sends `ack` only after its own save reached the disk,
and remembers the last 50 ids, so a repeat is confirmed and not logged twice.

## Frames

Between the watch app and Gadgetbridge, 16 bytes little-endian and then the body: u8 1, u8 1,
u16 type (1 open, 2 close, 4 message), u16 watch port 20, u16 phone port, u32 app id 3266002,
u32 0. The watch opens with port 0; the answer names the port to use. At most 3,584 body bytes go
to the watch at once.

Gadgetbridge tells openGym with a broadcast, and a watch message that arrives while the phone is
out of reach is lost. That is why the watch keeps and repeats.
