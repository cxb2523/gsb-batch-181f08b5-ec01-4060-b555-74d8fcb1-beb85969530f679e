// Real SoundView lifecycle adapter for the transport state machine.
//
// One AudioSession corresponds to one microphone acquisition: a fresh
// AudioContext + MediaStream and a fully rebuilt analysis chain
// (filterbank → pitch → features/chroma/formants/timbre/modulation). The
// renderer wall is created once for the page and reused across sessions;
// activate() rebinds its frequency geometry and clears its temporal state
// while keeping the frozen canvas bitmap.

import { initAudio, shutdownAudio } from '../audio/engine.js';
import { createFilterbank } from '../audio/filterbank.js';
import { initPitch } from '../audio/pitch.js';
import { initFeatures, updateFeatures } from '../audio/features.js';
import { setPreRenderHook } from '../scene/engine.js';

/**
 * Build a new capture session. Called by the transport's serial worker; the
 * returned object is opaque to the transport and handed to activate/release.
 */
export async function acquireAudioSession() {
  const audio = await initAudio();

  // Rebuild the 28-band cochlear filterbank on the new graph.
  createFilterbank(audio.audioContext, audio.inputGain);

  // Pitch detector buffers are sized for the new sample rate.
  initPitch(audio.audioContext.sampleRate);

  // Reallocate feature buffers and reset every module's frame state against
  // the new sample rate / note FFT size.
  initFeatures(
    audio.fullAnalyser,
    audio.audioContext.sampleRate,
    audio.noteAnalyser.fftSize,
  );

  // Fresh spectrum buffer for the narrow note analyser (length depends on the
  // new FFT size, which itself depends on the device sample rate).
  const noteSpectrum = new Float32Array(audio.noteAnalyser.frequencyBinCount);

  const session = {
    audio,
    noteSpectrum,
    released: false,
    // Per-frame extraction bound to THIS session's analysers/buffer. The
    // scene engine invokes the installed hook only while running.
    renderFrame() {
      audio.noteAnalyser.getFloatFrequencyData(noteSpectrum);
      for (let i = 0; i < noteSpectrum.length; i++) {
        noteSpectrum[i] = Math.max(-150, noteSpectrum[i]);
      }
      updateFeatures(noteSpectrum);
    },
  };

  return session;
}

/**
 * Install a won session into the running app: rebind the renderer geometry
 * and replace the pre-render hook with this session's frame extraction.
 */
export function activateAudioSession(session, wall) {
  if (wall && typeof wall.reconfigure === 'function') {
    wall.reconfigure({
      sampleRate: session.audio.audioContext.sampleRate,
      fftSize: session.audio.fullAnalyser.fftSize,
      noteSpectrum: session.noteSpectrum,
    });
  }
  setPreRenderHook(() => session.renderFrame());
}

/**
 * Tear a session down for real: stop mic tracks and close the AudioContext.
 * Safe to call for sessions that lost a race (their graph was built but never
 * activated).
 */
export async function releaseAudioSession(session) {
  if (session && session.released) return;
  if (session) session.released = true;
  await shutdownAudio();
}
