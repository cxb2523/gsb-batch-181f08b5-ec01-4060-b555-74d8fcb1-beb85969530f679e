/**
 * Tests for VoiceBus, the shared output chain and voice lifecycle owner.
 *
 * These run against a mock AudioContext that renders real samples on a driven
 * clock, so the acceptance questions can be answered directly: the peak that
 * reaches the destination after overlapping strikes, the active voice count
 * under repeated cap pressure, what a parameter change does to old and new
 * voices, and whether nodes are actually released.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { VoiceBus, MASTER_TRIM, NEAR_INAUDIBLE, RELEASE_SECONDS } from '../src/audio/voice-bus.js';
import { renderStrike } from '../src/audio/synth.js';
import { MockAudioContext } from './helpers/mock-audio.mjs';

const SR = 48000;

/** A short decaying tone with a known peak, standing in for a rendered strike. */
function tone({ peak = 0.7, seconds = 1, freq = 130, tau = 0.25 } = {}) {
  const length = Math.floor(seconds * SR);
  const out = new Float32Array(length);
  let actualPeak = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SR;
    // Sine starts at zero (a struck membrane starts at rest), decays smoothly.
    const v = peak * Math.sin(2 * Math.PI * freq * t) * Math.exp(-t / tau);
    out[n] = v;
    actualPeak = Math.max(actualPeak, Math.abs(v));
  }
  return { samples: out, peak: actualPeak };
}

/** A real rendered strike, so the test exercises the actual synth output. */
function realStrike(gain = 0.7) {
  const freqs = Float64Array.from([131.3, 209.7, 288.1, 460.5]);
  const amps = Float64Array.from([0.42, -0.19, 0.08, -0.03]);
  const taus = Float64Array.from([1.1, 0.7, 0.45, 0.2]);
  return renderStrike({ freqs, amps, taus, sampleRate: SR, gain });
}

function makeBus(maxVoices = 4) {
  const ctx = new MockAudioContext({ sampleRate: SR });
  const bus = new VoiceBus(ctx, { maxVoices });
  // The mock folds the shared chain into its trim + hard clip model.
  ctx._setMasterTrim(MASTER_TRIM);
  return { ctx, bus };
}

test('overlapping voices can never cross full scale at the destination', () => {
  // Without the shared safety stage, stacking per-voice-normalised strikes is
  // exactly what pushed the destination past 1.0 (see the summation test in
  // audio.test.mjs). Six loud voices starting together would sum to >4.
  const { ctx, bus } = makeBus(6);
  const { samples } = tone({ peak: 0.72, seconds: 1 });

  for (let i = 0; i < 6; i++) bus.addVoice(samples, { refHz: 130 });
  assert.equal(bus.voiceCount, 6);

  ctx.tick(0.5);
  assert.ok(
    ctx.destination.peak <= 1,
    `shared chain must hard-limit the sum, destination peak was ${ctx.destination.peak}`,
  );
});

test('a single strike keeps its real level, so rim and centre stay distinguishable', () => {
  // The limiter must not flatten every strike to the same loudness. One voice on
  // its own passes the chain with only the fixed trim applied, so the ratio of a
  // centre strike to a rim strike survives unchanged. Each strike is measured on
  // a fresh context so the destination's running peak cannot mix the two.
  const peakOf = (strike) => {
    const c = new MockAudioContext({ sampleRate: SR });
    const b = new VoiceBus(c, { maxVoices: 4 });
    c._setMasterTrim(MASTER_TRIM);
    b.addVoice(strike, { refHz: 130 });
    c.tick(0.2);
    return c.destination.peak;
  };

  const loudPeak = peakOf(tone({ peak: 0.72 }).samples);
  const softPeak = peakOf(tone({ peak: 0.18 }).samples);

  assert.ok(loudPeak > softPeak * 2.5, `loud ${loudPeak} should clearly exceed soft ${softPeak}`);
  assert.ok(softPeak > 0.05, 'the soft strike must still be audible');
  assert.ok(loudPeak <= MASTER_TRIM * 0.72 + 1e-6, 'no limiting on a lone below-threshold voice');
  // The relative loudness the physics produced is preserved exactly.
  assert.ok(Math.abs(loudPeak / softPeak - 0.72 / 0.18) < 0.05);
});

test('at the cap, the oldest near-inaudible voice is ended and the new strike is admitted', () => {
  const { ctx, bus } = makeBus(3);
  // Short, fast-decaying voices so the older ones are genuinely near inaudible
  // before the cap is exercised.
  const mk = (peak) => tone({ peak, seconds: 0.6, tau: 0.08 }).samples;

  const v0 = bus.addVoice(mk(0.7), { refHz: 130 });
  ctx.tick(0.35); // v0 has decayed far below the near-inaudible threshold
  const v1 = bus.addVoice(mk(0.7), { refHz: 130 });
  ctx.tick(0.01);
  const v2 = bus.addVoice(mk(0.7), { refHz: 130 });
  ctx.tick(0.01);
  assert.equal(bus.voiceCount, 3);

  const v3 = bus.addVoice(mk(0.7), { refHz: 130 });
  assert.ok(v3, 'a new strike must never be dropped at the cap');
  assert.equal(bus.voiceCount, 3, 'the active count must stay at the cap');
  assert.ok(!bus.active.includes(v0), 'the oldest, decayed voice should have been evicted');
  assert.ok(bus.active.includes(v1) && bus.active.includes(v2) && bus.active.includes(v3));
  assert.ok(v0.released, 'the evicted voice is released with a fade, not hard-stopped');
  assert.equal(bus.draining.length, 1);
});

test('when nothing is near inaudible, the oldest voice is the fallback victim', () => {
  // Slow-decaying, long voices: at the cap every voice is still loud, so the
  // policy falls back to the oldest rather than refusing the new strike.
  const { ctx, bus } = makeBus(3);
  // tau 8 s: after 20 ms the envelope is exp(-0.02/8) ~= 0.9975, nowhere near the
  // near-inaudible threshold, so no voice qualifies for the preferred path.
  const mk = () => tone({ peak: 0.7, seconds: 2, tau: 8 }).samples;

  const v0 = bus.addVoice(mk(), { refHz: 130 });
  ctx.tick(0.01);
  const v1 = bus.addVoice(mk(), { refHz: 130 });
  ctx.tick(0.01); // let v1 render samples before v2 exists, so every occupant is loud
  const v2 = bus.addVoice(mk(), { refHz: 130 });
  ctx.tick(0.01);
  assert.equal(bus.voiceCount, 3);
  assert.ok(
    bus.active.every((v) => bus._levelAt(v, ctx.currentTime) > NEAR_INAUDIBLE),
    'all three voices are still clearly audible',
  );

  const v3 = bus.addVoice(mk(), { refHz: 130 });
  assert.equal(bus.voiceCount, 3);
  assert.ok(!bus.active.includes(v0), 'fallback eviction takes the oldest voice');
  assert.ok(bus.active.includes(v3), 'the new strike still got a slot');
  assert.ok(bus.active.includes(v1) && bus.active.includes(v2), 'the newer voices keep ringing');
});

test('a mallet or shape change retires old voices with a fade and frees their slots', () => {
  const { ctx, bus } = makeBus(4);
  const samples = realStrike(0.7);

  const before = [bus.addVoice(samples, { refHz: 130 }), bus.addVoice(samples, { refHz: 130 })];
  assert.equal(bus.voiceCount, 2);

  bus.retireVoices();
  assert.equal(bus.voiceCount, 0, 'retired voices free their slots at once');
  assert.equal(bus.draining.length, 2, 'they finish their fade on the draining list');
  assert.ok(before.every((v) => v.released));

  // The release is a ramp to zero, not a cut: the gain automation is scheduled.
  const now = ctx.currentTime;
  for (const v of before) {
    const endGain = v.gain.gain.valueAt(now + RELEASE_SECONDS);
    assert.ok(endGain < 0.05, `gain should have faded near zero, got ${endGain}`);
  }

  // New strikes under the new parameters are admitted straight away.
  const fresh = bus.addVoice(samples, { refHz: 130 });
  assert.equal(bus.voiceCount, 1);
  assert.ok(bus.active.includes(fresh));
});

test('a pitch change retunes running voices by the reference ratio, smoothly', () => {
  const { ctx, bus } = makeBus(4);
  const samples = realStrike(0.7);

  const v1 = bus.addVoice(samples, { refHz: 130 });
  const v2 = bus.addVoice(samples, { refHz: 130 });
  // 130 -> 195 Hz is a factor of 1.5.
  bus.setReferencePitch(195, 0.05);

  // Voices keep their slots and their playback rate eases toward 1.5.
  assert.equal(bus.voiceCount, 2);
  assert.ok(bus.active.includes(v1) && bus.active.includes(v2));
  ctx.tick(0.08); // shorter than the rendered strike, so the voices are still ringing
  for (const v of [v1, v2]) {
    const rate = v.src.playbackRate.valueAt(ctx.currentTime);
    assert.ok(rate > 1.3 && rate < 1.5, `rate should be easing toward 1.5, got ${rate}`);
  }
  // After several time constants it settles on the target, without a jump.
  ctx.tick(0.25);
  for (const v of [v1, v2]) {
    assert.ok(
      Math.abs(v.src.playbackRate.valueAt(ctx.currentTime) - 1.5) < 1e-2,
      'playback rate should settle at the reference ratio',
    );
  }

  // A voice added afterwards renders at the new reference and starts at unity
  // rate (no bend): the buffer itself already contains the new pitch.
  const v3 = bus.addVoice(samples, { refHz: 195 });
  assert.equal(v3.src.playbackRate.value, 1);
  assert.equal(v3.refHz, 195);
});

test('a bend multiplies the pitch ratio and applies to every running voice', () => {
  const { ctx, bus } = makeBus(4);
  const samples = realStrike(0.7);

  const v1 = bus.addVoice(samples, { refHz: 130 });
  bus.setReferencePitch(260, 0.05); // ratio 2
  ctx.tick(0.3);
  bus.setBend(1.25, 0.05); // bend on top: target rate 2 * 1.25 = 2.5
  ctx.tick(0.3);
  assert.ok(
    Math.abs(v1.src.playbackRate.valueAt(ctx.currentTime) - 2.5) < 1e-2,
    'the bend must compound the pitch ratio',
  );

  // A new voice at the current reference starts at the bend rate directly.
  const v2 = bus.addVoice(samples, { refHz: 260 });
  assert.equal(v2.src.playbackRate.value, 1.25);
});

test('voices that end naturally disconnect and leave no nodes behind', () => {
  const { ctx, bus } = makeBus(4);
  const samples = tone({ peak: 0.6, seconds: 0.3 }).samples;

  bus.addVoice(samples, { refHz: 130 });
  bus.addVoice(samples, { refHz: 130 });
  assert.equal(bus.voiceCount, 2);

  ctx.tick(0.4); // both buffers fully played
  assert.equal(bus.voiceCount, 0, 'natural endings remove the voices');
  assert.equal(bus.draining.length, 0);
  // Only the three shared-chain nodes remain connected.
  assert.equal(ctx.connectedNodeCount(), 3);
});

test('repeated cap pressure never exceeds the cap and drains every released node', () => {
  const { ctx, bus } = makeBus(4);
  const samples = tone({ peak: 0.7, seconds: 0.8, tau: 0.12 }).samples;

  let peakCount = 0;
  for (let round = 0; round < 10; round++) {
    bus.addVoice(samples, { refHz: 130 });
    bus.addVoice(samples, { refHz: 130 });
    peakCount = Math.max(peakCount, bus.voiceCount);
    ctx.tick(0.15);
  }
  assert.ok(peakCount <= 4, `active voices never exceed the cap, saw ${peakCount}`);

  // Let everything ring out and finish its release fades.
  ctx.tick(2);
  assert.equal(bus.voiceCount, 0);
  assert.equal(bus.draining.length, 0, 'no released voice lingers after its fade');
  assert.equal(ctx.connectedNodeCount(), 3, 'only the shared chain remains');
  assert.ok(ctx.destination.peak <= 1, 'output stayed inside full scale throughout');
});

test('the whole shared chain is wired limiter -> trim -> safety -> destination', () => {
  const { ctx, bus } = makeBus();
  assert.ok(bus.limiter.connections.has(bus.master));
  assert.ok(bus.master.connections.has(bus.safety));
  assert.ok(bus.safety.connections.has(ctx.destination));
  assert.equal(bus.master.gain.value, MASTER_TRIM);
  // The safety curve maps anything out of range back onto [-1, 1].
  const curve = bus.safety.curve;
  assert.equal(curve[0], -1);
  assert.equal(curve[curve.length - 1], 1);
});

test('after a mallet change, new strikes run under the new parameters while old ones fade', () => {
  // Acceptance mirror: change a parameter while voices ring, confirm the old
  // voices fade and a subsequent strike is a fresh, fully-slot-owning voice.
  const { ctx, bus } = makeBus(4);
  const oldStrike = realStrike(0.7);
  const oldVoices = [bus.addVoice(oldStrike, { refHz: 130 }), bus.addVoice(oldStrike, { refHz: 130 })];

  bus.retireVoices();
  assert.equal(bus.voiceCount, 0, 'old voices released their slots');
  assert.ok(oldVoices.every((v) => v.released));

  // The new strike is rendered separately by the app with new mallet parameters;
  // here a different gain stands in for that different render. It must start a
  // clean voice with no relationship to the retired set.
  const newStrike = realStrike(0.35);
  const fresh = bus.addVoice(newStrike, { refHz: 130 });
  assert.equal(bus.voiceCount, 1);
  assert.ok(!fresh.released);
  assert.ok(!oldVoices.includes(fresh));
  assert.equal(fresh.buffer, newStrike, 'the new voice carries the newly rendered samples');

  // Once the release window elapses the old nodes are gone entirely.
  ctx.tick(RELEASE_SECONDS + 0.05);
  assert.ok(oldVoices.every((v) => v.disposed), 'retired voices are fully disposed after fading');
  assert.equal(bus.draining.length, 0);
});

test('alternating parameter changes and strikes never accumulate nodes or exceed the cap', () => {
  // Hammer the lifecycle: strike, change parameter, strike, re-solve, strike,
  // well past the cap, then ring everything out. No residue may survive.
  const { ctx, bus } = makeBus(4);
  const strike = realStrike(0.6);

  for (let i = 0; i < 12; i++) {
    bus.addVoice(strike, { refHz: 130 });
    bus.addVoice(strike, { refHz: 130 });
    if (i % 2 === 0) bus.retireVoices(); // a parameter/shape change
    else bus.setReferencePitch(130 + i * 5, 0.03); // or a pitch move
    assert.ok(bus.voiceCount <= 4, `cap holds at iteration ${i}, got ${bus.voiceCount}`);
    ctx.tick(0.02);
  }

  ctx.tick(8); // longer than the longest rendered strike, so every voice ends
  assert.equal(bus.voiceCount, 0);
  assert.equal(bus.draining.length, 0, 'no draining voice survives the session');
  assert.equal(ctx.connectedNodeCount(), 3, 'all per-voice nodes were released');
  assert.ok(ctx.destination.peak <= 1, 'the output never crossed full scale');
});
