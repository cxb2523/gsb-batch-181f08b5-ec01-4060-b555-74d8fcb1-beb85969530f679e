import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "./support/load-ts.mjs";
import { createFakeAudioEnvironment } from "./support/fake-audio.mjs";

const repoRoot = new URL("../", import.meta.url);

const {
  MetronomeScheduler,
  clampBpm,
  MIN_BPM,
  MAX_BPM,
  SCHEDULE_AHEAD_S,
  LOOKAHEAD_MS,
} = await importTs("lib/audio/metronome-scheduler.ts");
const { makeTapTempo } = await importTs("lib/audio/tap-tempo.ts");

function makeEngine(overrides = {}) {
  const env = createFakeAudioEnvironment();
  const beats = [];
  const engine = new MetronomeScheduler({
    context: env.context,
    setTimeoutFn: env.timers.setTimeout,
    clearTimeoutFn: env.timers.clearTimeout,
    setIntervalFn: env.timers.setInterval,
    clearIntervalFn: env.timers.clearInterval,
    onBeat: (beat) => beats.push({ beat, at: env.context.currentTime }),
    ...overrides,
  });
  return { ...env, engine, beats };
}

test("tempo change: the next beat interval is computed with the new BPM", () => {
  const { clock, context, engine } = makeEngine();
  engine.start();

  // At 90 BPM one beat is 60/90 ≈ 0.6667 s; the first pass schedules the
  // initial click only (the second beat would land outside the 0.1 s window).
  let clicks = engine.getScheduledClicks();
  assert.equal(clicks.length, 1);
  const firstTime = clicks[0].time;

  // Drag the BPM before the first click has even fired.
  engine.bpm = 120;
  engine.notifyTempoChanged();

  // Run the lookahead loop until at least four clicks are queued.
  for (let i = 0; i < 500 && engine.getScheduledClicks().length < 4; i++) {
    clock.tick(LOOKAHEAD_MS);
  }
  engine.stop();

  clicks = engine.getScheduledClicks();
  const intervals = clicks.slice(1).map((click, i) => click.time - clicks[i].time);

  // Every interval after the tempo change follows the new BPM exactly.
  for (const interval of intervals) {
    assert.ok(
      Math.abs(interval - 0.5) < 1e-9,
      `expected 60/120 = 0.5s interval, got ${interval}`,
    );
  }
  // And it must not still be the old 90 BPM spacing.
  assert.ok(Math.abs(intervals[0] - 60 / 90) > 1e-6);
  // The already-queued first click keeps its original audio time.
  assert.equal(clicks[0].time, firstTime);
  assert.ok(context.currentTime >= 0);
});

test("tempo change mid-playback applies on the next boundary, not by clearing the queue", () => {
  const { clock, engine } = makeEngine();
  engine.start();

  // Advance past two real beats at 90 BPM.
  clock.tick(1400);
  const before = engine.getScheduledClicks();
  assert.ok(before.length >= 3);

  engine.bpm = 60;
  engine.notifyTempoChanged();
  const anchor = before.at(-1);

  // Run lookahead passes until a click beyond the anchor gets scheduled.
  let nextClick;
  for (let i = 0; i < 200 && !nextClick; i++) {
    clock.tick(LOOKAHEAD_MS);
    nextClick = engine
      .getScheduledClicks()
      .find((c) => c.time > anchor.time + 1e-12);
  }
  assert.ok(nextClick, "a further click should be scheduled after the change");
  assert.ok(
    Math.abs(nextClick.time - (anchor.time + 1.0)) < 1e-9,
    "the next boundary must sit one 60-BPM beat after the last scheduled click",
  );

  // The clicks scheduled before the change were never rescheduled.
  const after = engine.getScheduledClicks();
  for (const click of before) {
    assert.ok(after.some((c) => c.time === click.time && c.beat === click.beat));
  }
  engine.stop();
});

test("stop cancels every pending indicator callback", () => {
  const { clock, engine, beats } = makeEngine();
  engine.start();

  // Queue a handful of clicks without letting their indicator timeouts fire.
  clock.tick(10);
  assert.ok(engine.pendingIndicatorCount > 0, "clicks should be pending");

  engine.stop();
  assert.equal(engine.pendingIndicatorCount, 0);
  assert.equal(engine.timerActive, false);

  // No matter how far time advances after stop, no indicator fires.
  clock.tick(5000);
  assert.deepEqual(beats, []);
});

test("stop leaves no lookahead timer and a second stop is a no-op", () => {
  const { clock, engine } = makeEngine();
  engine.start();
  assert.equal(engine.timerActive, true);

  engine.stop();
  assert.equal(engine.timerActive, false);
  const pendingAfterStop = clock.pendingCount;
  engine.stop();
  assert.equal(clock.pendingCount, pendingAfterStop);
});

test("dispose releases the lookahead timer, pending callbacks and the AudioContext", async () => {
  const env = createFakeAudioEnvironment();
  const engine = new MetronomeScheduler({
    context: env.context,
    setTimeoutFn: env.timers.setTimeout,
    clearTimeoutFn: env.timers.clearTimeout,
    setIntervalFn: env.timers.setInterval,
    clearIntervalFn: env.timers.clearInterval,
  });
  engine.start();
  env.clock.tick(10);
  assert.ok(env.clock.pendingCount > 0);
  assert.equal(env.context.closed, false);

  await engine.dispose();

  assert.equal(engine.timerActive, false);
  assert.equal(engine.pendingIndicatorCount, 0);
  assert.equal(env.clock.pendingCount, 0, "no timers may survive unmount");
  assert.equal(env.context.closed, true, "the AudioContext must be closed on unmount");

  // A disposed engine cannot be restarted and disposing again is safe.
  engine.start();
  assert.equal(engine.running, false);
  await engine.dispose();
});

test("finished click nodes disconnect instead of accumulating", () => {
  const { clock, context, engine } = makeEngine();
  engine.start();
  // Run well past several clicks so their oscillators have reached stop time.
  clock.tick(2000);

  assert.ok(context.oscillators.length > 0);
  assert.ok(context.gains.length > 0);

  // Every node whose click has ended by now disconnected itself via onended.
  const naturallyEnded = context.oscillators.filter(
    (o) => o.stoppedAt !== null && o.stoppedAt <= context.currentTime,
  );
  assert.ok(naturallyEnded.length > 0, "some clicks should have finished naturally");
  for (const osc of naturallyEnded) {
    assert.equal(osc.disconnected, true, "oscillator should disconnect on ended");
    assert.equal(osc.connected.size, 0);
  }
  for (const gain of context.gains) {
    if (gain.disconnected) assert.equal(gain.connected.size, 0);
  }

  // Stopping must also tear down the not-yet-finished nodes without leaving
  // any connected audio graph behind.
  engine.stop();
  for (const osc of context.oscillators) {
    assert.equal(osc.disconnected, true, "stop must disconnect every remaining oscillator");
    assert.equal(osc.connected.size, 0);
  }
  for (const gain of context.gains) {
    assert.equal(gain.disconnected, true, "stop must disconnect every gain node");
  }
});

test("stop tears down clicks that have not finished yet", () => {
  const { clock, context, engine } = makeEngine();
  engine.start();
  clock.tick(5); // clicks queued, none have reached their audio time
  const queued = context.oscillators.filter((o) => o.stoppedAt !== null).length;
  assert.ok(queued > 0);

  engine.stop();

  const liveNodes = context.oscillators.filter((o) => !o.disconnected);
  assert.equal(liveNodes.length, 0, "pending oscillators must disconnect on stop");
  assert.equal(engine.pendingIndicatorCount, 0);
});

test("restart always begins on beat 0 (the downbeat)", () => {
  const { clock, engine, beats } = makeEngine();
  engine.start();
  clock.tick(2000);
  engine.stop();
  // At 90 BPM the first 2 s cover beats 0..2.
  assert.deepEqual(
    [...new Set(beats.map((b) => b.beat))].sort((a, b) => a - b),
    [0, 1, 2],
  );

  beats.length = 0;
  engine.start();
  const firstClick = engine.getScheduledClicks().at(-1);
  assert.equal(firstClick.beat, 0, "the first click after restart is the downbeat");
  clock.tick(100);
  assert.equal(beats[0].beat, 0, "the first indicator after restart is the downbeat");
  engine.stop();
});

test("meter change remaps pending indicator beats into the new bar", () => {
  let beatsPerBar = 4;
  const { clock, engine, beats } = makeEngine({
    readBeatsPerBar: () => beatsPerBar,
  });
  engine.start();
  clock.tick(5); // several clicks pending under 4/4

  beatsPerBar = 2; // switch to 2/4 before the pending timeouts fire
  clock.tick(2000);
  engine.stop();

  assert.ok(beats.length > 0);
  for (const { beat } of beats) {
    assert.ok(beat >= 0 && beat < 2, `beat ${beat} must index inside the 2-dot bar`);
  }
  // Downbeats still land on index 0.
  assert.equal(beats[0].beat, 0);
});

test("BPM is clamped to 30..280 for slider and tap-tempo values", () => {
  assert.equal(clampBpm(10), MIN_BPM);
  assert.equal(clampBpm(400), MAX_BPM);
  assert.equal(clampBpm(120), 120);
  assert.equal(MIN_BPM, 30);
  assert.equal(MAX_BPM, 280);

  const { clock, engine } = makeEngine();
  engine.start();
  engine.bpm = 999; // beyond the upper bound
  engine.notifyTempoChanged();
  // Run lookahead passes until at least one interval at the clamped BPM
  // exists in the log.
  let clicks = engine.getScheduledClicks();
  for (let i = 0; i < 200 && clicks.length < 2; i++) {
    clock.tick(LOOKAHEAD_MS);
    clicks = engine.getScheduledClicks();
  }
  assert.ok(clicks.length >= 2);
  const interval = clicks.at(-1).time - clicks.at(-2).time;
  assert.ok(
    Math.abs(interval - 60 / MAX_BPM) < 1e-9,
    "out-of-range BPM must be clamped to 280 in the scheduling loop",
  );
  engine.stop();
});

test("scheduler only queues events inside the lookahead window", () => {
  const { clock, context, engine } = makeEngine();
  engine.start();
  for (const click of engine.getScheduledClicks()) {
    assert.ok(click.time <= context.currentTime + SCHEDULE_AHEAD_S + 1e-9);
  }
  clock.tick(LOOKAHEAD_MS);
  for (const click of engine.getScheduledClicks()) {
    assert.ok(click.time <= context.currentTime + SCHEDULE_AHEAD_S + 1e-9);
  }
  engine.stop();
});

test("tap tempo is clamped to the same 30..280 range as the slider", () => {
  const tap = makeTapTempo();

  // Extremely slow taps would imply ~12 BPM; the result must floor at 30.
  assert.equal(tap.tap(0), null);
  assert.equal(tap.tap(5000), MIN_BPM);

  // Very fast taps would imply ~600 BPM; the result must cap at 280.
  const fast = makeTapTempo();
  fast.tap(0);
  fast.tap(100);
  assert.equal(fast.tap(200), MAX_BPM);

  // A normal tempo passes through, rounded to the nearest integer.
  const normal = makeTapTempo();
  normal.tap(0);
  normal.tap(500); // 120 BPM
  assert.equal(normal.tap(1000), 120);
});

test("hook wiring: refs feed the scheduler and unmount disposes the engine", async () => {
  // The React hook lives in a module that imports react; assert the wiring
  // contract directly from source so the suite needs no DOM renderer.
  const source = await readFile(
    new URL("lib/audio/use-metronome.ts", repoRoot),
    "utf8",
  );
  assert.match(source, /readBpm:\s*\(\)\s*=>\s*bpmRef\.current/);
  assert.match(source, /readBeatsPerBar:\s*\(\)\s*=>\s*beatsRef\.current/);
  assert.match(source, /engine\.dispose\(\)/);
  assert.match(source, /setCurrentBeat\(null\)/);
  assert.match(source, /beat % next/);
  assert.match(source, /notifyTempoChanged\(\)/);

  // The UI guards the highlighted index so it can never exceed the dot count,
  // and slider and tap changes travel through the clamping hook setter.
  const ui = await readFile(
    new URL("app/metronome/Metronome.tsx", repoRoot),
    "utf8",
  );
  assert.match(ui, /currentBeat < beatsPerBar/);
  assert.match(ui, /m\.setBpm\(value\)/);
  assert.doesNotMatch(ui, /const MIN_BPM = /, "BPM bounds should come from the audio module");
});
