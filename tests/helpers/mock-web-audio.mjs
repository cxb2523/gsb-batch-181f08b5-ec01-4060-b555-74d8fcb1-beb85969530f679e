// Deterministic in-memory Web Audio + mediaDevices mocks for Node tests.
//
// These mocks implement just enough of the Web Audio surface used by the real
// SoundView modules (AudioContext / AnalyserNode / BiquadFilter / Gain /
// MediaStreamSource / MediaStreamTrack) while feeding synthetic waveforms and
// spectra through the REAL analysis code (including the hand-rolled FFT in
// src/audio/spectrum.js). No browser or third-party dependency required.

export class MockMediaStreamTrack {
  constructor(kind = 'audio', label = 'mock-microphone') {
    this.kind = kind;
    this.label = label;
    this.readyState = 'live';
    this.muted = false;
  }
  stop() {
    if (this.readyState !== 'ended') this.readyState = 'ended';
  }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() { return true; }
}

export class MockMediaStream {
  constructor(tracks) {
    this.id = 'mock-media-stream';
    this._tracks = tracks;
  }
  getTracks() { return this._tracks; }
  getAudioTracks() { return this._tracks.filter((t) => t.kind === 'audio'); }
  getVideoTracks() { return []; }
  addTrack() {}
  removeTrack() {}
}

class MockNode {
  connect(node) { return node ?? this; }
  disconnect() {}
  addEventListener() {}
  removeEventListener() {}
}

export class MockAnalyser extends MockNode {
  constructor(ctx, env) {
    super();
    this._ctx = ctx;
    this._env = env;
    this.fftSize = 2048;
    this.smoothingTimeConstant = 0.8;
    this.minDecibels = -100;
    this.maxDecibels = -30;
  }
  get frequencyBinCount() { return this.fftSize / 2; }
  getFloatTimeDomainData(out) {
    this._env.fillTimeDomain(out, this._ctx.sampleRate);
  }
  getFloatFrequencyData(out) {
    this._env.fillFrequency(out, this.fftSize, this._ctx.sampleRate);
  }
  getByteTimeDomainData() {}
  getByteFrequencyData() {}
}

export class MockBiquadFilter extends MockNode {
  constructor() {
    super();
    this.type = 'lowpass';
    this.frequency = { value: 1000, setValueAtTime() {} };
    this.Q = { value: 1, setValueAtTime() {} };
    this.gain = { value: 0, setValueAtTime() {} };
  }
}

export class MockGainNode extends MockNode {
  constructor() {
    super();
    this.gain = { value: 1.0, setValueAtTime() {}, linearRampToValueAtTime() {} };
  }
}

export class MockMediaStreamSource extends MockNode {
  constructor(stream) {
    super();
    this.stream = stream;
  }
}

// Synthetic C-major chord spectral peaks used by the frequency mock.
const CHORD_PARTIALS = [
  130.81, 164.81, 196.00, // C3 E3 G3
  261.63, 329.63, 392.00, // C4 E4 G4
  523.25, 659.25, 783.99, // C5 E5 G5
];

export class MockAudioEnvironment {
  constructor({ sampleRates = [44100], gumMode = 'resolve' } = {}) {
    this.sampleRates = [...sampleRates];
    this.gumMode = gumMode; // 'resolve' | 'reject' | 'deferred'
    this.gumCalls = 0;
    this.gumFailures = 0;
    this.pendingGum = []; // {resolve, reject} when mode === 'deferred'
    this.contexts = [];
    this.analysers = [];
    this.tracks = [];
    this.silence = false;
    this.toneFreq = 261.63;
    this.amplitude = 0.5;
    this.spectrumKind = 'chord'; // 'chord' | 'tone' | 'silence'
    this._tdOffset = 0;
    this._saved = { AudioContext: globalThis.AudioContext, navigator: globalThis.navigator };
  }

  takeSampleRate() {
    if (this.sampleRates.length > 1) return this.sampleRates.shift();
    return this.sampleRates[0] ?? 44100;
  }

  install() {
    const env = this;

    class MockAudioContext {
      constructor() {
        this.sampleRate = env.takeSampleRate();
        this.state = 'running';
        this.currentTime = 0;
        this.baseLatency = 0.01;
        this.destination = new MockNode();
        env.contexts.push(this);
      }
      createAnalyser() {
        const a = new MockAnalyser(this, env);
        env.analysers.push(a);
        return a;
      }
      createBiquadFilter() { return new MockBiquadFilter(); }
      createGain() { return new MockGainNode(); }
      createMediaStreamSource(stream) { return new MockMediaStreamSource(stream); }
      createBuffer() { return { getChannelData: () => new Float32Array(1) }; }
      async resume() { this.state = 'running'; }
      async suspend() { this.state = 'suspended'; }
      async close() { this.state = 'closed'; }
    }

    // Node exposes globalThis.navigator as a getter-only accessor, so assign
    // via defineProperty (ESM tests run in strict mode where plain assignment
    // would throw).
    Object.defineProperty(globalThis, 'AudioContext', {
      value: MockAudioContext, configurable: true, writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        ...(this._saved.navigator ?? {}),
        mediaDevices: { getUserMedia: (constraints) => env.getUserMedia(constraints) },
      },
      configurable: true,
      writable: true,
    });

    return this;
  }

  restore() {
    if (this._saved.AudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      Object.defineProperty(globalThis, 'AudioContext', {
        value: this._saved.AudioContext, configurable: true, writable: true,
      });
    }
    if (this._saved.navigator === undefined) {
      delete globalThis.navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', {
        value: this._saved.navigator, configurable: true, writable: true,
      });
    }
  }

  getUserMedia(/* constraints */) {
    this.gumCalls++;
    if (this.gumMode === 'reject') {
      this.gumFailures++;
      return Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
    }
    if (this.gumMode === 'deferred') {
      return new Promise((resolve, reject) => {
        this.pendingGum.push({ resolve, reject });
      });
    }
    return this._resolveStream();
  }

  _resolveStream() {
    const track = new MockMediaStreamTrack('audio', 'mock-mic');
    this.tracks.push(track);
    return Promise.resolve(new MockMediaStream([track]));
  }

  /** Resolve the oldest deferred getUserMedia call with a fresh mock stream. */
  resolveNextGum() {
    const waiter = this.pendingGum.shift();
    if (!waiter) throw new Error('no pending getUserMedia call');
    const stream = this._resolveStream();
    waiter.resolve(stream);
    return stream;
  }

  /** Reject the oldest deferred getUserMedia call. */
  rejectNextGum({ name = 'NotAllowedError', message = 'Permission denied' } = {}) {
    const waiter = this.pendingGum.shift();
    if (!waiter) throw new Error('no pending getUserMedia call');
    this.gumFailures++;
    waiter.reject(Object.assign(new Error(message), { name }));
  }

  flushDeferredGum() {
    while (this.pendingGum.length) this.resolveNextGum();
  }

  setSilence(on) { this.silence = on; if (on) this.spectrumKind = 'silence'; }

  fillTimeDomain(out, sampleRate) {
    if (this.silence) {
      out.fill(0);
      return;
    }
    const f = this.toneFreq;
    const amp = this.amplitude;
    const n = out.length;
    for (let i = 0; i < n; i++) {
      out[i] = amp * Math.sin((2 * Math.PI * f * (i + this._tdOffset)) / sampleRate);
    }
    this._tdOffset = (this._tdOffset + n) % Math.max(1, Math.round(sampleRate));
  }

  fillFrequency(out, fftSize, sampleRate) {
    out.fill(-100);
    if (this.spectrumKind === 'silence') return;
    const binHz = sampleRate / fftSize;

    const placePeak = (freq, db) => {
      const center = Math.round(freq / binHz);
      for (let b = center - 2; b <= center + 2; b++) {
        if (b < 0 || b >= out.length) continue;
        const dist = Math.abs(b - center);
        const val = db - dist * 6; // simple spectral spread
        if (val > out[b]) out[b] = Math.max(-150, val);
      }
    };

    if (this.spectrumKind === 'tone') {
      for (let h = 1; h <= 6; h++) placePeak(this.toneFreq * h, -14 - h * 3);
      return;
    }

    // Chord mode: chord tones with harmonic series.
    for (const f0 of CHORD_PARTIALS) {
      for (let h = 1; h <= 5; h++) {
        const f = f0 * h;
        if (f > sampleRate / 2 - binHz) break;
        placePeak(f, -16 - h * 4 - (f0 > 400 ? 4 : 0));
      }
    }
  }
}

/** Wait until a predicate becomes true (or timeout). */
export async function waitFor(predicate, { timeout = 2000, interval = 5 } = {}) {
  const start = Date.now();
  while (true) {
    let value;
    try { value = predicate(); } catch { value = false; }
    if (value) return value;
    if (Date.now() - start > timeout) {
      throw new Error('waitFor timed out after ' + timeout + 'ms');
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}

/** Advance the event loop / microtasks for a short deterministic stretch. */
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
