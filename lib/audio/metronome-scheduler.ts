// Chris Wilson's "A Tale of Two Clocks" lookahead scheduler, split into a
// React-free engine so the scheduling logic is testable with a fake clock and
// a fake AudioContext. AudioContext.currentTime gives sample-accurate timing;
// setInterval drives the scheduling loop, which only queues events and never
// plays them directly.
//
// Invariants:
//   - BPM and beats-per-bar are read live on every scheduler pass (the hook
//     supplies refs as readers), so tempo changes take effect on the next
//     scheduled beat instead of after a restart.
//   - Every scheduled click is recorded with its audio time and beat index.
//   - Every indicator timeout and scheduled oscillator is tracked, so stop()
//     and dispose() leave no pending callbacks, timers or audio nodes behind.

export const LOOKAHEAD_MS = 25;
export const SCHEDULE_AHEAD_S = 0.1;
export const MIN_BPM = 30;
export const MAX_BPM = 280;

const START_DELAY_S = 0.05;
const CLICK_DURATION_S = 0.06;
const MAX_CLICK_LOG = 256;

export interface ScheduledClick {
  beat: number;
  time: number;
}

export interface MetronomeSchedulerOptions {
  context: AudioContext;
  /** Read the current BPM. Defaults to an internal mutable field. */
  readBpm?: () => number;
  /** Read the current beats per bar. Defaults to an internal mutable field. */
  readBeatsPerBar?: () => number;
  setTimeoutFn?: (handler: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
  setIntervalFn?: (handler: () => void, ms: number) => number;
  clearIntervalFn?: (id: number) => void;
  /** Fired at each scheduled beat's audio time, with the in-bar beat index. */
  onBeat?: (beat: number) => void;
}

export function clampBpm(value: number): number {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, value));
}

interface PendingClick {
  beat: number;
  time: number;
  timeoutId: number;
  osc: OscillatorNode;
  env: GainNode;
  fired: boolean;
}

export class MetronomeScheduler {
  private readonly ctx: AudioContext;
  private readonly readBpm: () => number;
  private readonly readBeatsPerBar: () => number;
  private readonly setTimeoutFn: (handler: () => void, ms: number) => number;
  private readonly clearTimeoutFn: (id: number) => void;
  private readonly setIntervalFn: (handler: () => void, ms: number) => number;
  private readonly clearIntervalFn: (id: number) => void;
  private readonly onBeat?: (beat: number) => void;

  private bpmField = 90;
  private beatsField = 4;

  private nextNoteTime = 0;
  private beatCounter = 0;
  private intervalId: number | null = null;
  private readonly pending: PendingClick[] = [];
  private readonly clickLog: ScheduledClick[] = [];
  private disposed = false;
  private _running = false;

  constructor(options: MetronomeSchedulerOptions) {
    this.ctx = options.context;
    this.readBpm = options.readBpm ?? (() => clampBpm(this.bpmField));
    this.readBeatsPerBar = options.readBeatsPerBar ?? (() => this.beatsField);
    this.setTimeoutFn =
      options.setTimeoutFn ?? ((handler, ms) => window.setTimeout(handler, ms) as unknown as number);
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((id) => window.clearTimeout(id));
    this.setIntervalFn =
      options.setIntervalFn ?? ((handler, ms) => window.setInterval(handler, ms) as unknown as number);
    this.clearIntervalFn = options.clearIntervalFn ?? ((id) => window.clearInterval(id));
    this.onBeat = options.onBeat;
  }

  get running(): boolean {
    return this._running;
  }

  /** Mutable BPM used only when no readBpm reader is injected (tests). */
  set bpm(value: number) {
    this.bpmField = clampBpm(value);
  }

  get bpm(): number {
    return this.bpmField;
  }

  /** Mutable beats-per-bar used only when no reader is injected (tests). */
  set beatsPerBar(value: number) {
    this.beatsField = Math.max(1, Math.round(value));
  }

  get beatsPerBar(): number {
    return this.beatsField;
  }

  /** Number of indicator callbacks still waiting to fire. */
  get pendingIndicatorCount(): number {
    return this.pending.filter((click) => !click.fired).length;
  }

  /** Whether the lookahead interval is currently installed. */
  get timerActive(): boolean {
    return this.intervalId !== null;
  }

  /** Snapshot of every click scheduled so far: beat index and audio time. */
  getScheduledClicks(): readonly ScheduledClick[] {
    return this.clickLog.slice();
  }

  start(): void {
    if (this._running || this.disposed) return;
    if (this.ctx.state === "suspended") void this.ctx.resume();
    this.beatCounter = 0;
    this.nextNoteTime = this.ctx.currentTime + START_DELAY_S;
    this._running = true;
    this.scheduler(); // queue the first click immediately
    this.intervalId = this.setIntervalFn(this.scheduler, LOOKAHEAD_MS);
  }

  private scheduler = (): void => {
    if (!this._running) return;
    while (this.nextNoteTime < this.ctx.currentTime + SCHEDULE_AHEAD_S) {
      const beatsPerBar = Math.max(1, Math.round(this.readBeatsPerBar()));
      const beat = ((this.beatCounter % beatsPerBar) + beatsPerBar) % beatsPerBar;
      this.scheduleClick(beat, this.nextNoteTime);
      this.nextNoteTime += 60.0 / clampBpm(this.readBpm());
      this.beatCounter += 1;
    }
  };

  private scheduleClick(beat: number, time: number): void {
    const isDownbeat = beat === 0;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.frequency.value = isDownbeat ? 1200 : 800;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.exponentialRampToValueAtTime(isDownbeat ? 0.6 : 0.4, time + 0.001);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(env);
    env.connect(this.ctx.destination);
    osc.start(time);
    osc.stop(time + CLICK_DURATION_S);

    // Once the click has finished, its nodes disconnect themselves instead of
    // accumulating for the lifetime of the AudioContext.
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };

    this.clickLog.push({ beat, time });
    if (this.clickLog.length > MAX_CLICK_LOG) this.clickLog.shift();

    const click: PendingClick = {
      beat,
      time,
      timeoutId: -1,
      osc,
      env,
      fired: false,
    };
    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    click.timeoutId = this.setTimeoutFn(() => this.fireIndicator(click), delayMs);
    this.pending.push(click);
  }

  /** Recompute the next beat from the most recently scheduled click so the
   * new BPM applies on the next boundary, without clearing queued clicks. */
  notifyTempoChanged(): void {
    if (!this._running) return;
    const last = this.clickLog.at(-1);
    if (!last) return;
    this.nextNoteTime = last.time + 60.0 / clampBpm(this.readBpm());
  }

  private fireIndicator(click: PendingClick): void {
    if (click.fired) return;
    click.fired = true;
    this.removePending(click);
    const beatsPerBar = Math.max(1, Math.round(this.readBeatsPerBar()));
    this.onBeat?.(click.beat % beatsPerBar);
  }

  private removePending(click: PendingClick): void {
    const index = this.pending.indexOf(click);
    if (index !== -1) this.pending.splice(index, 1);
  }

  private teardownClick(click: PendingClick): void {
    if (!click.fired) this.clearTimeoutFn(click.timeoutId);
    try {
      click.osc.stop();
    } catch {
      // Already stopped or finished: nothing left to cancel.
    }
    // Disconnect immediately; also clears onended's work if it has not run.
    click.osc.onended = null;
    click.osc.disconnect();
    click.env.disconnect();
    this.removePending(click);
  }

  stop(): void {
    if (this.intervalId !== null) {
      this.clearIntervalFn(this.intervalId);
      this.intervalId = null;
    }
    for (const click of this.pending.splice(0)) this.teardownClick(click);
    this._running = false;
  }

  /** Full release: stop scheduling and close the AudioContext. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    await this.ctx.close();
  }
}
