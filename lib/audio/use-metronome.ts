"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MetronomeScheduler,
  clampBpm,
  MIN_BPM,
  MAX_BPM,
} from "./metronome-scheduler";

export { makeTapTempo } from "./tap-tempo";
export { MIN_BPM, MAX_BPM, clampBpm };

// React binding for the lookahead scheduler in ./metronome-scheduler.
// BPM and beats-per-bar live in refs: the scheduling loop reads them live on
// every pass, so dragging the tempo or switching time signature takes effect
// at the next beat boundary without restarting the clock.

export interface UseMetronomeOptions {
  initialBpm?: number;
  initialBeatsPerBar?: number;
}

export function useMetronome(opts: UseMetronomeOptions = {}) {
  const [bpm, setBpmState] = useState(clampBpm(opts.initialBpm ?? 90));
  const [beatsPerBar, setBeatsPerBarState] = useState(opts.initialBeatsPerBar ?? 4);
  const [running, setRunning] = useState(false);
  const [currentBeat, setCurrentBeat] = useState<number | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const engineRef = useRef<MetronomeScheduler | null>(null);
  const bpmRef = useRef(bpm);
  const beatsRef = useRef(beatsPerBar);

  const getEngine = useCallback((): MetronomeScheduler => {
    const existing = engineRef.current;
    if (existing) return existing;
    if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
    const engine = new MetronomeScheduler({
      context: audioCtxRef.current,
      // Refs, not state: the scheduler always sees the latest values.
      readBpm: () => bpmRef.current,
      readBeatsPerBar: () => beatsRef.current,
      onBeat: (beat) => setCurrentBeat(beat),
    });
    engineRef.current = engine;
    return engine;
  }, []);

  const start = useCallback(() => {
    const engine = getEngine();
    if (engine.running) return;
    engine.start();
    setRunning(true);
  }, [getEngine]);

  const stop = useCallback(() => {
    const engine = engineRef.current;
    if (engine) engine.stop();
    setRunning(false);
    setCurrentBeat(null);
  }, []);

  const toggle = useCallback(() => {
    if (engineRef.current?.running) stop();
    else start();
  }, [start, stop]);

  const setBpm = useCallback((value: number) => {
    const next = clampBpm(Math.round(value));
    bpmRef.current = next;
    setBpmState(next);
    // Recalculate the next beat's time instead of clearing the queue: the
    // clicks already handed to the audio clock still play, and everything from
    // the next boundary onward uses the new interval.
    engineRef.current?.notifyTempoChanged();
  }, []);

  const setBeatsPerBar = useCallback((value: number) => {
    const next = Math.max(1, Math.round(value));
    beatsRef.current = next;
    setBeatsPerBarState(next);
    // A click scheduled under the old meter may still be pending; remap the
    // highlighted beat into the new bar so the indicator never indexes past
    // the number of dots, and never highlight a beat while stopped.
    setCurrentBeat((beat) => (beat === null ? null : beat % next));
  }, []);

  // Stop and release everything on unmount: clears the lookahead interval,
  // cancels pending indicator timeouts, tears down scheduled nodes and closes
  // the AudioContext.
  useEffect(() => {
    return () => {
      const engine = engineRef.current;
      if (engine) {
        void engine.dispose();
        engineRef.current = null;
        audioCtxRef.current = null;
      }
    };
  }, []);

  return {
    bpm,
    setBpm,
    beatsPerBar,
    setBeatsPerBar,
    running,
    currentBeat,
    start,
    stop,
    toggle,
  };
}
