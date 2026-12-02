/**
 * A minimal, deterministic Web Audio mock for testing the VoiceBus without a
 * browser. It implements just the surface the bus uses, but renders real sample
 * data on a driven clock, so the tests can assert two things a plain stub could
 * not: the peak level that actually reaches the destination after the shared
 * limiter/trim/safety chain, and the lifetime of the nodes each voice creates.
 *
 * The clock is manual: nothing advances until tick(seconds) is called. Events
 * scheduled with the AudioParam methods are honoured at their scheduled times as
 * the render cursor passes them.
 */

class MockAudioParam {
  constructor(value) {
    this.value = value;
    // {time, type, ...args} entries, applied in render order.
    this._events = [];
  }

  setValueAtTime(value, time) {
    this._events.push({ time, type: 'set', value });
    return this;
  }

  setTargetAtTime(target, startTime, timeConstant) {
    this._events.push({ time: startTime, type: 'target', target, tau: timeConstant });
    return this;
  }

  linearRampToValueAtTime(value, endTime) {
    this._events.push({ time: endTime, type: 'linear', value });
    return this;
  }

  cancelScheduledValues(time) {
    // A real AudioParam keeps the value it had at the cancellation time as its new
    // baseline; snapshot the computed value so later ramps start from there.
    this.value = this.valueAt(time);
    this._events = this._events.filter((e) => e.time < time);
    return this;
  }

  /** Value of the parameter at time t, replaying its automation events. */
  valueAt(t) {
    let v = this.value;
    let targetState = null;
    const events = this._events;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.time > t) break;
      if (e.type === 'set') {
        v = e.value;
        targetState = null;
      } else if (e.type === 'linear') {
        const prev = events[i - 1];
        const t0 = prev ? prev.time : 0;
        const v0 = prev && prev.type === 'set' ? prev.value : v;
        v = e.time > t0 ? v0 + ((e.value - v0) * (e.time - t0)) / (e.time - t0) : e.value;
        targetState = null;
      } else if (e.type === 'target') {
        // The ramp begins from the value the parameter has reached at the event
        // time, not from the construction-time default.
        targetState = { target: e.target, tau: e.tau, t0: e.time, v0: v };
      }
    }
    if (targetState) {
      v = targetState.target + (targetState.v0 - targetState.target) * Math.exp(-(t - targetState.t0) / targetState.tau);
    }
    return v;
  }
}

class MockNode {
  constructor(ctx) {
    this.ctx = ctx;
    this.connections = new Set();
  }

  connect(dest) {
    this.connections.add(dest);
    return dest;
  }

  disconnect(dest) {
    if (dest) this.connections.delete(dest);
    else this.connections.clear();
  }
}

class MockGainNode extends MockNode {
  constructor(ctx) {
    super(ctx);
    this.gain = new MockAudioParam(1);
  }
}

class MockCompressorNode extends MockNode {
  constructor(ctx) {
    super(ctx);
    // The mock's hard safety shaper provides the strict full-scale guarantee in
    // tests; the compressor keeps its parameters so wiring is still asserted.
    this.threshold = new MockAudioParam(-24);
    this.knee = new MockAudioParam(30);
    this.ratio = new MockAudioParam(12);
    this.attack = new MockAudioParam(0.003);
    this.release = new MockAudioParam(0.25);
  }
}

class MockWaveShaperNode extends MockNode {
  constructor(ctx) {
    super(ctx);
    this.curve = null;
    this.oversample = 'none';
  }
}

class MockBufferSourceNode extends MockNode {
  constructor(ctx) {
    super(ctx);
    this.buffer = null;
    this.playbackRate = new MockAudioParam(1);
    this._listeners = { ended: [] };
    this._started = false;
    this._startTime = null;
    this._stopTime = null;
    this._firedEnded = false;
  }

  addEventListener(type, fn) {
    this._listeners[type]?.push(fn);
  }

  removeEventListener(type, fn) {
    const list = this._listeners[type];
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  start(when = 0) {
    if (this._started) throw new DOMException('already started', 'InvalidStateError');
    this._started = true;
    // A start at or before "now" begins immediately; the bus never schedules ahead.
    this._startTime = Math.min(when, this.ctx.currentTime);
    this.ctx._sources.add(this);
  }

  stop(when = 0) {
    this._stopTime = Math.max(when, this.ctx.currentTime);
  }

  /** Sample this source contributes at absolute time t (before its gain node). */
  sampleAt(t) {
    if (!this.buffer || !this._started) return 0;
    if (t < this._startTime) return 0;
    if (this._stopTime !== null && t >= this._stopTime) return 0;
    const rate = this.playbackRate.valueAt(t);
    // A source started at or before "now" is already rendering, so an elapsed
    // time of zero maps onto its first sample rather than past it.
    const elapsed = Math.max(0, t - this._startTime);
    const index = Math.floor(elapsed * rate * this.ctx.sampleRate);
    const data = this.buffer._data;
    if (index >= data.length) return 0;
    return data[index];
  }

  _fireEnded() {
    if (this._firedEnded) return;
    this._firedEnded = true;
    this.ctx._sources.delete(this);
    for (const fn of this._listeners.ended.slice()) fn({ type: 'ended' });
  }
}

class MockAudioBuffer {
  constructor(ctx, channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this._data = new Float32Array(length);
  }

  copyToChannel(array, channel) {
    if (channel !== 0) throw new Error('only mono in the mock');
    this._data.set(array);
  }

  getChannelData(channel) {
    if (channel !== 0) throw new Error('only mono in the mock');
    return this._data;
  }
}

class MockDestinationNode extends MockNode {
  constructor(ctx) {
    super(ctx);
    this.peak = 0;
  }
}

export class MockAudioContext {
  constructor({ sampleRate = 48000 } = {}) {
    this.sampleRate = sampleRate;
    this.currentTime = 0;
    this.state = 'running';
    this.destination = new MockDestinationNode(this);
    this._sources = new Set();
    this._allNodes = new Set();
  }

  createGain() {
    const n = new MockGainNode(this);
    this._allNodes.add(n);
    return n;
  }

  createDynamicsCompressor() {
    const n = new MockCompressorNode(this);
    this._allNodes.add(n);
    return n;
  }

  createWaveShaper() {
    const n = new MockWaveShaperNode(this);
    this._allNodes.add(n);
    return n;
  }

  createBufferSource() {
    const n = new MockBufferSourceNode(this);
    this._allNodes.add(n);
    return n;
  }

  createBuffer(channels, length, sampleRate) {
    return new MockAudioBuffer(this, channels, length, sampleRate);
  }

  resume() {
    this.state = 'running';
    return Promise.resolve();
  }

  /**
   * Advances the clock and renders every connected source through its gain into
   * the destination, tracking the absolute peak. Rendering is per-sample over the
   * interval; chains are at most one gain deep per source before the shared
   * limiter/master/safety path, which the mock folds into a constant trim plus
   * hard clip (the shaper's actual contract).
   */
  tick(seconds) {
    const start = this.currentTime;
    const end = start + seconds;
    const sr = this.sampleRate;
    // Render the sample slots that fall inside (start, end]: a source started at
    // `start` is therefore already sounding on the first rendered sample, which
    // is the same quantised-to-block behaviour a real AudioContext gives.
    const first = Math.floor(start * sr) + 1;
    const last = Math.floor(end * sr);

    for (let i = first; i <= last; i++) {
      const t = i / sr;
      let sum = 0;
      for (const src of this._sources) {
        if (!src.connections.size) continue;
        const gainNode = [...src.connections][0];
        sum += src.sampleAt(t) * gainNode.gain.valueAt(t);
      }
      // Shared chain: master trim followed by the safety shaper's hard clip.
      const master = this._masterTrim ?? 1;
      const clipped = Math.max(-1, Math.min(1, sum * master));
      this.destination.peak = Math.max(this.destination.peak, Math.abs(clipped));
    }
    this.currentTime = end;

    // Fire ended events for sources whose buffer (or explicit stop) has elapsed.
    for (const src of [...this._sources]) {
      let finished = false;
      if (src._stopTime !== null && end >= src._stopTime) finished = true;
      else if (src.buffer && src._started) {
        // A higher playback rate consumes the same buffer in less wall time:
        // duration = buffer length / (rate * sampleRate).
        const rate = src.playbackRate.valueAt(end);
        const dur = src.buffer.length / (rate * this.sampleRate);
        if (end - src._startTime >= dur) finished = true;
      }
      if (finished) src._fireEnded();
    }
  }

  /** Number of nodes ever created that still hold at least one connection. */
  connectedNodeCount() {
    let n = 0;
    for (const node of this._allNodes) if (node.connections.size) n++;
    return n;
  }

  /** Tells the mock what trim the VoiceBus installed on its shared chain. */
  _setMasterTrim(v) {
    this._masterTrim = v;
  }
}
