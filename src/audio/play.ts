import { Track } from "@/audio/track";
import { durationToSeconds } from "@/audio/util";

/**
 * Manages playback and scheduling of tracks through a web audio context.
 */
export default class Player {
  /** Internal position counter. */
  index: number;

  length: number;

  lookahead: number;

  loop: boolean;

  step: number;

  tempo: number;

  /** Audio-context time of the next scheduled step. */
  timer: number;

  tick: number;

  /** Handle of the pending scheduler timeout, or null when none is queued. */
  private timeoutHandle: ReturnType<typeof setTimeout> | null;

  /**
   * Identifies the active scheduling run. Each start increments it, which
   * lets callbacks scheduled by a previous run detect that they are stale.
   */
  private runId: number;

  constructor(
    length: number,
    lookahead: number,
    step: number,
    tempo: number,
    tick: number
  ) {
    this.index = -1;
    this.length = length;
    this.lookahead = lookahead;
    this.loop = false;
    this.step = step;
    this.tempo = tempo;
    this.tick = tick;
    this.timer = 0;
    this.timeoutHandle = null;
    this.runId = 0;
  }

  /**
   * Check if next audio step is within the current schedular lookahead range.
   *
   * @param stepDuration  Size of next audio step.
   * @param stop  End of lookahead range.
   * @returns Whether step is within the current schedular lookahead range.
   */
  next(stepDuration: number, lookaheadStop: number): boolean {
    if (this.timer + stepDuration >= lookaheadStop) {
      return false;
    }

    this.timer += stepDuration;
    this.index = (this.index + 1) % this.length;
    return true;
  }

  /**
   * Start a fresh scheduling run. Any state left over from a previous run is
   * discarded first so rapid start/stop toggles can never stack schedulers.
   *
   * @param context  Associated audio context.
   * @param destination  Node the tracks play through.
   * @param tracks  Tracks to play.
   */
  start(
    context: AudioContext,
    destination: AudioNode,
    tracks: Array<Track>
  ): void {
    this.stop();
    this.loop = true;
    this.index = -1;
    this.timer = context.currentTime;
    const runId = ++this.runId;
    this.playTick(context, destination, tracks, runId);
  }

  /**
   * Terminate the active scheduling run: cancel the pending scheduler timer,
   * rewind to the first beat and invalidate in-flight callbacks. Safe to call
   * when the player is already stopped.
   */
  stop(): void {
    this.loop = false;
    this.index = -1;
    if (this.timeoutHandle !== null) {
      clearTimeout(this.timeoutHandle);
      this.timeoutHandle = null;
    }
    this.runId += 1;
  }

  /**
   * Schedules audio playback for tracks.
   *
   * @param context  Associated audio context.
   * @param destination  Node the tracks play through.
   * @param tracks  Tracks to play.
   * @param activeRunId  Run this callback belongs to. Callbacks from a run
   *   that has since been stopped exit without scheduling or re-arming.
   */
  playTick(
    context: AudioContext,
    destination: AudioNode,
    tracks: Array<Track>,
    activeRunId: number = this.runId
  ): void {
    // Callbacks from a run that has since been stopped must not schedule
    // notes or arm another timer.
    if (activeRunId !== this.runId) {
      return;
    }

    const stepDuration = durationToSeconds(this.tempo, this.step);
    const lookaheadStop = context.currentTime + this.lookahead;

    while (this.next(stepDuration, lookaheadStop)) {
      tracks.forEach((track) =>
        track.play(context, destination, this.index, this.timer)
      );
    }

    if (this.loop) {
      this.timeoutHandle = setTimeout(() => {
        this.timeoutHandle = null;
        this.playTick(context, destination, tracks, activeRunId);
      }, 1000 * this.tick);
    }
  }
}
