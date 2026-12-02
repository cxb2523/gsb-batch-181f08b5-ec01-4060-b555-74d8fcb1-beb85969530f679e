/**
 * Tiny HTTP test harness: boots createApp on an ephemeral loopback port and
 * provides JSON fetch helpers plus a slow chunked audio upstream used by the
 * stream-interruption acceptance scenario.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../server/src/app';
import { SessionManager } from '../../server/src/session';
import type { YandexApi } from '../../server/src/app';

export interface StartedApp {
  base: string;
  server: http.Server;
  sessions: SessionManager;
  close: () => Promise<void>;
}

export async function startTestApp(yandex?: Partial<YandexApi>): Promise<StartedApp> {
  const sessions = new SessionManager();
  const app = createApp({ sessions, yandex, clientDist: null });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    server,
    sessions,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

export interface JsonResult<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** fetch + JSON/text parse against the test app. */
export async function apiCall<T = any>(
  base: string,
  path: string,
  init: RequestInit = {},
): Promise<JsonResult<T>> {
  const res = await fetch(base + path, init);
  const text = await res.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: res.status, body: body as T, headers: res.headers };
}

/** POST JSON with optional session header. */
export function postJson<T = any>(
  base: string,
  path: string,
  payload: unknown,
  sessionId?: string | null,
): Promise<JsonResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (sessionId) headers['X-App-Session'] = sessionId;
  return apiCall<T>(base, path, { method: 'POST', headers, body: JSON.stringify(payload) });
}

export interface SlowAudioUpstream {
  url: string;
  port: number;
  /** Resolves once the fake audio server has seen the proxy disconnect. */
  waitForClientClose(timeoutMs?: number): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * A local HTTP server that answers 200 audio/mpeg and trickles chunks
 * forever, so a proxied stream stays alive until a session switch destroys it.
 */
export function startSlowAudioUpstream(chunkIntervalMs = 15): Promise<SlowAudioUpstream> {
  let clientClosed = false;
  const closeWaiters: Array<() => void> = [];
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      if (!res.writableEnded) {
        res.write(Buffer.from(`AUDIO-CHUNK-${n}-`.padEnd(256, 'x')));
      }
      if (n >= 10_000) {
        clearInterval(timer);
        res.end();
      }
    }, chunkIntervalMs);
    const cleanup = (): void => {
      clearInterval(timer);
      if (!clientClosed) {
        clientClosed = true;
        for (const w of closeWaiters) w();
      }
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });
  return new Promise<SlowAudioUpstream>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}/audio`,
        port,
        waitForClientClose(timeoutMs = 3000) {
          if (clientClosed) return Promise.resolve(true);
          return new Promise<boolean>((resolveWait) => {
            const timer = setTimeout(() => {
              const idx = closeWaiters.push(() => resolveWait(clientClosed)) - 1;
              closeWaiters.splice(idx, 1);
              resolveWait(clientClosed);
            }, timeoutMs);
            closeWaiters.push(() => {
              clearTimeout(timer);
              resolveWait(true);
            });
          });
        },
        close: () =>
          new Promise<void>((resolveClose) => {
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

/** Race a promise against a timeout; rejects with a descriptive error. */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Yield to the event loop (let queued microtasks/macrotasks run). */
export function tick(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
