import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { GrandAudio } = await loadTs('../lib/piano-audio.ts');

/** Minimal Web Audio stand-in. No device is touched: every node is a plain
 * object that records connections and gain automation. */
class Param {
  constructor(value = 0) {
    this.value = value;
    this.events = [];
  }
  setValueAtTime(value, time) {
    this.value = value;
    this.events.push(['set', value, time]);
    return this;
  }
  linearRampToValueAtTime(value, time) {
    this.value = value;
    this.events.push(['linear', value, time]);
    return this;
  }
  exponentialRampToValueAtTime(value, time) {
    this.value = value;
    this.events.push(['exponential', value, time]);
    return this;
  }
  setTargetAtTime(value, time, constant) {
    this.value = value;
    this.events.push(['target', value, time, constant]);
    return this;
  }
  cancelScheduledValues(time) {
    this.events.push(['cancel', time]);
    return this;
  }
}
class Node {
  constructor(context, name) {
    this.context = context;
    this.name = name;
    this.outputs = new Set();
    this.disconnects = 0;
    context.nodes.push(this);
  }
  connect(destination) {
    this.outputs.add(destination);
    this.context.connections++;
    return destination;
  }
  disconnect(destination) {
    this.disconnects++;
    this.context.disconnects++;
    if (destination === undefined) this.outputs.clear();
    else this.outputs.delete(destination);
  }
}
class GainNode extends Node {
  constructor(context) {
    super(context, 'gain');
    this.gain = new Param(1);
  }
}
class ConvolverNode extends Node {
  constructor(context) {
    super(context, 'convolver');
    this.buffer = null;
  }
}
class SourceNode extends Node {
  constructor(context) {
    super(context, 'source');
    this.playbackRate = new Param(1);
    this.started = null;
    this.stopped = null;
    this.onended = null;
  }
  start(when, offset) {
    this.started = { when, offset };
  }
  stop(when) {
    this.stopped = when;
  }
}
class FakeContext {
  constructor() {
    this.currentTime = 100;
    this.sampleRate = 1000;
    this.state = 'running';
    this.baseLatency = 0.01;
    this.nodes = [];
    this.connections = 0;
    this.disconnects = 0;
    this.destination = new Node(this, 'destination');
  }
  createGain() {
    return new GainNode(this);
  }
  createConvolver() {
    return new ConvolverNode(this);
  }
  createBufferSource() {
    return new SourceNode(this);
  }
  createBiquadFilter() {
    const node = new Node(this, 'filter');
    node.frequency = new Param();
    node.Q = new Param();
    return node;
  }
  createStereoPanner() {
    const node = new Node(this, 'panner');
    node.pan = new Param();
    return node;
  }
  createAnalyser() {
    const node = new Node(this, 'analyser');
    node.fftSize = 0;
    return node;
  }
  createDynamicsCompressor() {
    const node = new Node(this, 'compressor');
    node.threshold = new Param();
    node.knee = new Param();
    node.ratio = new Param();
    node.attack = new Param();
    node.release = new Param();
    return node;
  }
  createBuffer(channels, length, sampleRate) {
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      channels: Array.from(
        { length: channels },
        () => new Float32Array(length),
      ),
      getChannelData(channel) {
        return this.channels[channel];
      },
    };
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}
const quietFetch = () => {
  globalThis.fetch = async () => {
    throw Error('offline test');
  };
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildAudio(environment = 0) {
  quietFetch();
  const audio = new GrandAudio();
  audio.status = 'ready';
  // Choose the room before the graph exists, as an unlock-time selection would.
  audio.setEnvironment(environment);
  const context = new FakeContext();
  audio.context = context;
  audio.buildGraph();
  return { audio, context };
}

function sampleBuffer(context) {
  return {
    duration: 30,
    sampleRate: context.sampleRate,
    numberOfChannels: 2,
  };
}

test('Environment switch keeps live voices scheduled; no cancel or retrigger', () => {
  const { audio, context } = buildAudio();
  audio.buffers.set(60, sampleBuffer(context));
  audio.buffers.set(64, sampleBuffer(context));
  const note = {
    midi: 60,
    time: 1,
    release: 6,
    velocity: 0.8,
    soft: false,
  };
  audio.scheduleNote(note, 99);
  const before = [...audio.voices.values()];
  const source = before[0].source;
  assert.ok(source);
  const start = source.started;
  const stop = source.stopped;
  assert.ok(stop !== null, 'scheduled note keeps its original release time');
  audio.setEnvironment(2);
  audio.setEnvironment(1);
  const after = [...audio.voices.values()];
  assert.equal(after.length, before.length, 'voices must survive a switch');
  assert.equal(context.nodes.filter((n) => n.name === 'source').length, 1);
  assert.deepEqual(source.started, start, 'voice must not be retriggered');
  assert.equal(source.stopped, stop, 'voice release time must not be altered');
  assert.equal(after[0].released, false);
  assert.equal(audio.metrics().appliedEnvironment, 1);
  assert.equal(audio.metrics().environment, 1);
  audio.dispose();
});

test('Rapid switches settle on the final selection and never apply an older one', async () => {
  const { audio, context } = buildAudio();
  for (const index of [1, 2, 0, 1, 2, 0, 2, 1]) audio.setEnvironment(index);
  assert.equal(audio.environment, 1);
  assert.equal(audio.metrics().appliedEnvironment, 1);
  const active = audio.reverbChains.filter(
    (chain) => !chain.retiring && !chain.disposed,
  );
  assert.equal(active.length, 1);
  assert.equal(active[0].environment, 1);
  assert.equal(audio.convolver, active[0].convolver);
  // Let the short eviction fades for the oldest buses run.
  await sleep(250);
  assert.ok(
    audio.metrics().reverbChains <= 4,
    `ringing buses must stay bounded, got ${audio.metrics().reverbChains}`,
  );
  const wired = context.nodes.filter(
    (n) => n.name === 'convolver' && n.outputs.size > 0,
  );
  assert.ok(
    wired.length <= 4,
    `wired convolvers must stay bounded, got ${wired.length}`,
  );
  assert.equal(audio.metrics().appliedEnvironment, 1);
  await sleep(200);
  assert.equal(
    audio.metrics().appliedEnvironment,
    1,
    'late cleanup must not win',
  );
  audio.dispose();
});

test('Repeated switching releases retired convolvers and their buffers', async () => {
  const { audio, context } = buildAudio(1);
  const short = audio.reverbChains[0];
  assert.ok(short);
  assert.equal(short.seconds, 1.1);
  audio.setEnvironment(2);
  assert.ok(short.retiring, 'outgoing bus should ring out, not snap off');
  assert.ok(
    short.gain.gain.events.some((e) => e[0] === 'linear' && e[1] === 0),
    'outgoing tail must fade instead of being cut',
  );
  await sleep(1400);
  assert.equal(short.disposed, true);
  assert.equal(short.convolver.buffer, null);
  assert.ok(!audio.reverbChains.includes(short));
  const wired = context.nodes.filter(
    (n) => n.name === 'convolver' && n.outputs.size > 0,
  );
  assert.equal(wired.length, 1);
  audio.dispose();
});

test('Switching while locked records the choice and applies it after build', () => {
  quietFetch();
  const audio = new GrandAudio();
  assert.doesNotThrow(() => audio.setEnvironment(2));
  assert.equal(audio.metrics().appliedEnvironment, null);
  assert.equal(audio.metrics().environment, 2);
  const context = new FakeContext();
  audio.context = context;
  audio.buildGraph();
  assert.equal(audio.metrics().appliedEnvironment, 2);
  assert.equal(audio.reverbChains.length, 1);
  assert.equal(audio.reverbChains[0].environment, 2);
  // Selecting the same room again must not stack another bus.
  audio.setEnvironment(2);
  assert.equal(audio.reverbChains.length, 1);
  audio.dispose();
});

test('Switching in loading or error state neither throws nor desyncs the UI choice', () => {
  quietFetch();
  for (const status of ['idle', 'loading', 'error']) {
    const audio = new GrandAudio();
    audio.status = status;
    assert.doesNotThrow(() => {
      audio.setEnvironment(1);
      audio.setEnvironment(2);
    });
    assert.equal(audio.environment, 2, `${status}: last choice is retained`);
    audio.dispose();
  }
});

test('Invalid environment indices are ignored instead of throwing', () => {
  const { audio } = buildAudio(2);
  assert.doesNotThrow(() => {
    for (const index of [-1, 3, 1.5, NaN, Infinity, '1'])
      audio.setEnvironment(index);
  });
  assert.equal(audio.environment, 2);
  assert.equal(audio.metrics().appliedEnvironment, 2);
  audio.dispose();
});

test('Repeated environment churn does not grow active voices or connected nodes', async () => {
  const { audio, context } = buildAudio();
  audio.buffers.set(60, sampleBuffer(context));
  const note = { midi: 60, time: 0, release: 1000, velocity: 0.8, soft: false };
  audio.scheduleNote(note, 90);
  const voices = audio.metrics().voices;
  const convolvers = () =>
    context.nodes.filter((n) => n.name === 'convolver' && n.outputs.size > 0)
      .length;
  const liveNodes = () =>
    context.nodes.filter((n) => n.outputs.size > 0 && n.name !== 'destination')
      .length;
  const churn = async (rounds, stride) => {
    for (let i = 0; i < rounds; i++) {
      audio.setEnvironment((i + stride) % 3);
      await sleep(2);
    }
  };
  await churn(20, 0);
  const settledNodes = liveNodes();
  const settledBuses = audio.metrics().reverbChains;
  await churn(20, 1);
  assert.equal(
    audio.metrics().voices,
    voices,
    'live voice count must not grow',
  );
  assert.equal(
    audio.metrics().reverbChains,
    settledBuses,
    'active bus count must not grow across churn rounds',
  );
  assert.ok(
    audio.metrics().reverbChains <= 5,
    `active buses must stay bounded, got ${audio.metrics().reverbChains}`,
  );
  assert.ok(
    convolvers() <= 5,
    `connected convolvers must stay bounded, got ${convolvers()}`,
  );
  // Base graph (6) + one voice chain (4) + at most five reverb buses (10).
  assert.equal(
    liveNodes(),
    settledNodes,
    'connected node count must not grow across churn rounds',
  );
  assert.ok(
    settledNodes <= 20,
    `connected graph must stay bounded, got ${settledNodes}`,
  );
  audio.dispose();
  assert.equal(audio.metrics().reverbChains, 0);
});
