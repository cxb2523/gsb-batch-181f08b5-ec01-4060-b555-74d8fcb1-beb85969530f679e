import Note from "@/audio/note";
import Player from "@/audio/play";
import { Track } from "@/audio/track";
import { durationToSeconds } from "@/audio/util";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

class MockTrack implements Track {
  name: string;

  notes: Array<Note>;

  record: Array<[number, number]>;

  constructor() {
    this.name = "MockTrack";
    this.notes = [];
    this.record = [];
  }

  play(
    _context: AudioContext,
    _destination: AudioNode,
    index: number,
    time: number
  ) {
    this.record.push([index, time]);
  }
}

/** Audio context stub whose clock only moves when a test advances it. */
function mockContext(startTime = 0.1): AudioContext & { currentTime: number } {
  return { currentTime: startTime } as AudioContext & {
    currentTime: number;
  };
}

/** Let the scheduler run for a while against an advanced audio clock. */
function pumpScheduler(context: AudioContext & { currentTime: number }): void {
  context.currentTime += 1;
  vi.advanceTimersByTime(100);
}

test("Sanity check for durationToSeconds", () => {
  const actual = durationToSeconds(60.0, 1);
  expect(actual).toBe(4.0);
});

test("Check timing for playing tracks", () => {
  const context = mockContext();
  const destination = {} as AudioNode;
  const track = new MockTrack();

  const player = new Player(16, 1 / 16, 0.075, 120.0, 0.025);
  player.playTick(context, destination, [track]);

  expect(track.record).toEqual([[0, 0.15]]);
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("Stop cancels the pending scheduler timer and rewinds to first beat", () => {
  const context = mockContext();
  const destination = {} as AudioNode;
  const track = new MockTrack();
  const player = new Player(16, 1 / 16, 0.075, 120.0, 0.025);

  player.start(context, destination, [track]);
  expect(player.loop).toBe(true);
  expect(vi.getTimerCount()).toBe(1);
  pumpScheduler(context);
  const scheduledBeforeStop = track.record.length;
  expect(scheduledBeforeStop).toBeGreaterThan(0);

  player.stop();

  expect(player.loop).toBe(false);
  expect(player.index).toBe(-1);
  expect(vi.getTimerCount()).toBe(0);
  pumpScheduler(context);
  // No further notes are scheduled once the player has stopped.
  expect(track.record).toHaveLength(scheduledBeforeStop);
});

test("Restart after stop schedules from the first beat again", () => {
  const context = mockContext();
  const destination = {} as AudioNode;
  const track = new MockTrack();
  const player = new Player(16, 1 / 16, 0.075, 120.0, 0.025);

  player.start(context, destination, [track]);
  pumpScheduler(context);
  expect(player.index).toBeGreaterThan(0);

  player.stop();
  expect(player.index).toBe(-1);

  context.currentTime += 1;
  const notesBeforeRestart = track.record.length;
  player.start(context, destination, [track]);
  pumpScheduler(context);

  // The first note of the new run is beat zero, not the old index.
  expect(track.record[notesBeforeRestart][0]).toBe(0);
});

test("Rapid start/stop toggles never leave parallel schedulers or duplicate runs", () => {
  const context = mockContext();
  const destination = {} as AudioNode;
  const track = new MockTrack();
  const player = new Player(16, 1 / 16, 0.075, 120.0, 0.025);

  for (let i = 0; i < 5; i++) {
    player.start(context, destination, [track]);
    player.stop();
  }
  expect(vi.getTimerCount()).toBe(0);

  // A final start leaves exactly one scheduler timer, no matter how many
  // start/stop pairs ran before it.
  player.start(context, destination, [track]);
  expect(vi.getTimerCount()).toBe(1);

  pumpScheduler(context);
  // Only the latest run is scheduling notes: each recorded beat appears once.
  const beats = track.record.map(([index]) => index);
  expect(new Set(beats).size).toBe(beats.length);
});

test("A stale scheduler callback from a stopped run schedules nothing", () => {
  const context = mockContext();
  const destination = {} as AudioNode;
  const track = new MockTrack();
  const player = new Player(16, 1 / 16, 0.075, 120.0, 0.025);

  player.start(context, destination, [track]);
  pumpScheduler(context);
  const staleRunId = (player as unknown as { runId: number }).runId;
  const recorded = track.record.length;
  expect(recorded).toBeGreaterThan(0);

  player.stop();
  player.playTick(context, destination, [track], staleRunId);

  expect(track.record).toHaveLength(recorded);
  expect(vi.getTimerCount()).toBe(0);
});

test("Changing tempo mid-run applies to later steps without touching queued ones", () => {
  const context = mockContext();
  const destination = {} as AudioNode;
  const track = new MockTrack();
  const player = new Player(16, 1 / 16, 0.075, 120.0, 0.025);

  player.start(context, destination, [track]);
  pumpScheduler(context);
  const queuedBeforeTempoChange = track.record.map(([, time]) => time);
  expect(queuedBeforeTempoChange.length).toBeGreaterThan(0);

  player.tempo = 240.0;
  pumpScheduler(context);

  // Notes already scheduled keep their original times...
  const queuedAfterTempoChange = track.record
    .slice(0, queuedBeforeTempoChange.length)
    .map(([, time]) => time);
  expect(queuedAfterTempoChange).toEqual(queuedBeforeTempoChange);

  // ...and every new step advances by the new (halved) step duration.
  const newStepDuration = durationToSeconds(240.0, 0.075);
  const newTimes = track.record
    .slice(queuedBeforeTempoChange.length)
    .map(([, time]) => time);
  expect(newTimes.length).toBeGreaterThan(0);
  for (let i = 1; i < newTimes.length; i++) {
    expect(newTimes[i] - newTimes[i - 1]).toBeCloseTo(newStepDuration);
  }
});
