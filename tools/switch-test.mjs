// Headless verification for the sound/scale switching lifecycle.
//
// Electron can't be installed in this sandbox, so this script builds a mock Web
// Audio graph plus the handful of DOM globals App touches, then drives the real
// src/app.js + src/audio/engine.js. The mock nodes record noteOn / noteOff /
// kill and every scheduled timer — exactly the state the acceptance criteria
// are about: which voices exist, which ended, and whether timers are dangling.
//
// Run: node tools/switch-test.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// Virtual clock + timer registry, shared with the mock AudioContext so the test
// can assert on dangling timers and advance time deterministically.
// ---------------------------------------------------------------------------

let nowMs = 0;
let nextTimerId = 1;
const pendingTimers = new Map();

const virtualClock = {
  now: () => nowMs,
  advance(ms) {
    const deadline = nowMs + ms;
    // Timers may schedule more timers while firing; drain in time order.
    for (;;) {
      const due = [...pendingTimers.entries()]
        .filter(([, t]) => t.at <= deadline)
        .sort((a, b) => a[1].at - b[1].at);
      if (!due.length) break;
      const [id, timer] = due[0];
      pendingTimers.delete(id);
      nowMs = timer.at;
      timer.fn();
    }
    nowMs = deadline;
  },
  pending: () => pendingTimers.size,
};

globalThis.setTimeout = (fn, delay = 0) => {
  const id = nextTimerId++;
  pendingTimers.set(id, { at: nowMs + Math.max(0, delay), fn });
  return id;
};
globalThis.clearTimeout = (id) => pendingTimers.delete(id);
globalThis.setInterval = () => {
  throw new Error('setInterval not supported by the switch harness');
};
globalThis.clearInterval = () => {};
globalThis.performance = { now: () => nowMs };
// App runs one rAF at boot; never pump it so the frame loop stays out of the
// deterministic timer stream.
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

// ---------------------------------------------------------------------------
// Mock Web Audio
// ---------------------------------------------------------------------------

class MockParam {
  constructor(value = 0) {
    this.value = value;
  }
  setValueAtTime(v) {
    this.value = v;
  }
  linearRampToValueAtTime(v) {
    this.value = v;
  }
  exponentialRampToValueAtTime(v) {
    this.value = v;
  }
  setTargetAtTime(v) {
    this.value = v;
  }
  setValueCurveAtTime() {}
  cancelScheduledValues() {}
  cancelAndHoldAtTime() {}
}

let nextNodeId = 1;

class MockNode {
  constructor(ctx, kind, extra = {}) {
    this.ctx = ctx;
    this.kind = kind;
    this.nodeId = nextNodeId++;
    this.connections = [];
    this.started = null;
    this.stopped = null;
    Object.assign(this, extra);
    ctx.nodes.add(this);
  }
  connect(dest) {
    this.connections.push(dest);
    return dest;
  }
  disconnect() {
    this.connections = [];
  }
  start(t) {
    this.started = t;
    this.ctx.activeNodes.add(this);
  }
  stop(t) {
    this.stopped = t;
    this.ctx.activeNodes.delete(this);
  }
}

class MockAudioBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(ch) {
    return this.channels[ch];
  }
}

class MockAudioContext {
  constructor() {
    this.sampleRate = 44100;
    this.state = 'running';
    // Track the virtual clock (seconds) so voice timers computed from
    // currentTime stay consistent with the test's setTimeout stream.
    this._currentTime = 0;
    this.nodes = new Set();
    this.activeNodes = new Set();
    this.destination = new MockNode(this, 'destination');
  }
  get currentTime() {
    return nowMs / 1000;
  }
  resume() {
    this.state = 'running';
  }
  createGain() {
    return new MockNode(this, 'gain', { gain: new MockParam(1) });
  }
  createOscillator() {
    return new MockNode(this, 'oscillator', {
      type: '',
      frequency: new MockParam(440),
      detune: new MockParam(0),
      periodicWave: null,
      setPeriodicWave(w) {
        this.periodicWave = w;
      },
    });
  }
  createBufferSource() {
    return new MockNode(this, 'buffer-source', {
      buffer: null,
      loop: false,
      playbackRate: new MockParam(1),
    });
  }
  createConstantSource() {
    return new MockNode(this, 'constant-source', { offset: new MockParam(0) });
  }
  createBiquadFilter() {
    return new MockNode(this, 'biquad-filter', {
      type: '',
      frequency: new MockParam(1000),
      Q: new MockParam(1),
      detune: new MockParam(0),
      gain: new MockParam(0),
    });
  }
  createDelay() {
    return new MockNode(this, 'delay', { delayTime: new MockParam(0.27) });
  }
  createWaveShaper() {
    return new MockNode(this, 'waveshaper', { curve: null, oversample: '2x' });
  }
  createConvolver() {
    return new MockNode(this, 'convolver', { buffer: null });
  }
  createDynamicsCompressor() {
    const node = new MockNode(this, 'compressor', {});
    for (const p of ['threshold', 'knee', 'ratio', 'attack', 'release']) {
      node[p] = new MockParam(0);
    }
    return node;
  }
  createAnalyser() {
    const node = new MockNode(this, 'analyser', {
      fftSize: 0,
      smoothingTimeConstant: 0,
      scope: new Uint8Array(128).fill(128),
    });
    node.getByteTimeDomainData = (arr) => arr.set(node.scope);
    return node;
  }
  createPeriodicWave() {
    return { periodic: true };
  }
  createBuffer(channels, length, sampleRate) {
    return new MockAudioBuffer(channels, length, sampleRate);
  }
}

globalThis.window = globalThis;
globalThis.window.addEventListener = () => {};
globalThis.AudioContext = MockAudioContext;
globalThis.webkitAudioContext = MockAudioContext;

// ---------------------------------------------------------------------------
// Minimal DOM
// ---------------------------------------------------------------------------

class MockElement {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.clientWidth = 196 * 3;
    this.listeners = new Map();
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  getContext() {
    return {
      imageSmoothingEnabled: false,
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData() {},
    };
  }
}

const elements = new Map([
  ['panel', new MockElement('canvas')],
  ['hit', new MockElement('div')],
]);

globalThis.document = {
  getElementById: (id) => elements.get(id) ?? null,
  createElement: (tag) => new MockElement(tag),
  addEventListener() {},
};
globalThis.location = { search: '' };
globalThis.URLSearchParams = URLSearchParams;

// ---------------------------------------------------------------------------
// Load the real App through a shim that exports the class instead of booting.
// ---------------------------------------------------------------------------

const appSource = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
const shimSource = appSource.replace(
  "window.addEventListener('DOMContentLoaded', () => new App());",
  'export { App };',
);
const shimPath = path.join(root, 'src', '.app-shim.mjs');
fs.writeFileSync(shimPath, shimSource);
let App;
try {
  ({ App } = await import(pathToFileURL(shimPath).href));
} finally {
  fs.rmSync(shimPath, { force: true });
}

const { PADS } = await import(pathToFileURL(path.join(root, 'src', 'core', 'keymap.js')).href);
const { PACKS } = await import(pathToFileURL(path.join(root, 'src', 'audio', 'presets.js')).href);

// ---------------------------------------------------------------------------
// Test framework
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

function voiceSnapshot(app) {
  const engine = app.engine;
  return {
    voiceIds: [...engine.voices.keys()].sort(),
    sustained: [...engine.sustained].sort(),
    held: [...app.held].sort(),
    keyDown: app.keyState.map((s) => s.down),
    auditionTimers: app.auditionTimers.length,
    sustain: engine.sustain,
    pendingTimers: virtualClock.pending(),
  };
}

/** Wrap kill() on every currently-live voice; returns the ids killed while fn runs. */
function trackKills(app, fn) {
  const killed = [];
  for (const [id, entry] of app.engine.voices) {
    const orig = entry.voice.kill.bind(entry.voice);
    entry.voice.kill = (t) => {
      killed.push(id);
      return orig(t);
    };
  }
  fn();
  return killed;
}

// ===========================================================================
// Test 1 — hold several keys, then switch pack: old voices end, one audition
// ===========================================================================

section('Test 1 — held keys + pack switch: all old voices end, one new audition');
{
  const app = new App();
  for (const i of [2, 7, 14]) app.pressPad(PADS[i], 0.8);

  const before = voiceSnapshot(app);
  check('three user voices sounding before switch', before.voiceIds.length === 3,
    before.voiceIds.join(','));
  check('user voices use k<index> ids', before.voiceIds.every((id) => /^k\d+$/.test(id)),
    before.voiceIds.join(','));

  const killed = trackKills(app, () => app.turnKnob(1, 1));

  const after = voiceSnapshot(app);
  check('every old voice removed from the voice table', after.voiceIds.length === 1,
    after.voiceIds.join(','));
  check('old voices were killed, not silently dropped', killed.length === 3,
    `killed ${killed.length}`);
  check('held set cleared by the switch', after.held.length === 0);
  check('key down flags all cleared', after.keyDown.every((d) => d === false));
  check('remaining voice is the new preview, not a key id',
    after.voiceIds.length === 1 && /^preview:\d+$/.test(after.voiceIds[0]),
    after.voiceIds.join(','));
  check('exactly one audition timer queued (the preview release)',
    after.auditionTimers === 1, `got ${after.auditionTimers}`);

  virtualClock.advance(500); // outlast the 420 ms preview
  const settled = voiceSnapshot(app);
  check('preview releases itself and leaves no voices', settled.voiceIds.length === 0,
    settled.voiceIds.join(','));
  check('no timers pending after preview', settled.pendingTimers === 0,
    `got ${settled.pendingTimers}`);

  // A key the user still has physically down can be re-pressed cleanly.
  app.pressPad(PADS[2], 0.8);
  const repress = voiceSnapshot(app);
  check('re-pressing a previously held key starts a fresh k2 voice',
    repress.voiceIds.includes('k2'), repress.voiceIds.join(','));
  app.releasePad(PADS[2]);
}

// ===========================================================================
// Test 2 — five rapid pack switches: only the last audition sounds
// ===========================================================================

section('Test 2 — five rapid pack switches: only the final audition plays');
{
  const app = new App();
  app.pressPad(PADS[4], 0.8);
  app.pressPad(PADS[9], 0.8);

  const noteOns = [];
  const killedIds = new Set();
  const realNoteOn = app.engine.noteOn.bind(app.engine);
  app.engine.noteOn = (id, midi, vel) => {
    noteOns.push({ id, at: virtualClock.now() });
    return realNoteOn(id, midi, vel);
  };
  const realStop = app.engine.stopVoice.bind(app.engine);
  app.engine.stopVoice = (id, immediate) => {
    killedIds.add(id);
    return realStop(id, immediate);
  };

  for (let i = 0; i < 5; i++) app.turnKnob(1, 1);

  const mid = voiceSnapshot(app);
  check('only one preview voice exists immediately after the burst',
    mid.voiceIds.length === 1, mid.voiceIds.join(','));
  check('that voice belongs to the final generation',
    mid.voiceIds[0] === `preview:${app.auditionGen}`, mid.voiceIds.join(','));
  check('only the newest generation timer remains queued',
    mid.auditionTimers === 1, `got ${mid.auditionTimers}`);
  check('no old user voices survived', !mid.voiceIds.some((id) => id.startsWith('k')),
    mid.voiceIds.join(','));

  virtualClock.advance(1200); // well past every audition window

  const previewOns = noteOns.filter((n) => n.id.startsWith('preview:'));
  const arpOns = noteOns.filter((n) => n.id.startsWith('aud'));
  // Each switch starts its preview immediately (that is the point of a preview),
  // but every earlier one is killed again by the next switch's stopAll, so only
  // the final generation's preview is ever actually audible at a moment in time.
  check('five switches each started a preview', previewOns.length === 5,
    `got ${previewOns.length}`);
  check('the first four previews were killed by later switches',
    previewOns.slice(0, 4).every((n) => killedIds.has(n.id)),
    `killed: ${[...killedIds].join(',')}`);
  check('the final preview was never killed',
    !killedIds.has(`preview:${app.auditionGen}`));
  check('no stale scale-arp notes fire', arpOns.length === 0, `got ${arpOns.length}`);

  const end = voiceSnapshot(app);
  check('voice table empty after everything settles', end.voiceIds.length === 0,
    end.voiceIds.join(','));
  check('zero dangling timers', end.pendingTimers === 0, `got ${end.pendingTimers}`);
}

// ===========================================================================
// Test 3 — rapid scale switches: only the last arpeggio fires
// ===========================================================================

section('Test 3 — rapid scale switches: only the last arpeggio is audible');
{
  const app = new App();
  app.pressPad(PADS[11], 0.8);

  const noteOns = [];
  const realNoteOn = app.engine.noteOn.bind(app.engine);
  app.engine.noteOn = (id, midi, vel) => {
    noteOns.push(id);
    return realNoteOn(id, midi, vel);
  };

  for (let i = 0; i < 4; i++) app.turnKnob(0, 1);
  const gen = app.auditionGen;

  virtualClock.advance(1200); // 3*95 ms onsets + 320 ms releases

  const arpOns = noteOns.filter((id) => id.startsWith('aud'));
  check('exactly three arpeggio notes, all from the final generation',
    arpOns.length === 3 && arpOns.every((id) => id.startsWith(`aud${gen}:`)),
    arpOns.join(','));
  check('the held key was killed on the first switch',
    !app.engine.voices.has('k11'));
  // The default bell is a ringing voice, so noteOff is a no-op by design and
  // its engine-owned ring timer reaps it. Advance beyond the longest ring
  // (GLASSBELL tails run up to ~3.6 s) to prove nothing is left dangling.
  const at1200 = voiceSnapshot(app);
  check('only arpeggio ring voices remain at 1.2 s',
    at1200.voiceIds.every((id) => id.startsWith(`aud${gen}:`)),
    at1200.voiceIds.join(','));
  virtualClock.advance(5000);
  const end = voiceSnapshot(app);
  check('no voices left after the arpeggio tails finish', end.voiceIds.length === 0,
    end.voiceIds.join(','));
  check('no timers left after the arpeggio tails finish', end.pendingTimers === 0,
    `got ${end.pendingTimers}`);
}

// ===========================================================================
// Test 4 — sustain on, switch preset: sets consistent, nothing stuck on release
// ===========================================================================

section('Test 4 — sustain + preset switch: bookkeeping consistent, no stuck voices');
{
  const app = new App();
  // LEADS presets are heldVoice, so sustain actually retains them on noteOff —
  // the default bell rings out regardless of the pedal.
  const leadsIndex = PACKS.findIndex((p) => p.name === 'LEADS');
  while (app.packIndex !== leadsIndex) app.turnKnob(1, 1);
  virtualClock.advance(600); // settle the pack-switch preview

  app.setSustain(true);
  check('sustain flag on in app and engine', app.sustain === true && app.engine.sustain === true);

  for (const i of [1, 5, 8]) {
    app.pressPad(PADS[i], 0.8);
    app.releasePad(PADS[i]);
  }
  const held = voiceSnapshot(app);
  check('released notes kept alive by sustain', held.sustained.length === 3,
    held.sustained.join(','));
  check('sustained ids match voice table ids',
    JSON.stringify(held.sustained) === JSON.stringify([...held.voiceIds].sort()),
    `sustained=${held.sustained} voices=${held.voiceIds}`);

  app.pressKnob(1, 1); // switch preset inside the pack while Space is held
  const after = voiceSnapshot(app);
  check('switch clears the sustained set', after.sustained.length === 0,
    after.sustained.join(','));
  check('switch kills every sustained voice', !after.voiceIds.some((id) => id.startsWith('k')),
    after.voiceIds.join(','));
  check('only the new preview remains',
    after.voiceIds.length === 1 && after.voiceIds[0] === `preview:${app.auditionGen}`,
    after.voiceIds.join(','));
  check('sustain switch itself stays on (Space still physically held)',
    after.sustain === true);

  virtualClock.advance(500);
  const previewDone = voiceSnapshot(app);
  check('preview is not captured by sustain',
    previewDone.voiceIds.length === 0 && previewDone.sustained.length === 0,
    `voices=${previewDone.voiceIds} sustained=${previewDone.sustained}`);

  app.setSustain(false); // Space released
  const released = voiceSnapshot(app);
  check('after Space release: no voices', released.voiceIds.length === 0,
    released.voiceIds.join(','));
  check('after Space release: no sustained entries', released.sustained.length === 0);
  check('after Space release: no timers', released.pendingTimers === 0,
    `got ${released.pendingTimers}`);
}

// ===========================================================================
// Test 5 — drum tails: ringing voices and their cleanup timers are reaped
// ===========================================================================

section('Test 5 — drum pack tails: ringing voices and timers reaped on switch');
{
  const app = new App();
  const drumsIndex = PACKS.findIndex((p) => p.name === 'DRUMS');
  while (app.packIndex !== drumsIndex) app.turnKnob(1, 1);
  virtualClock.advance(600); // past the 420 ms preview release
  const slate = voiceSnapshot(app);
  // No user voices; anything still present is a self-cleaning ring preview whose
  // timer is owned by the engine, not an audition callback.
  check('no user voices before drumming', !slate.voiceIds.some((id) => id.startsWith('k')),
    slate.voiceIds.join(','));
  check('no audition callbacks still queued', slate.auditionTimers === 0,
    `got ${slate.auditionTimers}`);
  virtualClock.advance(5000); // let ring previews fully self-clean
  check('fully quiet before drumming',
    voiceSnapshot(app).voiceIds.length === 0 && virtualClock.pending() === 0,
    `voices=${voiceSnapshot(app).voiceIds.length} timers=${virtualClock.pending()}`);

  for (const i of [0, 3, 6, 9]) app.pressPad(PADS[i], 0.9);
  const ringing = voiceSnapshot(app);
  check('ringing drum voices registered', ringing.voiceIds.length === 4,
    `got ${ringing.voiceIds.length}`);
  check('each ringing voice scheduled a cleanup timer',
    ringing.pendingTimers >= 4, `got ${ringing.pendingTimers}`);

  app.turnKnob(1, 1); // switch away before the tails finish
  const after = voiceSnapshot(app);
  check('all drum tails removed on switch', !after.voiceIds.some((id) => id.startsWith('k')),
    after.voiceIds.join(','));
  check('only the new pack preview remains',
    after.voiceIds.length === 1 && after.voiceIds[0].startsWith('preview:'),
    after.voiceIds.join(','));

  virtualClock.advance(3000); // longer than any ring cleanup delay
  const settled = voiceSnapshot(app);
  check('no ghost drum voices ring out later', settled.voiceIds.length === 0,
    settled.voiceIds.join(','));
  check('no timers survive the tails', settled.pendingTimers === 0,
    `got ${settled.pendingTimers}`);
}

// ===========================================================================
// Test 6 — panic mid-audition: queued arpeggio notes never sound
// ===========================================================================

section('Test 6 — panic during a scale audition cancels the queued notes');
{
  const app = new App();
  app.pressPad(PADS[3], 0.8);
  app.turnKnob(0, 1); // schedules three arpeggio notes at 0/95/190 ms
  const gen = app.auditionGen;

  const noteOns = [];
  const realNoteOn = app.engine.noteOn.bind(app.engine);
  app.engine.noteOn = (id, midi, vel) => {
    noteOns.push(id);
    return realNoteOn(id, midi, vel);
  };

  app.panic(); // before the 95 ms second note
  check('panic clears the audition timer queue', app.auditionTimers.length === 0);
  check('panic bumps the generation so stale timers no-op', app.auditionGen === gen + 1);

  virtualClock.advance(1200);
  const arpAfterPanic = noteOns.filter((id) => id.startsWith('aud'));
  check('no arpeggio note sounds after panic', arpAfterPanic.length === 0,
    arpAfterPanic.join(','));
  const end = voiceSnapshot(app);
  check('panic leaves no voices', end.voiceIds.length === 0, end.voiceIds.join(','));
  check('panic leaves no timers', end.pendingTimers === 0, `got ${end.pendingTimers}`);
}

// ===========================================================================
// Test 7 — pressing the scale knob uses the same clean-switch path
// ===========================================================================

section('Test 7 — scale knob press: old voices end, only the new arpeggio plays');
{
  const app = new App();
  app.pressPad(PADS[6], 0.8);
  app.pressPad(PADS[16], 0.8);
  const scaleBefore = app.scaleIndex;

  app.pressKnob(0, 1); // scale knob push steps the scale
  check('scale actually advanced', app.scaleIndex === (scaleBefore + 1) % 8);

  const after = voiceSnapshot(app);
  check('held keys released by the knob press', after.held.length === 0);
  check('no user voices survive the knob press',
    !after.voiceIds.some((id) => id.startsWith('k')), after.voiceIds.join(','));

  const noteOns = [];
  const realNoteOn = app.engine.noteOn.bind(app.engine);
  app.engine.noteOn = (id, midi, vel) => {
    noteOns.push(id);
    return realNoteOn(id, midi, vel);
  };
  virtualClock.advance(1200);
  const arp = noteOns.filter((id) => id.startsWith(`aud${app.auditionGen}:`));
  check('the new scale arpeggio plays (three notes)', arp.length === 3, arp.join(','));
  virtualClock.advance(5000); // outlast ring tails
  const end = voiceSnapshot(app);
  check('nothing left sounding or pending',
    end.voiceIds.length === 0 && end.pendingTimers === 0,
    `voices=${end.voiceIds} timers=${end.pendingTimers}`);
}

// ===========================================================================
// Test 8 — interleaved pack / preset / scale switches never cross wires
// ===========================================================================

section('Test 8 — interleaved switch types: one generation rules, no cross-talk');
{
  const app = new App();
  app.pressPad(PADS[20], 0.85);

  // Mix all three paths in quick succession, including a wrap-around preset.
  app.turnKnob(1, 1); // pack
  app.pressKnob(1, 1); // preset inside new pack
  app.turnKnob(0, 1); // scale (schedules a 3-note arp)
  app.turnKnob(1, 1); // another pack — must cancel the arp above
  app.pressKnob(1, 1); // preset

  const gen = app.auditionGen;
  const snap = voiceSnapshot(app);
  check('exactly one generation after five switches', gen === 5, `got ${gen}`);
  check('at most the latest preview is live',
    snap.voiceIds.length <= 1 && snap.voiceIds.every((id) => id.startsWith('preview:')),
    snap.voiceIds.join(','));
  check('no arpeggio voice from the cancelled scale switch survived',
    !snap.voiceIds.some((id) => id.startsWith('aud')), snap.voiceIds.join(','));
  check('no user key voice survived',
    !snap.voiceIds.some((id) => id.startsWith('k')), snap.voiceIds.join(','));
  check('only the current generation timers are queued',
    snap.auditionTimers === 1, `got ${snap.auditionTimers}`);

  // The physically held key must be releasable/re-pressable without ghost state.
  check('held bookkeeping was cleared', snap.held.length === 0);
  check('key 20 no longer marked down', app.keyState[20].down === false);
  app.pressPad(PADS[20], 0.85);
  check('key 20 restarts a fresh user voice', app.engine.voices.has('k20'));
  app.releasePad(PADS[20]);

  virtualClock.advance(6000); // outlast every ring tail and callback
  const quiet = voiceSnapshot(app);
  check('fully quiet and timer-free after the storm',
    quiet.voiceIds.length === 0 && quiet.pendingTimers === 0,
    `voices=${quiet.voiceIds} timers=${quiet.pendingTimers}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
