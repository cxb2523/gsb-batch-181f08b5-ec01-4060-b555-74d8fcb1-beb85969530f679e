import { Howl, Howler } from "howler";
import manifest from "./manifest.json";
import {
  __resetPacksForTesting,
  addPack,
  CustomSoundNames,
  getPackSoundUrl,
  isPackSoundName,
  RegisterSoundsOptions,
  SoundPack,
} from "./packs";
import { AudioPermissionStatus, LibrarySoundName, SoundOptions } from "./types";

/**
 * A built-in sound, a sound from a registered pack, or the URL of an MP3 file.
 * (`string & {}` keeps editor autocompletion for the known names.)
 */
// eslint-disable-next-line @typescript-eslint/ban-types
export type SoundName = LibrarySoundName | keyof CustomSoundNames | (string & {});

export function isLibrarySoundName(name: any): name is LibrarySoundName {
  return name in manifest.sounds;
}

// Default CDN base URL
let cdnBaseUrl = "https://reactsounds.sfo3.cdn.digitaloceanspaces.com/v1";

// Global sound enabled state
let soundEnabledGlobal = true;

// Global event listeners for sound state changes
const soundStateListeners: Array<(enabled: boolean) => void> = [];

// Track if we've already set up audio context unlocking
let audioUnlockInitialized = false;

/**
 * Set a custom CDN base URL
 */
export function setCDNUrl(url: string): void {
  cdnBaseUrl = url;
}

/**
 * Get the CDN base URL
 */
export function getCDNUrl(): string {
  return cdnBaseUrl;
}

/**
 * Cache of preloaded sound blobs to avoid HTML5 audio pool exhaustion.
 * Each entry remembers the registration generation it was downloaded for, so a download that was
 * still in flight when a pack was updated can never be stored as if it belonged to the new pack.
 */
interface BlobCacheEntry {
  generation: number;
  promise: Promise<Blob>;
}

const soundBlobCache: Record<string, BlobCacheEntry> = {};

/**
 * Monotonic generation per sound name. It is bumped whenever a registered pack changes the URL of
 * a sound, invalidating every cache entry (and any download) created for the previous generation.
 */
const soundGenerations: Record<string, number> = {};

/**
 * Outstanding claims per cache key, recorded in claim order together with the generation of the
 * player that was claimed. When a pack update invalidates a player, its remaining claims stay in
 * this log; releasing them later is a no-op, so the releases can never fall through to (and free)
 * the player that replaced it.
 */
const claimGenerations: Record<string, number[]> = {};

// TODO: turn "subscriptions" into a list of ids for better lock tracking
export type HowlEntry = { instance: Howl; subscriptions: number; generation: number; objectUrl: string };

/**
 * Cache of created Howl instances (only created when actually played)
 */
const howlInstanceCache: Record<string, HowlEntry> = {};

/**
 * Which player a sound uses. Sounds play through an <audio> element (Howler's html5 mode), except
 * looped plays: those use Web Audio, which repeats the decoded sound without the short pause an
 * <audio> element makes every time it restarts. A sound that is played both ways gets one of each.
 */
export interface PlayerOptions {
  loop?: boolean;
}

const cacheKey = (name: SoundName, { loop = false }: PlayerOptions = {}) => (loop ? `${name}\u0000loop` : name);

/**
 * Current registration generation of a sound. Changes when its pack URL changes.
 */
function getGeneration(name: SoundName): number {
  return soundGenerations[name] ?? 0;
}

/**
 * Registration generation of a sound. Players obtained before a pack update are stale and must be
 * claimed again; hooks use this to notice that their player was invalidated.
 * @internal
 */
export function getSoundGeneration(name: SoundName): number {
  return getGeneration(name);
}

/**
 * Fetch (or reuse) the blob for a sound. The promise only resolves while the sound's registration
 * generation is still the one that started the download; if the pack changes mid-download the
 * promise rejects (and nothing is cached), so callers never receive stale audio.
 */
function getSoundBlob(name: SoundName, generation: number): Promise<Blob> {
  const cached = soundBlobCache[name];
  if (cached && cached.generation === generation) return cached.promise;

  const promise = fetchSoundBlob(name).then(
    (blob) => {
      if (getGeneration(name) !== generation) {
        if (soundBlobCache[name]?.promise === promise) delete soundBlobCache[name];
        throw new Error(`Sound "${name}" was updated while it was loading`);
      }
      return blob;
    },
    (error) => {
      // A failed download must not poison the cache; the next play retries.
      if (soundBlobCache[name]?.promise === promise) delete soundBlobCache[name];
      throw error;
    }
  );

  soundBlobCache[name] = { generation, promise };
  return promise;
}

/**
 * Make a sound loader function that first tries local files then falls back to CDN
 */
export function makeRemoteSound(name: SoundName, options?: PlayerOptions): () => Promise<HowlEntry> {
  return async () => createOrGetHowlInstance(name, options);
}

export async function claimSound(name: SoundName, options?: PlayerOptions): Promise<Howl> {
  const entry = await makeRemoteSound(name, options)();
  entry.subscriptions += 1;

  // Remember which generation this claim belongs to, so freeSound can tell a claim on the current
  // player from one on a player that a pack update has since replaced.
  const key = cacheKey(name, options);
  (claimGenerations[key] ??= []).push(entry.generation);

  return entry.instance;
}

export function freeSound(name: SoundName, options?: PlayerOptions) {
  const key = cacheKey(name, options);

  // Claims are recorded in claim order with the generation of the player they were made on.
  // A claim whose player was replaced by a pack update is orphaned: releasing it is a no-op and
  // must not fall through to free the replacement player.
  const claims = claimGenerations[key];
  if (claims && claims.length > 0) {
    const generation = claims.shift() as number;
    if (claims.length === 0) delete claimGenerations[key];

    const entry = howlInstanceCache[key];
    if (entry && entry.generation === generation) {
      if (entry.subscriptions > 0) {
        entry.subscriptions -= 1;
        cleanupUnusedSound(key);
      }
    }
    return null;
  }

  // No tracked claim (e.g. a caller freeing a sound it never claimed); keep the old behaviour.
  const entry = howlInstanceCache[key];
  if (entry && entry.subscriptions > 0) entry.subscriptions -= 1;

  cleanupUnusedSound(key);

  return null;
}

/**
 * Fetches sound data as a blob, from local filesystem or CDN
 */
export async function fetchSoundBlob(name: SoundName): Promise<Blob> {
  try {
    // Try to fetch from local first
    const localPath = await getLocalSoundPath(name);
    if (localPath) {
      const response = await fetch(localPath);
      if (response.ok) return await response.blob();
    }
  } catch (error) {
    console.warn(`Error loading local sound "${name}", falling back to CDN:`, error);
  }

  const packUrl = getPackSoundUrl(name);
  if (packUrl) {
    const response = await fetch(packUrl);
    if (!response.ok) throw new Error(`Failed to fetch sound "${name}" from ${packUrl} (HTTP ${response.status})`);
    return await response.blob();
  }

  if (!isLibrarySoundName(name)) {
    throw new Error(
      `Failed to load custom sound "${name}". ` +
        "If this is a URL on another domain, make sure it serves an MP3 file with CORS headers (Access-Control-Allow-Origin)."
    );
  }

  // Fall back to CDN
  const soundInfo = manifest.sounds[name];
  const soundUrl = `${cdnBaseUrl}/${soundInfo.src}`;

  const response = await fetch(soundUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch sound "${name}" from CDN`);
  }

  return await response.blob();
}

/**
 * Register a sound pack so its sounds can be played by name, e.g. `useSound("my-ui-pack/save")`.
 * Registering the same pack again is a no-op; registering a changed pack updates its sounds.
 */
export function registerSounds(pack: SoundPack, options?: RegisterSoundsOptions): void {
  for (const name of addPack(pack, options)) {
    // A sound whose URL changed gets a new generation. Everything cached under the old URL (blob,
    // downloaded data, players) is now stale.
    soundGenerations[name] = getGeneration(name) + 1;
    delete soundBlobCache[name];
    invalidatePlayers(name);
  }
}

/**
 * Stop and release every player (normal and looped) cached for a sound. This is what makes audio
 * that is already playing switch to silence rather than keep playing the old blob, and lets the
 * object URL be revoked exactly once.
 */
function invalidatePlayers(name: SoundName): void {
  for (const loop of [false, true]) {
    const key = cacheKey(name, { loop });
    const entry = howlInstanceCache[key];
    if (!entry) continue;

    delete howlInstanceCache[key];

    // Outstanding claims for this player stay in the claim log; freeing them later won't match the
    // replacement's generation and is therefore ignored.
    const { instance, objectUrl } = entry;
    instance.stop();
    URL.revokeObjectURL(objectUrl);
    instance.unload();
  }
}

/**
 * Resolve the URL a sound is loaded from (ignoring locally downloaded copies).
 */
export function resolveSoundUrl(name: SoundName): string {
  if (isLibrarySoundName(name)) return `${cdnBaseUrl}/${manifest.sounds[name].src}`;
  return getPackSoundUrl(name) ?? name;
}

/**
 * Creates a Howl instance from a cached blob or fetches it if needed
 */
async function createOrGetHowlInstance(name: SoundName, options?: PlayerOptions): Promise<HowlEntry> {
  const key = cacheKey(name, options);
  // Return existing instance if available
  const existing = howlInstanceCache[key];
  if (existing) return existing;

  // The generation observed before the download. If the pack changes while we wait, this request
  // fails instead of caching a player for the old URL.
  const generation = getGeneration(name);
  const blob = await getSoundBlob(name, generation);

  // Return the player if another call created it while the blob was loading
  const created = howlInstanceCache[key];
  if (created) return created;

  // Another registration may have replaced the sound (and its generation) while we waited.
  if (getGeneration(name) !== generation) {
    throw new Error(`Sound "${name}" was updated while it was loading`);
  }

  // Create object URL from blob
  const objectUrl = URL.createObjectURL(blob);

  // Create new Howl instance
  const howl = new Howl({
    src: [objectUrl],
    format: ["mp3"],
    // <audio> streams and keeps memory low; Web Audio (for loops) decodes the whole sound, so it can
    // repeat it without a gap
    html5: !options?.loop,
  });

  // Store in cache. The object URL is tracked on the entry (not via Howler's `onload`) so it can be
  // revoked even if the player never loads.
  howlInstanceCache[key] = { instance: howl, subscriptions: 0, generation, objectUrl };

  return howlInstanceCache[key];
}

/**
 * Preload multiple sounds by fetching their data without creating Howl instances
 */
export function preloadSounds(names: SoundName[]): Promise<void[]> {
  return Promise.all(
    names.map(async (name) => {
      // Just ensure the blob is fetched but don't create a Howl instance yet
      const generation = getGeneration(name);
      await getSoundBlob(name, generation);
    })
  );
}

/**
 * Play a sound by name
 */
export async function playSound(name: SoundName, options?: SoundOptions): Promise<void> {
  if (!isSoundEnabled()) return;

  const player = options?.loop ? { loop: true } : undefined;
  const generation = getGeneration(name);
  const sound = await claimSound(name, player);
  let freed = false;

  if (options) {
    if (options.volume !== undefined) sound.volume(options.volume);
    if (options.rate !== undefined) sound.rate(options.rate);
    if (options.loop !== undefined) sound.loop(options.loop);
  }

  sound.on("end", () => {
    if (freed || options?.loop) return;
    freed = true;
    // Freeing a claim on a player that a pack update has since replaced is a no-op, so this is safe
    // even for an outdated player.
    freeSound(name, player);
  });

  sound.play();
  // A pack update may have replaced this player while it was being claimed. In that case the
  // player was stopped/unloaded by the update, so nothing stale is playing; release our claim.
  if (getGeneration(name) !== generation) freeSound(name, player);
}

/**
 * Check if sounds are enabled
 */
export function isSoundEnabled(): boolean {
  if (typeof window === "undefined") return false; // Server environment not supported
  return soundEnabledGlobal;
}

/**
 * Enable or disable all sounds
 * This is used internally by the SoundProvider
 */
export function setSoundEnabled(enabled: boolean): void {
  soundEnabledGlobal = enabled;

  // Store in localStorage for persistence
  if (typeof localStorage !== "undefined") localStorage.setItem("react-sounds-enabled", enabled ? "true" : "false");

  soundStateListeners.forEach((listener) => listener(enabled));
}

/**
 * Initialize the sound enabled state
 * Called at startup to load saved preference
 */
export function initSoundEnabledState(): void {
  if (typeof localStorage === "undefined") return;

  const savedPreference = localStorage.getItem("react-sounds-enabled");
  if (savedPreference !== null) {
    soundEnabledGlobal = savedPreference !== "false";
  }
}

/**
 * Subscribe to sound enabled state changes
 */
export function subscribeSoundState(callback: (enabled: boolean) => void): () => void {
  soundStateListeners.push(callback);

  // Return unsubscribe function
  return () => {
    const index = soundStateListeners.indexOf(callback);
    if (index !== -1) soundStateListeners.splice(index, 1);
  };
}

/**
 * Get the local path for a sound when using the offline mode
 */
export async function getLocalSoundPath(name: SoundName): Promise<string | null> {
  const isPack = isPackSoundName(name);
  if (!isLibrarySoundName(name) && !isPack) return name;

  const publicPath = `/sounds/${name}.mp3`;
  // Pack files that are already served locally are loaded directly by fetchSoundBlob
  if (isPack && getPackSoundUrl(name) === publicPath) return null;

  try {
    // Add a timeout of 300ms to quickly fall back to CDN if file isn't available
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300);

    const response = await fetch(publicPath, { method: "HEAD", signal: controller.signal });
    clearTimeout(timeoutId);

    if (!response.ok) return null;
    if (!response.headers.get("content-type")?.toLowerCase().startsWith("audio")) return null;

    return publicPath;
  } catch (_e) { /* local file not available */ }

  return null;
}

/**
 * Clean up unused Howl instances and blob cache entries
 * Call this when running into memory constraints
 */
export function cleanupUnusedSound(name: string): void {
  const entry = howlInstanceCache[name];
  if (!entry || entry.instance.playing() || entry.subscriptions > 0) return;

  URL.revokeObjectURL(entry.objectUrl);
  entry.instance.unload();
  delete howlInstanceCache[name];
}

/**
 * Unlock the audio context globally to allow playback without direct user interaction
 */
export async function unlockAudioContext(): Promise<void> {
  if (typeof window === "undefined" || !Howler.ctx) return;
  if (Howler.ctx.state !== "suspended") return;

  try {
    await Howler.ctx.resume();
  } catch (error) {
    console.warn("Failed to unlock audio context:", error);
  }
}

/**
 * Setup global event listeners to unlock audio context on user interaction
 * Can be called multiple times safely (will only set up listeners once)
 */
export function initAudioContextUnlock(): () => void {
  if (typeof window === "undefined" || audioUnlockInitialized) return () => { /* noop */ };

  audioUnlockInitialized = true;

  const events = ["click", "touchstart", "keydown"];

  const handleInteraction = () => {
    unlockAudioContext();
    events.forEach((event) => document.removeEventListener(event, handleInteraction));
  };

  events.forEach((event) => document.addEventListener(event, handleInteraction));

  // Return cleanup function
  return () => {
    events.forEach((event) => document.removeEventListener(event, handleInteraction));
  };
}

/**
 * Check the browser's audio permission status.
 * Uses AudioContext.state to determine if audio playback is allowed.
 */
export async function checkAudioPermission(): Promise<AudioPermissionStatus> {
  if (typeof window === "undefined") return "unavailable";
  if (Howler.noAudio) return "unavailable";

  let state: string;

  if (Howler.ctx) {
    state = Howler.ctx.state;
  } else {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return "unavailable";
      const tempCtx = new AudioCtx();
      state = tempCtx.state;
      await tempCtx.close().catch(() => { /* ignore close errors */ });
    } catch {
      return "unavailable";
    }
  }

  switch (state) {
    case "running":
      return "granted";
    case "suspended":
      return "prompt";
    default:
      return "unavailable";
  }
}

/**
 * Reset all module-level state for testing purposes.
 * @internal
 */
export function __resetForTesting(): void {
  cdnBaseUrl = "https://reactsounds.sfo3.cdn.digitaloceanspaces.com/v1";
  soundEnabledGlobal = true;
  soundStateListeners.length = 0;
  audioUnlockInitialized = false;
  for (const key of Object.keys(soundBlobCache)) delete soundBlobCache[key];
  for (const key of Object.keys(howlInstanceCache)) delete howlInstanceCache[key];
  for (const key of Object.keys(soundGenerations)) delete soundGenerations[key];
  for (const key of Object.keys(claimGenerations)) delete claimGenerations[key];
  __resetPacksForTesting();
}

// Initialize sound state
initSoundEnabledState();

// Initialize audio context unlocking if we're in a browser environment
if (typeof window !== "undefined") {
  initAudioContextUnlock();
}
