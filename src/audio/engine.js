// Mic capture, AudioContext, and full-spectrum analyser.
//
// A "session" is one capture lifecycle: initAudio() builds a fresh
// AudioContext + MediaStream + graph; shutdownAudio() stops every mic track
// and closes the context so the hardware indicator disappears and no audio
// graph keeps running while paused.

import { createPCMAnalyser } from './spectrum.js';

let audioContext = null;
let sourceNode = null;
let inputGain = null;
let fullAnalyser = null;
let activeStream = null;

// Cumulative diagnostics used by the local verification harness and the
// on-page debug hook. Counts never reset across pause/resume so a test can
// assert how many graphs were ever created/closed.
export const audioLifecycleStats = {
  contextsCreated: 0,
  contextsClosed: 0,
  getUserMediaCalls: 0,
  getUserMediaFailures: 0,
  tracksStopped: 0,
  sessionsStarted: 0,
  sessionsStopped: 0,
};

const GUM_CONSTRAINTS = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
};

export async function initAudio() {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  audioContext = ctx;
  audioLifecycleStats.contextsCreated++;

  let stream;
  try {
    audioLifecycleStats.getUserMediaCalls++;
    stream = await navigator.mediaDevices.getUserMedia(GUM_CONSTRAINTS);
  } catch (err) {
    // Permission denied / no device: the context we just constructed must be
    // closed so a failed attempt leaves no live AudioContext behind.
    audioLifecycleStats.getUserMediaFailures++;
    try {
      if (ctx.state !== 'closed') await ctx.close();
    } catch { /* already gone */ }
    audioLifecycleStats.contextsClosed++;
    if (audioContext === ctx) audioContext = null;
    throw err;
  }

  activeStream = stream;
  audioLifecycleStats.sessionsStarted++;

  sourceNode = ctx.createMediaStreamSource(stream);
  inputGain = ctx.createGain();
  inputGain.gain.value = 1.0;
  sourceNode.connect(inputGain);

  // Read the newest waveform once the graph is running. Keep roughly 46 ms
  // of bass history at common device rates, including 96 kHz interfaces.
  const waveform = ctx.createAnalyser();
  waveform.fftSize = 2 ** Math.round(Math.log2(ctx.sampleRate * 2048 / 44100));
  inputGain.connect(waveform);
  fullAnalyser = createPCMAnalyser(target => waveform.getFloatTimeDomainData(target),
    ctx.sampleRate, waveform.fftSize);

  // Close notes need narrower bins than the scrolling spectrum. Keep this
  // native FFT on the same input so chord recognition retains its resolution.
  const noteAnalyser = ctx.createAnalyser();
  noteAnalyser.fftSize = Math.min(32768, 4 * waveform.fftSize);
  noteAnalyser.smoothingTimeConstant = 0;
  inputGain.connect(noteAnalyser);

  // Some browsers start a context in 'suspended' until a user gesture; the
  // start/resume click is a gesture, so nudge it running.
  if (ctx.state === 'suspended') {
    try { await ctx.resume(); } catch { /* analysis still works once running */ }
  }

  return { audioContext: ctx, inputGain, fullAnalyser, noteAnalyser, stream };
}

/**
 * Release the whole current capture session: stop all microphone tracks
 * (releases the device / mic indicator), disconnect the graph and close the
 * AudioContext. Idempotent and safe to call when nothing is active.
 */
export async function shutdownAudio() {
  const stream = activeStream;
  const ctx = audioContext;
  const src = sourceNode;

  // Drop module references first so late frame callbacks can't touch a
  // half-torn-down graph.
  activeStream = null;
  audioContext = null;
  sourceNode = null;
  inputGain = null;
  fullAnalyser = null;

  if (stream) {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
        audioLifecycleStats.tracksStopped++;
      } catch { /* track already stopped */ }
    }
    try { src?.disconnect(); } catch { /* noop */ }
  }

  if (ctx) {
    try {
      if (ctx.state !== 'closed') await ctx.close();
      audioLifecycleStats.contextsClosed++;
    } catch {
      // close() can reject if the context is already closing; count it as
      // closed for accounting when its state is closed.
      if (ctx.state === 'closed') audioLifecycleStats.contextsClosed++;
    }
  }

  if (stream || ctx) audioLifecycleStats.sessionsStopped++;
}

/** Snapshot of live resource state for tests / the on-page debug hook. */
export function getAudioDiagnostics() {
  return {
    ...audioLifecycleStats,
    contextState: audioContext ? audioContext.state : null,
    sampleRate: audioContext ? audioContext.sampleRate : null,
    trackStates: activeStream
      ? activeStream.getTracks().map(t => ({ kind: t.kind, readyState: t.readyState, label: t.label }))
      : [],
  };
}

export function getAudioContext() { return audioContext; }
export function getFullAnalyser() { return fullAnalyser; }
