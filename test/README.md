# Audio lifecycle tests

These tests cover the sound-lifecycle guarantees for plugins that hold sustained audio
(loops, engines), e.g. the rocket thruster and the F1 engine:

1. Switching sound off, or switching to a cursor/trail/click without sound, stops and
   silences any sustained loop.
2. `CursorFX.destroy()` (and any plugin `destroy`) stops and disconnects the nodes it created.
3. After `destroy()`, a later `init({ sound: true })` rebuilds a working audio context and
   the sound plays again.
4. Changing one layer (say, the trail) leaves the other layers — and their sound — untouched.
5. `audio.pop/tone/whoosh/get/bus` stay available to plugins; `preview()` stays silent.

## Node test (no dependencies)

```bash
npm run build      # the test loads dist/cursorfx.js
npm test           # node test/audio-lifecycle.test.js
```

`mock-env.js` provides a fake DOM and a recording `AudioContext` so the real bundle runs
under Node. `audio-lifecycle.test.js` drives the public API and asserts on the audio graph
(sources started/stopped, nodes disconnected, context state, voice registry size).

## Real browser check

```bash
node test/browser-check.js
```

Launches headless Chrome or Edge (set `CHROME_PATH` to override the search), instruments the
real Web Audio graph in `browser-harness.html`, and runs the same scenarios. Exits non-zero
on any failure. The temp profile is removed on exit.

## Manual page

Serve the repo root (`npm start`) or open `test/audio-lifecycle.html` directly. Click once to
unlock audio, move the pointer, then switch cursors / toggle sound and watch the live readout
of audio-context state and registered voices.
