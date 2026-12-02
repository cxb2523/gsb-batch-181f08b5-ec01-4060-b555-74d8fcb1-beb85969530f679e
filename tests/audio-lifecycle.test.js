// Integration verification for the pause/resume lifecycle against the REAL
// analysis modules (engine → filterbank → pitch → features/chroma/formants/
// timbre/modulation) driven by deterministic Web Audio mocks.
//
// Covers:
//   L1. Normal pause/resume: tracks stopped + AudioContext closed on pause;
//       a new session at a DIFFERENT sample rate / FFT size rebuilds every
//       module and the renderer geometry is rebound with the new buffer.
//   L2. After rebuild, key/chord/chroma state starts clean and re-accumulates;
//       after ~2s (120 frames) of silence the detector resets again.
//   L3. Microphone permission denied through the real adapter leaves no
//       AudioContext behind and a later allowed retry starts normally (A6).
//   L4. A delayed getUserMedia during a pause→resume→pause burst through the
//       real adapter is discarded and its graph released (A3 full stack).
//
// Run: node --test tests/audio-lifecycle.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockAudioEnvironment } from './helpers/mock-web-audio.mjs';
import { createTransport } from '../src/app/transport.js';
import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from '../src/app/audio-session.js';
import { getPreRenderHook } from '../src/scene/engine.js';
import { store } from '../src/store/feature-store.js';
import { getAudioDiagnostics } from '../src/audio/engine.js';

function makeHarness(env) {
  const reconfigures = [];
  const wall = {
    reconfigure(opts) { reconfigures.push(opts); },
  };
  const transport = createTransport(
    {
      acquire: () => acquireAudioSession(),
      activate: (session) => activateAudioSession(session, wall),
      release: (session) => releaseAudioSession(session),
    },
    { onError: () => {} },
  );
  return { transport, wall, reconfigures };
}

function runFrames(n) {
  const hook = getPreRenderHook();
  assert.ok(hook, 'pre-render hook should be installed after activate');
  for (let i = 0; i < n; i++) hook();
}

function assertNoNaN() {
  for (const v of store.spectrumDb) assert.ok(Number.isFinite(v), 'spectrumDb has non-finite value');
  for (const v of store.chroma) assert.ok(Number.isFinite(v), 'chroma has non-finite value');
  for (const v of store.mfcc) assert.ok(Number.isFinite(v), 'mfcc has non-finite value');
  for (const v of store.bandEnergySmooth) assert.ok(Number.isFinite(v), 'bandEnergySmooth has non-finite');
  assert.ok(Number.isFinite(store.pitchSmooth));
}

test('L1+L2: pause releases resources; resume rebuilds at 96kHz/16k FFT with clean state that re-accumulates and resets after silence', async () => {
  const env = new MockAudioEnvironment({ sampleRates: [44100, 96000], gumMode: 'resolve' }).install();
  try {
    const { transport, reconfigures } = makeHarness(env);

    // ── First session at 44.1 kHz ──
    await transport.start();
    assert.equal(transport.getSnapshot().state, 'running');
    let diag = getAudioDiagnostics();
    assert.equal(diag.contextState, 'running');
    assert.equal(diag.sampleRate, 44100);
    assert.equal(diag.trackStates.length, 1);
    assert.equal(diag.trackStates[0].readyState, 'live');
    assert.equal(env.contexts.length, 1);

    assert.equal(reconfigures.length, 1);
    assert.equal(reconfigures[0].sampleRate, 44100);
    assert.equal(reconfigures[0].fftSize, 2048); // PCM analyser size at 44.1k
    assert.equal(reconfigures[0].noteSpectrum.length, 4096); // note FFT 8192 → bins

    // Run ~1.5s of synthetic C-major chord frames.
    runFrames(90);
    assertNoNaN();
    assert.ok(store.chroma.reduce((a, b) => a + b, 0) > 0.5, 'chroma should accumulate chord energy');
    assert.equal(store.signalPresent, true);
    assert.ok(store.detectedKey, 'key detection should produce a verdict after 15 frames');
    const keyBeforePause = store.detectedKey;
    assert.match(keyBeforePause, /^[A-G][#]? (maj|min)$/);

    // ── Pause: real teardown ──
    await transport.pause();
    assert.equal(transport.getSnapshot().state, 'paused');
    diag = getAudioDiagnostics();
    assert.equal(diag.contextState, null, 'engine singleton context cleared after shutdown');
    assert.equal(diag.trackStates.length, 0);
    assert.ok(diag.tracksStopped >= 1, 'mic track must be stopped');
    assert.ok(diag.contextsClosed >= 1, 'AudioContext must be closed');
    assert.equal(env.contexts[0].state, 'closed');
    assert.equal(env.tracks[0].readyState, 'ended');

    // ── Resume at 96 kHz (different rate AND larger FFT) ──
    await transport.resume();
    assert.equal(transport.getSnapshot().state, 'running');
    diag = getAudioDiagnostics();
    assert.equal(diag.sampleRate, 96000);
    assert.equal(diag.contextState, 'running');
    assert.equal(env.contexts.length, 2);
    assert.equal(env.contexts[1].sampleRate, 96000);
    assert.equal(env.contexts[1].state, 'running');
    assert.equal(env.tracks[1].readyState, 'live');

    assert.equal(reconfigures.length, 2);
    assert.equal(reconfigures[1].sampleRate, 96000);
    assert.equal(reconfigures[1].fftSize, 4096); // PCM analyser size at 96k
    assert.equal(reconfigures[1].noteSpectrum.length, 8192); // note FFT 16384 → bins

    // Clean-state contract: no stale key/chord/chroma from the old session.
    assert.equal(store.detectedKey, '');
    assert.equal(store.detectedKeyConfidence, 0);
    assert.equal(store.detectedChord, '');
    assert.equal(store.detectedChordConfidence, 0);
    assert.ok(store.chroma.every((v) => v === 0), 'chroma must start zeroed');
    assert.equal(store.pitchSmooth, 0);
    assert.equal(store._silenceFrames, 0);

    // New session re-accumulates from scratch.
    runFrames(120);
    assertNoNaN();
    assert.ok(store.chroma.reduce((a, b) => a + b, 0) > 0.5, 'chroma must re-accumulate after resume');
    assert.match(store.detectedKey, /^[A-G][#]? (maj|min)$/, 'key should be re-detected on the new session');
    // The pre-pause verdict was wiped (asserted above) and only rebuilt now.
    assert.equal(store.detectedKeyConfidence > 0, true);

    // ── Sustained silence (~2s at 60fps → >120 frames) resets detection ──
    env.setSilence(true);
    runFrames(140);
    assertNoNaN();
    assert.equal(store.signalPresent, false);
    assert.ok(store._silenceFrames > 120, 'silence frame counter should pass the ~2s threshold');
    assert.equal(store.detectedKey, '', 'key verdict must be cleared after sustained silence');
    assert.equal(store.detectedChord, '', 'chord verdict must be cleared after sustained silence');
    assert.ok(store.chroma.every((v) => v < 0.05), 'chroma should decay to clean after silence');

    await transport.pause();
  } finally {
    env.restore();
  }
});

test('L3: getUserMedia denial closes the half-built context; a later allowed retry starts (A6 full stack)', async () => {
  const env = new MockAudioEnvironment({ sampleRates: [44100], gumMode: 'reject' }).install();
  try {
    const { transport } = makeHarness(env);

    await transport.start();
    let snap = transport.getSnapshot();
    assert.equal(snap.state, 'idle');
    assert.equal(snap.error.name, 'NotAllowedError');
    assert.equal(env.gumCalls, 1);
    assert.equal(env.gumFailures, 1);
    // The context constructed before the rejected gUM must have been closed.
    assert.equal(env.contexts.length, 1);
    assert.equal(env.contexts[0].state, 'closed');
    const diagAfterDeny = getAudioDiagnostics();
    assert.equal(diagAfterDeny.contextState, null);

    // User grants permission (mock switches to resolving) and retries.
    env.gumMode = 'resolve';
    await transport.start();
    snap = transport.getSnapshot();
    assert.equal(snap.state, 'running');
    assert.equal(snap.error, null);
    assert.equal(env.gumCalls, 2);
    assert.equal(env.contexts.length, 2);
    assert.equal(env.contexts[1].state, 'running');
    assert.equal(env.tracks.at(-1).readyState, 'live');

    await transport.pause();
  } finally {
    env.restore();
  }
});

test('L4: delayed getUserMedia in pause→resume→pause burst through real adapter releases the stale graph', async () => {
  const env = new MockAudioEnvironment({ sampleRates: [44100], gumMode: 'resolve' }).install();
  try {
    const { transport } = makeHarness(env);

    await transport.start();
    assert.equal(transport.getSnapshot().state, 'running');
    await transport.pause();
    assert.equal(transport.getSnapshot().state, 'paused');
    const contextsBeforeRace = env.contexts.length; // 1 (closed by pause)

    // Next resume's getUserMedia is delayed.
    env.gumMode = 'deferred';
    const drain = transport.resume();
    // The real adapter has already constructed a second AudioContext and is
    // parked inside getUserMedia.
    await Promise.resolve();
    assert.equal(env.contexts.length, contextsBeforeRace + 1);
    const staleContext = env.contexts[env.contexts.length - 1];
    assert.equal(staleContext.state, 'running');

    // Last click is pause; then the late permission/device result arrives.
    transport.pause();
    env.resolveNextGum();
    await drain;

    const snap = transport.getSnapshot();
    assert.equal(snap.state, 'paused', 'late gUM must not overwrite the final paused intent');
    assert.equal(snap.busy, false);

    // The stale session's context and track were torn down by the race guard.
    assert.equal(staleContext.state, 'closed');
    const staleTrack = env.tracks.at(-1);
    assert.equal(staleTrack.readyState, 'ended');
    const diag = getAudioDiagnostics();
    assert.equal(diag.contextState, null);
    assert.equal(diag.trackStates.length, 0);
    // No extra acquisition was started after the final pause.
    assert.equal(env.gumCalls, 2); // initial start + the one raced resume
  } finally {
    env.restore();
  }
});
