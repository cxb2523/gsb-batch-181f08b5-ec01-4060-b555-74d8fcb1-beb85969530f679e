/**
 * Express application factory for ya-namp.
 *
 * The route table is the single implementation of the /api contract
 * (shared/types.ts) and is shared by:
 *  - server/src/index.ts  → the real process (real Yandex client + static SPA),
 *  - tests/acceptance.*.test.ts → an in-process app with a controllable fake
 *    Yandex upstream, so the session-switching acceptance paths run offline and
 *    deterministically.
 *
 * Session identity lives in SessionManager (server/src/session.ts): every
 * mode/account transition mints a new session id, tears down old streams and
 * gates session-stamped writes/feedback. The client echoes that id back via
 * the `X-App-Session` header and/or `appSessionId` in wave-feedback bodies.
 */
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import type { ClientRequest, IncomingMessage } from 'node:http';
import type {
  ApiError,
  BitrateResponse,
  CreatePlaylistRequest,
  LikedIdsResponse,
  LikeRequest,
  LikeResponse,
  PlaylistsResponse,
  PlaylistSummary,
  PlaylistTracksResponse,
  SearchResponse,
  StatusResponse,
  TokenRequest,
  TokenResponse,
  WaveFeedbackRequest,
  WaveResponse,
} from '@shared';
import {
  demoPlaylists,
  demoPlaylistTracks,
  getDemoEntry,
  searchDemoTracks,
  simulatedWave,
} from './demo';
import * as yandexReal from './yandex';
import { UpstreamError, errorMessage } from './yandex';
import { SessionManager } from './session';

/** The Yandex client surface the routes depend on (the real module by default). */
export type YandexApi = typeof yandexReal;

export interface CreateAppOptions {
  /** Session generations; a fresh default manager is created when omitted. */
  sessions?: SessionManager;
  /** Override any Yandex client function (tests inject a deterministic fake). */
  yandex?: Partial<YandexApi>;
  /**
   * Directory of the built SPA to serve. Defaults to <repo>/client/dist
   * relative to this file; pass null to run API-only (tests).
   */
  clientDist?: string | null;
}

export function createApp(options: CreateAppOptions = {}): express.Express {
  const sessions = options.sessions ?? new SessionManager();
  const yx: YandexApi = { ...yandexReal, ...options.yandex };

  const app = express();
  app.disable('x-powered-by');

  // -------------------------------------------------------------------------
  // CORS for all /api routes (permissive: the vite dev client may call us
  // directly from http://localhost:5173, or via its proxy).
  // -------------------------------------------------------------------------
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin ?? '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, X-App-Session');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', express.json());

  /** Session id the client claims for this request (header set by api.ts). */
  function requestAppSessionId(req: Request): string | null {
    const header = req.header('x-app-session');
    return typeof header === 'string' && header.length > 0 ? header : null;
  }

  /**
   * For state-changing requests carrying an explicit (stale) session id:
   * answer 409 and do NOT touch the active session/account. Requests without
   * the header keep working (backwards-compatible direct API use).
   */
  function rejectIfStaleSession(req: Request, res: Response): boolean {
    const id = requestAppSessionId(req);
    if (id && !sessions.isCurrent(id)) {
      console.log(`[session] rejecting write from stale session ${id} (current ${sessions.session.id})`);
      res.status(409).json({
        error: 'Session changed — this request belongs to a previous session and was ignored',
      } satisfies ApiError);
      return true;
    }
    return false;
  }

  /**
   * Route catch helper: map upstream auth rejections to a session fallback to
   * demo BEFORE sending the error, so /api/status immediately reports the new
   * generation and the client's status watcher runs the switch chain.
   */
  function respondYandexError(res: Response, err: unknown, context: string): void {
    const fellBack = sessions.handleUpstreamAuthError(err);
    respondError(res, err, context);
    if (fellBack) {
      console.warn(`[session] ${context}: upstream auth failure — fell back to demo (${sessions.session.id})`);
    }
  }

  // -------------------------------------------------------------------------
  // Routes
  // -------------------------------------------------------------------------

  app.get('/api/status', (_req: Request, res: Response) => {
    const s = sessions.session;
    const body: StatusResponse = {
      sessionId: s.id,
      mode: s.mode,
      account: s.login ? { login: s.login } : null,
    };
    res.json(body);
  });

  app.post('/api/token', async (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<TokenRequest> | undefined;
      const token = typeof body?.token === 'string' ? body.token.trim() : '';
      if (!token) {
        res.status(400).json({ error: 'Missing "token" in request body' } satisfies ApiError);
        return;
      }
      const account = await yx.validateToken(token);
      if (!account) {
        // A rejected NEW token must not tear down the current session.
        res.status(401).json({ error: 'Invalid Yandex Music token' } satisfies ApiError);
        return;
      }
      const session = sessions.replaceWithYandex(token, account);
      console.log(`[auth] yandex mode enabled for account "${account.login}" (session ${session.id})`);
      res.json({
        ok: true,
        account: { login: account.login },
        sessionId: session.id,
      } satisfies TokenResponse);
    } catch (err) {
      respondError(res, err, 'Token validation failed');
    }
  });

  app.get('/api/search', async (req: Request, res: Response) => {
    const rawQ = req.query.q;
    const q = typeof rawQ === 'string' ? rawQ : Array.isArray(rawQ) && typeof rawQ[0] === 'string' ? rawQ[0] : '';
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token) {
      res.json({ tracks: searchDemoTracks(q) } satisfies SearchResponse);
      return;
    }
    if (!q.trim()) {
      // Contract: yandex mode returns [] for an empty query.
      res.json({ tracks: [] } satisfies SearchResponse);
      return;
    }
    try {
      // Capture the immutable session's token for this request. A switch while
      // the upstream call is in flight only changes which generation the
      // RESPONSE belongs to; the client epoch guard drops it if superseded.
      const tracks = await yx.searchTracks(s.token, q);
      res.json({ tracks } satisfies SearchResponse);
    } catch (err) {
      respondYandexError(res, err, 'Search failed');
    }
  });

  app.get('/api/bitrate/:id', async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const demo = getDemoEntry(id);
    if (demo) {
      res.json({ kbps: demo.track.bitrateKbps } satisfies BitrateResponse);
      return;
    }
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token) {
      res.json({ kbps: null } satisfies BitrateResponse);
      return;
    }
    try {
      const kbps = await yx.getBitrate(s.token, id);
      res.json({ kbps } satisfies BitrateResponse);
    } catch (err) {
      respondYandexError(res, err, 'Bitrate failed');
    }
  });

  app.get('/api/wave', async (req: Request, res: Response) => {
    const rawAfter = req.query.after;
    const after = typeof rawAfter === 'string' && rawAfter ? rawAfter : undefined;
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token) {
      res.json({ tracks: simulatedWave(after), sessionId: 'demo-wave' } satisfies WaveResponse);
      return;
    }
    try {
      const batch = await yx.fetchWave(s.token, after);
      res.json(batch satisfies WaveResponse);
    } catch (err) {
      respondYandexError(res, err, 'My Wave failed');
    }
  });

  app.post('/api/wave/feedback', (req: Request, res: Response) => {
    const body = req.body as Partial<WaveFeedbackRequest> | undefined;
    const trackId = typeof body?.trackId === 'string' ? body.trackId : '';
    const event = body?.event;
    if (!trackId || (event !== 'trackStarted' && event !== 'trackFinished' && event !== 'skip')) {
      res.status(400).json({ error: 'Invalid wave feedback payload' } satisfies ApiError);
      return;
    }
    const s = sessions.session;
    // The app-session stamp may arrive in the body or the header. This is the
    // generation gate: feedback from a previous session (e.g. an old wave
    // batch after demo↔yandex or account A→B) is dropped here and can never be
    // forwarded to the current account's rotor.
    const appSessionId =
      typeof body?.appSessionId === 'string' && body.appSessionId.length > 0
        ? body.appSessionId
        : requestAppSessionId(req);
    if (appSessionId && !sessions.isCurrent(appSessionId)) {
      console.log(
        `[wave] drop stale feedback "${event}" ${trackId}: appSession ${appSessionId} ≠ current ${s.id}`,
      );
      res.status(204).end(); // best-effort contract: never fail the client
      return;
    }
    // Best-effort: demo mode is a strict no-op (no rotor, no side effects),
    // and yandex feedback never fails the client.
    if (s.mode === 'yandex' && s.token) {
      const rotorBatchId = typeof body?.sessionId === 'string' ? body.sessionId : null;
      void yx.sendWaveFeedback(s.token, event, trackId, rotorBatchId, body?.totalPlayedSeconds);
    }
    res.status(204).end();
  });

  app.get('/api/stream/:id', async (req: Request, res: Response) => {
    const id = req.params.id as string;

    // Demo tracks stream from memory regardless of mode, so a playlist built
    // in demo mode keeps playing after a token is set.
    const demo = getDemoEntry(id);
    if (demo) {
      serveBufferWithRange(req, res, demo.wav, 'audio/wav');
      return;
    }
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token) {
      res.status(404).json({ error: `Unknown track id: ${id}` } satisfies ApiError);
      return;
    }
    try {
      const url = await yx.resolveStreamUrl(s.token, id);
      // Register the live response with the current generation so a switch
      // mid-stream destroys it (and the upstream socket) as part of teardown.
      const unregisterStream = sessions.addStream({
        destroy: () => {
          try {
            res.destroy();
          } catch {
            /* response already gone */
          }
        },
      });
      try {
        await proxyStream(req, res, url);
      } finally {
        unregisterStream();
      }
    } catch (err) {
      if (res.headersSent) {
        // Body already streaming — nothing sensible to send; log and cut off.
        console.error(`[stream] ${id} aborted mid-stream: ${errorMessage(err)}`);
        res.destroy();
        return;
      }
      respondYandexError(res, err, 'Stream failed');
    }
  });

  app.get('/api/playlists', async (_req: Request, res: Response) => {
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token || s.uid === null) {
      res.json({ playlists: demoPlaylists() } satisfies PlaylistsResponse);
      return;
    }
    try {
      const playlists = await yx.fetchPlaylists(s.token, s.uid);
      res.json({ playlists } satisfies PlaylistsResponse);
    } catch (err) {
      respondYandexError(res, err, 'Playlists failed');
    }
  });

  app.get('/api/playlists/:id/tracks', async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token || s.uid === null) {
      const tracks = demoPlaylistTracks(id);
      if (!tracks) {
        res.status(404).json({ error: `Unknown playlist id: ${id}` } satisfies ApiError);
        return;
      }
      res.json({ tracks } satisfies PlaylistTracksResponse);
      return;
    }
    try {
      const tracks = await yx.fetchPlaylistTracks(s.token, s.uid, id);
      res.json({ tracks } satisfies PlaylistTracksResponse);
    } catch (err) {
      respondYandexError(res, err, 'Playlist tracks failed');
    }
  });

  app.get('/api/liked-ids', async (_req: Request, res: Response) => {
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token || s.uid === null) {
      res.json({ ids: [] } satisfies LikedIdsResponse);
      return;
    }
    try {
      const ids = await yx.fetchLikedIds(s.token, s.uid);
      res.json({ ids } satisfies LikedIdsResponse);
    } catch (err) {
      respondYandexError(res, err, 'Liked ids failed');
    }
  });

  app.post('/api/like', async (req: Request, res: Response) => {
    if (rejectIfStaleSession(req, res)) return;
    const body = req.body as Partial<LikeRequest> | undefined;
    const trackId = typeof body?.trackId === 'string' ? body.trackId : '';
    const liked = body?.liked;
    if (!trackId || typeof liked !== 'boolean') {
      res.status(400).json({ error: 'Invalid like payload' } satisfies ApiError);
      return;
    }
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token || s.uid === null) {
      // Demo mode: no account to like against — echo the requested state.
      res.json({ liked } satisfies LikeResponse);
      return;
    }
    try {
      await yx.likeTrack(s.token, s.uid, trackId, liked);
      res.json({ liked } satisfies LikeResponse);
    } catch (err) {
      respondYandexError(res, err, 'Like failed');
    }
  });

  app.post('/api/playlists/create', async (req: Request, res: Response) => {
    if (rejectIfStaleSession(req, res)) return;
    const body = req.body as Partial<CreatePlaylistRequest> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const trackIds = Array.isArray(body?.trackIds)
      ? body.trackIds.filter((t): t is string => typeof t === 'string')
      : undefined;
    if (!title) {
      res.status(400).json({ error: 'A playlist title is required' } satisfies ApiError);
      return;
    }
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token || s.uid === null) {
      res
        .status(409)
        .json({ error: 'Connect a Yandex account to create playlists' } satisfies ApiError);
      return;
    }
    try {
      const playlist: PlaylistSummary = await yx.createPlaylist(s.token, s.uid, title, trackIds);
      res.json(playlist satisfies PlaylistSummary);
    } catch (err) {
      respondYandexError(res, err, 'Create playlist failed');
    }
  });

  app.post('/api/playlists/:id/add', async (req: Request, res: Response) => {
    if (rejectIfStaleSession(req, res)) return;
    const id = req.params.id as string;
    const body = req.body as Partial<{ trackIds: unknown }> | undefined;
    const trackIds = Array.isArray(body?.trackIds)
      ? body.trackIds.filter((t): t is string => typeof t === 'string')
      : [];
    if (trackIds.length === 0) {
      res.status(400).json({ error: 'trackIds required' } satisfies ApiError);
      return;
    }
    if (id === 'liked') {
      res.status(400).json({ error: 'Use the heart to like tracks' } satisfies ApiError);
      return;
    }
    const s = sessions.session;
    if (s.mode === 'demo' || !s.token || s.uid === null) {
      res
        .status(409)
        .json({ error: 'Connect a Yandex account to edit playlists' } satisfies ApiError);
      return;
    }
    try {
      const playlist: PlaylistSummary = await yx.addToPlaylist(s.token, s.uid, id, trackIds);
      res.json(playlist satisfies PlaylistSummary);
    } catch (err) {
      respondYandexError(res, err, 'Add to playlist failed');
    }
  });

  // Unknown /api routes → JSON 404 (never the SPA fallback).
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' } satisfies ApiError);
  });

  // -------------------------------------------------------------------------
  // Static client (production) + SPA fallback
  // -------------------------------------------------------------------------
  const defaultClientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  const resolvedClientDist = options.clientDist === undefined ? defaultClientDist : options.clientDist;
  if (resolvedClientDist && fs.existsSync(resolvedClientDist)) {
    app.use(express.static(resolvedClientDist));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(resolvedClientDist, 'index.html'));
    });
    console.log(`[static] serving client from ${resolvedClientDist}`);
  } else {
    console.log(`[static] client dist not found at "${resolvedClientDist}" — API only`);
  }

  // Final JSON error handler (e.g. malformed JSON body).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(`[error] ${errorMessage(err)}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status =
      err instanceof UpstreamError
        ? err.status
        : typeof (err as { status?: unknown }).status === 'number'
          ? ((err as { status: number }).status)
          : 500;
    res.status(status).json({ error: errorMessage(err) } satisfies ApiError);
  });

  return app;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function respondError(res: Response, err: unknown, context: string): void {
  const status = err instanceof UpstreamError ? err.status : 502;
  const message = `${context}: ${errorMessage(err)}`;
  console.error(`[error] ${message}`);
  res.status(status).json({ error: message } satisfies ApiError);
}

type ParsedRange = { start: number; end: number } | 'unsatisfiable' | null;

/** Parses a single-range `bytes=` header. null → serve the whole resource. */
function parseRange(header: string, size: number): ParsedRange {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // malformed or multi-range: ignore per RFC 9110
  const startStr = m[1] as string;
  const endStr = m[2] as string;
  if (!startStr && !endStr) return null;
  if (!startStr) {
    // Suffix range: last N bytes.
    const suffix = Number(endStr);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startStr);
  if (start >= size) return 'unsatisfiable';
  const end = endStr ? Math.min(Number(endStr), size - 1) : size - 1;
  if (end < start) return 'unsatisfiable';
  return { start, end };
}

function serveBufferWithRange(req: Request, res: Response, buf: Buffer, contentType: string): void {
  res.setHeader('Accept-Ranges', 'bytes');
  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string') {
    const range = parseRange(rangeHeader, buf.length);
    if (range === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${buf.length}`);
      res.status(416).json({ error: 'Requested range not satisfiable' } satisfies ApiError);
      return;
    }
    if (range) {
      res.status(206);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${buf.length}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
      res.end(buf.subarray(range.start, range.end + 1));
      return;
    }
  }
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(buf.length));
  res.end(buf);
}

/** Pick http/https transport for a stream URL (local fake upstreams use http). */
function upstreamGet(
  url: string,
  headers: Record<string, string>,
  cb: (res: IncomingMessage) => void,
): ClientRequest {
  if (url.startsWith('http://')) {
    return http.get(url, { headers }, cb);
  }
  return https.get(url, { headers }, cb);
}

/**
 * Streams the signed upstream URL to the client, relaying status/headers and
 * forwarding Range. Uses node:https (not fetch/undici, which Yandex's edge
 * fingerprint-blocks) and follows a couple of redirects.
 *
 * Client disconnect / session teardown destroys the upstream and resolves
 * normally — an interrupted switch is an expected end, not an error.
 */
function proxyStream(req: Request, res: Response, url: string, redirectsLeft = 3): Promise<void> {
  const headers: Record<string, string> = { 'User-Agent': 'Yandex-Music-API' };
  if (typeof req.headers.range === 'string') headers['Range'] = req.headers.range;
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve();
    };
    const upstream = upstreamGet(url, headers, (u: IncomingMessage) => {
      // Connected: cancel the connect timeout so the stream may idle while the
      // browser buffers ahead and pauses reading (backpressure) — a long idle is
      // normal for audio playback and must NOT kill the upstream.
      upstream.setTimeout(0);
      const status = u.statusCode ?? 502;
      // Follow redirects (some audio hosts 302 to a CDN edge).
      if (status >= 300 && status < 400 && u.headers.location && redirectsLeft > 0) {
        u.resume();
        settled = true;
        proxyStream(req, res, new URL(u.headers.location, url).toString(), redirectsLeft - 1).then(
          resolve,
          reject,
        );
        return;
      }
      if (status !== 200 && status !== 206 && status !== 416) {
        u.resume();
        finish(new UpstreamError(status === 401 || status === 403 ? status : 502, `Audio host responded ${status}`));
        return;
      }
      res.status(status);
      for (const name of ['content-type', 'content-length', 'content-range'] as const) {
        const value = u.headers[name];
        if (value) res.setHeader(name, value);
      }
      if (!u.headers['content-type']) res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Accept-Ranges', u.headers['accept-ranges'] ?? 'bytes');
      if (status === 416) {
        u.resume();
        res.end();
        finish();
        return;
      }
      // Client went away OR the session manager destroyed the response on
      // switch: drop the upstream. This is a normal end, not an error.
      res.on('close', () => {
        u.destroy();
        finish();
      });
      u.on('error', () => finish());
      u.on('end', () => finish());
      u.pipe(res);
    });
    upstream.on('error', (err) =>
      finish(new UpstreamError(502, `Could not reach audio host: ${errorMessage(err)}`)),
    );
    upstream.setTimeout(15_000, () => upstream.destroy(new Error('audio host connect timed out')));
  });
}
