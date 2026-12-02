/**
 * Acceptance samples — server/session chain.
 *
 * Run locally with:  npm test
 * (or: node --import tsx --test tests/acceptance.server.test.ts)
 *
 * These tests boot the REAL Express route table (server/src/app.ts) on an
 * ephemeral port with a deterministic fake Yandex upstream, so they need no
 * network and no credentials. They cover the three required paths:
 *
 *  1. normal switch          demo → Yandex account A → account B; status
 *                             session ids change and every request/feedback
 *                             is forwarded with the CURRENT account's token.
 *  2. late old requests       an old-session /api/wave response is resolved
 *                             AFTER the switch (its own HTTP response still
 *                             completes, but client epoch guards discard it —
 *                             see acceptance.client.test.ts), stale wave
 *                             feedback / like writes are gated server-side,
 *                             and the old generation's in-flight stream is
 *                             destroyed on switch and ends cleanly.
 *  3. no-token → demo fallback a never-authenticated server serves the demo
 *                             catalog with zero side effects; then a token
 *                             that the fake upstream rejects with 401 forces
 *                             the server back to a fresh demo generation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WaveResponse } from '../shared/types';
import {
  apiCall,
  postJson,
  startSlowAudioUpstream,
  startTestApp,
  tick,
  withTimeout,
} from './helpers/http';
import { createFakeYandex } from './helpers/fake-yandex';

test('path 1 — normal switch: demo → yandex alice → yandex bob completes the chain', async () => {
  const fake = createFakeYandex();
  const app = await startTestApp(fake.api);
  try {
    // Initial state: demo generation with a server-issued session id.
    const status0 = await apiCall<{ sessionId: string; mode: string; account: unknown }>(app.base, '/api/status');
    assert.equal(status0.status, 200);
    assert.equal(status0.body.mode, 'demo');
    assert.equal(status0.body.account, null);
    assert.match(status0.body.sessionId, /^demo-g1-/);
    const demoSessionId = status0.body.sessionId;

    // Demo catalog is served with no token.
    const demoSearch = await apiCall<{ tracks: Array<{ id: string }> }>(app.base, '/api/search?q=');
    assert.equal(demoSearch.body.tracks.length, 6);
    assert.ok(demoSearch.body.tracks.some((t) => t.id === 'demo-1'));

    // Connect account alice — /api/token validates and mints a yandex generation.
    const tokenA = await postJson<{ ok: true; account: { login: string }; sessionId: string }>(
      app.base,
      '/api/token',
      { token: 'alice-token' },
    );
    assert.equal(tokenA.status, 200);
    assert.equal(tokenA.body.account.login, 'alice');
    assert.match(tokenA.body.sessionId, /^yandex-g2-/);
    const aliceId = tokenA.body.sessionId;
    assert.notEqual(aliceId, demoSessionId);

    const statusA = await apiCall(app.base, '/api/status');
    assert.equal(statusA.body.sessionId, aliceId);
    assert.equal(statusA.body.mode, 'yandex');
    assert.deepEqual(statusA.body.account, { login: 'alice' });

    // Yandex data now flows with alice's token.
    const searchA = await apiCall<{ tracks: Array<{ id: string }> }>(app.base, '/api/search?q=love');
    assert.equal(searchA.status, 200);
    assert.ok(searchA.body.tracks.some((t) => t.id.startsWith('y(love)')));
    assert.deepEqual(fake.searchTokens, ['alice-token']);

    const likedA = await apiCall<{ ids: string[] }>(app.base, '/api/liked-ids');
    assert.deepEqual(likedA.body.ids, ['y-like-1', 'y-like-2']);

    // Wave feedback carries the CURRENT app session id + rotor batch.
    const fbA = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: aliceId,
      sessionId: 'batch-alice-1',
      trackId: 'y(love)-hit-1',
      event: 'trackStarted',
    });
    assert.equal(fbA.status, 204);
    assert.equal(fake.feedbackCalls.length, 1);
    assert.equal(fake.feedbackCalls[0]?.token, 'alice-token');
    assert.equal(fake.feedbackCalls[0]?.batchId, 'batch-alice-1');

    // Switch to a second account via a new token — a full new generation.
    const tokenB = await postJson<{ sessionId: string; account: { login: string } }>(
      app.base,
      '/api/token',
      { token: 'bob-token' },
    );
    assert.equal(tokenB.status, 200);
    assert.equal(tokenB.body.account.login, 'bob');
    assert.match(tokenB.body.sessionId, /^yandex-g3-/);
    const bobId = tokenB.body.sessionId;
    assert.notEqual(bobId, aliceId);

    const statusB = await apiCall(app.base, '/api/status');
    assert.equal(statusB.body.sessionId, bobId);
    assert.deepEqual(statusB.body.account, { login: 'bob' });

    const searchB = await apiCall(app.base, '/api/search?q=rock');
    assert.equal(searchB.status, 200);
    assert.deepEqual(fake.searchTokens, ['alice-token', 'bob-token']);

    const fbB = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: bobId,
      sessionId: 'batch-bob-9',
      trackId: 'y(rock)-hit-2',
      event: 'skip',
      totalPlayedSeconds: 42,
    });
    assert.equal(fbB.status, 204);
    assert.equal(fake.feedbackCalls.length, 2);
    assert.equal(fake.feedbackCalls[1]?.token, 'bob-token');
    assert.equal(fake.feedbackCalls[1]?.batchId, 'batch-bob-9');
    assert.equal(fake.feedbackCalls[1]?.totalPlayedSeconds, 42);
  } finally {
    await app.close();
  }
});

test('path 2 — late old requests / stale feedback / old stream cannot affect the new session', async () => {
  const fake = createFakeYandex();
  const app = await startTestApp(fake.api);
  const audio = await startSlowAudioUpstream();
  try {
    // Alice session.
    const tokenA = await postJson<{ sessionId: string }>(app.base, '/api/token', { token: 'alice-token' });
    const aliceId = tokenA.body.sessionId;

    // --- A: an old-session /api/wave request whose upstream batch is held
    //     until AFTER the account switch (a genuinely late response).
    let resolveOldWave!: (batch: WaveResponse) => void;
    const oldWaveGate = new Promise<WaveResponse>((resolve) => {
      resolveOldWave = resolve;
    });
    let waveEntered = false;
    let markWaveEntered: () => void = () => {};
    const waveEnteredPromise = new Promise<void>((resolve) => {
      markWaveEntered = resolve;
    });
    fake.setWaveHandler(async () => {
      waveEntered = true;
      markWaveEntered();
      return oldWaveGate;
    });
    const oldWaveCall = apiCall<WaveResponse>(app.base, '/api/wave?after=old-frontier');
    await withTimeout(waveEnteredPromise, 3000, 'old wave request reached the fake upstream');
    assert.equal(waveEntered, true);

    // --- B: an old-session audio stream is actively flowing.
    fake.setStreamUrl(audio.url);
    const streamRes = await fetch(`${app.base}/api/stream/y-stream`);
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.headers.get('content-type')?.includes('audio'));
    const reader = streamRes.body!.getReader();
    const firstChunk = await withTimeout(reader.read(), 5000, 'first audio chunk');
    assert.ok(firstChunk.value && firstChunk.value.length > 0);

    // --- Switch alice → bob while both old requests are in flight.
    const tokenB = await postJson<{ sessionId: string }>(app.base, '/api/token', { token: 'bob-token' });
    const bobId = tokenB.body.sessionId;
    assert.notEqual(bobId, aliceId);
    assert.equal(app.sessions.session.id, bobId);

    // The old generation's stream must be destroyed server-side and the
    // client reader must terminate (normal end), not hang or error-prompt.
    const streamEnds = await withTimeout(
      reader
        .read()
        .then((r) => r.done)
        .catch(() => true),
      5000,
      'old stream reader to terminate after switch',
    );
    assert.equal(streamEnds, true, 'the interrupted old stream ended');
    const upstreamClosed = await audio.waitForClientClose(5000);
    assert.equal(upstreamClosed, true, 'the proxied upstream socket was torn down');
    await reader.cancel().catch(() => undefined);

    // The late old wave batch finally resolves: the HTTP request itself gets
    // its response (it is the old request), but it carries alice-era data and
    // must not change server session state.
    resolveOldWave({
      tracks: [
        {
          id: 'late-alice-track',
          title: 'Late Alice Batch',
          artist: 'Old Session',
          album: null,
          durationMs: 1000,
          bitrateKbps: null,
        },
      ],
      sessionId: 'batch-alice-late',
    });
    const oldWaveRes = await withTimeout(oldWaveCall, 5000, 'late old wave response');
    assert.equal(oldWaveRes.status, 200);
    assert.equal(oldWaveRes.body.tracks[0]?.id, 'late-alice-track');
    // The deferred handler was only for the late old request — restore the
    // default fake wave batch for the new-session request below.
    fake.setWaveHandler(null);

    const statusNow = await apiCall(app.base, '/api/status');
    assert.equal(statusNow.body.sessionId, bobId, 'server state is still the new session');

    // --- C: stale wave feedback stamped with the OLD session id is dropped,
    //     never forwarded to bob's rotor/token.
    const staleFb = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: aliceId,
      sessionId: 'batch-alice-late',
      trackId: 'late-alice-track',
      event: 'trackStarted',
    });
    assert.equal(staleFb.status, 204);
    await tick(10);
    assert.equal(fake.feedbackCalls.length, 0, 'stale feedback never reached the Yandex client');

    // Current-session feedback passes the gate and uses bob's token.
    const freshFb = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: bobId,
      sessionId: 'batch-bob-fresh',
      trackId: 'y(wave)-hit-1',
      event: 'trackStarted',
    });
    assert.equal(freshFb.status, 204);
    assert.equal(fake.feedbackCalls.length, 1);
    assert.equal(fake.feedbackCalls[0]?.token, 'bob-token');
    assert.equal(fake.feedbackCalls[0]?.batchId, 'batch-bob-fresh');

    // --- D: a stale like write carrying the old header is rejected (409) and
    //     does not call the upstream with bob's token.
    const staleLike = await postJson(
      app.base,
      '/api/like',
      { trackId: 'late-alice-track', liked: true },
      aliceId,
    );
    assert.equal(staleLike.status, 409);
    assert.match(String(staleLike.body.error), /previous session/);
    assert.equal(fake.likeCalls.length, 0);

    const freshLike = await postJson(
      app.base,
      '/api/like',
      { trackId: 'y(wave)-hit-1', liked: true },
      bobId,
    );
    assert.equal(freshLike.status, 200);
    assert.equal(fake.likeCalls.length, 1);
    assert.deepEqual(
      { token: fake.likeCalls[0]?.token, uid: fake.likeCalls[0]?.uid, trackId: fake.likeCalls[0]?.trackId, liked: fake.likeCalls[0]?.liked },
      { token: 'bob-token', uid: 2002, trackId: 'y(wave)-hit-1', liked: true },
    );

    // A brand-new wave request on the new session returns bob-era batches.
    const newWave = await apiCall<WaveResponse>(app.base, '/api/wave');
    assert.equal(newWave.status, 200);
    assert.ok(newWave.body.tracks.every((t) => t.id.startsWith('wave-')));
  } finally {
    await app.close();
    await audio.close();
  }
});

test('path 3 — no token starts in demo; expired token forces fallback to a fresh demo generation', async () => {
  const fake = createFakeYandex();
  const app = await startTestApp(fake.api);
  try {
    // (a) Completely token-less server: demo mode, demo catalog, no side effects.
    const status0 = await apiCall<{ sessionId: string; mode: string }>(app.base, '/api/status');
    assert.equal(status0.body.mode, 'demo');
    assert.match(status0.body.sessionId, /^demo-g1-/);

    const demoSearch = await apiCall<{ tracks: Array<{ id: string }> }>(app.base, '/api/search?q=');
    assert.equal(demoSearch.body.tracks.length, 6);

    const demoFb = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: status0.body.sessionId,
      sessionId: 'demo-wave',
      trackId: 'demo-1',
      event: 'trackStarted',
    });
    assert.equal(demoFb.status, 204);
    const demoLike = await postJson<{ liked: boolean }>(app.base, '/api/like', {
      trackId: 'demo-1',
      liked: true,
    });
    assert.equal(demoLike.status, 200);
    assert.equal(demoLike.body.liked, true);
    assert.equal(fake.feedbackCalls.length, 0, 'demo wave feedback has no side effects');
    assert.equal(fake.likeCalls.length, 0, 'demo likes have no account side effects');

    // (b) Connect alice, then the stored token expires / is rejected upstream.
    const tokenA = await postJson<{ sessionId: string }>(app.base, '/api/token', { token: 'alice-token' });
    const aliceId = tokenA.body.sessionId;
    assert.match(aliceId, /^yandex-g2-/);
    assert.equal(app.sessions.session.mode, 'yandex');

    fake.setAuthRejected(true);
    const rejectedSearch = await apiCall<{ error: string }>(app.base, '/api/search?q=x');
    assert.equal(rejectedSearch.status, 401);
    assert.match(rejectedSearch.body.error, /rejected the stored token/);

    // The server's centralized auth handling fell back to demo with a NEW id.
    const statusFallback = await apiCall<{ sessionId: string; mode: string; account: unknown }>(
      app.base,
      '/api/status',
    );
    assert.equal(statusFallback.status, 200);
    assert.equal(statusFallback.body.mode, 'demo');
    assert.equal(statusFallback.body.account, null);
    assert.match(statusFallback.body.sessionId, /^demo-g3-/);
    const demoAgainId = statusFallback.body.sessionId;
    assert.notEqual(demoAgainId, aliceId);
    assert.equal(app.sessions.session.mode, 'demo');
    assert.equal(app.sessions.session.generation, 3);

    // New requests are served from the demo catalog again.
    const demoAfter = await apiCall<{ tracks: Array<{ id: string }> }>(app.base, '/api/search?q=');
    assert.equal(demoAfter.body.tracks.length, 6);
    assert.ok(demoAfter.body.tracks.some((t) => t.id === 'demo-6'));

    // Feedback stamped with the dead yandex session is dropped; feedback
    // stamped with the new demo session is a no-op too — either way nothing
    // reaches a Yandex rotor/account.
    const staleFb = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: aliceId,
      sessionId: 'batch-alice-dead',
      trackId: 'y-hit-1',
      event: 'trackFinished',
    });
    assert.equal(staleFb.status, 204);
    const newDemoFb = await postJson(app.base, '/api/wave/feedback', {
      appSessionId: demoAgainId,
      sessionId: 'demo-wave',
      trackId: 'demo-2',
      event: 'skip',
    });
    assert.equal(newDemoFb.status, 204);
    await tick(10);
    assert.equal(fake.feedbackCalls.length, 0);
    assert.equal(fake.likeCalls.length, 0);

    // The expired token is still the one recorded for the failed upstream
    // call (the old generation used its captured token) — and no further
    // yandex calls succeed because the session is gone.
    assert.deepEqual(fake.searchTokens, ['alice-token']);
  } finally {
    await app.close();
  }
});
