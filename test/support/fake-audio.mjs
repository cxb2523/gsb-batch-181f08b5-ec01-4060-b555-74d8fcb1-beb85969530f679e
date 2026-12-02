// Deterministic fake clock and fake AudioContext for metronome tests.
// The clock owns both the JS timer queue and the AudioContext clock, so a
// single tick() advances them in lockstep: due setTimeout callbacks fire, the
// audio time moves forward, and oscillators that reached their stop time emit
// the "ended" event (which the scheduler uses to disconnect finished nodes).

class FakeClock {
  #now = 0;
  #nextId = 1;
  #timers = new Map();
  #onAdvance = null;

  constructor(onAdvance = null) {
    this.#onAdvance = onAdvance;
  }

  get now() {
    return this.#now;
  }

  get pendingCount() {
    return this.#timers.size;
  }

  setTimeout(handler, ms) {
    const id = this.#nextId++;
    this.#timers.set(id, { due: this.#now + ms, interval: null, handler });
    return id;
  }

  clearTimeout(id) {
    this.#timers.delete(id);
  }

  setInterval(handler, ms) {
    const id = this.#nextId++;
    this.#timers.set(id, { due: this.#now + ms, interval: ms, handler });
    return id;
  }

  clearInterval(id) {
    this.#timers.delete(id);
  }

  tick(ms) {
    const target = this.#now + ms;
    // Only timers that existed at this iteration's start are eligible; timers
    // scheduled from inside a callback wait for a later iteration.
    let due = [...this.#timers.entries()]
      .filter(([, t]) => t.due <= target)
      .sort((a, b) => a[1].due - b[1].due);
    while (due.length > 0) {
      const [id, timer] = due[0];
      const live = this.#timers.get(id);
      if (live !== timer) {
        // It was cleared or rescheduled before its turn.
        due.shift();
        continue;
      }
      this.#now = timer.due;
      if (timer.interval === null) {
        this.#timers.delete(id);
      } else {
        timer.due += timer.interval;
      }
      timer.handler();
      due = [...this.#timers.entries()]
        .filter(([, t]) => t.due <= target)
        .sort((a, b) => a[1].due - b[1].due);
    }
    this.#now = target;
    if (this.#onAdvance) this.#onAdvance();
  }
}

class FakeAudioParam {
  constructor(value) {
    this.value = value;
    this.events = [];
  }

  setValueAtTime(value, time) {
    this.events.push({ type: "set", value, time });
    return this;
  }

  exponentialRampToValueAtTime(value, time) {
    this.events.push({ type: "ramp", value, time });
    return this;
  }
}

class FakeAudioNode {
  constructor(ctx) {
    this.ctx = ctx;
    this.connected = new Set();
    this.disconnected = false;
  }

  connect(destination) {
    this.connected.add(destination);
    return destination;
  }

  disconnect() {
    this.connected.clear();
    this.disconnected = true;
  }
}

class FakeOscillatorNode extends FakeAudioNode {
  constructor(ctx) {
    super(ctx);
    this.frequency = new FakeAudioParam(440);
    this.onended = null;
    this.startedAt = null;
    this.stoppedAt = null;
    this.endedFired = false;
  }

  start(time) {
    this.startedAt = time;
  }

  stop(time) {
    if (this.stoppedAt !== null) {
      throw new Error("FakeOscillatorNode: stop() called twice");
    }
    this.stoppedAt = time ?? this.ctx.currentTime;
  }

  /** Test helper: simulate the audio thread ending this oscillator. */
  fireEnded() {
    if (this.endedFired) return;
    this.endedFired = true;
    if (this.onended) this.onended();
  }
}

class FakeGainNode extends FakeAudioNode {
  constructor(ctx) {
    super(ctx);
    this.gain = new FakeAudioParam(1);
  }
}

class FakeAudioDestinationNode extends FakeAudioNode {
  constructor(ctx) {
    super(ctx);
  }
}

class FakeAudioContext {
  constructor() {
    // The context owns the clock and pumps "ended" events after every advance,
    // so callers can drive time through either clock.tick or context.tick.
    this.clock = new FakeClock(() => this.pumpEnded());
    this.state = "running";
    this.destination = new FakeAudioDestinationNode(this);
    this.oscillators = [];
    this.gains = [];
    this.closed = false;
    this.resumeCalls = 0;
  }

  get currentTime() {
    return this.clock.now / 1000;
  }

  createOscillator() {
    const osc = new FakeOscillatorNode(this);
    this.oscillators.push(osc);
    return osc;
  }

  createGain() {
    const gain = new FakeGainNode(this);
    this.gains.push(gain);
    return gain;
  }

  resume() {
    this.resumeCalls += 1;
    this.state = "running";
    return Promise.resolve();
  }

  pumpEnded() {
    for (const osc of this.oscillators) {
      if (osc.stoppedAt !== null && osc.stoppedAt <= this.currentTime && !osc.endedFired) {
        osc.fireEnded();
      }
    }
  }

  async close() {
    if (this.closed) throw new Error("FakeAudioContext already closed");
    // Any oscillators still alive when the context closes fire their end
    // event, mirroring browser teardown.
    for (const osc of this.oscillators) {
      if (osc.stoppedAt === null) osc.stoppedAt = this.currentTime;
      osc.fireEnded();
    }
    this.closed = true;
  }

  /** Convenience: advance the shared clock (which pumps ended events). */
  tick(ms) {
    this.clock.tick(ms);
  }
}

export function createFakeAudioEnvironment() {
  const context = new FakeAudioContext();
  const clock = context.clock;
  return {
    clock,
    context,
    timers: {
      setTimeout: (handler, ms) => clock.setTimeout(handler, ms),
      clearTimeout: (id) => clock.clearTimeout(id),
      setInterval: (handler, ms) => clock.setInterval(handler, ms),
      clearInterval: (id) => clock.clearInterval(id),
    },
  };
}
