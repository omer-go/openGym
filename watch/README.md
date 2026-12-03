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
- For the buzz when a workout starts (below): Gadgetbridge with notification access, and openGym's
  notifications allowed.

## The buzz when a workout starts

The phone cannot open an app on the watch. When a workout starts on the phone, openGym posts a
notice, "Workout started / Open openGym on the watch", that Gadgetbridge passes on to the watch.
Gadgetbridge drops notices posted while the phone's screen is on, so the notice waits until the
screen goes off: the watch buzzes once the phone is locked and put away. It is taken back, posted or
still waiting, when the watch app opens (its `hi`), when the workout ends, and when the watch is
turned off in Settings.

## Layout

    app/            the Zepp OS app
      lib/outbox.js   what the watch knows and still owes the phone
      lib/pics.js     exercise how-tos the phone sends, kept in files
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

    watch.py shot out.bmp | install app.zab | act adj   (see below; act needs --dev)

`act` presses a button by its name: `e0`…`e5` the rating, `log` (logs without one), `adj` opens the
Change screen with `w±`/`r±` and `ok`, `menu` opens the menu with `back`, `norir` and `fix`,
`skipwu` skips a warm-up, and on the rest screen `more` (+15 s), `go` (Resume) and `skip`. `fix`
opens Fix (also from the "✓ … · fix" line, `lnfix` on the set screen), with `fw±`/`fr±`,
`fe0`…`fe5`, `undo` and `fixok`. For a timed hold, `start` starts it, then `hdone` or `hcancel`.
The menu also has `list` (the exercises, `go0`, `go1`… to pick one), `older` (sets done, `old0`,
`old1`… to fix one), `addset`, `skipset` and `finish`. An exercise with no set left has `add<i>`;
Finish? has `finok`, the summary `sumok`, today's workout `start`, "No workout yet" `again`.
`swl`, `swr`, `swu` and `swd` swipe left, right, up and down. A release build ignores it.

## Messages

JSON in UTF-8. Watch to phone:

    {"t":"hi"}                              show me what is current
    {"t":"log", k, id, s, w, r, e, ek}      log set s
    {"t":"fix", k, id, s, w, r, e, ek}      change set s, already done; e null takes the rating away
    {"t":"undo", k, id, s}                  untick set s
    {"t":"skip", k, id, s}                  remove warm-up s
    {"t":"rest", k, id, r, a}               add a seconds to rest r, or skip it with a 0
    {"t":"rest", k, id, r, a, x:1}          resume paused rest r, then add a (a 0 is no skip here)
    {"t":"pk", k, x}                        the next set of exercise x (x: session|index|exercise id)
    {"t":"go", k, id, x}                    make exercise x the one to do (the watch no longer sends it)
    {"t":"add", k, id, x}                   add a set to exercise x, and make it the one to do
    {"t":"fin", k, id, x}                   finish workout x (its session id)
    {"t":"start", k, id, r}                 start today's workout: r the routine ids, joined by ','
    {"t":"old", k}                          the last sets done, for Fix
    {"t":"pic", k, n}                       how-to n of an exercise (its frames)

`k` is a secret the phone made up and hands to the watch, so another app on the phone cannot log
sets; `id` is at most 40 of `A-Z a-z 0-9 _ -`; `e` is the rating or null, `ek` which kind it is.

Phone to watch: `{"t":"st", k, a, ...}`, with `a` 0 for no workout, 1 for a set to do, 2 when all
are done. With `a` 1:

| | |
|---|---|
| `s` | the set: session, exercise index, exercise id, set index, set count, joined by `\|`; for one side of a left/right row a sixth part, `L` or `R` |
| `sd` | `L` or `R`: that side, with its own `w`, `r` and rating. Left comes first, then Right with Left's values where they were the same |
| `x` | exercise name |
| `n` | [set, of], warm-ups counted apart; `wu` 1 for a warm-up |
| `p` | [exercise, of] |
| `no` | 1: log this one on the phone (drop sets, rest-pause, stretches, cardio). The fields below are then left out |
| `tm` | 1: a timed hold. `r` is then seconds (to hold, or held), `rs` 5, `ek` `none` |
| `w`, `ws` | weight and its step |
| `r`, `rs` | reps and their step; `side` 1: both sides together, in one number |
| `ek`, `e` | `rir`, `rpe` or `none`, and the rating already there |
| `u`, `bw` | unit; 1 for bodyweight |
| `g` | the muscle group, for its colour; left out when the exercise has none |
| `l` | [w, r, rating] of the same set last time, `null` for none; left out for a warm-up |

With `a` 1 or 2 it also carries `f`, the last set done that the watch could have logged (the one
done most recently): the same fields as above, without `l`. Fix and undo act on it only, and the
phone checks that the set named by `s` is still done.

With `a` 1 or 2 and a rest running it carries `rt`: `id` names the rest and its end, `l` the
milliseconds left when it was sent, `T` the whole rest, `p` 1 when paused, `sw` 1 for the pause
between two sides. The watch counts down and buzzes by itself, 10 seconds before the end and at the
end. A command for a rest whose `id` is no longer current is answered with `ack` and changes
nothing, so a repeat never adds time twice. The watch sends one at a time.

With `a` 1 or 2 it also carries `ss`, the session id, and `ls`, the exercises: for each `[name,
sets done, sets, muscle group, unit, open, how-to name, exercise id]`. Exercises of one unit (a
superset, a circuit) share `unit`; `open` 0 when no set is left. With `a` 1, `cb: [position,
count]` when the set's unit has more than one exercise: a combo. With `a` 0 and nothing on the
phone, `td` is today's planned workout, `{x: name, n: exercises, r: routine ids}`, for Start.

It also carries `ack: id` for a saved change or `rej: [id, reason]`: `done` already ticked,
`undone` not ticked (fix, undo), `stale` the sets changed, `over` another or no workout, `phone` do
it there (also a skip of the only set left), `bad` values. A skip removes any set not done.

`{"t":"pv", ex, a, ...}` answers `pk`: with `a` 1 the next set of exercise `ex` with the fields of a
set above, `a` 2 when it has none left. Swiping through the exercises on the watch only looks at
them: the phone's current exercise stays until a set of another one is logged, and then that one
is current (`tickLog`, and `toggle` in `Workout.jsx`, where Prev, Next and the chips also only
look). The watch then follows the phone again.

`{"t":"ol", o}` answers `old`: up to 10 sets done, latest first, a side each, with the fields of
`f`. Fix acts on any of them.

## Exercise how-tos

The watch shows each exercise's how-to, the same animation as in the app, as a short loop of
frames. It asks with `pic` for the one on screen only, or during a rest the one of the set to
come, and never while a set waits for the phone: the pieces share the Bluetooth link with the
workout, and Gadgetbridge sends in turn. For the same reason the phone stops sending pieces for
1.5 s whenever the workout has something to say, and drops a how-to the watch no longer wants. The phone answers `{"t":"pi", n, z, f, d, s}`: the name, the size in bytes (`z` 0: there is
none, and it is not asked for again), the size of each frame, how long each shows in milliseconds,
and how wide a frame is. Then the frames themselves, one after the other, in binary pieces: `D`,
where the piece goes (u32 little endian), then up to 3,000 bytes. `WatchLinkPlugin.sendBytes`
sends a piece. A how-to not all there after 8 seconds is asked for again.

The phone (`frontend/src/lib/watch-pics.js`) takes 12 frames spread over the app's animation (the
MP4 loop, or the animated WebP of the Android release), drops a frame that repeats the one before
and shows that one longer instead, and writes each as a PNG with a palette, at most 250 pixels
wide: about 30 to 45 KB for an exercise of the 180-pixel animations in the repository. When the
animation cannot be read it sends the still alone. It keeps the last few, so a repeat is
answered at once.

The watch keeps the last 12 in files, `<name>_<i>.png`, and plays them with `data://`. While one
comes it shows how much is there; an exercise with no how-to (one of your own) shows the drawing
of its muscle group, from `assets/bip6/m_*.png`.

Swipe up on a set (or during the rest) for the how-to, left and right to look at the next and
the previous exercise, down to go back. A combo counts as one stop.

## Rest timer

The phone owns the rest; the watch shows it and counts down from `rt` by itself, so it does not need
a message each second (the phone sends `rt` again only when the rest changes: started, longer,
paused, resumed, skipped, over). The watch buzzes short 10 seconds before the end and long at the
end, and keeps its screen on while a rest runs. The phone still gives its own end alert, once.

On the watch the rest screen has **+15 s** (or **Resume** while paused) and **Skip**. A press acts on
the watch at once and goes to the phone as a `rest` command, repeated until answered:

- +15 s while a command is still out adds up and goes as one.
- Skip wins over anything still pending.
- Resume (`x:1`) starts the watch's countdown from what was left. Time added before the answer
  goes with it, and a newer `rt` that is still paused does not stop the watch again.
- The phone checks `r` against its current rest (`checkRest` in `watch-link.js`): a running rest is
  named by its end, a paused one by `<end>p<seconds left>`, so a late repeat finds no match, gets
  `ack`, and changes nothing. `x:1` is only taken for a paused rest.

Changes made in the phone's notification (pause, ±, skip) come from native code while the page may
be asleep; `RestAlertPlugin.emit` wakes the page through `WatchLinkPlugin.wakeIfOn` so that the
watch hears of them too. `app-front.js` tells the page whether the app itself is on screen, since
waking makes a hidden page look visible for a moment and the end of the rest is then still the
native alarm's to announce.

## Testing on the real watch

    node --test watch/test/*.mjs                                          # watch logic
    cd frontend && npx vitest run src/lib/watch-link.test.js src/lib/watch-bridge.test.js src/store/useUI.native-rest.test.js

On devices: build with `--dev`, `watch.py install` it, rebuild and `adb install -r` the phone app
when its side changed. Installing either closes it: open openGym on the phone (the workout is
kept) and the app on the watch again. Then drive the watch with `watch.py act` and look with
`watch.py shot`; `adb logcat` shows the phone's notifications. Install the release build last.

## Testing without the watch, or someone's phone

`tools/phone.mjs` drives a debug build of the phone app from the computer, over adb and the
WebView's DevTools, without touching its screen (Node 22 or newer):

    OPENGYM_SERIAL=emulator-5580 node watch/tools/phone.mjs link      # the watch link on, a made-up address
    OPENGYM_SERIAL=emulator-5580 node watch/tools/phone.mjs start r1  # a workout from routine r1
    OPENGYM_SERIAL=emulator-5580 node watch/tools/phone.mjs watch '{"t":"log","id":"t1","s":"…","w":62.5,"r":5,"e":null,"ek":"none"}'
    OPENGYM_SERIAL=emulator-5580 node watch/tools/phone.mjs sent 5    # what went to the watch

`watch` hands the page a message as if it came from the watch, past the secret, and prints what
was sent back. Anything that changes the workout or takes the screen (`start`, `discard`, `open`,
`link`, any `watch` but `hi`) runs on an emulator only; on a real phone only `sent`, `active`,
`events`, `eval` and `watch {"t":"hi"}` do. The hooks live in `globalThis.openGymDebug`
(`frontend/src/main.jsx`); a release build's WebView cannot be inspected, so they are out of reach
there.

`events` follows the phone's log. A `--dev` watch build reports what it does, once the phone has
given it the key: `{"t":"dbg", ev}` with a buzz, the screen kept on, a button pressed, the page
opened, resumed or closed. The phone writes them to the log as `[watch] …`.

The watch side runs in the [Zepp OS simulator](https://docs.zepp.com/docs/guides/tools/simulator/)
(signed in to a Zepp account, the Bip 6 model downloaded and started with its Emulator button).
`tools/sim.mjs` puts a `--dev` copy of the app on it with a fake phone, `tools/sim/app-side.js`, in
place of Gadgetbridge and openGym, and drives it over the simulator's DevTools port:

    ZEUS=/path/to/zeus node watch/tools/sim.mjs push   # stays running, pushes again on each change
    node watch/tools/sim.mjs send '{"t":"st","a":1,"s":"w1|0|0025|0|3","x":"Bench Press","n":[1,3],"p":[1,4],"w":60,"ws":2.5,"r":5,"rs":1,"ek":"rir","e":null,"u":"kg","g":"chest","l":null}'
    node watch/tools/sim.mjs press e2                  # a button, as with watch.py act
    node watch/tools/sim.mjs got                       # what the watch sent: log, dbg, …
    node watch/tools/sim.mjs shot out.png              # its screen

    node watch/tools/sim.mjs pic h0025m a.png b.png    # answer the watch's pic with these frames

The simulator takes the frame header off and puts it on, so the fake phone sees only the JSON.
The watch's screen is a window of its own that DevTools cannot reach: swipe with `press swl` and
the like, and scrolling by finger is left to the real watch.
`phone.mjs sent` on an emulator prints real messages to replay here.

An emulator for it: an Android 13+ image, then `adb install -r` the debug APK, and allow its
notifications (`adb shell pm grant ch.duartesantos.opengym.test android.permission.POST_NOTIFICATIONS`),
or the start notice is never posted.

## Timed holds

A hold (a plank, a side plank) runs on the watch: **Start** counts down from the seconds shown,
with the ring emptying and the screen kept on, and the phone hears nothing until it ends. At the
end the watch buzzes and logs the seconds planned; **Done** before that logs the seconds held so
far, **Cancel** logs nothing. It is then logged like any set, with `r` the seconds. A hold the
phone runs on the same row is stopped when the watch's is logged. A hold by side is a row per side,
Left then Right, with a 10-second pause to switch between them (`rt` with `sw`), and the rest once
both are done. Stretches count up rather than down and stay on the phone, as does cardio.

## When a set counts as saved

Fix, undo and skip go the same way as a log, one at a time, and undo also stops a rest that was for
that set. Only once the phone says so. A side is ticked on its own, and the rest only starts once
both sides are done. The watch writes the set to a file before sending it and sends it
again until it gets `ack` or `rej`. The phone sends `ack` only after its own save reached the disk,
and remembers the last 50 ids, so a repeat is confirmed and not logged twice.

## Frames

Between the watch app and Gadgetbridge, 16 bytes little-endian and then the body: u8 1, u8 1,
u16 type (1 open, 2 close, 4 message), u16 watch port 20, u16 phone port, u32 app id 3266002,
u32 0. The watch opens with port 0; the answer names the port to use. At most 3,584 body bytes go
to the watch at once.

Gadgetbridge tells openGym with a broadcast, and a watch message that arrives while the phone is
out of reach is lost. That is why the watch keeps and repeats.

## Credits

The muscle drawings in `app/assets/bip6/m_*.png` are from
[MuscleMap](https://github.com/melihcolpan/MuscleMap) by Melih Colpan, MIT license; see
`NOTICE.md` at the top of the repository.
