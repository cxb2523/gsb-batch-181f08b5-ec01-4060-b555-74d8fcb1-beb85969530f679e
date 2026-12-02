# SoundView verification

Zero-dependency local checks for the pause/resume lifecycle. Run from the repo
root:

```bash
pnpm test          # or: npm test / node --test
pnpm test:e2e      # real Chrome/Edge over CDP with the fake microphone
```

## Unit / integration (`*.test.js`, Node built-in test runner)

- `pause-transport.test.js` — the framework-free `src/app/transport.js` state
  machine with mock adapters:
  - normal start → pause → resume rebuilds the session;
  - rapid click bursts where a late `getUserMedia` resolves after the last
    intent (last click wins; stale session is released and never activated);
  - synchronous click-collapse semantics;
  - microphone permission denied on resume leaves the machine paused and a
    later resume succeeds (A6); initial-start denial retry.
- `audio-lifecycle.test.js` — drives the **real** audio modules
  (`engine → filterbank → pitch → features/chroma/formants/timbre/modulation`)
  against `helpers/mock-web-audio.mjs` (in-memory Web Audio + synthetic
  chord/tone spectra and the real FFT in `src/audio/spectrum.js`):
  - pause stops tracks and closes the `AudioContext`;
  - resume at 44.1 kHz → 96 kHz with a larger FFT rebinds every module and the
    renderer geometry (`noteSpectrum` length 4096 → 8192);
  - key/chord/chroma state starts zeroed and re-accumulates, and ~140 frames
    of silence trigger the ~2 s clean reset;
  - denial through the real adapter closes the half-built context and a later
    allowed retry starts;
  - a delayed `getUserMedia` in a pause→resume→pause burst through the real
    adapter releases the stale graph (resource counters match).

The helper mocks install `globalThis.AudioContext` / `navigator.mediaDevices`
and can resolve, reject, or defer `getUserMedia` calls.

## Browser E2E (`e2e/run-browser-check.mjs`)

Dependency-free CDP script (Node 24 global `WebSocket`/`fetch`) that runs
`vite build` + `vite preview` on a free port, launches the system
Chrome/Edge with `--use-fake-device-for-media-stream
--use-fake-ui-for-media-stream`, and checks in a real browser:

- E1a start reaches `running`, one live track, canvas animates;
- E1b pause reports `contextState: null`, no tracks, stopped/closed counters,
  Resume label + paused badge, and an identical canvas hash after 800 ms;
- slider changes while paused are reflected in diagnostics;
- E2 after resume the first frame is the frozen frame shifted by the **new**
  scroll speed (pixel match ≈ 1.0) — continuation, not a clear/restart;
- E3 denied `getUserMedia` shows the permission error and stays paused; a
  second Resume with permission allowed starts and advances frames;
- E4 delayed gUM with a pause as the last click settles `paused`, closes the
  stale context/track with exact counter deltas, and keeps the canvas frozen;
- E0 no uncaught page exceptions or `console.error`.

Overrides: `SOUNDVIEW_BROWSER=<exe>`, `SOUNDVIEW_URL=<server>`,
`SOUNDVIEW_PORT=<port>`.
