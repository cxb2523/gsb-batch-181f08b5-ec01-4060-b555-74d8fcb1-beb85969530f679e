import type { PianoAudio } from './piano-state';
import type { ScoreVoice } from './piano-score';
export type AudioStatus = 'idle' | 'loading' | 'ready' | 'error';
const SAMPLES = [
  { midi: 21, name: 'A0' },
  ...Array.from({ length: 7 }, (_, i) =>
    ['C', 'Ds', 'Fs', 'A'].map((name, j) => ({
      midi: 24 + i * 12 + j * 3,
      name: name + (i + 1),
    })),
  ).flat(),
  { midi: 108, name: 'C8' },
];
type Voice = {
  midi: number;
  source?: AudioBufferSourceNode;
  gain?: GainNode;
  filter?: BiquadFilterNode;
  pan?: StereoPannerNode;
  released: boolean;
  id: number;
  score?: boolean;
  startAt?: number;
  releaseAt?: number;
};
/** One convolution bus. A replacement environment gets a brand-new chain so
 * the outgoing convolver can keep ringing out its own impulse response instead
 * of having its buffer swapped underneath the still-decaying tail. */
type ReverbChain = {
  environment: number;
  seconds: number;
  convolver: ConvolverNode;
  gain: GainNode;
  timer: ReturnType<typeof setTimeout> | null;
  disposed: boolean;
  retiring: boolean;
  /** Scheduled for a fast cut when the live-bus ceiling is exceeded. */
  evicted: boolean;
  /** Switch generation that ordered the cut, so it is never released in the
   * same tick before its short fade has had any time to run. */
  evictedIn: number;
};
const REVERB_SECONDS = [2.8, 1.1, 1.65];
/** Crossfade between convolution buses. Long enough to hide the seam, short
 * enough that a live score or held key is never audibly interrupted. */
const REVERB_FADE = 0.35;
/** At most this many outgoing buses may ring out at once. Beyond that the
 * oldest tail is cut short, so pathological switching cannot grow the graph. */
const MAX_RETIRING_REVERBS = 3;
/** Total live convolution buses: one active room plus its fading predecessors. */
const MAX_LIVE_REVERBS = MAX_RETIRING_REVERBS + 1;
/** A single switch can evict a bus whose fade has not started yet, so one extra
 * slot absorbs it for a tick; the hard cap keeps the graph strictly bounded. */
const MAX_TOTAL_REVERBS = MAX_LIVE_REVERBS + 1;
export class GrandAudio implements PianoAudio {
  context: AudioContext | null = null;
  status: AudioStatus = 'idle';
  onStatus?: (s: AudioStatus) => void;
  onEnd?: (midi: number) => void;
  analyser: AnalyserNode | null = null;
  private buffers = new Map<number, AudioBuffer>();
  private raw = new Map<number, ArrayBuffer>();
  private voices = new Map<number, Voice>();
  private nextId = 0;
  private unlockPromise: Promise<void> | null = null;
  private master: GainNode | null = null;
  private dry: GainNode | null = null;
  private wet: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbChains: ReverbChain[] = [];
  private appliedEnvironment: number | null = null;
  private switchGeneration = 0;
  private input: GainNode | null = null;
  private volume = 0.65;
  private reverb = 0.28;
  private environment = 0;
  private disposed = false;
  private abort = new AbortController();
  constructor() {
    void this.prefetch();
  }
  private async fetchSample(midi: number, name: string) {
    if (this.raw.has(midi)) return;
    let error: unknown;
    for (let i = 0; i < 2; i++) {
      try {
        const response = await fetch(`/audio/${name}.mp3`, {
          signal: AbortSignal.any([
            this.abort.signal,
            AbortSignal.timeout(12000),
          ]),
        });
        if (!response.ok) throw Error(`Sample ${name}: ${response.status}`);
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength < 5000) throw Error('Incomplete sample');
        this.raw.set(midi, bytes);
        return;
      } catch (e) {
        error = e;
        if (this.abort.signal.aborted) throw e;
      }
    }
    throw error;
  }
  private async prefetch() {
    await Promise.allSettled(
      SAMPLES.map((s) => this.fetchSample(s.midi, s.name)),
    );
  }
  async unlock() {
    if (this.disposed) throw Error('Audio disposed');
    if (this.context?.state === 'running' && this.status === 'ready') return;
    if (this.unlockPromise) return this.unlockPromise;
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.buildGraph();
    }
    const resume = this.context.resume();
    this.setStatus('loading');
    this.unlockPromise = (async () => {
      try {
        await resume;
        const context = this.context!;
        await Promise.all(
          SAMPLES.map(async (s) => {
            if (this.buffers.has(s.midi)) return;
            await this.fetchSample(s.midi, s.name);
            const b = await context.decodeAudioData(
              this.raw.get(s.midi)!.slice(0),
            );
            if (!this.disposed) this.buffers.set(s.midi, b);
          }),
        );
        if (this.disposed) return;
        this.setStatus('ready');
      } catch (e) {
        if (!this.disposed) this.setStatus('error');
        throw e;
      } finally {
        this.unlockPromise = null;
      }
    })();
    return this.unlockPromise;
  }
  private setStatus(status: AudioStatus) {
    this.status = status;
    this.onStatus?.(status);
  }
  private buildGraph() {
    const c = this.context!;
    this.input = c.createGain();
    this.master = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 512;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 3;
    limiter.ratio.value = 20;
    limiter.attack.value = 0;
    limiter.release.value = 0.18;
    this.input.connect(this.dry);
    this.dry.connect(this.master);
    this.wet.connect(this.master);
    this.master.connect(limiter);
    limiter.connect(this.analyser);
    this.analyser.connect(c.destination);
    this.setVolume(this.volume);
    this.setReverb(this.reverb);
    // Rebuild the room chain for whatever environment the user last chose,
    // including one picked while audio was still locked or loading.
    this.appliedEnvironment = null;
    this.applyEnvironment(this.environment);
  }
  setVolume(value: number) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master)
      this.master.gain.setTargetAtTime(
        this.volume * 3.4,
        this.context!.currentTime,
        0.025,
      );
  }
  setReverb(value: number) {
    this.reverb = Math.max(0, Math.min(1, value));
    if (this.wet) {
      this.wet.gain.setTargetAtTime(
        this.reverb * 0.7,
        this.context!.currentTime,
        0.08,
      );
      this.dry!.gain.setTargetAtTime(
        1 - this.reverb * 0.17,
        this.context!.currentTime,
        0.08,
      );
    }
  }
  /** Choose a room. This only re-routes the reverb bus: live voices keep their
   * scheduled start/release times and are never cancelled or re-triggered.
   * Before audio is unlocked the choice is remembered and applied by the next
   * graph build, and an unknown index is ignored instead of throwing. */
  setEnvironment(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= REVERB_SECONDS.length)
      return;
    this.environment = index;
    if (this.disposed || !this.context) return;
    this.applyEnvironment(index);
  }
  private activeChain() {
    return (
      this.reverbChains.find(
        (chain) =>
          !chain.disposed &&
          !chain.retiring &&
          chain.environment === this.appliedEnvironment,
      ) ?? null
    );
  }
  private applyEnvironment(index: number) {
    const c = this.context;
    if (!c || !this.input || !this.wet || this.disposed) return;
    if (this.appliedEnvironment === index && this.activeChain()) return;
    const previous = this.activeChain();
    this.switchGeneration++;
    const chain = this.createReverbChain(c, index);
    this.input.connect(chain.convolver);
    chain.convolver.connect(chain.gain);
    chain.gain.connect(this.wet);
    // Fade the incoming room in rather than jumping its reverberation level.
    chain.gain.gain.setValueAtTime(0, c.currentTime);
    chain.gain.gain.linearRampToValueAtTime(
      1,
      c.currentTime + Math.min(REVERB_FADE, chain.seconds),
    );
    this.reverbChains.push(chain);
    this.convolver = chain.convolver;
    this.appliedEnvironment = index;
    if (previous) this.retireChain(previous);
    this.enforceLiveLimit(chain);
  }
  /** Hard ceiling on buses, independent of how quickly the user switches.
   * Audible tails are faded out first; if a burst is fast enough that even the
   * fading buses pile up, the oldest bus whose fade was ordered in an earlier
   * switch is released outright, so the node graph has a strict upper bound
   * without ever cutting a tail in the same tick it was told to fade. */
  private enforceLiveLimit(active: ReverbChain) {
    const audible = this.reverbChains.filter(
      (chain) => !chain.disposed && !chain.evicted,
    );
    let excess = audible.length - MAX_LIVE_REVERBS;
    for (const chain of audible) {
      if (excess <= 0) break;
      if (chain === active) continue;
      this.evictChain(chain);
      excess--;
    }
    let total = this.reverbChains.filter((chain) => !chain.disposed).length;
    for (const chain of this.reverbChains) {
      if (total <= MAX_TOTAL_REVERBS) break;
      if (
        chain === active ||
        chain.disposed ||
        !chain.evicted ||
        chain.evictedIn === this.switchGeneration
      )
        continue;
      this.disposeChain(chain);
      total--;
    }
  }
  /** Cut a tail short with a fast fade. Used only to keep a burst of switches
   * from growing the node graph; its nodes are released shortly afterwards. */
  private evictChain(chain: ReverbChain) {
    if (chain.disposed || chain.evicted) return;
    chain.evicted = true;
    chain.evictedIn = this.switchGeneration;
    chain.retiring = true;
    const c = this.context!;
    try {
      this.input?.disconnect(chain.convolver);
    } catch {}
    const gain = chain.gain.gain;
    const now = c.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + 0.06);
    this.scheduleDispose(chain, 0.09);
  }
  private createReverbChain(c: AudioContext, index: number): ReverbChain {
    const seconds = REVERB_SECONDS[index];
    const len = Math.floor(c.sampleRate * seconds);
    const ir = c.createBuffer(2, len, c.sampleRate);
    let seed = 77;
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        seed = (1664525 * seed + 1013904223) >>> 0;
        data[i] =
          ((seed / 4294967296) * 2 - 1) * Math.pow(1 - i / len, 3.4) * 0.3;
      }
    }
    const convolver = c.createConvolver();
    convolver.buffer = ir;
    const gain = c.createGain();
    return {
      environment: index,
      seconds,
      convolver,
      gain,
      timer: null,
      disposed: false,
      retiring: false,
      evicted: false,
      evictedIn: 0,
    };
  }
  /** Let the outgoing impulse response decay on its own instead of snapping
   * the bus off, then release its nodes once the tail can no longer be heard. */
  private retireChain(chain: ReverbChain) {
    if (chain.disposed || chain.retiring) return;
    chain.retiring = true;
    const c = this.context!;
    // Stop feeding the old room with new notes; only its existing tail remains.
    try {
      this.input?.disconnect(chain.convolver);
    } catch {}
    const now = c.currentTime;
    const gain = chain.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + chain.seconds);
    this.enforceRetiringLimit();
    this.scheduleDispose(chain, chain.seconds + 0.1);
  }
  /** Under a burst of switches, keep the count of ringing-out buses bounded so
   * nodes and buffers cannot accumulate without limit. */
  private enforceRetiringLimit() {
    const retiring = this.reverbChains.filter(
      (chain) => chain.retiring && !chain.disposed,
    );
    for (
      let i = 0;
      i < retiring.length - MAX_RETIRING_REVERBS;
      i++
    ) {
      const chain = retiring[i];
      this.evictChain(chain);
    }
  }
  private scheduleDispose(chain: ReverbChain, seconds: number) {
    if (chain.timer) clearTimeout(chain.timer);
    chain.timer = setTimeout(() => this.disposeChain(chain), seconds * 1000);
  }
  private disposeChain(chain: ReverbChain) {
    if (chain.disposed) return;
    chain.disposed = true;
    if (chain.timer) clearTimeout(chain.timer);
    chain.timer = null;
    try {
      chain.gain.disconnect();
    } catch {}
    try {
      chain.convolver.disconnect();
    } catch {}
    chain.convolver.buffer = null;
    const index = this.reverbChains.indexOf(chain);
    if (index >= 0) this.reverbChains.splice(index, 1);
    if (this.convolver === chain.convolver)
      this.convolver = this.activeChain()?.convolver ?? null;
  }
  attack(midi: number, velocity: number, soft: boolean) {
    for (const voice of this.voices.values())
      if (!voice.score && voice.midi === midi) this.stopVoice(voice, 0.045);
    const manualVoices = [...this.voices.values()].filter(v => !v.score);
    while (manualVoices.length >= 80) {
      const oldest = manualVoices.shift()!;
      this.stopVoice(oldest, 0.025);
      this.voices.delete(oldest.id);
    }
    const voice: Voice = { midi, released: false, id: ++this.nextId };
    this.voices.set(voice.id, voice);
    const start = () => {
      if (voice.released || this.disposed || !this.context) return;
      this.startVoice(voice, velocity, soft, this.context.currentTime);
    };
    if (this.status === 'ready' && this.context?.state === 'running') start();
    else
      void this.unlock()
        .then(start)
        .catch(() => {
          this.voices.delete(voice.id);
        });
  }
  private startVoice(
    voice: Voice,
    velocity: number,
    soft: boolean,
    at: number,
    releaseAt?: number,
    sampleOffset = 0,
  ) {
    const c = this.context!;
    const midi = voice.midi;
    const closest = SAMPLES.reduce((best, s) =>
      Math.abs(s.midi - midi) < Math.abs(best.midi - midi) ? s : best,
    );
    const buffer = this.buffers.get(closest.midi);
    if (!buffer) return;
    if (sampleOffset * Math.pow(2, (midi - closest.midi) / 12) >= buffer.duration) {
      this.voices.delete(voice.id);
      return;
    }
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = Math.pow(2, (midi - closest.midi) / 12);
    const gain = c.createGain();
    gain.gain.value = Math.pow(velocity, 1.65) * (soft ? 0.49 : 0.86);
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value =
      (soft ? 2600 : 4500) + velocity * (soft ? 2200 : 11500);
    filter.Q.value = 0.4;
    const pan = c.createStereoPanner();
    pan.pan.value = ((midi - 64) / 88) * 0.6;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(this.input!);
    Object.assign(voice, { source, gain, filter, pan });
    voice.startAt = at;
    voice.releaseAt = releaseAt;
    if (releaseAt !== undefined) {
      const tail = midi >= 89 ? 1.2 : 0.13 + Math.max(0, 60 - midi) * 0.002;
      gain.gain.setValueAtTime(gain.gain.value, releaseAt);
      gain.gain.exponentialRampToValueAtTime(0.0001, releaseAt + tail);
    }
    source.onended = () => {
      this.voices.delete(voice.id);
      source.disconnect();
      gain.disconnect();
      filter.disconnect();
      pan.disconnect();
      if (
        !voice.score &&
        ![...this.voices.values()].some((v) => v.midi === midi && !v.released)
      )
        this.onEnd?.(midi);
    };
    source.start(at, sampleOffset * source.playbackRate.value);
    if (releaseAt !== undefined) {
      const tail = midi >= 89 ? 1.2 : 0.13 + Math.max(0, 60 - midi) * 0.002;
      source.stop(releaseAt + tail + 0.02);
    }
  }
  scheduleNote(note: ScoreVoice, origin: number, resumeFrom = 0) {
    if (!this.context || this.status !== 'ready')
      throw Error('Audio not ready');
    const voice: Voice = {
      midi: note.midi,
      id: ++this.nextId,
      released: false,
      score: true,
    };
    this.voices.set(voice.id, voice);
    this.startVoice(
      voice,
      note.velocity,
      note.soft,
      origin + Math.max(note.time, resumeFrom),
      origin + note.release,
      Math.max(0, resumeFrom - note.time),
    );
  }
  cancelScore() {
    for (const voice of this.voices.values())
      if (voice.score) this.stopVoice(voice, 0.025);
  }
  capture() {
    if (!this.context || !this.analyser) throw Error('Audio not ready');
    const output = this.context.createMediaStreamDestination();
    this.analyser.connect(output);
    return {
      stream: output.stream,
      disconnect: () => {
        this.analyser?.disconnect(output);
        output.stream.getTracks().forEach((track) => track.stop());
      },
    };
  }
  release(midi: number) {
    for (const v of this.voices.values())
      if (!v.score && v.midi === midi)
        this.stopVoice(
          v,
          midi >= 89 ? 1.2 : 0.13 + Math.max(0, 60 - midi) * 0.002,
        );
  }
  private stopVoice(voice: Voice, seconds: number) {
    if (voice.released) return;
    voice.released = true;
    if (!voice.source || !voice.gain || !this.context) {
      this.voices.delete(voice.id);
      return;
    }
    const t = this.context.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    voice.source.stop(t + seconds + 0.02);
  }
  silence() {
    for (const v of this.voices.values()) this.stopVoice(v, 0.025);
  }
  silenceManual() {
    for (const v of this.voices.values()) if (!v.score) this.stopVoice(v, 0.025);
  }
  metrics() {
    const now = this.context?.currentTime ?? 0;
    const chains = this.reverbChains.filter((c) => !c.disposed);
    return {
      status: this.status,
      context: this.context?.state ?? 'none',
      environment: this.environment,
      appliedEnvironment: this.appliedEnvironment,
      samples: this.buffers.size,
      voices: [...this.voices.values()].filter(
        (v) =>
          !v.released &&
          (v.startAt ?? 0) <= now &&
          (v.releaseAt ?? Infinity) > now,
      ).length,
      reverbChains: chains.length,
      reverbNodes: chains.length * 2,
      latentVoices: this.voices.size,
      latency: this.context?.baseLatency ?? null,
    };
  }
  dispose() {
    this.disposed = true;
    this.abort.abort();
    this.silence();
    // disposeChain removes itself from the list, so drain from the front.
    while (this.reverbChains.length) this.disposeChain(this.reverbChains[0]);
    this.convolver = null;
    void this.context?.close();
    this.raw.clear();
    this.buffers.clear();
  }
}
