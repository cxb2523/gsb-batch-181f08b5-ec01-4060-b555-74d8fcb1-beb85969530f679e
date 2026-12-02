import { useSongStore } from "@/stores/song";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

class MockSourceNode {
  buffer: unknown = null;
  started: number | null = null;
  stopped = false;
  disconnected = false;
  onended: (() => void) | null = null;

  connect(): void {}

  start(time: number): void {
    this.started = time;
  }

  stop(): void {
    this.stopped = true;
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

class MockGainNode {
  gain = { value: 1 };
  connected = false;

  connect(): void {
    this.connected = true;
  }

  disconnect(): void {
    this.connected = false;
  }
}

class MockAudioContext {
  static instances: Array<MockAudioContext> = [];

  currentTime = 0.1;
  destination = {};
  sources: Array<MockSourceNode> = [];
  gainNodes: Array<MockGainNode> = [];

  constructor() {
    MockAudioContext.instances.push(this);
  }

  resume(): Promise<void> {
    return Promise.resolve();
  }

  decodeAudioData(): Promise<unknown> {
    return Promise.resolve({});
  }

  createGain(): MockGainNode {
    const node = new MockGainNode();
    this.gainNodes.push(node);
    return node;
  }

  createBufferSource(): MockSourceNode {
    const node = new MockSourceNode();
    this.sources.push(node);
    return node;
  }
}

/**
 * Builds a controllable fetch: each sample request hangs until the returned
 * resolver is invoked, so tests can decide when loading finishes.
 */
function stubSampleFetch(): {
  pending: Array<() => void>;
  restore: () => void;
} {
  const pending: Array<() => void> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () =>
    new Promise<Response>((resolve) => {
      pending.push(() =>
        resolve({
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        } as Response)
      );
    });
  return {
    pending,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  MockAudioContext.instances = [];
  globalThis.AudioContext = MockAudioContext as unknown as typeof AudioContext;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("sample loading and playback start timing", () => {
  test("Pressing play before samples are ready does not start the scheduler", () => {
    const fetchStub = stubSampleFetch();
    const store = useSongStore();

    void store.loadSamples();
    expect(store.samplesReady).toBe(false);

    store.togglePlaying();
    expect(store.playRequested).toBe(true);
    expect(store.player.loop).toBe(false);

    // No audio graph was created or routed while samples were missing.
    const context = MockAudioContext.instances[0];
    expect(context.gainNodes).toHaveLength(0);

    fetchStub.restore();
  });

  test("Playback requested during loading starts automatically once ready", async () => {
    const fetchStub = stubSampleFetch();
    const store = useSongStore();

    const loading = store.loadSamples();
    store.togglePlaying();
    expect(store.player.loop).toBe(false);

    fetchStub.pending.forEach((resolve) => resolve());
    // Awaiting the load chain flushes the auto-start without advancing the
    // fake scheduler timers (the loop re-arms itself indefinitely).
    await loading;

    const context = MockAudioContext.instances[0];
    expect(store.samplesReady).toBe(true);
    expect(store.playRequested).toBe(false);
    expect(store.player.loop).toBe(true);
    expect(context.gainNodes[0].connected).toBe(true);

    fetchStub.restore();
  });

  test("Toggling again while loading cancels the pending play request", () => {
    const fetchStub = stubSampleFetch();
    const store = useSongStore();

    void store.loadSamples();
    store.togglePlaying();
    expect(store.isPlaying).toBe(true);
    store.togglePlaying();
    expect(store.playRequested).toBe(false);
    expect(store.player.loop).toBe(false);

    fetchStub.restore();
  });
});

describe("start/stop lifecycle", () => {
  async function loadReadyStore() {
    const fetchStub = stubSampleFetch();
    const store = useSongStore();
    const loading = store.loadSamples();
    fetchStub.pending.forEach((resolve) => resolve());
    await loading;
    fetchStub.restore();
    const context = MockAudioContext.instances[0];
    return { store, context };
  }

  test("Rapid play/pause toggles never create parallel schedulers", async () => {
    const { store } = await loadReadyStore();

    for (let i = 0; i < 6; i++) {
      store.togglePlaying();
      store.togglePlaying();
    }
    expect(vi.getTimerCount()).toBe(0);
    expect(store.player.loop).toBe(false);

    store.togglePlaying();
    expect(vi.getTimerCount()).toBe(1);
    expect(store.player.loop).toBe(true);
  });

  test("Pause cancels every scheduled source so no sound survives", async () => {
    const { store, context } = await loadReadyStore();
    // Arm a note on every track so scheduling actually creates sources.
    store.tracks.forEach((track) => {
      track.notes[0].active = true;
    });

    store.togglePlaying();
    context.currentTime += 1;
    vi.advanceTimersByTime(100);
    const scheduled = context.sources.filter(
      (source) => source.started !== null && !source.stopped
    );
    expect(scheduled.length).toBeGreaterThan(0);

    store.togglePlaying();

    expect(store.player.loop).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // Every scheduled source was stopped and disconnected...
    expect(scheduled.every((source) => source.stopped)).toBe(true);
    expect(scheduled.every((source) => source.disconnected)).toBe(true);
    // ...and the output graph was torn down.
    expect(context.gainNodes[0].connected).toBe(false);
  });

  test("Restart rebuilds the audio graph and begins at the first beat", async () => {
    const { store, context } = await loadReadyStore();
    store.tracks[0].notes[0].active = true;
    store.tracks[0].notes[5].active = true;

    store.togglePlaying();
    context.currentTime += 1;
    vi.advanceTimersByTime(100);
    store.togglePlaying();
    expect(context.gainNodes[0].connected).toBe(false);
    expect(store.player.index).toBe(-1);

    const sourcesBeforeRestart = context.sources.length;
    store.togglePlaying();
    expect(context.gainNodes[0].connected).toBe(true);
    context.currentTime += 1;
    vi.advanceTimersByTime(100);

    const newSources = context.sources.slice(sourcesBeforeRestart);
    // The restarted run schedules fresh sources starting from beat zero.
    expect(newSources.length).toBeGreaterThan(0);
    expect(newSources.every((source) => source.started !== null)).toBe(true);
    expect(store.player.index).toBeGreaterThanOrEqual(0);
  });

  test("Volume and mute state are preserved across stop and restart", async () => {
    const { store, context } = await loadReadyStore();

    store.setVolume(42);
    expect(context.gainNodes[0].gain.value).toBeCloseTo(0.42);

    store.togglePlaying();
    store.togglePlaying();
    expect(context.gainNodes[0].gain.value).toBeCloseTo(0.42);

    store.togglePlaying();
    expect(context.gainNodes[0].gain.value).toBeCloseTo(0.42);

    // Muting then cycling playback keeps the muted (zero) gain.
    store.setVolume(0);
    store.togglePlaying();
    store.togglePlaying();
    expect(context.gainNodes[0].gain.value).toBe(0);
  });
});
