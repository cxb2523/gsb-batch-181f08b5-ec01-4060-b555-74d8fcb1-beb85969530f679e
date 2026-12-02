/* Loop lifecycle, end to end. The brief is about state, not acoustics, so the
   whole Web Audio surface is faked: oscillators remember their scheduled
   frequencies (the "pitch/spectral signature" a theme changes), gains remember
   whether they were disconnected (the "no node still active" check), and the
   clock is a manual recorder so scheduling counts are exact. No real audio
   device, no real timers, no waiting. */
import { test } from "node:test";
import assert from "node:assert/strict";

/* ---------------- manual clock: records every scheduling, fires on demand ---------------- */

class FakeClock {
  constructor() {
    /* nonzero start: the engine's 60ms cooldown computes now - lastPlayed, and
       a zero epoch would make the very first play() look like a double-fire */
    this.now = 10000;
    this.timers = new Map();
    this.nextId = 1;
    this.intervalsCreated = 0;
    this.intervalsCleared = 0;
    this.timeoutsCreated = 0;
    this.realSetInterval = globalThis.setInterval;
    this.realClearInterval = globalThis.clearInterval;
    this.realSetTimeout = globalThis.setTimeout;
    this.realClearTimeout = globalThis.clearTimeout;
  }
  install() {
    globalThis.setInterval = (fn, ms) => {
      const id = this.nextId++;
      this.timers.set(id, { fn, ms, due: this.now + ms, interval: true });
      this.intervalsCreated++;
      return id;
    };
    globalThis.clearInterval = (id) => { this.timers.delete(id); this.intervalsCleared++; };
    globalThis.setTimeout = (fn, ms) => {
      const id = this.nextId++;
      this.timers.set(id, { fn, ms, due: this.now + ms, interval: false });
      this.timeoutsCreated++;
      return id;
    };
    globalThis.clearTimeout = (id) => { this.timers.delete(id); };
  }
  restore() {
    globalThis.setInterval = this.realSetInterval;
    globalThis.clearInterval = this.realClearInterval;
    globalThis.setTimeout = this.realSetTimeout;
    globalThis.clearTimeout = this.realClearTimeout;
  }
  /* advance virtual time, firing everything due at or before it; intervals
     re-arm relative to their own period, exactly like the real event loop */
  tick(ms) {
    const target = this.now + ms;
    let guard = 0;
    while (guard++ < 100000) {
      const due = [...this.timers.entries()]
        .filter(([, t]) => t.due <= target)
        .sort((a, b) => a[1].due - b[1].due);
      if (!due.length) break;
      const [id, timer] = due[0];
      this.now = timer.due;
      if (timer.interval) {
        if (this.timers.has(id)) {
          timer.due = this.now + timer.ms;
          timer.fn();
        }
      } else {
        this.timers.delete(id);
        timer.fn();
      }
    }
    this.now = target;
  }
  get pendingIntervals() {
    return [...this.timers.values()].filter((t) => t.interval).length;
  }
}

/* ---------------- fake Web Audio ---------------- */

let nodeSeq = 0;

class FakeParam {
  constructor(value) { this.value = value; this.calls = []; }
  setValueAtTime(v) { this.value = v; this.calls.push(["set", v]); }
  setTargetAtTime(v) { this.value = v; this.calls.push(["target", v]); }
  linearRampToValueAtTime(v) { this.calls.push(["linear", v]); }
  exponentialRampToValueAtTime(v) { this.calls.push(["exp", v]); }
}

class FakeNode {
  constructor(ctx, kind) {
    this.ctx = ctx;
    this.kind = kind;
    this.id = ++nodeSeq;
    this.connected = new Set();
    this.disconnected = false;
    if (kind === "gain") this.gain = new FakeParam(1);
    if (kind === "oscillator") { this.type = "sine"; this.frequency = new FakeParam(440); }
    if (kind === "biquadFilter") {
      this.type = "bandpass";
      this.frequency = new FakeParam(2000);
      this.Q = new FakeParam(1);
    }
    if (kind === "stereoPanner") this.pan = new FakeParam(0);
    if (kind === "panner") {
      this.panningModel = ""; this.distanceModel = "";
      this.refDistance = 1; this.rolloffFactor = 1;
      this.positionX = new FakeParam(0); this.positionY = new FakeParam(0); this.positionZ = new FakeParam(0);
    }
    if (kind === "dynamicsCompressor") {
      this.threshold = new FakeParam(0); this.knee = new FakeParam(0);
      this.ratio = new FakeParam(1); this.attack = new FakeParam(0); this.release = new FakeParam(0);
    }
    if (kind === "analyser") { this.fftSize = 0; this.smoothingTimeConstant = 0; }
    if (kind === "convolver") this.buffer = null;
  }
  connect(dest) { this.connected.add(dest); return dest; }
  disconnect() { this.disconnected = true; this.connected.clear(); }
  start() { this.ctx.started.add(this); }
  stop() { this.ctx.stopped.add(this); }
  setPosition() { /* older Safari path */ }
}

class FakeBufferSource extends FakeNode {
  constructor(ctx) {
    super(ctx, "bufferSource");
    this.buffer = null;
    this.loop = false;
  }
}

class FakeAudioBuffer {
  constructor(channels, length) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = 44100;
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(ch) { return this.data[ch]; }
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.state = "running";
    this.sampleRate = 44100;
    this.destination = new FakeNode(this, "destination");
    this.started = new Set();
    this.stopped = new Set();
    this.nodes = [];
    /* one entry per runSpec pass (i.e. per repetition/one-shot): the source
       nodes and scheduled frequencies of that single performance */
    this.voices = [];
    this.pendingVoice = true;
  }
  _make(kind) {
    const n = new FakeNode(this, kind);
    this.nodes.push(n);
    return n;
  }
  createGain() { return this._make("gain"); }
  createAnalyser() { return this._make("analyser"); }
  createDynamicsCompressor() { return this._make("dynamicsCompressor"); }
  createConvolver() { return this._make("convolver"); }
  createBiquadFilter() { return this._make("biquadFilter"); }
  createStereoPanner() { return this._make("stereoPanner"); }
  createPanner() { return this._make("panner"); }
  createBuffer(channels, length) { return new FakeAudioBuffer(channels, length); }
  /* source nodes are created synchronously inside one runSpec pass; the first
     source after an arm marker opens a new voice group */
  _openVoice() {
    if (this.pendingVoice) {
      this.voices.push({ frequencies: [], oscTypes: [], oscCount: 0, noiseCount: 0 });
      this.pendingVoice = false;
    }
    return this.voices[this.voices.length - 1];
  }
  createOscillator() {
    const o = this._make("oscillator");
    const voice = this._openVoice();
    voice.oscCount++;
    const realStart = o.start.bind(o);
    o.start = () => {
      voice.frequencies.push(o.frequency.value);
      voice.oscTypes.push(o.type);
      realStart();
    };
    return o;
  }
  createBufferSource() {
    const s = new FakeBufferSource(this);
    this.nodes.push(s);
    this._openVoice().noiseCount++;
    return s;
  }
  resume() { this.state = "running"; }
  /* arm the next source creation as a fresh repetition group */
  markNextVoice() { this.pendingVoice = true; }
}

/* ---------------- harness setup ---------------- */

const clock = new FakeClock();
clock.install();

/* the engine's 60ms cooldown reads performance.now(); drive it from the same
   virtual clock as the loop timers so replay-after-stop is testable */
const realPerfNow = performance.now.bind(performance);
performance.now = () => clock.now;

const doc = {
  hidden: false,
  _listeners: {},
  addEventListener(ev, cb) { (this._listeners[ev] = this._listeners[ev] || []).push(cb); },
  dispatch(ev) { (this._listeners[ev] || []).forEach((cb) => cb()); },
};

globalThis.window = globalThis.window || {};
globalThis.window.AudioContext = FakeAudioContext;
globalThis.document = doc;

const foley = await import("../src/foley.js");

/* interval repetitions open a new voice group in the recorder; the engine's
   makeLoop reads the global setInterval at call time, so this wrapper is in
   force when every loop arms */
const fakeSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => fakeSetInterval(() => {
  foley.getAnalyser().ctx.markNextVoice();
  fn();
}, ms);

/* direct play() calls arm their own group (the first context ever created
   starts armed, so this is also safe before the first unlock) */
function play(name, opts) {
  const an = foley.getAnalyser();
  if (an) an.ctx.markNextVoice();
  return track(foley.play(name, opts));
}

const realRandom = Math.random;
function stubRandom() { Math.random = () => 0.5; }   /* pins humanization drift and scale */
function restoreRandom() { Math.random = realRandom; }

const LOOP_EVERY_S = 1;                        /* requested period in seconds */
const TAIL_MS = 60;                            /* engine adds its own tail gap */
const PERIOD_MS = LOOP_EVERY_S * 1000 + TAIL_MS;   /* the real interval period */
/* advance whole loop periods: assertions count repetitions, so ticks must
   reach each interval's due time rather than the requested `every` alone */
const step = (periods = 1) => clock.tick(PERIOD_MS * periods);

function resetState() {
  foley.set({ muted: false, theme: "default", volume: 0.7, duck: 1 });
  doc.hidden = false;
  /* drop any timers a test left behind (a forgotten handle would otherwise
     make pendingIntervals counts bleed across tests) */
  clock.timers.clear();
  clock.intervalsCreated = 0;
  clock.intervalsCleared = 0;
  clock.timeoutsCreated = 0;
}

const handles = [];
function track(h) { if (h) handles.push(h); return h; }

test.beforeEach(() => { resetState(); stubRandom(); handles.length = 0; });
test.afterEach(() => {
  for (const h of handles) { try { h.stop(); } catch { /* already stopped */ } }
  clock.tick(400);                       /* let the deferred disconnects run */
  clock.timers.clear();
  restoreRandom();
});

test.after(() => {
  clock.restore();
  performance.now = realPerfNow;
});

/* the two gain nodes a performance creates before its first runSpec pass are
   the dry bus and the reverb-send bus - voice gains come after. play() first:
   before the very first unlock there is no context to read yet. */
function playAndBuses(name, opts) {
  const hadCtx = !!foley.getAnalyser();
  const before = hadCtx ? foley.getAnalyser().ctx.nodes.length : 0;
  const handle = play(name, opts);
  const ctx = foley.getAnalyser().ctx;
  const buses = ctx.nodes.slice(before).filter((n) => n.kind === "gain").slice(0, 2);
  return { handle, buses, ctx };
}

/* ---------------- requirement 1: mute pauses rescheduling, unmute continues, no catch-up ---------------- */

test("mute tears the loop timer down; unmute re-arms it and never plays catch-up", () => {
  const { handle, ctx } = playAndBuses("loading", { loop: true, every: LOOP_EVERY_S });
  assert.equal(ctx.voices.length, 1, "the first repetition plays immediately at trigger time");
  assert.equal(clock.pendingIntervals, 1, "an audible loop owns one interval");

  step();
  assert.equal(ctx.voices.length, 2, "one repetition per period while audible");

  foley.set({ muted: true });
  assert.equal(clock.pendingIntervals, 0, "muted loop must have no timer left to reschedule it");

  /* long enough for three periods while muted: nothing may be scheduled */
  step(3);
  assert.equal(ctx.voices.length, 2, "no repetitions fire while muted, however much time passes");

  foley.set({ muted: false });
  assert.equal(clock.pendingIntervals, 1, "unmute arms a fresh timer from the current moment");
  const atResume = ctx.voices.length;

  step();
  assert.equal(ctx.voices.length, atResume + 1,
    "resumption continues from now - the three muted periods are not made up");
  assert.equal(ctx.voices.length, 3, "exactly one new repetition, not the three skipped ones");

  handle.stop();
  clock.tick(400);
});

test("a loop started while muted stays timer-less until unmuted", () => {
  foley.set({ muted: true });
  const baseline = foley.getAnalyser().ctx.voices.length;
  const handle = play("loading", { loop: true, every: LOOP_EVERY_S });
  assert.ok(handle, "the first play of this test must pass the cooldown");
  assert.equal(clock.pendingIntervals, 0, "a muted-start loop never arms a timer");
  step(2);
  assert.equal(foley.getAnalyser().ctx.voices.length, baseline + 1,
    "the initial repetition already played; nothing else is scheduled while muted");
  foley.set({ muted: false });
  assert.equal(clock.pendingIntervals, 1, "the first unmute is what starts the schedule");
  handle.stop();
  clock.tick(400);
});

/* ---------------- requirement 2: theme/sound-set switch reaches future repetitions only ---------------- */

test("switching theme mid-loop changes later repetitions' pitch; scheduled voices finish untouched", () => {
  const { handle, ctx } = playAndBuses("loading", { loop: true, every: LOOP_EVERY_S });

  step();                       /* repetition 2, still default theme */
  const beforeSwitch = ctx.voices.length;
  /* the fundamental is the lowest scheduled frequency (glass also grows a
     2.99x shimmer partial, which must not be mistaken for the pitch change) */
  const defaultFreq = Math.min(...ctx.voices[1].frequencies);

  foley.set({ theme: "glass" });             /* glass pitch multiplier is 1.45 */
  /* voices already scheduled are not rebuilt or cancelled: no disconnect storm */
  const preSwitchOsc = ctx.nodes.filter((n) => n.kind === "oscillator" && !n.disconnected).length;
  assert.ok(preSwitchOsc > 0, "already-scheduled voices keep ringing through the switch");

  step();                       /* repetition 3: must use the new timbre */
  assert.equal(ctx.voices.length, beforeSwitch + 1, "exactly one new repetition, no doubling");
  const glassVoice = ctx.voices[ctx.voices.length - 1];
  const glassFreq = Math.min(...glassVoice.frequencies);
  assert.ok(Math.abs(glassFreq / defaultFreq - 1.45) < 0.02,
    `post-switch repetition must carry the glass pitch (1.45x); got ${glassFreq} vs ${defaultFreq}`);

  /* old voices were never stopped by the switch - natural decay, no silence gap */
  const stillConnected = ctx.nodes.filter((n) => n.kind === "oscillator" && !n.disconnected).length;
  assert.ok(stillConnected >= preSwitchOsc, "the switch must not tear down old voices");

  handle.stop();
  clock.tick(400);
});

test("a sound-set override mid-loop is picked up by the next repetition", () => {
  const { handle, ctx } = playAndBuses("loading", { loop: true, every: LOOP_EVERY_S });
  const custom = foley.getSpec("loading");
  custom[0].f = 1234;                        /* unmistakable marker frequency */
  foley.set({ theme: { name: "Marker", cues: { loading: custom } } });

  step();
  const last = ctx.voices[ctx.voices.length - 1];
  assert.ok(last.frequencies.some((f) => Math.abs(f - 1234) < 2),
    "the next repetition must read the live effective spec, not the captured one");

  handle.stop();
  clock.tick(400);
});

/* ---------------- requirement 3: stop() kills timer AND bus, idempotent, no cross-talk ---------------- */

test("stop() clears the timer and disconnects the performance bus; repeat calls are safe", () => {
  const { handle, buses, ctx } = playAndBuses("loading", { loop: true, every: LOOP_EVERY_S });
  step(2);
  const voicesBeforeStop = ctx.voices.length;
  assert.equal(buses.length, 2, "a performance has a dry bus and a send bus");

  handle.stop();
  assert.equal(clock.pendingIntervals, 0, "stop() must remove the loop timer");

  /* idempotent: a second stop neither throws nor schedules anything */
  assert.doesNotThrow(() => handle.stop());
  assert.doesNotThrow(() => handle.stop());

  step(3);
  assert.equal(ctx.voices.length, voicesBeforeStop, "a stopped performance schedules no more repetitions");
  assert.equal(clock.pendingIntervals, 0, "no timer leaked back in after stopping");

  /* the disconnect is deferred ~300ms so the fade is click-free */
  clock.tick(400);
  for (const b of buses) assert.ok(b.disconnected, "the performance's own buses must disconnect");
});

test("replaying the same cue after stop() starts a fresh performance with no shared timer", () => {
  const h1 = play("loading", { loop: true, every: LOOP_EVERY_S });
  const ctx = foley.getAnalyser().ctx;
  step();
  h1.stop();
  clock.tick(400);
  const createdSoFar = clock.intervalsCreated;

  const h2 = play("loading", { loop: true, every: LOOP_EVERY_S });
  assert.ok(h2, "the cooldown must not swallow a replay well past 60 virtual ms");
  assert.equal(clock.pendingIntervals, 1, "the new performance owns exactly one timer");
  assert.equal(clock.intervalsCreated, createdSoFar + 1, "a brand-new interval is created, not the old one");

  const voicesAtReplay = ctx.voices.length;
  step();
  assert.equal(ctx.voices.length, voicesAtReplay + 1, "the new loop ticks under its own schedule");

  h2.stop();
  /* the first handle must be inert: calling it again cannot touch the new performance */
  assert.doesNotThrow(() => h1.stop());
  clock.tick(400);
  assert.equal(clock.pendingIntervals, 0, "stopping the old handle leaves no timer of the new one behind");
});

/* ---------------- requirement 4: page hide/show behaves exactly like mute/unmute ---------------- */

test("a hidden page pauses the loop; returning to visibility resumes without catch-up", () => {
  const { handle, ctx } = playAndBuses("loading", { loop: true, every: LOOP_EVERY_S });
  step();
  const audibleSoFar = ctx.voices.length;

  doc.hidden = true;
  doc.dispatch("visibilitychange");
  assert.equal(clock.pendingIntervals, 0, "hidden loops must hold no rescheduling timer");

  step(3);
  assert.equal(ctx.voices.length, audibleSoFar, "hidden time produces zero repetitions");

  doc.hidden = false;
  doc.dispatch("visibilitychange");
  assert.equal(clock.pendingIntervals, 1, "becoming visible re-arms a fresh timer");
  const atReturn = ctx.voices.length;

  step();
  assert.equal(ctx.voices.length, atReturn + 1, "continuation from the visible moment, not made up");
  assert.equal(ctx.voices.length, audibleSoFar + 1, "the three hidden periods are skipped, not made up");

  handle.stop();
  clock.tick(400);
});

test("mute while hidden, then visible-but-still-muted stays paused until unmuted", () => {
  const handle = play("loading", { loop: true, every: LOOP_EVERY_S });
  doc.hidden = true;
  doc.dispatch("visibilitychange");
  foley.set({ muted: true });
  doc.hidden = false;
  doc.dispatch("visibilitychange");
  assert.equal(clock.pendingIntervals, 0, "visible but muted: still no timer");
  foley.set({ muted: false });
  assert.equal(clock.pendingIntervals, 1, "both gates open is the only thing that resumes");
  handle.stop();
  clock.tick(400);
});

/* ---------------- requirement 5: one-shots are immune to the loop gates ---------------- */

test("one-shot cues still fire while muted and while hidden", () => {
  const ctx = foley.getAnalyser().ctx;
  foley.set({ muted: true });
  const mutedVoices = ctx.voices.length;
  play("ping");
  assert.equal(ctx.voices.length, mutedVoices + 1, "a background ping is the point of a ping");
  assert.equal(clock.pendingIntervals, 0, "one-shots create no timers at all");

  foley.set({ muted: false });
  doc.hidden = true;
  doc.dispatch("visibilitychange");
  const hiddenVoices = ctx.voices.length;
  play("chime");
  assert.equal(ctx.voices.length, hiddenVoices + 1, "hidden-tab one-shots remain capable of sounding");

  doc.hidden = false;
  doc.dispatch("visibilitychange");
});

test("several independent loops pause and resume together without cross-talk", () => {
  const h1 = play("loading", { loop: true, every: LOOP_EVERY_S });
  const h2 = play("tick", { loop: true, every: LOOP_EVERY_S });
  assert.equal(clock.pendingIntervals, 2, "each loop owns its timer");

  foley.set({ muted: true });
  assert.equal(clock.pendingIntervals, 0, "mute sweeps every registered loop");

  h1.stop();                                /* stopped while paused */
  foley.set({ muted: false });
  assert.equal(clock.pendingIntervals, 1, "only the still-living loop re-arms");

  h2.stop();
  clock.tick(400);
  assert.equal(clock.pendingIntervals, 0);
});
