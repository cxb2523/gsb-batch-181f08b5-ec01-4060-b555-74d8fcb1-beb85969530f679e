/**
 * Cancellable conversion job lifecycle.
 *
 * Every conversion is a Job with its own identity. Starting a new job cancels
 * the previous one: its Worker is terminated, its timers are cleared, and its
 * pixel buffers are dropped so the garbage collector can reclaim them. Worker
 * messages that arrive after a job has settled are ignored, so a late result,
 * error, or progress update can never be written into a newer project state.
 *
 * The module is DOM-free so the same lifecycle can be exercised from Node.js
 * unit tests with injected fakes.
 */

function releaseJob(job) {
  if (job.timer) {
    job.clearTimer(job.timer);
    job.timer = 0;
  }
  if (job.inlineTimer) {
    job.clearTimer(job.inlineTimer);
    job.inlineTimer = 0;
  }
  if (job.worker) {
    try {
      job.worker.terminate();
    } catch (_) {
      /* terminate must never mask the real failure/cancel reason */
    }
    job.worker = null;
  }
  // Drop references to the large RGBA copies so cancellation frees memory
  // instead of waiting for the whole conversion promise chain to be collected.
  job.fallbackData = null;
  if (job.payload) job.payload.data = null;
  job.payload = null;
  job.inlinePayload = null;
  job.settled = true;
}

export function createConversionJobManager({
  createWorker = null,
  runInline = null,
  timeoutMs = 12000,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (handle) => clearTimeout(handle),
} = {}) {
  let sequence = 0;
  let active = null;
  let latestId = 0;
  const settledIds = new Map();

  function forget(job) {
    if (active === job) active = null;
  }

  function succeed(job, value) {
    if (job.settled) return;
    const resolve = job.resolve;
    settledIds.set(job.id, 'resolved');
    releaseJob(job);
    forget(job);
    resolve(value);
  }

  function fail(job, error) {
    if (job.settled) return;
    const reject = job.reject;
    settledIds.set(job.id, error?.message === 'cancelled' || error?.message === 'replaced' ? 'aborted' : 'rejected');
    releaseJob(job);
    forget(job);
    reject(error);
  }

  function startInline(job) {
    if (job.settled) return;
    if (job.timer) {
      job.clearTimer(job.timer);
      job.timer = 0;
    }
    if (job.worker) {
      try {
        job.worker.terminate();
      } catch (_) {
        /* already gone */
      }
      job.worker = null;
    }
    if (typeof runInline !== 'function') {
      fail(job, new Error('worker-unavailable'));
      return;
    }
    job.inlineTimer = job.setTimer(() => {
      job.inlineTimer = 0;
      if (job.settled) return;
      try {
        succeed(job, runInline({ ...job.inlinePayload }));
      } catch (error) {
        fail(job, error instanceof Error ? error : new Error(String(error)));
      }
    }, 0);
  }

  function start(payload, { id } = {}) {
    if (active) fail(active, new Error('replaced'));
    const taskId = Number.isInteger(id) && id > 0 ? Math.max(id, sequence) : sequence + 1;
    sequence = Math.max(sequence, taskId);
    latestId = taskId;
    settledIds.delete(taskId);
    const fallbackData = payload?.data
      ? new payload.data.constructor(payload.data)
      : null;
    const job = {
      id: taskId,
      settled: false,
      worker: null,
      timer: 0,
      inlineTimer: 0,
      fallbackData,
      payload,
      inlinePayload: { ...payload, data: fallbackData },
      setTimer,
      clearTimer,
      resolve: null,
      reject: null,
    };
    const promise = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    active = job;

    if (typeof createWorker === 'function') {
      try {
        const worker = createWorker({ id: taskId });
        job.worker = worker;
        worker.onmessage = (event) => {
          if (job.settled) return;
          const data = event?.data;
          if (data && data.error) fail(job, new Error(String(data.error)));
          else succeed(job, data);
        };
        worker.onerror = () => {
          if (job.settled) return;
          startInline(job);
        };
        job.timer = setTimer(() => fail(job, new Error('timeout')), timeoutMs);
        const data = payload?.data;
        const transferable = data?.buffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
          ? [data.buffer]
          : [];
        worker.postMessage(payload, transferable);
        return { id: taskId, promise, cancel: () => cancelJob(taskId) };
      } catch (_) {
        if (job.worker) {
          try {
            job.worker.terminate();
          } catch (__) {
            /* ignore */
          }
          job.worker = null;
        }
      }
    }
    startInline(job);
    return { id: taskId, promise, cancel: () => cancelJob(taskId) };
  }

  function cancelJob(id) {
    if (!active || active.settled) return false;
    if (id !== undefined && active.id !== id) return false;
    fail(active, new Error('cancelled'));
    return true;
  }

  function cancel(reason = 'cancelled') {
    if (!active) return false;
    fail(active, new Error(reason));
    return true;
  }

  return {
    start,
    cancel,
    cancelJob,
    /**
     * True when `id` is the most recently started task and was not superseded
     * or cancelled. A task that *finished normally* is still current, so its
     * own result may be committed; a task that settled via cancel/replace is
     * not, so its late message stays silent.
     */
    isCurrent: (id) => Boolean(latestId === id && !(settledIds.get(id) === 'aborted')),
    /** True only while a job is actively running (used for busy UI states). */
    isRunning: (id) => Boolean(active && !active.settled && active.id === id),
    get activeId() {
      return active?.id ?? 0;
    },
    get latestId() {
      return latestId;
    },
    get busy() {
      return Boolean(active && !active.settled);
    },
    /** Progress writes must be gated on this so stale jobs stay silent. */
    reportProgress(id, message, onProgress) {
      if (!active || active.settled || active.id !== id) return false;
      onProgress?.(message);
      return true;
    },
    /** Introspection for tests and diagnostics; never exposes pixel contents. */
    inspect() {
      return {
        activeId: active?.id ?? 0,
        latestId,
        busy: Boolean(active && !active.settled),
        hasWorker: Boolean(active?.worker),
        pendingPixelBytes: active?.fallbackData?.byteLength || 0,
        settled: [...settledIds.entries()].map(([id, state]) => ({ id, state })),
      };
    },
  };
}
