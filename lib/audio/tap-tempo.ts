// Tap-tempo helper. Framework-free pure function, easy to exercise under
// node --test with a caller-supplied clock.
// Returns BPM averaged from the last N taps (or null if not enough data).
// Resets the rolling window if a gap > 2s between taps is observed.
// The result is clamped through clampBpm (30..280) before it is returned, so
// slider input, the +/- buttons and tap tempo share one range guard.

import { clampBpm } from "./metronome-scheduler";

const MAX_TAPS = 6;
const TAP_GAP_RESET_MS = 2000;

export function makeTapTempo() {
  let timestamps: number[] = [];

  function tap(now: number = performance.now()): number | null {
    const last = timestamps[timestamps.length - 1];
    if (last && now - last > TAP_GAP_RESET_MS) {
      timestamps = [];
    }
    timestamps.push(now);
    if (timestamps.length > MAX_TAPS) timestamps.shift();
    if (timestamps.length < 2) return null;
    const intervals: number[] = [];
    for (let i = 1; i < timestamps.length; i++) {
      intervals.push(timestamps[i] - timestamps[i - 1]);
    }
    const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    return clampBpm(Math.round(60000 / avgMs));
  }

  function reset() {
    timestamps = [];
  }

  return { tap, reset };
}
