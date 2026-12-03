// The phone side of the watch app in the Zepp OS simulator only (watch/tools/sim.mjs puts it in
// place of app-side/index.js): a fake phone that watch/tools/sim.mjs drives over DevTools. The
// simulator strips and adds the 16-byte frame header itself, so only bodies pass here.
/* global messaging */
const got = []
const bytes = s => new TextEncoder().encode(s).buffer
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer
globalThis.fakePhone = {
  got,
  send: s => messaging.peerSocket.send(bytes(s)),
  // A piece of a picture, as base64: bytes, not JSON.
  sendBytes: s => messaging.peerSocket.send(b64(s))
}
AppSideService({
  onInit() {
    messaging.peerSocket.addListener('message', buf => {
      got.push([Date.now(), new TextDecoder().decode(new Uint8Array(buf))])
      if (got.length > 100) got.shift()
    })
  },
  onRun() {},
  onDestroy() {}
})
