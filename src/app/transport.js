// Pause/resume transport for SoundView.
//
// Framework- and DOM-free state machine that owns the lifecycle intent of the
// microphone session. The actual Web Audio graph is built/ torn down by the
// injected adapters so this module can be exercised with plain mocks in Node.
//
// Race model
// ----------
// Every user intent (start / pause / resume / toggle) bumps a monotonic
// `epoch` and updates `intent` ('running' | 'paused'). A single serial drain
// worker walks the machine toward the latest intent, so graph mutations never
// overlap. An asynchronous acquisition captures the epoch it started with;
// when a late getUserMedia/AudioContext build resolves after a newer click,
// the session is immediately released (tracks stopped, context closed) and
// never activated or committed. Consequently only the last click can win, a
// late getUserMedia result can never overwrite the paused state, and no two
// audio graphs can be live at once.
//
// States (committed `state`):
//   idle    — no successful session yet (initial start screen)
//   running — audio graph live and the render loop is analysing
//   paused  — graph released, canvas frozen, waiting for resume/retry

export const TRANSPORT_STATE = Object.freeze({
  IDLE: 'idle',
  RUNNING: 'running',
  PAUSED: 'paused',
});

/**
 * Create a transport controller.
 *
 * @param {object} adapters
 * @param {(token: {epoch: number}) => Promise<object>} adapters.acquire
 *        Build a complete audio session (context + getUserMedia + analysis
 *        chain). The returned session is opaque to the controller; it is
 *        passed to `activate`/`release`. May resolve after the user has
 *        already clicked again — the controller discards stale sessions.
 * @param {(session: object) => void|Promise<void>} [adapters.activate]
 *        Install a *current* session into the running app (register the
 *        per-frame hook, reconfigure the renderer geometry). Called only for
 *        the session that wins its epoch check.
 * @param {(session: object) => Promise<void>|void} adapters.release
 *        Tear a session down: stop mic tracks and close AudioContext. Also
 *        used to clean up sessions that lost the race.
 * @param {object} [options]
 * @param {(snapshot: TransportSnapshot) => void} [options.onUpdate]
 *        Called synchronously on every intent and every committed transition.
 * @param {(error: unknown, snapshot: TransportSnapshot) => void} [options.onError]
 *
 * @returns {Transport}
 */
export function createTransport(adapters = {}, options = {}) {
  const { acquire, activate, release } = adapters;
  const { onUpdate, onError } = options;

  if (typeof acquire !== 'function') {
    throw new TypeError('createTransport: adapters.acquire must be a function');
  }
  if (typeof release !== 'function') {
    throw new TypeError('createTransport: adapters.release must be a function');
  }

  let state = TRANSPORT_STATE.IDLE;
  // Last user target. The single toggle button derives its next action from
  // this, so rapid alternating clicks always track the latest click even
  // while an acquisition is still in flight.
  let intent = TRANSPORT_STATE.RUNNING;
  let epoch = 0;
  let busy = false;
  let drainPromise = Promise.resolve();
  let activeSession = null;
  let lastError = null;

  function snapshot() {
    return {
      state,        // committed actual state
      intent,       // latest user target ('running' | 'paused')
      busy,         // a drain is currently working
      epoch,        // monotonic intent token
      error: lastError,
      hasSession: activeSession !== null,
    };
  }

  function emit() {
    if (typeof onUpdate === 'function') onUpdate(snapshot());
  }

  function reportError(err) {
    lastError = err;
    if (typeof onError === 'function') {
      try { onError(err, snapshot()); } catch { /* observer errors must not break the machine */ }
    }
  }

  // Serial worker: each iteration re-reads the latest intent/epoch, so a
  // burst of clicks collapses onto the final desired state.
  async function drain() {
    try {
      while (true) {
        const token = epoch;
        const target = intent;

        if (state === target) break;

        if (target === TRANSPORT_STATE.PAUSED && state === TRANSPORT_STATE.RUNNING) {
          await stepPause();
        } else if (target === TRANSPORT_STATE.RUNNING &&
                   (state === TRANSPORT_STATE.PAUSED || state === TRANSPORT_STATE.IDLE)) {
          await stepResume(token);
        } else {
          // e.g. pause requested while still idle: nothing to release.
          break;
        }

        // A failed acquisition for the current intent stops the loop; the
        // next user click starts a fresh drain (and clears the error).
        if (lastError) break;
      }
    } catch (err) {
      // Defensive: adapter throws outside its own handled path.
      reportError(err);
    }
  }

  async function stepPause() {
    const session = activeSession;
    activeSession = null;
    // Commit immediately so the UI freezes and the render gate closes before
    // the (async) context close / track stop finishes.
    state = TRANSPORT_STATE.PAUSED;
    emit();
    if (!session) return;
    try {
      await release(session);
    } catch (err) {
      // Teardown failure must not flip us back to running; surface it and
      // leave the user in the paused state where retry is safe.
      reportError(err);
    }
  }

  async function stepResume(token) {
    let session;
    try {
      session = await acquire({ epoch: token });
    } catch (err) {
      // Only a failure belonging to the newest intent is user-visible. A
      // stale acquisition failure is already cleaned up inside the adapter
      // (engine closes its half-built context) and the loop will continue
      // toward the newer intent.
      if (token === epoch && intent === TRANSPORT_STATE.RUNNING) {
        reportError(err);
        // Roll the optimistic button intent back to the committed state so
        // the control offers "Resume/Retry" instead of another Pause.
        intent = state === TRANSPORT_STATE.RUNNING ? TRANSPORT_STATE.RUNNING : TRANSPORT_STATE.PAUSED;
        emit();
      }
      return;
    }

    // Race guard: a newer click landed while getUserMedia/graph build was in
    // flight. This session is unwanted — release every resource it owns and
    // never activate it or let it become the active session.
    if (token !== epoch || intent !== TRANSPORT_STATE.RUNNING) {
      try {
        await release(session);
      } catch {
        // cleanup best-effort; the newer transition owns the next step
      }
      return;
    }

    try {
      if (typeof activate === 'function') await activate(session);
    } catch (err) {
      try { await release(session); } catch { /* best effort */ }
      if (token === epoch && intent === TRANSPORT_STATE.RUNNING) {
        reportError(err);
        intent = state === TRANSPORT_STATE.RUNNING ? TRANSPORT_STATE.RUNNING : TRANSPORT_STATE.PAUSED;
        emit();
      }
      return;
    }

    activeSession = session;
    state = TRANSPORT_STATE.RUNNING;
    lastError = null;
    emit();
  }

  function request(target) {
    epoch += 1;
    intent = target === TRANSPORT_STATE.PAUSED ? TRANSPORT_STATE.PAUSED : TRANSPORT_STATE.RUNNING;
    lastError = null;
    emit();

    if (!busy) {
      busy = true;
      drainPromise = drain().then(() => {
        busy = false;
        emit();
      });
    }
    // Resolves when the current serial drain has settled (which includes any
    // intents queued by clicks while it was working, because the loop always
    // re-reads the latest intent).
    return drainPromise;
  }

  return {
    /** Initial start from the overlay button (idle → running). */
    start() { return request(TRANSPORT_STATE.RUNNING); },
    /** Pause the live session (running → paused). */
    pause() { return request(TRANSPORT_STATE.PAUSED); },
    /** Resume after a pause or retry after a denied-permission failure. */
    resume() { return request(TRANSPORT_STATE.RUNNING); },
    /** Single toggle button: flips the latest intent. */
    toggle() {
      return request(intent === TRANSPORT_STATE.RUNNING ? TRANSPORT_STATE.PAUSED : TRANSPORT_STATE.RUNNING);
    },
    /** Current immutable-ish snapshot (values are primitives). */
    getSnapshot: snapshot,
    /** Promise that resolves once no drain is in flight. */
    whenSettled() {
      return busy ? drainPromise.then(() => snapshot()) : Promise.resolve(snapshot());
    },
  };
}
