/**
 * Server-side session generations.
 *
 * The server has exactly ONE active session at a time:
 *  - demo generation: no token — the in-memory demo catalog is served and all
 *    account side-effects (likes, wave feedback, playlists writes) are no-ops;
 *  - yandex generation: a validated OAuth token for one account.
 *
 * Every transition — a valid token posted to /api/token (including switching
 * from account A to account B) or a stored token being rejected upstream and
 * the server falling back to demo — mints a fresh, opaque `id` and bumps the
 * monotonic `generation`. The manager then:
 *  1. destroys every stream handle registered for the previous generation, so
 *     an old session's proxied audio can never keep flowing into the new one;
 *  2. notifies listeners (used by tests/observability);
 *  3. gives routes an `isCurrent(id)` gate for session-stamped requests such as
 *     wave feedback and like/playlist writes — a late request carrying the
 *     old id is refused/dropped instead of touching the new account.
 *
 * The session object itself is immutable once created: in-flight handlers that
 * captured `session.token` keep using the old credentials for their own
 * request, but their results can only answer that same HTTP request — they can
 * never mutate the active session or write through the new generation.
 */
import { randomUUID } from 'node:crypto';
import type { ServerMode } from '@shared';

export interface AccountInfo {
  login: string;
  uid: number;
}

export interface AppSession {
  /** Opaque, per-generation id exposed via /api/status and /api/token. */
  id: string;
  /** Monotonic generation counter, starting at 1. */
  generation: number;
  mode: ServerMode;
  /** OAuth token in yandex mode, null in demo mode. */
  token: string | null;
  login: string | null;
  uid: number | null;
  /** Human-readable reason for this generation (boot / token accepted / …). */
  reason: string;
  createdAt: number;
}

/** A handle to an active streaming response owned by a generation. */
export interface StreamHandle {
  /** Tear the stream down (destroys the client response + upstream socket). */
  destroy(): void;
}

export type SessionChangeListener = (next: AppSession, prev: AppSession | null) => void;

export interface SessionManagerOptions {
  /** Seed the manager in yandex mode (used by the boot .env token path/tests). */
  initial?: {
    mode?: ServerMode;
    token?: string | null;
    account?: AccountInfo | null;
    reason?: string;
  };
}

export class SessionManager {
  private currentSession: AppSession;
  private generation = 0;
  private readonly streams = new Set<StreamHandle>();
  private readonly listeners = new Set<SessionChangeListener>();

  constructor(options: SessionManagerOptions = {}) {
    const initial = options.initial ?? {};
    this.currentSession = this.createSession(
      initial.mode ?? 'demo',
      initial.token ?? null,
      initial.account ?? null,
      initial.reason ?? 'boot',
    );
  }

  get session(): AppSession {
    return this.currentSession;
  }

  /** Shortcut for `session.id`. */
  get sessionId(): string {
    return this.currentSession.id;
  }

  /** True when the given id identifies the active generation. */
  isCurrent(id: string | null | undefined): boolean {
    return typeof id === 'string' && id.length > 0 && id === this.currentSession.id;
  }

  /**
   * Register an active stream for the current generation. Returns an
   * unregister function the route calls when the stream finishes.
   * Registered handles are destroyed automatically on the next transition.
   */
  addStream(handle: StreamHandle): () => void {
    this.streams.add(handle);
    return () => {
      this.streams.delete(handle);
    };
  }

  /** Subscribe to generation transitions; returns an unsubscribe function. */
  onChange(listener: SessionChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Accept a newly validated token: demo → yandex or account A → account B.
   * Tears down the previous generation's streams first.
   */
  replaceWithYandex(token: string, account: AccountInfo, reason = 'token accepted via /api/token'): AppSession {
    const prev = this.currentSession;
    this.currentSession = this.createSession('yandex', token, account, reason);
    this.transition(prev);
    return this.currentSession;
  }

  /**
   * Drop back to the demo generation (token expired/rejected). Idempotent:
   * calling it while already in demo mode is a no-op.
   */
  fallbackToDemo(reason: string): AppSession {
    if (this.currentSession.mode === 'demo') return this.currentSession;
    const prev = this.currentSession;
    this.currentSession = this.createSession('demo', null, null, reason);
    this.transition(prev);
    return this.currentSession;
  }

  /**
   * Centralized auth-failure handling for upstream (Yandex) errors. If `err`
   * carries HTTP status 401/403 and the active generation is yandex, the
   * session falls back to demo exactly once per generation. Returns true when
   * a fallback happened (callers can log it).
   */
  handleUpstreamAuthError(err: unknown): boolean {
    if (this.currentSession.mode !== 'yandex') return false;
    const status = (err as { status?: unknown } | null)?.status;
    if (status === 401 || status === 403) {
      this.fallbackToDemo(`Yandex rejected the stored token (HTTP ${status})`);
      return true;
    }
    return false;
  }

  private createSession(
    mode: ServerMode,
    token: string | null,
    account: AccountInfo | null,
    reason: string,
  ): AppSession {
    this.generation += 1;
    return {
      id: `${mode}-g${this.generation}-${randomUUID().slice(0, 8)}`,
      generation: this.generation,
      mode,
      token,
      login: account?.login ?? null,
      uid: account?.uid ?? null,
      reason,
      createdAt: Date.now(),
    };
  }

  private transition(prev: AppSession): void {
    // Cut every old-generation stream at the server side. The proxied upstream
    // sockets are torn down via the response 'close' handler in proxyStream.
    for (const handle of this.streams) {
      try {
        handle.destroy();
      } catch (err) {
        console.error(`[session] failed to destroy old stream (${prev.id}):`, err);
      }
    }
    this.streams.clear();
    for (const listener of this.listeners) {
      try {
        listener(this.currentSession, prev);
      } catch (err) {
        console.error('[session] transition listener threw:', err);
      }
    }
  }
}
