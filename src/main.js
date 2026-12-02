// Boot sequence and UI wiring:
//   one-time scene/renderer setup → pause/resume transport → audio session
//   adapter (build/rebuild the whole analysis chain) → control sliders.
//
// The spectrogram wall (and its canvas bitmap) is created once and reused for
// every session; pausing closes the audio graph and gates the render loop
// while leaving the frozen scroll pixels intact.

import { createTransport } from './app/transport.js';
import { acquireAudioSession, activateAudioSession, releaseAudioSession } from './app/audio-session.js';
import { initScene, addLayer, renderLoop, setPaused, getSceneStats, setFrameObserver } from './scene/engine.js';
import {
  createSpectrumWall,
  setSensitivity,
  setScrollSpeed,
  getSensitivity,
  getScrollSpeed,
} from './scene/layers/spectrum-wall.js';
import { getAudioDiagnostics } from './audio/engine.js';

const root = document.getElementById('soundview');
const overlay = document.getElementById('overlay');
const startBtn = document.getElementById('start-btn');

const pauseBtn = document.getElementById('pause-btn');
const pauseLabel = document.getElementById('pause-label');
const pauseBadge = document.getElementById('pause-badge');
const transportStatus = document.getElementById('transport-status');
const transportError = document.getElementById('transport-error');

const sensSlider = document.getElementById('sensitivity');
const sensVal = document.getElementById('sensitivity-val');
const speedSlider = document.getElementById('scroll-speed');
const speedVal = document.getElementById('scroll-speed-val');

let wall = null;
let sceneReady = false;

function errorMessage(err) {
  if (!err) return 'unknown error';
  const name = err.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'microphone permission denied — click Resume to try again';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'no microphone found';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'microphone is busy in another app';
  }
  return err.message || String(err);
}

// ── Transport: the race-guarded pause/resume state machine ──
const transport = createTransport(
  {
    acquire: () => acquireAudioSession(),
    activate: (session) => activateAudioSession(session, wall),
    release: (session) => releaseAudioSession(session),
  },
  {
    onUpdate: syncTransportUI,
    onError: (err) => {
      // Errors are also reflected via the snapshot's `error`; keep the
      // console trail for local debugging.
      console.warn('SoundView transport error:', err);
    },
  },
);

function syncTransportUI(snap) {
  root.dataset.transportState = snap.state;
  root.dataset.transportIntent = snap.intent;

  // Gate frame production directly from the committed state. Pause commits
  // before the async teardown, so the picture freezes immediately.
  setPaused(snap.state !== 'running');

  // The single button flips the latest intent: while running it offers Pause
  // (data-mode="pause"); when the latest intent is paused (including an
  // in-flight resume) it offers Resume.
  const offersResume = snap.intent === 'paused';
  pauseBtn.dataset.mode = offersResume ? 'resume' : 'pause';
  pauseLabel.textContent = offersResume ? 'Resume' : 'Pause';
  pauseBtn.setAttribute(
    'aria-label',
    offersResume ? 'Resume microphone and continue scrolling' : 'Pause microphone and freeze the picture',
  );
  pauseBtn.setAttribute('aria-pressed', snap.state === 'paused' ? 'true' : 'false');

  pauseBadge.hidden = snap.state !== 'paused';

  if (snap.busy) {
    transportStatus.textContent = snap.intent === 'running' ? 'starting microphone…' : 'releasing microphone…';
  } else if (snap.state === 'running') {
    transportStatus.textContent = 'live · microphone on';
  } else if (snap.state === 'paused') {
    transportStatus.textContent = 'paused · microphone released';
  } else {
    transportStatus.textContent = 'ready';
  }

  if (snap.error) {
    transportError.textContent = errorMessage(snap.error);
    transportError.hidden = false;
  } else {
    transportError.textContent = '';
    transportError.hidden = true;
  }

  if (snap.state === 'running') {
    overlay.classList.add('hidden');
  }
}

// ── One-time scene + renderer creation (canvas history survives sessions) ──
function ensureScene() {
  if (sceneReady) return;
  initScene();
  // Placeholder geometry; the first activateAudioSession reconfigures the wall
  // with the real sample rate / FFT / note buffer.
  wall = createSpectrumWall(44100, 8192, null);
  addLayer(wall);
  renderLoop();
  // Before the first session is committed the loop must not paint analysis.
  setPaused(true);
  sceneReady = true;
}

// ── Initial start from the overlay ──
startBtn.addEventListener('click', async () => {
  ensureScene();
  startBtn.disabled = true;
  startBtn.textContent = 'starting…';
  await transport.start();
  const snap = transport.getSnapshot();
  startBtn.disabled = false;
  if (snap.state === 'running') {
    startBtn.textContent = 'click to start';
  } else {
    // Permission denied / device error: the overlay button stays as the
    // retry path (A6). The transport itself remains idle and start() can be
    // invoked again.
    startBtn.textContent = 'error: ' + errorMessage(snap.error) + ' — click to retry';
  }
});

// ── Pause / Resume button (works for the whole session lifetime) ──
pauseBtn.addEventListener('click', () => {
  if (!sceneReady) ensureScene();
  void transport.toggle();
});

// Keyboard shortcut: P toggles pause/resume. Ignore when a form control has
// focus so slider keyboard editing / future inputs are not hijacked.
document.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyP' || e.repeat) return;
  const target = e.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement || target.isContentEditable) {
    return;
  }
  if (transport.getSnapshot().state === 'idle') return;
  e.preventDefault();
  void transport.toggle();
});

// ── Controls: adjustable even while paused; values are read on every frame
//    and by the next session's chroma normalization, so changes take effect
//    immediately on resume (and the sensitivity offset feeds new detection). ──
sensSlider.addEventListener('input', () => {
  const v = Number(sensSlider.value);
  setSensitivity(v);
  sensVal.textContent = v;
});

speedSlider.addEventListener('input', () => {
  const v = Number(speedSlider.value);
  setScrollSpeed(v);
  speedVal.textContent = v;
});

// ── Local verification / diagnostics hook (used by tests and the E2E harness) ──
window.__soundview = {
  transport,
  /** Observe the exact end-of-frame boundary (one-shot or persistent). */
  onFrame(fn) { setFrameObserver(fn); },
  /** Gate the render loop independently of the transport (pixel probes). */
  setScenePaused(value) { setPaused(value); },
  getDiagnostics() {
    return {
      transport: transport.getSnapshot(),
      audio: getAudioDiagnostics(),
      scene: getSceneStats(),
      settings: { sensitivity: getSensitivity(), scrollSpeed: getScrollSpeed() },
    };
  },
};
