/* Minimal browser + Web Audio mock so the real core.js and plugins can run under Node.
 * It records every audio node and connection, which lets the tests assert that sustained
 * loops are started, stopped, disconnected and rebuilt across plugin lifecycles. */
'use strict';

const allNodes = [];
const contexts = [];
let nodeSeq = 0;

class Param {
  constructor(value) { this.value = value; this.events = []; }
  setValueAtTime(v, t) { this.value = v; this.events.push(['set', v, t]); return this; }
  setTargetAtTime(v, t, c) { this.value = v; this.events.push(['target', v, t, c]); return this; }
  exponentialRampToValueAtTime(v, t) { this.value = v; this.events.push(['exp', v, t]); return this; }
  linearRampToValueAtTime(v, t) { this.value = v; return this; }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); return this; }
}

class Node {
  constructor(ctx, kind) {
    this.ctx = ctx;
    this.kind = kind;
    this.id = ++nodeSeq;
    this.outs = [];
    this.disconnected = false;
    allNodes.push(this);
    ctx.nodes.add(this);
  }
  connect(dst) {
    if (dst && dst.__isDestination) this.outs.push(dst);
    else if (dst && dst instanceof Node) this.outs.push(dst);
    return dst;   // real Web Audio returns the destination, enabling chained connects
  }
  disconnect() { this.disconnected = true; this.outs = []; }
}

class Destination {
  constructor(ctx) { this.ctx = ctx; this.__isDestination = true; this.received = []; }
  connect() { return this; }
  disconnect() {}
}

class Source extends Node {
  constructor(ctx, kind) { super(ctx, kind); this.started = false; this.stopped = false; this.startT = null; this.stopT = null; this.loop = false; this.buffer = null; }
  start(t) { this.started = true; this.startT = t == null ? this.ctx.currentTime : t; }
  stop(t) { this.stopped = true; this.stopT = t == null ? this.ctx.currentTime : t; }
}

class Gain extends Node {
  constructor(ctx) { super(ctx, 'gain'); this.gain = new Param(1); }
}

class Oscillator extends Source {
  constructor(ctx) {
    super(ctx, 'oscillator');
    this.frequency = new Param(440);
    this.detune = new Param(0);
    this.type = 'sine';
    this.setPeriodicWave = () => {};
  }
}

class MockAudioContext {
  constructor() {
    this.state = 'suspended';
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.nodes = new Set();
    this.destination = new Destination(this);
    this.__isMock = true;
    contexts.push(this);
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
  createGain() { return new Gain(this); }
  createDynamicsCompressor() {
    const n = new Node(this, 'compressor');
    n.threshold = new Param(-24); n.ratio = new Param(12);
    n.knee = new Param(30); n.attack = new Param(0.003); n.release = new Param(0.25);
    return n;
  }
  createBufferSource() { return new Source(this, 'buffer'); }
  createOscillator() { return new Oscillator(this); }
  createBiquadFilter() {
    const n = new Node(this, 'biquad');
    n.type = 'lowpass'; n.frequency = new Param(350); n.Q = new Param(1); n.gain = new Param(0);
    return n;
  }
  createWaveShaper() { const n = new Node(this, 'shaper'); n.curve = null; n.oversample = 'none'; return n; }
  createConvolver() { const n = new Node(this, 'convolver'); n.buffer = null; return n; }
  createPeriodicWave() { return {}; }
  createBuffer(channels, length, rate) {
    const data = [];
    for (let i = 0; i < channels; i++) data.push(new Float32Array(length));
    return {
      numberOfChannels: channels, length, sampleRate: rate,
      getChannelData: (i) => data[i],
    };
  }
}

// ---------- fake DOM ----------

function gradient() { return { addColorStop() {} }; }

function makeContext2d(canvas) {
  const base = {
    canvas,
    measureText: (t) => ({ width: String(t).length * 10 }),
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    createPattern: () => null,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)) }),
    setTransform() {},
    clearRect() {}, save() {}, restore() {},
  };
  return new Proxy(base, {
    get(t, p) { if (p in t) return t[p]; return () => {}; },
    set(t, p, v) { t[p] = v; return true; },
  });
}

function makeElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    style: {},
    children: [],
    width: 0, height: 0,
    setAttribute() {}, removeAttribute() {}, hasAttribute() { return false; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
    remove() {},
    addEventListener() {}, removeEventListener() {},
    closest() { return null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; },
  };
  if (el.tagName === 'CANVAS') el.getContext = () => makeContext2d(el);
  return el;
}

function install() {
  const listeners = new Map();
  const documentMock = {
    body: makeElement('body'),
    head: makeElement('head'),
    documentElement: makeElement('html'),
    hidden: false,
    createElement: (tag) => makeElement(tag),
    createElementNS: (ns, tag) => makeElement(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };

  const g = globalThis;
  g.window = g;
  g.document = documentMock;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.AudioContext = MockAudioContext;
  g.webkitAudioContext = MockAudioContext;
  g.devicePixelRatio = 1;
  g.innerWidth = 1280;
  g.innerHeight = 720;
  if (!g.addEventListener) g.addEventListener = () => {};
  if (!g.removeEventListener) g.removeEventListener = () => {};

  let rafCb = null, rafSeq = 0, clock = 0;
  g.requestAnimationFrame = (cb) => { rafCb = cb; return ++rafSeq; };
  g.cancelAnimationFrame = () => { rafCb = null; };

  return {
    document: documentMock,
    contexts,
    // Advance the animation loop by one synthetic frame (ms since the previous frame).
    step(ms) { clock += (ms == null ? 16 : ms); const cb = rafCb; if (cb) cb(clock); },
    resetClock() { clock = 0; },
  };
}

// ---------- audio graph queries ----------

function reset() {
  allNodes.length = 0;
  contexts.length = 0;
  nodeSeq = 0;
}

function reachesDestination(node, dest, seen) {
  if (!node || !node.outs) return false;
  if (node.outs.indexOf(dest) >= 0) return true;
  seen = seen || new Set();
  if (seen.has(node)) return false;
  seen.add(node);
  for (const out of node.outs) {
    if (out.__isDestination) return true;
    if (reachesDestination(out, dest, seen)) return true;
  }
  return false;
}

function isLive(node) {
  return node && !node.disconnected && node.ctx && node.ctx.state !== 'closed';
}

// Sources still producing sound: started, not stopped, not disconnected, context open,
// and actually connected through to the destination.
function activeSources(filter) {
  return allNodes.filter((n) => {
    if (!(n instanceof Source)) return false;
    if (!n.started || n.stopped) return false;
    if (!isLive(n)) return false;
    if (!reachesDestination(n, n.ctx.destination)) return false;
    return filter ? filter(n) : true;
  });
}

module.exports = {
  install,
  reset,
  MockAudioContext,
  contexts,
  allNodes,
  Param,
  Node,
  Source,
  Oscillator,
  activeSources,
  activeLoopSources: () => activeSources((n) => n.loop),
  activeOscillators: () => activeSources((n) => n.kind === 'oscillator'),
  reachesDestination,
  isLive,
};
