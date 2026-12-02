/**
 * Acceptance samples — client session chain (runs in Node, no browser).
 *
 * Run locally with:  npm test
 *
 * The DOM-heavy ui.ts wiring is covered by typecheck + the production build;
 * these tests exercise the two extracted mechanisms the switch chain relies
 * on, with fakes:
 *  - SessionCoordinator: one switch per server session id, monotonic epochs
 *    that make late old-session load results discardable, and serialized
 *    rapid switches;
 *  - Player.resetForSessionSwitch(): stops/aborts the current stream, clears
 *    the queue, and swallows the media error queued by the abort so a switch
 *    interrupted stream ends quietly instead of triggering an error popup.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Player } from '../client/src/player';
import { SessionCoordinator } from '../client/src/session';
import type { SessionSnapshot } from '../client/src/session';
import type { StatusResponse, Track } from '../shared/types';

/** Yield to queued timers/microtasks. */
function tick(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Minimal fake HTMLAudioElement implementing the surface Player uses. */
class FakeAudio {
  readonly listeners = new Map<string, Set<() => void>>();
  src = '';
  currentTime = 0;
  volume = 0.8;
  preload = '';
  ended = false;
  error: { code: number } | null = null;
  paused = true;
  pauseCalls = 0;
  loadCalls = 0;
  removeSrcCalls = 0;
  playCalls = 0;

  addEventListener(event: string, fn: () => void): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
  }
  removeEventListener(): void {
    /* not needed by Player */
  }
  dispatch(event: string): void {
    this.listeners.get(event)?.forEach((fn) => fn());
  }
  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
  }
  removeAttribute(name: string): void {
    if (name === 'src') {
      this.removeSrcCalls += 1;
      this.src = '';
    }
  }
  load(): void {
    this.loadCalls += 1;
  }
  async play(): Promise<void> {
    this.playCalls += 1;
    this.paused = false;
  }
}

const TRACK: Track = {
  id: 't-1',
  title: 'Switch Test',
  artist: 'Test Artist',
  album: null,
  durationMs: 12_000,
  bitrateKbps: null,
};

function installMediaErrorShim(): void {
  // Player.describeMediaError reads the MediaError code constants; Node has no
  // global MediaError, so provide the standard numeric values.
  (globalThis as unknown as { MediaError: unknown }).MediaError = {
    MEDIA_ERR_ABORTED: 1,
    MEDIA_ERR_NETWORK: 2,
    MEDIA_ERR_DECODE: 3,
    MEDIA_ERR_SRC_NOT_SUPPORTED: 4,
  };
}

test('client — resetForSessionSwitch stops the stream, clears the queue and silences the abort error', async () => {
  installMediaErrorShim();
  const audio = new FakeAudio();
  const player = new Player(audio as unknown as HTMLAudioElement);
  const errors: string[] = [];
  player.on('error', (message) => errors.push(message));

  // A track is loaded and the element reached "playing".
  player.tracks = [TRACK];
  player.currentIndex = 0;
  audio.error = { code: 2 };
  audio.dispatch('playing');
  assert.equal(player.state, 'playing');

  // The session switch tears everything down.
  player.resetForSessionSwitch();
  assert.equal(player.state, 'stopped');
  assert.equal(player.tracks.length, 0);
  assert.equal(player.currentIndex, -1);
  assert.ok(audio.pauseCalls >= 1, 'audio.pause() was called');
  assert.equal(audio.removeSrcCalls, 1, 'src attribute removed');
  assert.equal(audio.loadCalls, 1, 'audio.load() aborted the in-flight stream');

  // The abort queues its error event AFTER the synchronous teardown — it
  // must be swallowed (no error popup).
  audio.dispatch('error');
  assert.deepEqual(errors, []);

  // Let the reset guard release.
  await tick(10);

  // A genuine media error with a loaded track still reaches the UI.
  player.tracks = [TRACK];
  player.currentIndex = 0;
  audio.error = { code: 2 };
  audio.dispatch('error');
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /network error while streaming/);
  player.stop();
});

test('client — coordinator switches once per session id and epochs discard late old loads', async () => {
  const applied: string[] = [];
  let status: StatusResponse = { sessionId: 'demo-g1-x', mode: 'demo', account: null };
  const coordinator = new SessionCoordinator({
    getStatus: async () => status,
    onSwitch: async (snap) => {
      applied.push(`switch:${snap.sessionId}`);
    },
    pollMs: 0, // manual checks only
  });

  await coordinator.start(); // initial status → first switch chain
  assert.deepEqual(applied, ['switch:demo-g1-x']);
  assert.equal(coordinator.epoch, 1);
  assert.equal(coordinator.headerValue(), 'demo-g1-x');

  // Unchanged status: no duplicate switch.
  await coordinator.check();
  assert.deepEqual(applied, ['switch:demo-g1-x']);

  // A loader captures the epoch, then the user connects a Yandex account and
  // the token response adopts a new session BEFORE the old load resolves.
  const staleEpoch = coordinator.captureEpoch();
  let resolveOldLoad!: (value: string) => void;
  const oldLoad = new Promise<string>((resolve) => {
    resolveOldLoad = resolve;
  });
  void oldLoad.then((data) => {
    if (coordinator.isCurrent(staleEpoch)) applied.push(`apply:${data}`);
  });

  const adopted = await coordinator.adopt({
    sessionId: 'yandex-g2-y',
    mode: 'yandex',
    account: { login: 'alice' },
  } satisfies SessionSnapshot);
  assert.equal(adopted, true);
  assert.deepEqual(applied, ['switch:demo-g1-x', 'switch:yandex-g2-y']);
  assert.equal(coordinator.isCurrent(staleEpoch), false, 'old epoch is stale');

  // The old request's late result lands now — the UI pattern must not apply it.
  resolveOldLoad('OLD-SESSION-QUEUE');
  await tick(10);
  assert.ok(!applied.includes('apply:OLD-SESSION-QUEUE'), 'late old queue was discarded');

  // A load captured after the switch applies normally.
  const freshEpoch = coordinator.captureEpoch();
  let appliedFresh: string | null = null;
  await Promise.resolve('NEW-SESSION-QUEUE').then((data) => {
    if (coordinator.isCurrent(freshEpoch)) appliedFresh = data;
  });
  assert.equal(appliedFresh, 'NEW-SESSION-QUEUE');

  // Server-side token expiry → status poll discovers a fresh demo generation.
  status = { sessionId: 'demo-g3-z', mode: 'demo', account: null };
  await coordinator.check();
  assert.deepEqual(applied, [
    'switch:demo-g1-x',
    'switch:yandex-g2-y',
    'switch:demo-g3-z',
  ]);
  assert.equal(coordinator.headerValue(), 'demo-g3-z');
  coordinator.stop();
});

test('client — a status poll in flight when a token adopt lands cannot revert to the old session', async () => {
  const switches: string[] = [];
  let resolveFirstStatus!: (s: StatusResponse) => void;
  const firstStatusGate = new Promise<StatusResponse>((resolve) => {
    resolveFirstStatus = resolve;
  });
  let statusCalls = 0;
  const oldStatus: StatusResponse = { sessionId: 'demo-g1-old', mode: 'demo', account: null };
  const newStatus: StatusResponse = { sessionId: 'yandex-g2-new', mode: 'yandex', account: { login: 'alice' } };
  const coordinator = new SessionCoordinator({
    pollMs: 0,
    getStatus: async () => {
      statusCalls += 1;
      return statusCalls === 1 ? firstStatusGate : newStatus;
    },
    onSwitch: async (snap) => {
      switches.push(snap.sessionId);
    },
  });

  // A status poll is in flight (its response is held)...
  const checkPromise = coordinator.check();
  await tick(5);
  // ...the user connects and the token response adopts the NEW session first.
  await coordinator.adopt({ sessionId: 'yandex-g2-new', mode: 'yandex', account: { login: 'alice' } });
  // ...the old status response (pre-switch id) lands late.
  resolveFirstStatus(oldStatus);
  await checkPromise;
  await tick(10);

  assert.deepEqual(switches, ['yandex-g2-new'], 'late old status must not switch the UI back');

  // A later fresh poll reports the same new session → no duplicate switch.
  await coordinator.check();
  assert.deepEqual(switches, ['yandex-g2-new']);
  assert.equal(statusCalls, 2);
  coordinator.stop();
});

test('client — rapid consecutive switches run their chains in order without overlap', async () => {
  const order: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const coordinator = new SessionCoordinator({
    pollMs: 0,
    getStatus: async () => {
      throw new Error('not used in this test');
    },
    onSwitch: async (snap) => {
      order.push(`start:${snap.sessionId}`);
      if (snap.sessionId === 'A') await firstGate;
      order.push(`end:${snap.sessionId}`);
    },
  });

  const pA = coordinator.adopt({ sessionId: 'A', mode: 'yandex', account: { login: 'a' } });
  await tick(5); // let chain A enter its gated handler
  const pB = coordinator.adopt({ sessionId: 'B', mode: 'yandex', account: { login: 'b' } });
  await tick(5);
  assert.deepEqual(order, ['start:A'], 'chain B waits for chain A to finish');
  assert.equal(coordinator.epoch, 2, 'epoch already reflects the newest generation');

  releaseFirst();
  await Promise.all([pA, pB]);
  assert.deepEqual(order, ['start:A', 'end:A', 'start:B', 'end:B']);
  coordinator.stop();
});
