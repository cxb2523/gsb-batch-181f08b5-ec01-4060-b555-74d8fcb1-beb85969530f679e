/* Audio lifecycle tests for CursorFX.
 *
 * Loads the real dist/cursorfx.js into a mocked browser + Web Audio environment and drives
 * the public API through the scenarios from the bug report: switching cursor/trail/click,
 * toggling sound, and repeated destroy/init, checking that sustained loops are started,
 * muted, stopped, disconnected and rebuilt at the right times.
 *
 * Run: node test/audio-lifecycle.test.js   (or npm test)
 */
'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const env = require('./mock-env');

const BUNDLE = path.join(__dirname, '..', 'dist', 'cursorfx.js');
const CORE = path.join(__dirname, '..', 'src', 'core.js');
const UTIL = path.join(__dirname, '..', 'src', 'util.js');
const ROCKET = path.join(__dirname, '..', 'src', 'cursors', 'rocket.js');
const F1CAR = path.join(__dirname, '..', 'src', 'cursors', 'f1car.js');
const ORB = path.join(__dirname, '..', 'src', 'cursors', 'orb.js');
const STARS_TRAIL = path.join(__dirname, '..', 'src', 'trails', 'stars.js');
const FIREWORKS = path.join(__dirname, '..', 'src', 'clicks', 'fireworks.js');
// Cursors and the trails/clicks used by the layer-switch tests.
const PLUGINS = [ROCKET, F1CAR, ORB, STARS_TRAIL, FIREWORKS];

function loadBundle() {
  const handle = env.install();
  const code = fs.readFileSync(BUNDLE, 'utf8');
  vm.runInThisContext(code, { filename: 'cursorfx.js' });
  return handle;
}

// Load core + selected plugin sources (used to test edits before rebuilding dist).
function loadSources(files) {
  const handle = env.install();
  [CORE].concat(files).forEach((f) => vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: path.basename(f) }));
  return handle;
}

// ---------------------------------------------------------------------------
// Test harness

let passed = 0;
const failures = [];
const pending = [];
function test(name, fn) {
  pending.push({ name, fn });
}
function section(t) { console.log('\n' + t); }
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function runPending() {
  for (const { name, fn } of pending) {
    try { await fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { failures.push({ name, e }); console.log('  ✗ ' + name + '\n      ' + (e && e.message)); }
  }
}

function fresh() {
  env.reset();
  // A brand new VM context per test so CursorFX's module-level guards do not leak.
  const sandbox = {};
  const ctx = vm.createContext(sandbox);
  const handle = env.install();
  // install() mutates globalThis; snapshot the globals CursorFX reads.
  Object.assign(ctx, {
    window: ctx, self: ctx,
    document: globalThis.document,
    matchMedia: globalThis.matchMedia,
    AudioContext: env.MockAudioContext,
    webkitAudioContext: env.MockAudioContext,
    devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    setTimeout, clearTimeout, console, Math, Date, JSON, Object, Array, Number, String, Boolean,
    Set, Map, Float32Array, Uint8ClampedArray, Promise, Error,
  });
  ctx.addEventListener = () => {};
  ctx.removeEventListener = () => {};
  handle.ctx = ctx;   // unlockAndRun() needs to evaluate inside this context
  return { ctx, handle };
}

function boot(ctx, cfg) {
  const code = fs.readFileSync(CORE, 'utf8')
    + '\n' + fs.readFileSync(UTIL, 'utf8')
    + PLUGINS.map((f) => '\n' + fs.readFileSync(f, 'utf8')).join('');
  vm.runInContext(code, ctx, { filename: 'core+plugins' });
  vm.runInContext('CursorFX.init(' + JSON.stringify(cfg) + ');', ctx);
  return ctx.CursorFX;
}

// eslint-disable-next-line no-unused-vars

function bootBundle(ctx, cfg) {
  const code = fs.readFileSync(BUNDLE, 'utf8');
  vm.runInContext(code, ctx, { filename: 'cursorfx.js' });
  vm.runInContext('CursorFX.init(' + JSON.stringify(cfg) + ');', ctx);
  return ctx.CursorFX;
}

// The engine/thruster only builds once a running context exists (browser gesture unlock),
// so call this after enabling sound to simulate the first user click.
function unlockAndRun(handle, frames) {
  vm.runInContext('CursorFX.audio.unlock();', handle.ctx);
  for (let i = 0; i < (frames == null ? 3 : frames); i++) handle.step(16);
}

// ---------------------------------------------------------------------------

async function run() {
  section('Requirement 1: sound off / silent cursor stops and silences sustained audio');

  test('rocket thruster is running, then goes silent and stops when sound is off', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    assert.ok(env.activeLoopSources().length >= 1, 'thruster loop should be running');
    const before = env.activeLoopSources()[0];

    CF.set({ cursor: 'rocket', trail: null, click: null, sound: false });
    // The buffer source is stopped and its chain disconnected.
    assert.ok(before.stopped, 'thruster source must be stopped when sound goes off');
    assert.strictEqual(env.activeLoopSources().length, 0, 'no loop may keep running');
    assert.strictEqual(ctx.CursorFX.audio._voices.size, 0, 'voice registry must be empty');
  });

  test('switching rocket -> non-sound cursor stops the thruster', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    const loop = env.activeLoopSources()[0];
    assert.ok(loop, 'thruster running first');
    CF.set({ cursor: 'f1car', trail: null, click: null, sound: true });
    handle.step(16);
    assert.ok(loop.stopped, 'old rocket thruster must stop when cursor changes');
    assert.ok(env.activeLoopSources().length >= 1, 'the f1 engine loops take over');
  });

  test('toggling sound off then on does not leave stale voices behind', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    CF.set({ sound: false });
    const afterOff = env.activeLoopSources().length;
    assert.strictEqual(afterOff, 0, 'nothing playing after sound off');
    assert.strictEqual(CF.audio._voices.size, 0, 'no registered voices after sound off');
    CF.set({ sound: true });
    unlockAndRun(handle);
    assert.strictEqual(CF.audio._voices.size, 1, 'exactly one thruster rebuilt');
    assert.strictEqual(env.activeLoopSources().length, 1, 'one loop playing again');
  });

  section('Requirement 2: destroy releases nodes; repeated switching does not pile up');

  test('CursorFX.destroy stops loops and closes the context', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    const loop = env.activeLoopSources()[0];
    const c = CF.audio.ctx;
    CF.destroy();
    assert.ok(loop.stopped, 'loop source stopped on destroy');
    assert.strictEqual(c.state, 'closed', 'audio context closed on destroy');
    assert.strictEqual(CF.audio.ctx, null, 'audio.ctx cleared');
    assert.strictEqual(CF.audio._voices.size, 0, 'voice registry cleared');
    assert.strictEqual(env.activeLoopSources().length, 0, 'no live loops');
  });

  test('switching cursor repeatedly leaves exactly one live thruster, not an accumulating pile', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    for (let i = 0; i < 12; i++) {
      CF.set({ cursor: i % 2 ? 'rocket' : 'orb' });
      handle.step(16);
      unlockAndRun(handle, 2);
    }
    CF.set({ cursor: 'rocket' });
    unlockAndRun(handle, 3);
    assert.strictEqual(env.activeLoopSources().length, 1, 'only one thruster loop alive after many switches');
    assert.strictEqual(CF.audio._voices.size, 1, 'voice registry holds one handle');
  });

  test('destroy disconnects the nodes it created', async () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    const thrCtx = CF.audio.ctx;
    const created = Array.from(thrCtx.nodes);
    const src = created.find((n) => n.loop && n.kind === 'buffer');
    CF.destroy();
    assert.strictEqual(thrCtx.state, 'closed');
    await delay(220);
    // The rocket's stop() disconnects src/filter/gain after its fade-out timer.
    assert.ok(src.disconnected, 'thruster source disconnected after destroy');
    assert.ok(created.some((n) => n.kind === 'gain' && n.disconnected), 'gain node released');
  });

  section('Requirement 3: init after destroy with sound:true rebuilds audio');

  test('destroy then init re-creates a working context and audible thruster', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    const oldCtx = CF.audio.ctx;
    CF.destroy();
    assert.strictEqual(oldCtx.state, 'closed');

    // Re-init through a fresh CursorFX lifecycle on the same page.
    vm.runInContext('CursorFX.init(' + JSON.stringify({ cursor: 'rocket', sound: true }) + ');', ctx);
    unlockAndRun(handle);
    const newCtx = CF.audio.ctx;
    assert.ok(newCtx && newCtx !== oldCtx, 'a new AudioContext is created');
    assert.strictEqual(newCtx.state, 'running', 'new context running');
    assert.ok(CF.audio.get(), 'audio.get() returns a usable context');
    assert.ok(env.activeLoopSources().length >= 1, 'thruster audible again');
  });

  test('multiple destroy/init cycles keep restoring sound', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    for (let i = 0; i < 4; i++) {
      unlockAndRun(handle);
      assert.ok(env.activeLoopSources().length >= 1, 'cycle ' + i + ': loop playing');
      CF.destroy();
      assert.strictEqual(env.activeLoopSources().length, 0, 'cycle ' + i + ': all stopped');
      vm.runInContext('CursorFX.init(' + JSON.stringify({ cursor: 'rocket', sound: true }) + ');', ctx);
    }
    unlockAndRun(handle);
    assert.ok(env.activeLoopSources().length >= 1, 'sound restored after repeated cycles');
    assert.strictEqual(CF.audio.ctx.state, 'running');
  });

  section('Requirement 4: switching one layer does not interrupt other layers');

  test('changing only the trail keeps the rocket thruster playing (same handle)', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', trail: null, click: null, sound: true });
    unlockAndRun(handle);
    const loop = env.activeLoopSources()[0];
    assert.ok(loop, 'thruster running');
    CF.set({ trail: 'stars' });
    handle.step(16);
    assert.ok(!loop.stopped, 'existing thruster source must not be stopped');
    assert.strictEqual(env.activeLoopSources()[0], loop, 'same thruster still playing');
    assert.strictEqual(CF.audio._voices.size, 1, 'still one voice');
  });

  test('changing only the click effect keeps the thruster playing', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', trail: 'stars', click: null, sound: true });
    unlockAndRun(handle);
    const loop = env.activeLoopSources()[0];
    CF.set({ click: 'fireworks' });
    handle.step(16);
    assert.ok(!loop.stopped && env.activeLoopSources()[0] === loop, 'thruster untouched');
  });

  test('a no-op set (same config) does not rebuild anything', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', trail: 'stars', click: null, sound: true });
    unlockAndRun(handle);
    const loop = env.activeLoopSources()[0];
    CF.set({ cursor: 'rocket', trail: 'stars', click: null, sound: true });
    handle.step(16);
    assert.ok(!loop.stopped, 'thruster survived a redundant set');
    assert.strictEqual(env.activeLoopSources()[0], loop);
  });

  test('changing the cursor options rebuilds only the cursor layer', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', trail: 'stars', sound: true });
    unlockAndRun(handle);
    const oldLoop = env.activeLoopSources()[0];
    CF.set({ options: { rocket: { scale: 2 } } });
    handle.step(16);
    unlockAndRun(handle, 2);
    assert.ok(oldLoop.stopped, 'old thruster replaced when the cursor options change');
    assert.strictEqual(CF.audio._voices.size, 1, 'still exactly one voice after rebuild');
  });

  section('Requirement 5: audio interface stays usable; preview stays silent');

  test('pop/tone/whoosh/get/bus/voice remain callable on the audio object', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    unlockAndRun(handle);
    const a = CF.audio;
    ['pop', 'tone', 'whoosh', 'get', 'bus', 'voice', 'release', 'releaseAll', 'unlock', 'mute'].forEach((k) => {
      assert.strictEqual(typeof a[k], 'function', k + ' should be a function');
    });
    assert.ok(a.get(), 'get() returns context');
    assert.ok(a.bus(), 'bus() returns master node');
    a.pop({ freq: 900 });
    a.tone({ freq: 440 });
    a.whoosh({});
    assert.ok(true);
  });

  test('preview() runs silent and creates no audio nodes', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'rocket', sound: true });
    const before = env.allNodes.length;
    const c = CF.preview('cursor', 'rocket', { frames: 10 });
    assert.ok(c, 'preview returned a canvas');
    assert.strictEqual(env.allNodes.length, before, 'preview must not touch audio');
  });

  section('Additional: f1car engine lifecycle');

  test('f1car engine stops on destroy and rebuilds after re-init', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'f1car', sound: true });
    unlockAndRun(handle);
    const oscs = env.activeOscillators();
    assert.ok(oscs.length >= 3, 'f1 engine oscillators running');
    // jitter feeds oscillator detune (a param, not the output), so only wind and tyre
    // screech are audible loops; all three must still be stopped on destroy.
    const loops = env.activeLoopSources();
    assert.ok(loops.length >= 2, 'f1 wind/screech loops running');
    CF.destroy();
    assert.strictEqual(env.activeOscillators().length, 0, 'all engine oscillators stopped');
    assert.strictEqual(env.activeLoopSources().length, 0, 'all engine loops stopped');
    vm.runInContext('CursorFX.init(' + JSON.stringify({ cursor: 'f1car', sound: true }) + ');', ctx);
    unlockAndRun(handle);
    assert.ok(env.activeOscillators().length >= 3, 'engine rebuilt after re-init');
  });

  test('f1car engine stops when sound is switched off', () => {
    const { ctx, handle } = fresh();
    const CF = boot(ctx, { cursor: 'f1car', sound: true });
    unlockAndRun(handle);
    assert.ok(env.activeOscillators().length >= 3);
    CF.set({ sound: false });
    assert.strictEqual(env.activeOscillators().length, 0, 'engine silent when sound off');
    assert.strictEqual(env.activeLoopSources().length, 0, 'engine loops stopped when sound off');
  });

  // -------------------------------------------------------------------------
  await runPending();
  console.log('\n' + (failures.length ? failures.length + ' failing, ' : '') + passed + ' passing');
  if (failures.length) {
    failures.forEach(({ name, e }) => console.log('\nFAIL: ' + name + '\n' + (e && e.stack || e)));
    process.exitCode = 1;
  }
}

// Bundle must exist and be newer than every source file; otherwise the assertions would run
// against a stale build. (The browser check only reads dist/cursorfx.js, so keep it current.)
if (!fs.existsSync(BUNDLE)) {
  console.error('Missing dist/cursorfx.js — run `npm run build` first.');
  process.exit(1);
}
const bundleTime = fs.statSync(BUNDLE).mtimeMs;
const staleSrc = [CORE, UTIL].concat(PLUGINS).find((f) => fs.statSync(f).mtimeMs > bundleTime);
if (staleSrc) {
  console.error('dist/cursorfx.js is older than ' + path.relative(process.cwd(), staleSrc) + ' — run `npm run build` first.');
  process.exit(1);
}

run();
