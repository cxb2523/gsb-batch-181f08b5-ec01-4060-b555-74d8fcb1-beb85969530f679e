/**
 * Deterministic, offline fake of the server's Yandex client surface
 * (server/src/yandex.ts) for the acceptance suite.
 *
 * Every call is recorded so the tests can prove WHICH token/account a request
 * was forwarded with, and `setAuthRejected(true)` reproduces a stored token
 * expiring (upstream 401/403) without any network access.
 */
import { UpstreamError } from '../../server/src/yandex';
import type { Track, WaveResponse } from '../../shared/types';
import type { YandexApi } from '../../server/src/app';

export interface RecordedFeedback {
  token: string;
  event: string;
  trackId: string;
  batchId: string | null;
  totalPlayedSeconds?: number;
}

export interface RecordedLike {
  token: string;
  uid: number;
  trackId: string;
  liked: boolean;
}

export interface FakeYandex {
  api: Partial<YandexApi>;
  feedbackCalls: RecordedFeedback[];
  likeCalls: RecordedLike[];
  searchTokens: string[];
  validateTokens: string[];
  setAuthRejected(on: boolean): void;
  isAuthRejected(): boolean;
  /** Override the next /api/wave upstream call (e.g. a deferred late batch). */
  setWaveHandler(handler: ((token: string, after?: string) => Promise<WaveResponse>) | null): void;
  /** URL returned by resolveStreamUrl for the 'y-stream' test track. */
  setStreamUrl(url: string): void;
}

export function yandexTracks(prefix: string): Track[] {
  return [
    {
      id: `${prefix}-hit-1`,
      title: `${prefix} Hit Song`,
      artist: 'Fake Artist',
      album: 'Fake Album',
      durationMs: 210_000,
      bitrateKbps: null,
    },
    {
      id: `${prefix}-hit-2`,
      title: `${prefix} Second Song`,
      artist: 'Fake Band',
      album: null,
      durationMs: 185_000,
      bitrateKbps: null,
    },
  ];
}

export function createFakeYandex(): FakeYandex {
  const feedbackCalls: RecordedFeedback[] = [];
  const likeCalls: RecordedLike[] = [];
  const searchTokens: string[] = [];
  const validateTokens: string[] = [];
  let authRejected = false;
  let waveHandler: ((token: string, after?: string) => Promise<WaveResponse>) | null = null;
  let streamUrl = 'https://audio.example.invalid/y-stream.mp3';

  const authError = (): UpstreamError => new UpstreamError(401, 'Yandex rejected the stored token');

  const api: Partial<YandexApi> = {
    async validateToken(token: string) {
      validateTokens.push(token);
      if (token === 'alice-token') return { login: 'alice', uid: 1001 };
      if (token === 'bob-token') return { login: 'bob', uid: 2002 };
      return null; // any other token is "invalid"
    },
    async searchTracks(token: string, q: string) {
      searchTokens.push(token);
      if (authRejected) throw authError();
      return yandexTracks(`y(${q || 'empty'})`);
    },
    async resolveStreamUrl(_token: string, id: string) {
      if (authRejected) throw authError();
      if (id === 'y-stream') return streamUrl;
      return `https://audio.example.invalid/${encodeURIComponent(id)}.mp3`;
    },
    async getBitrate() {
      return 320;
    },
    async fetchWave(token: string, after?: string) {
      if (authRejected) throw authError();
      if (waveHandler) return waveHandler(token, after);
      return { tracks: yandexTracks('wave'), sessionId: 'batch-default' };
    },
    async sendWaveFeedback(token, event, trackId, batchId, totalPlayedSeconds) {
      // Mirrors the real client: best-effort, never throws.
      feedbackCalls.push({ token, event, trackId, batchId: batchId ?? null, totalPlayedSeconds });
    },
    async fetchPlaylists(_token: string, _uid: number) {
      return [
        { id: 'liked', title: 'Liked tracks', trackCount: 2 },
        { id: 'pl-alice', title: 'Alice Mix', trackCount: 3 },
      ];
    },
    async fetchPlaylistTracks() {
      return yandexTracks('playlist');
    },
    async fetchLikedIds() {
      return ['y-like-1', 'y-like-2'];
    },
    async likeTrack(token: string, uid: number, trackId: string, liked: boolean) {
      likeCalls.push({ token, uid, trackId, liked });
    },
    async createPlaylist(_token: string, _uid: number, title: string, trackIds?: string[]) {
      return { id: 'pl-new', title, trackCount: trackIds?.length ?? 0 };
    },
    async addToPlaylist(_token: string, _uid: number, id: string, _trackIds: string[]) {
      return { id, title: 'Alice Mix', trackCount: 4 };
    },
  };

  return {
    api,
    feedbackCalls,
    likeCalls,
    searchTokens,
    validateTokens,
    setAuthRejected(on: boolean) {
      authRejected = on;
    },
    isAuthRejected() {
      return authRejected;
    },
    setWaveHandler(handler) {
      waveHandler = handler;
    },
    setStreamUrl(url: string) {
      streamUrl = url;
    },
  };
}
