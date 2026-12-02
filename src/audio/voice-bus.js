/**
 * VoiceBus - the single output chain every struck voice routes through, and the
 * owner of the voice slots those voices live in.
 *
 * Two problems made this necessary. Each strike is rendered on its own and then
 * summed at the destination, so a fast series of taps can stack past full scale
 * even though no single strike is loud. And nothing bounded the lifetime of the
 * Web Audio nodes a strike creates, while a parameter change left voices that had
 * been started under the old parameters ringing as if nothing had happened.
 *
 * The bus answers both. Every voice connects to one shared chain:
 *
 *     voice gain -> limiter (compressor) -> master trim -> safety shaper -> destination
 *
 * The compressor does the everyday limiting; the trim leaves ordinary strikes
 * well below it; the WaveShaper is a hard structural guarantee that nothing,
 * whatever the compressor's timing does, can leave the bus outside [-1, 1].
 *
 * The voice policy lives here too:
 *   - the number of active voices is capped at `maxVoices`;
 *   - when the cap is reached the OLDEST voice that has already decayed to
 *     near-inaudible is faded out early, and only if none is near-inaudible is
 *     the oldest voice taken as the fallback, so a new strike is never dropped;
 *   - a mallet change or a re-solved shape calls retireVoices(): new strikes
 *     pick up the new parameters by construction, and voices started under the
 *     old ones are released with a short fade rather than cut or left occupying
 *     a slot;
 *   - pitch changes are the exception worth smoothing: setReferencePitch() eases
 *     each running voice's playback rate toward the new reference by the ratio of
 *     the two pitches, which is exactly what a uniform tension change does to a
 *     ringing membrane;
 *   - every voice that ends, is evicted or is retired has its nodes disconnected
 *     and its references dropped, so repeated strikes cannot accumulate nodes.
 */

// Output trim applied once, on the shared chain, instead of per voice. Kept from
// the old per-voice 0.85 so the loudness of a single strike is unchanged.
const MASTER_TRIM = 0.85;

// A voice this quiet (linear amplitude, measured against its own rendered buffer)
// counts as "decayed to near inaudible" and may be ended early to free a slot.
// 0.01 is -40 dB: below the rest of a mix of overlapping strikes, and every voice
// is still fading toward zero anyway, so taking the slot is inaudible.
const NEAR_INAUDIBLE = 0.01;

// The fade used when a voice has to leave early (slot pressure or a parameter
// change). A raised-cosine-style exponential ramp over ~30 ms cannot click: even
// stopping a loud voice mid-cycle, the waveform eases to zero rather than steps.
const RELEASE_SECONDS = 0.03;
// setTargetAtTime time constant: about a third of the release window.
const RELEASE_TAU = RELEASE_SECONDS / 3;

/**
 * Hard-clip curve for the safety shaper. The compressor upstream keeps ordinary
 * material well away from it, so this is deliberately flat outside [-1, 1] rather
 * than another soft knee: its only job is that the bus output cannot exceed full
 * scale under any combination of voices.
 */
function safetyCurve() {
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = (i * 2) / (curve.length - 1) - 1;
    curve[i] = Math.max(-1, Math.min(1, x));
  }
  return curve;
}

export class VoiceBus {
  /**
   * @param {AudioContext} ctx a context this bus takes ownership of the output of
   * @param {object} [opts]
   * @param {number} [opts.maxVoices=6] simultaneous active voices
   */
  constructor(ctx, { maxVoices = 6 } = {}) {
    this.ctx = ctx;
    this.maxVoices = maxVoices;
    /** Voices currently holding a slot, oldest first. */
    this.active = [];
    /** Voices fading out after eviction/retirement, kept only until they stop. */
    this.draining = [];
    /** Monotonic counter, so "oldest" is unambiguous even across same-timestamp adds. */
    this._seq = 0;
    /** The reference pitch every current voice was retuned to most recently. */
    this._refHz = 0;
    /** The tension bend currently applied, factored into every playback rate. */
    this._bend = 1;

    // Shared output chain. The compressor is a hard-knee limiter at -1 dB: an
    // ordinary single strike (post-trim peak around -5 dBFS) never reaches it, so
    // the quieter-rim-strike information stays intact, and it only works when the
    // sum of voices actually threatens full scale.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.1;

    this.master = ctx.createGain();
    this.master.gain.value = MASTER_TRIM;

    this.safety = ctx.createWaveShaper();
    this.safety.curve = safetyCurve();
    this.safety.oversample = 'none';

    this.limiter.connect(this.master);
    this.master.connect(this.safety);
    this.safety.connect(ctx.destination);
  }

  /** How many voices still hold a slot (the number the UI reports). */
  get voiceCount() {
    return this.active.length;
  }

  /**
   * Level a voice is producing now, as a linear amplitude in [0, 1]. Read out of
   * the voice's own rendered buffer at its play position, so it reflects the real
   * exponential decay rather than an assumed envelope. Playback rate is taken
   * into account because a bend also runs the clock.
   */
  _levelAt(voice, now) {
    if (voice.released || !voice.buffer.length) return 0;
    const index = Math.floor((now - voice.startedAt) * voice.rate * this.ctx.sampleRate);
    if (index < 0) return Math.abs(voice.buffer[0] ?? 0);
    if (index >= voice.buffer.length) return 0;
    return Math.abs(voice.buffer[index]);
  }

  /**
   * Starts one rendered strike and gives it a slot.
   *
   * The playback rate is derived from the bus's current bend and the reference
   * pitch the buffer was rendered against, so a strike created after a pitch move
   * starts at the right rate without the caller computing anything.
   *
   * @param {Float32Array} samples mono rendered strike, already per-voice limited
   * @param {object} [meta]
   * @param {number} [meta.refHz] reference pitch the buffer was rendered against
   * @param {number} [meta.startTime] absolute context time to start at; defaults
   *   to now (the only path the live app uses). Exposed so offline render tests
   *   can place strikes deterministically without suspend/resume.
   * @returns the voice record, or null when the context refused playback
   */
  addVoice(samples, { refHz = 0, startTime = null } = {}) {
    const ctx = this.ctx;
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.copyToChannel(samples, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = 1;
    src.connect(gain);
    gain.connect(this.limiter);

    const when = startTime === null ? ctx.currentTime : startTime;
    const voice = {
      seq: this._seq++,
      src,
      gain,
      buffer: samples,
      startedAt: when,
      // Playback rate factors, kept separate so either can move later: the ratio
      // of the current reference pitch to the one this buffer was rendered at,
      // and the tension bend. The effective rate is always pitchRatio * bend.
      pitchRatio: 1,
      bend: this._bend,
      // The reference pitch this buffer was rendered at. A later pitch move
      // derives the retune ratio from it (see setReferencePitch).
      refHz: refHz || this._refHz,
      released: false,
      disposed: false,
    };
    voice.rate = voice.pitchRatio * voice.bend;
    src.playbackRate.value = voice.rate;

    // Natural end: disconnect and drop every reference. The same routine runs for
    // evicted and retired voices, so there is exactly one cleanup path. The guard
    // makes a second arrival (stop() followed by the natural ended event) a no-op.
    src.addEventListener('ended', () => {
      if (!voice.disposed) this._dispose(voice);
    });

    this.active.push(voice);
    this._enforceLimit(when);
    try {
      src.start(when);
    } catch {
      // A source that cannot start (context closing, already used) must not leave
      // a phantom slot behind.
      this._dispose(voice);
      const i = this.active.indexOf(voice);
      if (i >= 0) this.active.splice(i, 1);
      return null;
    }
    return voice;
  }

  /**
   * Keeps the active list at the cap by ending a voice early. The oldest
   * near-inaudible voice goes first; if every voice is still clearly audible the
   * oldest one is taken instead - the new strike is admitted either way, never
   * dropped.
   *
   * The voice being admitted is always the last entry and is never itself a
   * candidate: its first rendered sample can legitimately be zero (the rendered
   * strike starts at rest), which must not read as "already decayed".
   *
   * @param {number} now the context time the incoming voice starts at (the live
   *   app always passes currentTime; offline tests may schedule ahead)
   */
  _enforceLimit(now = this.ctx.currentTime) {
    while (this.active.length > this.maxVoices) {
      let victim = null;
      for (let i = 0; i < this.active.length - 1; i++) {
        const voice = this.active[i];
        if (this._levelAt(voice, now) <= NEAR_INAUDIBLE) {
          victim = voice; // active is oldest-first, so the first match is the oldest
          break;
        }
      }
      if (!victim) victim = this.active[0];
      this._release(victim, now);
    }
  }

  /**
   * Fades a voice out over a short window, stops its source, and moves it off the
   * active list. The node teardown itself happens in `ended` via `_dispose`, so a
   * released voice cannot be cut at a sample boundary and click.
   */
  _release(voice, atTime = this.ctx.currentTime) {
    if (voice.released) return;
    voice.released = true;
    const i = this.active.indexOf(voice);
    if (i >= 0) this.active.splice(i, 1);
    this.draining.push(voice);

    // A voice scheduled in the future has not started; releasing it just cancels
    // the start and disposes it, since there is no audible signal to fade.
    if (atTime < voice.startedAt) {
      try {
        voice.src.stop(voice.startedAt);
      } catch {
        /* never started */
      }
      this._dispose(voice);
      return;
    }

    try {
      voice.gain.gain.cancelScheduledValues(atTime);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, atTime);
      voice.gain.gain.setTargetAtTime(0, atTime, RELEASE_TAU);
      voice.src.stop(atTime + RELEASE_SECONDS);
    } catch {
      // Already finished or stopping: the ended event (or _dispose below) clears it.
      this._dispose(voice);
    }
  }

  /** The single cleanup path: disconnect both nodes and drop every reference. */
  _dispose(voice) {
    if (voice.disposed) return;
    voice.disposed = true;
    try {
      voice.src.disconnect();
    } catch {
      /* already disconnected */
    }
    try {
      voice.gain.disconnect();
    } catch {
      /* already disconnected */
    }
    voice.src.buffer = null;
    voice.buffer = null;

    const ai = this.active.indexOf(voice);
    if (ai >= 0) this.active.splice(ai, 1);
    const di = this.draining.indexOf(voice);
    if (di >= 0) this.draining.splice(di, 1);
  }

  /**
   * Sets the tension bend applied on top of each voice's reference-pitch ratio.
   * A bend scales every frequency of the struck system by one factor, which is
   * what changing playback rate does to a buffered voice, and the same factor
   * shortens the ring - physically, a uniform tension change. Ramping rather
   * than jumping is what keeps it click-free.
   */
  setBend(factor, smoothingSeconds = 0.05) {
    this._bend = factor;
    const now = this.ctx.currentTime;
    for (const voice of this.active) {
      voice.bend = factor;
      const target = voice.pitchRatio * factor;
      voice.rate = target;
      this._rampRate(voice, target, now, smoothingSeconds);
    }
  }

  /**
   * Moves the reference pitch. New strikes render at the new reference and call
   * addVoice with it; voices already ringing were rendered against their own
   * recorded reference, so each is retuned by the ratio new/old and keeps ringing
   * at the new pitch rather than contradicting the slider.
   */
  setReferencePitch(refHz, smoothingSeconds = 0.05) {
    if (!(refHz > 0)) return;
    const now = this.ctx.currentTime;
    for (const voice of this.active) {
      const oldRef = voice.refHz > 0 ? voice.refHz : refHz;
      voice.pitchRatio = refHz / oldRef;
      voice.refHz = refHz;
      const target = voice.pitchRatio * voice.bend;
      voice.rate = target;
      this._rampRate(voice, target, now, smoothingSeconds);
    }
    this._refHz = refHz;
  }

  _rampRate(voice, target, now, smoothingSeconds) {
    try {
      voice.src.playbackRate.cancelScheduledValues(now);
      voice.src.playbackRate.setTargetAtTime(target, now, smoothingSeconds);
    } catch {
      voice.src.playbackRate.value = target;
    }
  }

  /**
   * Smoothly retunes every ringing voice to an absolute playback rate. Kept for
   * callers that drive the rate directly; normal pitch moves go through
   * setReferencePitch and tension changes through setBend.
   */
  retune(rate, smoothingSeconds = 0.05) {
    const now = this.ctx.currentTime;
    for (const voice of this.active) {
      voice.rate = rate;
      this._rampRate(voice, rate, now, smoothingSeconds);
    }
  }

  /**
   * Releases every voice started under parameters that no longer apply - a mallet
   * change or a re-solved shape. New strikes use the new parameters because they
   * are rendered after this call; the old voices get a short fade-out release
   * instead of a click, and their slots are freed immediately rather than held
   * for the rest of the ring.
   */
  retireVoices() {
    // Splice first so _release does not mutate the array being iterated. Each
    // voice is released relative to its own start time, so a voice scheduled in
    // the future is simply cancelled while one already sounding is faded.
    const now = this.ctx.currentTime;
    const outgoing = this.active.splice(0, this.active.length);
    for (const voice of outgoing) this._release(voice, Math.max(now, voice.startedAt));
  }

  /**
   * Test/diagnostic hook: the number of Web Audio nodes still connected to this
   * bus. A correctly behaving session returns to zero after every voice ends.
   */
  liveNodeCount() {
    let n = 3; // the shared chain itself
    for (const voice of this.active) n += 2;
    for (const voice of this.draining) n += 2;
    return n;
  }

  /** Stops everything and tears the shared chain down (used on context loss). */
  close() {
    const all = this.active.concat(this.draining);
    this.active.length = 0;
    this.draining.length = 0;
    for (const voice of all) {
      try {
        voice.src.stop();
      } catch {
        /* already stopped */
      }
      this._dispose(voice);
    }
    for (const node of [this.safety, this.master, this.limiter]) {
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  }
}

export { MASTER_TRIM, NEAR_INAUDIBLE, RELEASE_SECONDS };
