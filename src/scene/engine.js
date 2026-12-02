// Minimal render loop — no Three.js, just drives 2D canvas layers.
//
// The loop itself stays alive for the whole page lifetime so the frozen
// canvas keeps its last frame (the browser does not repaint a canvas that is
// never drawn to). When paused, the pre-render audio hook and every layer
// update are skipped entirely: no analysis runs and no canvas call mutates
// the preserved scroll content. `setPaused(false)` resumes the same loop and
// the layers continue scrolling from the pixels already on the canvas.

import { store } from '../store/feature-store.js';

let layers = [];
let preRenderHook = null;
let frameObserver = null;
let startTime = 0;
let lastTime = 0;
let paused = false;
let pauseStartedAt = 0;

// Counters for verification / debug hooks.
let framesRendered = 0;
let framesSkipped = 0;

export function setPreRenderHook(fn) {
  preRenderHook = fn;
}

export function getPreRenderHook() {
  return preRenderHook;
}

/**
 * Install a callback invoked at the end of every fully rendered frame
 * (after all layers have updated). Used by the local browser verification to
 * sample the canvas at an exact frame boundary. Pass null to remove.
 */
export function setFrameObserver(fn) {
  frameObserver = typeof fn === 'function' ? fn : null;
}

export function initScene() {
  const now = performance.now() / 1000;
  startTime = now;
  lastTime = now;
  paused = false;
  framesRendered = 0;
  framesSkipped = 0;
}

export function addLayer(layer) {
  layers.push(layer);
}

/**
 * Freeze (true) or resume (false) frame production. The scene clock is
 * adjusted across a pause so layer-relative `time`/`dt` do not jump by the
 * paused duration on the first resumed frame.
 */
export function setPaused(value) {
  const now = performance.now() / 1000;
  if (value === paused) return;
  if (value) {
    paused = true;
    pauseStartedAt = now;
  } else {
    paused = false;
    // Shift the start reference forward by the paused wall-clock gap.
    startTime += now - pauseStartedAt;
    lastTime = now;
  }
}

export function isScenePaused() {
  return paused;
}

export function getSceneStats() {
  return { framesRendered, framesSkipped, paused };
}

export function renderLoop() {
  const frame = () => {
    const now = performance.now() / 1000;
    let dt = now - lastTime;
    lastTime = now;
    // Clamp after tab switches / long stalls so a resumed frame cannot feed
    // a giant delta into smoothing/scroll math.
    if (dt > 0.1) dt = 0.1;
    if (dt < 0) dt = 0;

    if (!paused) {
      if (preRenderHook) preRenderHook();

      const time = now - startTime;
      for (const layer of layers) {
        layer.update(store, dt, time);
      }
      framesRendered++;
      if (frameObserver) {
        try { frameObserver({ framesRendered, dt, time }); } catch { /* observer must not break the loop */ }
      }
    } else {
      framesSkipped++;
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}
