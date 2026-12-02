import { getMusicPlayerInstance } from "@/app/stores/adapters";
import { getAppCoreInstance } from "@/app/stores/AppCoreImpl";
import { seekToProgress } from "@/app/use-cases";
import { tryResolveCurrentTrackAudio } from "@/app/use-cases/current-track-audio";
import { decodeWaveformForCurrentTrack } from "@/app/use-cases/decode-waveform";
import { PLUME_CONSTANTS } from "@/domain/plume";
import { PLUME_CSS_CLASSES, PLUME_ELEM_SELECTORS } from "@/infra/elements/plume";
import { getString } from "@/shared/i18n";

// Peaks are cached per track and survive clearWaveform (track navigation back reuses the cache).
// The key is the track's identity, so a cache entry can never leak from one track position
// (or one page/collection) to another that happens to share the same ordinal.
const peaksCache = new Map<string, Float32Array>();

// In-flight decodes, keyed by track identity. Repeated triggers for the same track (e.g. the
// player canvas and the fullscreen clone) share one fetch/decode instead of fetching again.
const pendingDecodes = new Map<string, Promise<Float32Array | null>>();

// Requests are isolated by (track identity × generation). `activeTrackKey` follows the track
// loaded in the player; whenever it changes, `decodeGeneration` is bumped so results captured
// for the previous track are discarded — no cache write, no store change, no redraw.
let activeTrackKey: string | null = null;
let decodeGeneration = 0;

// Per-canvas ownership token: the latest trigger (or clear) owns the canvas. Older completions
// must not touch its classes, aria label, or pixels.
let canvasTokenSeq = 0;
const canvasRequestTokens = new WeakMap<HTMLCanvasElement, number>();

export const clearPeaksCache = (): void => {
  peaksCache.clear();
  pendingDecodes.clear();
  activeTrackKey = null;
  decodeGeneration += 1; // invalidates any decode still in flight
};

/**
 * Builds the cache/request key for the track currently loaded in the player.
 * The track URL is the primary identity so a cache entry cannot collide between different
 * tracks, pages or collections that reuse the same ordinal. The track counter is only a
 * best-effort fallback for environments where the audio adapter is unavailable (e.g. tests).
 */
const getCacheKey = (): string => {
  const info = tryResolveCurrentTrackAudio();
  if (info?.trackUrl) return `url:${info.trackUrl}`;

  const { trackNumber } = getAppCoreInstance().getState();
  return trackNumber != null ? `num:${trackNumber}` : "num:unknown";
};

export const createWaveformCanvas = (): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.id = PLUME_ELEM_SELECTORS.waveformCanvas.split("#")[1];
  canvas.ariaLabel = getString("ARIA__WAVEFORM_CANVAS");

  const { featureFlags } = getAppCoreInstance().getState();
  const isEnabled = featureFlags.waveform;
  if (!isEnabled) canvas.classList.add(PLUME_CSS_CLASSES.featureHidden);

  return canvas;
};

export const renderWaveform = (
  canvas: HTMLCanvasElement,
  peaks: Float32Array,
  progressFraction: number,
  accentColor: string
): void => {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const width = canvas.offsetWidth;
  const height = canvas.offsetHeight;
  if (width === 0 || height === 0) return;

  canvas.width = width;
  canvas.height = height;

  ctx.clearRect(0, 0, width, height);

  const peakCount = peaks.length;
  const columnWidth = width / peakCount;

  for (let i = 0; i < peakCount; i++) {
    const barHeight = height * 0.1 + (peaks[i] as number) * height * 0.9;
    const x = i * columnWidth;

    ctx.fillStyle = i / peakCount < progressFraction ? accentColor : "rgba(128,128,128,0.35)";
    ctx.fillRect(x, height - barHeight, Math.max(columnWidth - 1, 1), barHeight);
  }
};

export const triggerWaveformDecode = async (canvas: HTMLCanvasElement): Promise<void> => {
  const appState = getAppCoreInstance().getState();

  if (!appState.featureFlags.waveform) {
    canvasRequestTokens.delete(canvas); // revoke any in-flight draw for this canvas
    canvas.classList.add(PLUME_CSS_CLASSES.featureHidden);
    return;
  }

  const cacheKey = getCacheKey();

  // Track identity changed: bump the generation so any decode still in flight for the
  // previous track is invalidated (no cache write, no draw), even before this one resolves.
  if (cacheKey !== activeTrackKey) {
    activeTrackKey = cacheKey;
    decodeGeneration += 1;
  }
  const generation = decodeGeneration;

  // This trigger takes ownership of the canvas; an older decode on the same canvas must not
  // later overwrite its classes, aria label or pixels.
  const token = ++canvasTokenSeq;
  canvasRequestTokens.set(canvas, token);

  // Fast path: peaks already cached for this track — skip decode and render immediately.
  if (peaksCache.has(cacheKey)) {
    canvas.classList.remove(PLUME_CSS_CLASSES.waveformLoading);
    canvas.classList.remove(PLUME_CSS_CLASSES.featureHidden);
    const progressFraction =
      appState.currentTime != null && appState.duration ? appState.currentTime / appState.duration : 0;
    renderWaveform(canvas, peaksCache.get(cacheKey)!, progressFraction, getAccentColor());
    return;
  }

  if (appState.duration > PLUME_CONSTANTS.WAVEFORM_MAX_DURATION_SECONDS) {
    canvas.classList.add(PLUME_CSS_CLASSES.featureHidden);
    return;
  }

  // Show loading state while decode runs (CSS pulse + aria label; no canvas drawing)
  canvas.classList.remove(PLUME_CSS_CLASSES.featureHidden);
  canvas.classList.add(PLUME_CSS_CLASSES.waveformLoading);
  canvas.ariaLabel = getString("ARIA__WAVEFORM_CANVAS__LOADING");

  // Reuse an in-flight decode for this track (e.g. the fullscreen clone shares the fetch).
  let decodePromise = pendingDecodes.get(cacheKey);
  if (!decodePromise) {
    decodePromise = decodeWaveformForCurrentTrack();
    pendingDecodes.set(cacheKey, decodePromise);
    void decodePromise.finally(() => {
      if (pendingDecodes.get(cacheKey) === decodePromise) pendingDecodes.delete(cacheKey);
    });
  }

  let peaks: Float32Array | null;
  try {
    peaks = await decodePromise;
  } catch {
    peaks = null; // treat a rejected decode the same as a failed one
  }

  // Another trigger or a clear took ownership of this canvas while we were waiting.
  if (canvasRequestTokens.get(canvas) !== token) return;
  canvasRequestTokens.delete(canvas);

  canvas.classList.remove(PLUME_CSS_CLASSES.waveformLoading);
  canvas.ariaLabel = getString("ARIA__WAVEFORM_CANVAS");

  // The player moved to another track during the decode: discard the result entirely.
  if (!isCurrentRequest(cacheKey, generation)) {
    canvas.classList.add(PLUME_CSS_CLASSES.featureHidden);
    return;
  }
  if (!peaks) {
    canvas.classList.add(PLUME_CSS_CLASSES.featureHidden);
    return;
  }

  peaksCache.set(cacheKey, peaks);

  const newAppState = getAppCoreInstance().getState();
  const progressFraction = !!newAppState.duration ? newAppState.currentTime / newAppState.duration : 0;

  renderWaveform(canvas, peaks, progressFraction, getAccentColor());
};

// A request is still current when the player is still on the same track and no newer
// generation was started since it was issued.
const isCurrentRequest = (trackKey: string, generation: number): boolean =>
  generation === decodeGeneration && trackKey === activeTrackKey && trackKey === getCacheKey();

export const clearWaveform = (canvas: HTMLCanvasElement): void => {
  // Revoke this canvas's ownership so any in-flight decode cannot draw or cache its result.
  canvasRequestTokens.delete(canvas);
  // Peaks cache is preserved — navigation back to this track skips the decode.

  canvas.classList.remove(PLUME_CSS_CLASSES.waveformLoading);
  canvas.classList.add(PLUME_CSS_CLASSES.featureHidden);
  canvas.ariaLabel = getString("ARIA__WAVEFORM_CANVAS");

  const ctx = canvas.getContext("2d");
  ctx?.clearRect(0, 0, canvas.width, canvas.height);
};

export const attachWaveformSeekHandler = (canvas: HTMLCanvasElement): void => {
  canvas.addEventListener("click", (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekToProgress(
      fraction * PLUME_CONSTANTS.PROGRESS_SLIDER_GRANULARITY,
      getAppCoreInstance(),
      getMusicPlayerInstance()
    );
  });
};

export const syncWaveformPlayhead = (canvas: HTMLCanvasElement, progressFraction: number): void => {
  const peaks = peaksCache.get(getCacheKey());
  if (!peaks) return;

  renderWaveform(canvas, peaks, progressFraction, getAccentColor());
};

// Reads the Bandcamp accent color from the CSS custom property set on :root.
const getAccentColor = (): string => {
  const plumeVersion = document.querySelector(PLUME_ELEM_SELECTORS.headerLogoVersion) as HTMLParagraphElement | null;
  const versionColor = plumeVersion ? getComputedStyle(plumeVersion).color : null;
  return versionColor || "#ffffff";
};
