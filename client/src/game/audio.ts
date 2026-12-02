// Signal Meadow style: compact square-wave cues, warm pulse tones, and restrained audio so the game remains readable on mobile.
import type { AudioCue } from "./types";

const MUSIC_URL = "/manus-storage/bytebound-meadow-loop_fc44f82d.wav";

type Tone = { frequency: number; duration: number; type: OscillatorType; gain: number; slide?: number };

const CUES: Record<AudioCue, Tone[]> = {
  jump: [{ frequency: 420, duration: 0.07, type: "square", gain: 0.055, slide: 760 }, { frequency: 760, duration: 0.08, type: "triangle", gain: 0.04, slide: 980 }],
  collect: [{ frequency: 880, duration: 0.055, type: "square", gain: 0.05, slide: 1180 }, { frequency: 1180, duration: 0.08, type: "square", gain: 0.045, slide: 1480 }],
  stomp: [{ frequency: 180, duration: 0.09, type: "square", gain: 0.045, slide: 90 }],
  checkpoint: [{ frequency: 520, duration: 0.08, type: "triangle", gain: 0.04, slide: 720 }, { frequency: 720, duration: 0.12, type: "triangle", gain: 0.04, slide: 1040 }],
  hurt: [{ frequency: 180, duration: 0.11, type: "sawtooth", gain: 0.035, slide: 90 }],
  finish: [{ frequency: 520, duration: 0.08, type: "square", gain: 0.04, slide: 780 }, { frequency: 780, duration: 0.08, type: "square", gain: 0.04, slide: 1040 }, { frequency: 1040, duration: 0.16, type: "triangle", gain: 0.045, slide: 1320 }],
};

export class ByteboundAudio {
  private context: AudioContext | null = null;
  private music: HTMLAudioElement | null = null;
  private muted = false;
  private volume = 0.28;
  // Whether audio has ever been unlocked by a user gesture; rebuilt sessions
  // only auto-play music when the player had already opted in.
  private unlocked = false;
  private suspended = false;
  private disposed = false;

  constructor() {
    this.buildMusic();
  }

  private buildMusic() {
    if (this.disposed || typeof window === "undefined") return;
    this.music = new Audio(MUSIC_URL);
    this.music.loop = true;
    this.music.preload = "auto";
    this.music.volume = this.volume;
    this.music.muted = this.muted;
  }

  private teardownContext() {
    const context = this.context;
    if (!context) return;
    this.context = null;
    // close() rejects with InvalidStateError if the context is already closing
    // or closed (e.g. a prior session reset); that rejection must never surface.
    if (context.state !== "closed") void context.close().catch(() => undefined);
  }

  private teardownMusic() {
    if (this.music) {
      this.music.pause();
      this.music.removeAttribute("src");
      this.music.load();
      this.music = null;
    }
  }

  isMuted() { return this.muted; }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.music) {
      this.music.muted = muted;
      if (muted) this.music.pause();
      else if (this.context && this.unlocked && !this.suspended) void this.music.play().catch(() => undefined);
    }
    if (this.context && this.context.state !== "closed") {
      if (muted) void this.context.suspend().catch(() => undefined);
      else if (!this.suspended) void this.context.resume().catch(() => undefined);
    }
  }

  unlock() {
    if (typeof window === "undefined" || this.disposed) return;
    this.unlocked = true;
    if (!this.context || this.context.state === "closed") this.context = new window.AudioContext();
    if (!this.muted && !this.suspended) void this.context.resume().catch(() => undefined);
    if (!this.muted && !this.suspended && this.music) void this.music.play().catch(() => undefined);
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // Rebuild the whole audio session (context + music element) from the current
  // sound settings so a restart or level switch never inherits stale playback.
  resetSession() {
    if (this.disposed) return;
    this.teardownMusic();
    this.teardownContext();
    this.buildMusic();
    if (this.unlocked && !this.muted && !this.suspended && typeof window !== "undefined") {
      this.context = new window.AudioContext();
      void this.context.resume().catch(() => undefined);
      if (this.music) void this.music.play().catch(() => undefined);
    }
  }

  // Page-level suspension: silence everything while hidden without touching the
  // mute preference; resume restores exactly what was audible before.
  suspend() {
    this.suspended = true;
    if (this.music) this.music.pause();
    if (this.context && this.context.state === "running") void this.context.suspend().catch(() => undefined);
  }

  resume() {
    this.suspended = false;
    if (this.disposed || this.muted) return;
    if (this.context && this.context.state !== "closed") void this.context.resume().catch(() => undefined);
    if (this.unlocked && this.music) void this.music.play().catch(() => undefined);
  }

  playCue(cue: AudioCue) {
    if (this.muted || this.suspended || typeof window === "undefined" || this.disposed) return;
    if (!this.context || this.context.state === "closed") this.context = new window.AudioContext();
    const context = this.context;
    void context.resume().catch(() => undefined);
    const start = context.currentTime;
    let offset = 0;
    for (const tone of CUES[cue]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(tone.frequency, start + offset);
      oscillator.frequency.linearRampToValueAtTime(tone.slide ?? tone.frequency, start + offset + tone.duration);
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(tone.gain, start + offset + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + tone.duration);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(start + offset); oscillator.stop(start + offset + tone.duration + 0.02);
      offset += tone.duration * 0.72;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.teardownMusic();
    this.teardownContext();
  }
}
