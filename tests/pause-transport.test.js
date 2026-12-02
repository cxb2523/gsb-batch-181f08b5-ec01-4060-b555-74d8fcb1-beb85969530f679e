// Tests for src/app/transport.js — the pause/resume state machine.
// Covers the three required verification paths at the concurrency level:
//   1. normal pause/resume lifecycle
//   2. rapid clicking with late getUserMedia results (last intent wins)
//   3. microphone permission denial followed by a successful retry
// Run: node --test tests/pause-transport.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTransport, TRANSPORT_STATE } from '../src/app/transport.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Adapter with immediate, recorded sessions.
function immediateAdapters({ acquireError = null } = {}) {
  const log = { acquire: 0, activate: 0, release: 0, released: [], activated: [] };
  let acquireCalls = 0;
  return {
    log,
    adapters: {
      async acquire() {
        acquireCalls++;
        log.acquire = acquireCalls;
        if (acquireError && acquireCalls === 1) throw acquireError;
        return { id: `session-${acquireCalls}` };
      },
      async activate(session) {
        log.activate++;
        log.activated.push(session.id);
        session.activated = true;
      },
      async release(session) {
        log.release++;
        log.released.push(session.id);
        session.closed = true;
      },
    },
  };
}

test('normal start → pause → resume rebuilds the session and keeps state consistent', async () => {
  const { adapters, log } = immediateAdapters();
  const events = [];
  const transport = createTransport(adapters, { onUpdate: (s) => events.push({ ...s }) });

  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.IDLE);

  await transport.start();
  let snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.RUNNING);
  assert.equal(snap.hasSession, true);
  assert.equal(log.acquire, 1);
  assert.equal(log.activate, 1);
  assert.deepEqual(log.activated, ['session-1']);

  await transport.pause();
  snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.PAUSED);
  assert.equal(snap.hasSession, false);
  assert.equal(log.release, 1);
  assert.deepEqual(log.released, ['session-1']);
  // Pause is committed before teardown settles: an update event already
  // reported paused while the drain was busy.
  assert.ok(events.some((e) => e.state === TRANSPORT_STATE.PAUSED));

  await transport.resume();
  snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.RUNNING);
  assert.equal(log.acquire, 2);
  assert.equal(log.activate, 2);
  assert.deepEqual(log.activated, ['session-1', 'session-2']);
  // The old session stays released; the new one is live.
  assert.deepEqual(log.released, ['session-1']);

  // The toggle button flips the latest intent.
  await transport.toggle();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.PAUSED);
  await transport.toggle();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.RUNNING);
});

test('race: burst ending on pause — late acquisition is released, never activated', async () => {
  const log = { acquire: 0, activate: 0, release: 0, released: [], activated: [] };
  const firstSession = { id: 'live-1' };
  const lateGum = deferred();
  let call = 0;

  const transport = createTransport({
    async acquire() {
      call++;
      log.acquire = call;
      if (call === 1) return firstSession;          // initial start
      if (call === 2) return lateGum.promise;        // resume after pause — delayed
      throw new Error('unexpected acquire call ' + call);
    },
    async activate(session) {
      log.activate++;
      log.activated.push(session.id);
    },
    async release(session) {
      log.release++;
      log.released.push(session.id);
      session.closed = true;
    },
  });

  await transport.start();
  await transport.pause();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.PAUSED);
  assert.deepEqual(log.released, ['live-1']);

  // User clicks Resume, then before getUserMedia returns clicks Pause (the
  // last operation). The resume drain is still awaiting the delayed result.
  const drain = transport.resume();
  const pauseIntent = transport.pause();
  assert.equal(transport.getSnapshot().intent, TRANSPORT_STATE.PAUSED);
  assert.equal(transport.getSnapshot().busy, true);

  // The late getUserMedia resolves now — its session must be cleaned up and
  // must not overwrite the paused state or be activated.
  const staleSession = { id: 'late-resume' };
  lateGum.resolve(staleSession);
  await drain;
  await pauseIntent;

  const snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.PAUSED, 'final committed state must match the last click');
  assert.equal(snap.intent, TRANSPORT_STATE.PAUSED);
  assert.equal(snap.busy, false);
  assert.equal(log.activate, 1, 'only the original session was ever activated');
  assert.deepEqual(log.activated, ['live-1']);
  assert.deepEqual(log.released.sort(), ['late-resume', 'live-1']);
  assert.equal(staleSession.closed, true, 'late graph must be torn down (tracks/context released)');
  assert.equal(log.acquire, 2, 'no extra acquisition should be started after the final pause');
});

test('race: burst ending on resume — stale first resume is discarded and the newest intent builds the only live graph', async () => {
  const log = { acquire: 0, activate: 0, release: 0, released: [], activated: [] };
  const lateGum = deferred();
  let call = 0;

  const transport = createTransport({
    async acquire() {
      call++;
      log.acquire = call;
      if (call === 1) return { id: 'start' };
      if (call === 2) return lateGum.promise; // first resume, delayed
      return { id: 'final-resume' };           // newest intent's acquisition
    },
    async activate(session) {
      log.activate++;
      log.activated.push(session.id);
    },
    async release(session) {
      log.release++;
      log.released.push(session.id);
    },
  });

  await transport.start();
  await transport.pause();

  const drain = transport.resume(); // call 2 pending
  transport.pause();               // intermediate click
  transport.resume();              // LAST click: resume
  assert.equal(transport.getSnapshot().intent, TRANSPORT_STATE.RUNNING);

  lateGum.resolve({ id: 'stale-resume' });
  await drain;

  const snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.RUNNING);
  assert.equal(snap.hasSession, true);
  assert.deepEqual(log.activated, ['start', 'final-resume']);
  assert.deepEqual(log.released, ['start', 'stale-resume']);
  assert.equal(log.acquire, 3);
  assert.equal(log.activate, 2);
  // Exactly one session is committed live.
  assert.equal(snap.error, null);
});

test('permission denied on resume leaves state paused and a later resume succeeds (A6)', async () => {
  const log = { acquire: 0, activate: 0, release: 0 };
  let denyNext = false;
  const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });

  const transport = createTransport({
    async acquire() {
      log.acquire++;
      if (denyNext) throw denied;
      return { id: `ok-${log.acquire}` };
    },
    async activate() { log.activate++; },
    async release() { log.release++; },
  }, {
    onError: () => { /* observed via snapshot */ },
  });

  // Initial grant works.
  await transport.start();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.RUNNING);
  await transport.pause();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.PAUSED);
  assert.equal(log.release, 1);

  // First Resume after pause: user denies microphone permission.
  denyNext = true;
  await transport.resume();
  let snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.PAUSED, 'denial must not enter running state');
  assert.equal(snap.intent, TRANSPORT_STATE.PAUSED, 'button intent rolls back to offer Resume');
  assert.ok(snap.error, 'error must be surfaced');
  assert.equal(snap.error.name, 'NotAllowedError');
  assert.equal(log.activate, 1, 'failed acquisition is never activated');
  assert.equal(log.release, 1, 'no session to release on a failed acquire');

  // User grants permission and clicks Resume again — must succeed.
  denyNext = false;
  await transport.resume();
  snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.RUNNING);
  assert.equal(snap.error, null);
  assert.equal(log.acquire, 3); // initial start + denied resume + retry resume
  assert.equal(log.activate, 2);
});

test('initial start denial keeps the machine idle and the start button can retry', async () => {
  let deny = true;
  const transport = createTransport({
    async acquire() {
      if (deny) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
      return { id: 'after-retry' };
    },
    async activate() {},
    async release() {},
  });

  await transport.start();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.IDLE);
  assert.equal(transport.getSnapshot().error.name, 'NotAllowedError');

  deny = false;
  await transport.start();
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.RUNNING);
  assert.equal(transport.getSnapshot().error, null);
});

test('synchronous click burst collapses to the last intent without rebuilding intermediate graphs', async () => {
  const log = { acquire: 0, activate: 0, release: 0 };
  const transport = createTransport({
    async acquire() { log.acquire++; return { id: `s${log.acquire}` }; },
    async activate() { log.activate++; },
    async release() { log.release++; },
  });

  await transport.start(); // s1 is live
  assert.equal(transport.getSnapshot().state, TRANSPORT_STATE.RUNNING);

  // Six toggles fired in the same task: running→paused→running→paused→
  // running→paused→running. The serial worker only ever executes the first
  // pause step; after it settles the loop re-reads the latest intent and
  // performs the final resume. Intermediate intents must not create graphs.
  const promises = [];
  for (let i = 0; i < 6; i++) promises.push(transport.toggle());
  await Promise.all(promises);

  const snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.RUNNING, 'even number of flips ends on running');
  assert.equal(snap.intent, TRANSPORT_STATE.RUNNING);
  assert.equal(snap.busy, false);
  assert.equal(log.acquire, 2, 'initial start + final resume only');
  assert.equal(log.activate, 2);
  assert.equal(log.release, 1, 'the initial session was torn down once');
});

test('odd synchronous click burst ends paused with exactly one teardown', async () => {
  const log = { acquire: 0, activate: 0, release: 0 };
  const transport = createTransport({
    async acquire() { log.acquire++; return { id: `s${log.acquire}` }; },
    async activate() { log.activate++; },
    async release() { log.release++; },
  });

  await transport.start();
  const promises = [];
  for (let i = 0; i < 5; i++) promises.push(transport.toggle());
  await Promise.all(promises);

  const snap = transport.getSnapshot();
  assert.equal(snap.state, TRANSPORT_STATE.PAUSED);
  assert.equal(snap.intent, TRANSPORT_STATE.PAUSED);
  assert.equal(log.acquire, 1, 'no resume acquisition for collapsed intents');
  assert.equal(log.activate, 1);
  assert.equal(log.release, 1);
});
