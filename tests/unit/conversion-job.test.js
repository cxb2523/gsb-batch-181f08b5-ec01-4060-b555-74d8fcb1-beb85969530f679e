import assert from 'node:assert/strict';
import test from 'node:test';

import { createConversionJobManager } from '../../src/core/conversion-job.js';

function fakeTimers() {
  let nextId = 1;
  const pending = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      pending.delete(id);
    },
    /** Runs every queued timer callback (timeouts, inline fallbacks). */
    flush() {
      const entries = [...pending.values()];
      pending.clear();
      entries.forEach(({ fn }) => fn());
    },
    get size() {
      return pending.size;
    },
  };
}

function fakeWorker({ respond } = {}) {
  const worker = {
    terminated: 0,
    posted: null,
    onmessage: null,
    onerror: null,
    terminate() {
      worker.terminated += 1;
    },
    postMessage(payload, transfer) {
      worker.posted = { payload, transfer };
      if (respond) worker.reply = () => respond(worker);
    },
  };
  return worker;
}

test('conversion job: normal completion resolves once and releases its worker', async () => {
  const timers = fakeTimers();
  const workers = [];
  const manager = createConversionJobManager({
    createWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    },
    timeoutMs: 12000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const task = manager.start({ data: new Uint8ClampedArray(8) });
  assert.equal(task.id, 1);
  assert.equal(manager.busy, true);
  assert.equal(workers[0].terminated, 0, 'worker stays alive while running');

  workers[0].onmessage({ data: { buffer: new ArrayBuffer(4), selected: [] } });
  const result = await task.promise;
  assert.ok(result.buffer instanceof ArrayBuffer);
  assert.equal(workers[0].terminated, 1, 'worker terminated on success');
  assert.equal(manager.busy, false);
  assert.equal(manager.inspect().pendingPixelBytes, 0, 'pixel buffer released');
});

test('conversion job: cancelling terminates the worker and frees the pixel buffer', async () => {
  const timers = fakeTimers();
  const workers = [];
  const manager = createConversionJobManager({
    createWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const task = manager.start({ data: new Uint8ClampedArray(1024 * 4) });
  assert.equal(manager.inspect().pendingPixelBytes, 1024 * 4);
  assert.equal(manager.cancel(), true);
  await assert.rejects(task.promise, /cancelled/);
  assert.equal(workers[0].terminated, 1, 'worker terminated on cancel');
  assert.equal(manager.inspect().pendingPixelBytes, 0, 'fallback pixel copy released');
  assert.equal(manager.isCurrent(task.id), false, 'cancelled job is never current');
});

test('conversion job: a superseded job cannot deliver its late result', async () => {
  const timers = fakeTimers();
  const workers = [];
  const manager = createConversionJobManager({
    createWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const first = manager.start({ data: new Uint8ClampedArray(4) });
  const second = manager.start({ data: new Uint8ClampedArray(4) });
  assert.equal(first.id, 1);
  assert.equal(second.id, 2);
  await assert.rejects(first.promise, /replaced/);
  assert.equal(workers[0].terminated, 1, 'old worker terminated when replaced');
  assert.equal(manager.isCurrent(first.id), false);

  // The old worker's message handler must be inert after cancellation, even if
  // the platform still delivers a queued message.
  workers[0].onmessage({ data: { buffer: new ArrayBuffer(4) } });
  assert.equal(manager.isCurrent(first.id), false);
  assert.equal(manager.inspect().activeId, 2, 'newer job remains active');
});

test('conversion job: timeout rejects and tears down the worker', async () => {
  const timers = fakeTimers();
  const workers = [];
  const manager = createConversionJobManager({
    createWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const task = manager.start({ data: new Uint8ClampedArray(4) });
  timers.flush();
  await assert.rejects(task.promise, /timeout/);
  assert.equal(workers[0].terminated, 1);
});

test('conversion job: worker construction failure falls back to the inline runner', async () => {
  const timers = fakeTimers();
  const manager = createConversionJobManager({
    createWorker: () => {
      throw new Error('blocked-by-csp');
    },
    runInline: (payload) => ({ buffer: new ArrayBuffer(payload.data.length), selected: [0] }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const task = manager.start({ data: new Uint8ClampedArray(16) });
  timers.flush();
  const result = await task.promise;
  assert.equal(result.selected[0], 0);
  assert.equal(manager.busy, false);
});

test('conversion job: progress reports from a stale id are dropped', () => {
  const timers = fakeTimers();
  const manager = createConversionJobManager({
    createWorker: () => fakeWorker(),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const seen = [];
  const first = manager.start({ data: new Uint8ClampedArray(4) });
  const second = manager.start({ data: new Uint8ClampedArray(4) });
  first.promise.catch(() => {});
  second.promise.catch(() => {});
  assert.equal(manager.reportProgress(first.id, 'old', (m) => seen.push(m)), false);
  assert.equal(manager.reportProgress(second.id, 'new', (m) => seen.push(m)), true);
  assert.deepEqual(seen, ['new']);
});
