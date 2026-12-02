import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

vi.mock('howler', async () => {
  const { createMockHowl } = await import('./mocks');
  return {
    Howl: vi.fn().mockImplementation(function () {
      return createMockHowl();
    }),
    Howler: { ctx: { state: 'running' }, noAudio: false },
  };
});

import { Howl } from 'howler';
import {
  claimSound,
  cleanupUnusedSound,
  freeSound,
  registerSounds,
  resolveSoundUrl,
  __resetForTesting,
} from '../../src/runtime';
import { SoundPack } from '../../src/packs';

const PACK = 'local';
const SOUND = 'local/click';

/** Blob tagged with a version so tests can tell which download a player was built from. */
const blobVersions = new WeakMap<object, string>();
function taggedBlob(version: string): Blob {
  const blob = new Blob([version], { type: 'audio/mpeg' });
  blobVersions.set(blob, version);
  return blob;
}

const createObjectURL = vi.fn((blob: Blob) => `blob:${blobVersions.get(blob) ?? 'unknown'}`);
const revokeObjectURL = vi.fn();

const packWith = (src: string): SoundPack => ({ name: PACK, baseUrl: 'https://cdn.example.com', sounds: { click: { src } } });

/** URL a tagged blob was exposed under, as stored on the created Howl's `src` option. */
function playerBlobVersion(callIndex: number): string {
  const options = vi.mocked(Howl).mock.calls[callIndex][0] as { src: string[] };
  return options.src[0].replace('blob:', '');
}

/** Mock fetch that answers per-URL; unmatched URLs behave like a missing local file. */
function stubFetch(routes: Record<string, () => unknown>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const handler = routes[url];
      if (handler) return handler();
      return { ok: false, status: 404, headers: new Headers() };
    })
  );
  return calls;
}

/** Let pending microtasks run until `url` has been requested (the pack fetch is async after the local HEAD). */
async function waitForFetch(calls: string[], url: string) {
  for (let i = 0; i < 50 && !calls.includes(url); i++) await Promise.resolve();
  expect(calls).toContain(url);
}

const okResponse = (blob: Blob) => ({ ok: true, status: 200, blob: () => Promise.resolve(blob), headers: new Headers() });

beforeEach(() => {
  vi.clearAllMocks();
  __resetForTesting();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('registerSounds invalidates players for changed URLs', () => {
  it('replays from the new URL after the pack is updated', async () => {
    stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));

    const player = await claimSound(SOUND);
    expect(playerBlobVersion(0)).toBe('v1');

    const fetchCalls = stubFetch({ 'https://cdn.example.com/v2.mp3': () => okResponse(taggedBlob('v2')) });
    registerSounds(packWith('v2.mp3'));

    // The old player is stopped, unloaded and its object URL revoked.
    expect(player.stop).toHaveBeenCalled();
    expect(player.unload).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:v1');

    // The next play gets a fresh player built from the new download.
    const fresh = await claimSound(SOUND);
    expect(fresh).not.toBe(player);
    expect(Howl).toHaveBeenCalledTimes(2);
    expect(playerBlobVersion(1)).toBe('v2');
    expect(fetchCalls).toContain('https://cdn.example.com/v2.mp3');
  });

  it('invalidates the loop player as well as the normal one', async () => {
    stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));

    const once = await claimSound(SOUND);
    const loop = await claimSound(SOUND, { loop: true });
    expect(once).not.toBe(loop);

    registerSounds(packWith('v2.mp3'));

    for (const player of [once, loop]) {
      expect(player.stop).toHaveBeenCalled();
      expect(player.unload).toHaveBeenCalled();
    }
    // Each player had its own object URL, both revoked.
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('does not touch players when the pack is registered again unchanged', async () => {
    stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));
    const player = await claimSound(SOUND);

    registerSounds(packWith('v1.mp3'));

    expect(player.stop).not.toHaveBeenCalled();
    expect(player.unload).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(await claimSound(SOUND)).toBe(player);
  });
});

describe('concurrent first requests', () => {
  it('downloads once and creates a single player', async () => {
    const fetchCalls = stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));

    const players = await Promise.all([
      claimSound(SOUND),
      claimSound(SOUND),
      claimSound(SOUND),
      claimSound(SOUND, { loop: true }),
      claimSound(SOUND, { loop: true }),
    ]);

    expect(Howl).toHaveBeenCalledTimes(2); // one normal player, one loop player
    expect(players[0]).toBe(players[1]);
    expect(players[0]).toBe(players[2]);
    expect(players[3]).toBe(players[4]);
    expect(fetchCalls.filter((url) => url === 'https://cdn.example.com/v1.mp3')).toHaveLength(1);
  });
});

describe('a pack update while a download is in flight', () => {
  it('rejects the stale request and never caches its data', async () => {
    let resolveOld!: (response: unknown) => void;
    const oldDownload = new Promise((resolve) => {
      resolveOld = resolve;
    });
    const oldFetchCalls = stubFetch({ 'https://cdn.example.com/v1.mp3': () => oldDownload });
    registerSounds(packWith('v1.mp3'));

    const staleClaim = claimSound(SOUND);
    // Wait until the v1 download has actually started before updating the pack.
    await waitForFetch(oldFetchCalls, 'https://cdn.example.com/v1.mp3');

    // The pack changes while the v1 download is still pending.
    const newFetchCalls = stubFetch({ 'https://cdn.example.com/v2.mp3': () => okResponse(taggedBlob('v2')) });
    registerSounds(packWith('v2.mp3'));

    // The old download now completes; its result must not be used or cached.
    resolveOld(okResponse(taggedBlob('v1')));
    await expect(staleClaim).rejects.toThrow(/was updated while it was loading/);

    // Nothing was built from the stale blob...
    expect(createObjectURL).not.toHaveBeenCalled();

    // ...and a fresh request downloads the new URL and builds its player from it.
    const fresh = await claimSound(SOUND);
    expect(fresh).toBeDefined();
    expect(playerBlobVersion(0)).toBe('v2');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(newFetchCalls).toContain('https://cdn.example.com/v2.mp3');
    expect(resolveSoundUrl(SOUND)).toBe('https://cdn.example.com/v2.mp3');
  });

  it('retries the download after the stale one was discarded', async () => {
    let rejectOld!: (error: unknown) => void;
    const oldDownload = new Promise((_, reject) => {
      rejectOld = reject;
    });
    const oldFetchCalls = stubFetch({ 'https://cdn.example.com/v1.mp3': () => oldDownload });
    registerSounds(packWith('v1.mp3'));

    const staleClaim = claimSound(SOUND);
    staleClaim.catch(() => { /* asserted below */ });
    await waitForFetch(oldFetchCalls, 'https://cdn.example.com/v1.mp3');

    stubFetch({ 'https://cdn.example.com/v2.mp3': () => okResponse(taggedBlob('v2')) });
    registerSounds(packWith('v2.mp3'));
    rejectOld(new Error('network'));
    await expect(staleClaim).rejects.toThrow();

    const fresh = await claimSound(SOUND);
    expect(fresh).toBeDefined();
    expect(playerBlobVersion(0)).toBe('v2');
  });
});

describe('freeSound', () => {
  it('releases the player once the last subscription is gone and it is not playing', async () => {
    stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));

    const player = await claimSound(SOUND);
    freeSound(SOUND);

    expect(player.unload).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:v1');

    // The cache entry is gone, so the next claim creates a new player.
    await claimSound(SOUND);
    expect(Howl).toHaveBeenCalledTimes(2);
  });

  it('keeps a playing player alive', async () => {
    stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));

    const player = await claimSound(SOUND);
    player.playing.mockReturnValue(true);
    freeSound(SOUND);

    expect(player.unload).not.toHaveBeenCalled();

    // Once playback stopped, the next release cleans it up.
    player.playing.mockReturnValue(false);
    freeSound(SOUND);
    expect(player.unload).toHaveBeenCalled();
  });

  it('does not delete the replacement entry when the old owner releases its player', async () => {
    stubFetch({ 'https://cdn.example.com/v1.mp3': () => okResponse(taggedBlob('v1')) });
    registerSounds(packWith('v1.mp3'));
    const oldPlayer = await claimSound(SOUND);

    stubFetch({ 'https://cdn.example.com/v2.mp3': () => okResponse(taggedBlob('v2')) });
    registerSounds(packWith('v2.mp3'));
    const newPlayer = await claimSound(SOUND);
    expect(newPlayer).not.toBe(oldPlayer);

    // The old owner unmounts and releases its (already invalidated) player.
    freeSound(SOUND);

    // The replacement is still cached and subscribed; it was not unloaded by the stale release.
    expect(newPlayer.unload).not.toHaveBeenCalled();
    expect(await claimSound(SOUND)).toBe(newPlayer);
    expect(Howl).toHaveBeenCalledTimes(2);
  });

  it('is a no-op for an unknown sound', () => {
    cleanupUnusedSound('nonexistent');
    freeSound('nonexistent');
  });
});

describe('built-in sounds', () => {
  it('still resolve against the CDN and ignore pack registrations', () => {
    registerSounds(packWith('v1.mp3'));
    expect(resolveSoundUrl('ui/toggle_on')).toContain('/ui/toggle_on');
  });
});
