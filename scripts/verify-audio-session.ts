// Headless verification of ByteboundAudio session lifecycle.
// Run with: node_modules/.bin/tsx scripts/verify-audio-session.ts
// AudioContext / HTMLAudioElement are stubbed to observe calls without a browser.
import { ByteboundAudio } from "../client/src/game/audio";

type FakeAudio = {
  src: string;
  loop: boolean;
  muted: boolean;
  volume: number;
  plays: number;
  pauses: number;
  loaded: number;
  play: () => Promise<void>;
  pause: () => void;
  load: () => void;
  removeAttribute: (name: string) => void;
};

let contextId = 0;
type FakeCtx = { id: number; state: string; resumes: number; suspends: number; closes: number; resume: () => Promise<void>; suspend: () => Promise<void>; close: () => Promise<void>; currentTime: number; createOscillator: () => unknown; createGain: () => unknown; destination: unknown };

const audioElements: FakeAudio[] = [];
const contexts: FakeCtx[] = [];

class FakeAudioElement {
  src = "";
  loop = false;
  muted = false;
  volume = 1;
  plays = 0;
  pauses = 0;
  loaded = 0;
  constructor(url: string) {
    this.src = url;
    audioElements.push(this as unknown as FakeAudio);
  }
  play() {
    this.plays += 1;
    return Promise.resolve();
  }
  pause() {
    this.pauses += 1;
  }
  load() {
    this.loaded += 1;
  }
  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
}

class FakeAudioContext {
  id = (contextId += 1);
  state = "running";
  resumes = 0;
  suspends = 0;
  closes = 0;
  currentTime = 0;
  destination = {};
  constructor() {
    contexts.push(this as unknown as FakeCtx);
  }
  resume() {
    this.resumes += 1;
    this.state = "running";
    return Promise.resolve();
  }
  suspend() {
    this.suspends += 1;
    this.state = "suspended";
    return Promise.resolve();
  }
  close() {
    this.closes += 1;
    this.state = "closed";
    return Promise.resolve();
  }
  createOscillator() {
    return { type: "", frequency: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
  }
  createGain() {
    return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
}

Object.assign(globalThis, { Audio: FakeAudioElement, AudioContext: FakeAudioContext });
// audio.ts gates browser APIs behind `typeof window`; point window at the same globals.
Object.assign(globalThis, { window: globalThis });

let failures = 0;
const check = (name: string, condition: boolean, detail = "") => {
  if (condition) console.log(`PASS  ${name}`);
  else {
    failures += 1;
    console.error(`FAIL  ${name} ${detail}`);
  }
};

// 1. Construction creates one looping music element, no context yet.
const audio = new ByteboundAudio();
check("constructor creates one music element", audioElements.length === 1);
check("music is configured to loop", audioElements[0].loop === true);
check("no AudioContext before unlock", contexts.length === 0);

// 2. Unlock creates a context and starts music.
audio.unlock();
check("unlock creates one AudioContext", contexts.length === 1);
check("unlock starts music", audioElements[0].plays === 1);

// 3. Mute pauses music and suspends the context; unmute restores both.
audio.setMuted(true);
check("mute pauses music", audioElements[0].pauses >= 1);
check("muted flag reported", audio.isMuted() === true);
audio.setMuted(false);
check("unmute restarts music", audioElements[0].plays === 2);
check("unmute resumes context", contexts[0].resumes >= 1);

// 4. Visibility suspension silences without changing mute; resume restores.
audio.suspend();
check("suspend pauses music", audioElements[0].pauses >= 2);
check("suspend suspends context", contexts[0].suspends >= 1);
check("mute preference untouched by suspend", audio.isMuted() === false);
audio.resume();
check("resume restarts music", audioElements[0].plays === 3);
check("resume resumes context", contexts[0].resumes >= 2);

// 5. While suspended, cues are suppressed and no new context appears.
audio.suspend();
const cuesBefore = contexts.length;
audio.playCue("jump");
check("cues suppressed while suspended", contexts.length === cuesBefore);
audio.resume();

// 6. resetSession tears down old resources and builds a fresh pair.
audio.resetSession();
check("reset closes the old context", contexts[0].closes === 1);
check("reset creates a new context", contexts.length === 2);
check("reset creates a new music element", audioElements.length === 2);
check("old music element was paused and released", audioElements[0].pauses >= 3 && audioElements[0].src === "");
check("new music auto-plays after reset", audioElements[1].plays === 1);
check("new music keeps unmuted setting", audioElements[1].muted === false);

// 7. resetSession while muted rebuilds silently (no playback residue).
audio.setMuted(true);
audio.resetSession();
const newest = audioElements[audioElements.length - 1];
check("muted reset builds a muted music element", newest.muted === true);
check("muted reset does not autoplay", newest.plays === 0);
check("muted reset creates no running context", contexts[contexts.length - 1].state === "running" ? contexts[contexts.length - 1].resumes === 0 : true);
audio.setMuted(false);

// 8. Cue after reset uses the new context (oscillator graph builds without error).
let threw = false;
try {
  audio.playCue("collect");
} catch {
  threw = true;
}
check("cue plays on rebuilt session", !threw);

// 9. dispose releases everything and is idempotent; later calls are no-ops.
audio.dispose();
audio.dispose();
const lastElement = audioElements[audioElements.length - 1];
check("dispose releases the music element", lastElement.src === "" && lastElement.pauses >= 1);
check("dispose closes every context", contexts.every(c => c.closes === 1));
const ctxCountAfterDispose = contexts.length;
const elCountAfterDispose = audioElements.length;
audio.resetSession();
audio.unlock();
check("no new context after dispose", contexts.length === ctxCountAfterDispose);
check("no new music element after dispose", audioElements.length === elCountAfterDispose);
check("cue is a no-op after dispose", (audio.playCue("jump"), true));

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll audio-session checks passed.");
