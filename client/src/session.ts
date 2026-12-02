/**
 * Client session coordination for demo ↔ Yandex switches.
 *
 * The server mints a new opaque `sessionId` in /api/status (and in the
 * /api/token response) every time the active session changes:
 *   boot demo → accepted token (yandex account A) → another token (account B)
 *   → token rejected upstream and the server falls back to demo.
 *
 * The coordinator is the ONLY place the UI learns about those generations:
 *  - `start()` performs an immediate status check and then polls (plus a
 *    visibility-change re-check), so a server-side token-expiry fallback is
 *    picked up even without a user action;
 *  - `adopt()` applies a session id known from a POST /api/token response
 *    immediately (no waiting for the next poll);
 *  - every detected change increments `epoch` and runs the UI's switch chain
 *    (stop playback → clear queue/likes/wave → reload new mode). Switches are
 *    serialized so a rapid A→B→demo sequence can never interleave reloads;
 *  - async loaders capture `captureEpoch()` before an await and bail if
 *    `isCurrent(epoch)` is false afterwards — a response from the old session
 *    arriving late can never overwrite the new queue/like state;
 *  - `headerValue()` feeds the `X-App-Session` header so the server can gate
 *    stale writes/feedback.
 *
 * The module is framework-agnostic and timer-injectable so the acceptance
 * suite can drive it deterministically in Node without a browser.
 */
import type { StatusResponse } from '@shared';
import { getStatus } from './api';

export interface SessionSnapshot {
  sessionId: string;
  mode: StatusResponse['mode'];
  account: StatusResponse['account'];
}

export type SessionSwitchHandler = (
  next: SessionSnapshot,
  prev: SessionSnapshot | null,
) => void | Promise<void>;

export interface SessionCoordinatorDeps {
  /** Status fetcher (defaults to the api module's getStatus). */
  getStatus?: () => Promise<StatusResponse>;
  /** The teardown+reload chain run whenever the session id changes. */
  onSwitch: SessionSwitchHandler;
  /** Poll interval ms; 0 disables polling (tests / static build). Default 3000. */
  pollMs?: number;
  /** Injectable interval setter (tests). Defaults to globalThis.setInterval. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  /** Injectable interval clearer. */
  clearInterval?: (id: unknown) => void;
  /** Subscribe to tab visibility changes (defaults to document when present). */
  onVisibilityChange?: (fn: () => void) => () => void;
  /** Called when a status check fails (network down) — UI shows offline state. */
  onCheckError?: (err: unknown) => void;
}

export class SessionCoordinator {
  /** The session currently applied to the UI (null until the first check). */
  current: SessionSnapshot | null = null;
  /** Monotonic client epoch; increments on every applied session change. */
  epoch = 0;

  private readonly deps: SessionCoordinatorDeps;
  private checkInFlight: Promise<void> | null = null;
  /**
   * Monotonic sequence for status fetches. A direct `adopt()` from a
   * /api/token response bumps it so a status poll that was already in flight
   * (and may carry the PRE-switch session id) is discarded when it lands —
   * the same "late old response must not win" rule applied to status itself.
   */
  private statusFetchSeq = 0;
  /** Serializes switch chains so generations can't overlap their reloads. */
  private switchChain: Promise<void> = Promise.resolve();
  private timerId: unknown = null;
  private clearTimer: (id: unknown) => void = (id) => {
    if (id !== null && id !== undefined) globalThis.clearInterval(id as number);
  };
  private visibilityUnsubscribe: (() => void) | null = null;
  private stopped = false;

  constructor(deps: SessionCoordinatorDeps) {
    this.deps = { ...deps };
  }

  /** Run the initial check + start polling/visibility watchers. */
  async start(): Promise<void> {
    await this.check();
    if (this.stopped) return;
    const pollMs = this.deps.pollMs ?? 3000;
    if (pollMs > 0) {
      const schedule =
        this.deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
      this.timerId = schedule(() => {
        void this.check();
      }, pollMs);
      if (this.deps.clearInterval) this.clearTimer = this.deps.clearInterval;
    }
    if (this.deps.onVisibilityChange) {
      this.visibilityUnsubscribe = this.deps.onVisibilityChange(() => {
        void this.check();
      });
    } else if (typeof document !== 'undefined') {
      const handler = (): void => {
        if (document.visibilityState === 'visible') void this.check();
      };
      document.addEventListener('visibilitychange', handler);
      this.visibilityUnsubscribe = () => document.removeEventListener('visibilitychange', handler);
    }
  }

  /** Stop polling and detach watchers (mainly for tests). */
  stop(): void {
    this.stopped = true;
    if (this.timerId !== null) this.clearTimer(this.timerId);
    this.timerId = null;
    this.visibilityUnsubscribe?.();
    this.visibilityUnsubscribe = null;
  }

  /**
   * Fetch /api/status and adopt it if its session id differs. Concurrent
   * callers share one in-flight check. Never rejects — a failed status poll
   * keeps the current session and reports via onCheckError. A status response
   * that started before a token-adopt happened is stale and skipped.
   */
  check(): Promise<void> {
    if (this.checkInFlight) return this.checkInFlight;
    this.checkInFlight = (async () => {
      const seq = ++this.statusFetchSeq;
      try {
        const status = await (this.deps.getStatus ?? getStatus)();
        if (seq !== this.statusFetchSeq) return; // superseded by a token adopt
        await this.adopt(toSnapshot(status));
      } catch (err) {
        this.deps.onCheckError?.(err);
      } finally {
        this.checkInFlight = null;
      }
    })();
    return this.checkInFlight;
  }

  /**
   * Apply a session snapshot (from /api/status or a /api/token response).
   * Runs the switch chain exactly once per new session id. Returns true when
   * a switch was performed. A token-response adoption invalidates any
   * status poll that is still in flight.
   */
  async adopt(snapshot: SessionSnapshot): Promise<boolean> {
    if (this.current && this.current.sessionId === snapshot.sessionId) return false;
    const prev = this.current;
    this.current = snapshot;
    this.epoch += 1;
    this.statusFetchSeq += 1; // discard in-flight status fetches from older generations
    // Chain the handler so overlapping transitions run start→finish in order.
    this.switchChain = this.switchChain.then(() =>
      Promise.resolve(this.deps.onSwitch(snapshot, prev)).catch((err) => {
        console.error('[session] switch chain failed:', err);
      }),
    );
    await this.switchChain;
    return true;
  }

  /** Capture the epoch before an async load; pair with isCurrent after await. */
  captureEpoch(): number {
    return this.epoch;
  }

  /** True when no newer session switch happened since `epoch` was captured. */
  isCurrent(epoch: number): boolean {
    return epoch === this.epoch;
  }

  /** Session id to send as X-App-Session, or null before the first status. */
  headerValue(): string | null {
    return this.current?.sessionId ?? null;
  }

  /**
   * Called by the API layer when any JSON call gets 401/403: the server may
   * have just fallen back to demo, so reconcile status immediately instead of
   * waiting for the poll interval.
   */
  notifyAuthFailure(): void {
    void this.check();
  }
}

export function toSnapshot(status: StatusResponse): SessionSnapshot {
  return { sessionId: status.sessionId, mode: status.mode, account: status.account ?? null };
}
