import { getTrackAudioInstance } from "@/app/stores/adapters";
import { getAppCoreInstance } from "@/app/stores/AppCoreImpl";
import {
  resolveCurrentTrackAudioInfo,
  tryGetTrackAudioInfos,
  tryResolveCurrentTrackUrl,
} from "@/app/use-cases/current-track-audio";
import { BPM_FETCH_ACTION, type BpmFetchResponse } from "@/domain/bpm-audio-messages";
import { coreActions } from "@/domain/ports/app-core";
import { inferBrowserApi } from "@/shared/browser";
import { AudioFetchError } from "@/shared/errors";
import { getString } from "@/shared/i18n";
import { CPL, logger } from "@/shared/logger";

const fetchAudioViaBackground = async (audioStreamUrl: string): Promise<ArrayBuffer> => {
  const browserApi = inferBrowserApi();
  const response = (await browserApi.runtime.sendMessage({
    action: BPM_FETCH_ACTION,
    url: audioStreamUrl,
  })) as BpmFetchResponse;

  if (!response?.ok || !response.data) {
    throw new AudioFetchError(response?.error ?? "Background audio fetch failed");
  }

  return new Uint8Array(response.data).buffer as ArrayBuffer;
};

const analyzeAudioBuffer = async (buffer: ArrayBuffer): Promise<number> => {
  const audioContext = new AudioContext();
  try {
    const decodedAudio = await audioContext.decodeAudioData(buffer);
    const { analyze } = await import("web-audio-beat-detector");
    return await analyze(decodedAudio);
  } finally {
    await audioContext.close();
  }
};

/**
 * Per-track request bookkeeping. Every detection run is tagged with the track it targets and
 * an incrementing generation; a result is only committed when neither has moved on.
 * Re-triggering the same track while a run is in flight reuses that run instead of refetching.
 */
interface TrackRequestState {
  generation: number;
  inFlight: Promise<void> | null;
  /** Whether the target track was the one playing when the run started (guards track switches). */
  wasCurrent: boolean;
}

const trackRequests = new Map<string, TrackRequestState>();

const getCurrentTrackUrl = (): string | null => {
  try {
    return tryResolveCurrentTrackUrl();
  } catch {
    return null;
  }
};

const isLatestRequest = (trackUrl: string, generation: number): boolean => {
  const state = trackRequests.get(trackUrl);
  return !!state && state.generation === generation;
};

/**
 * Ends the loading state of a run whose result will not be applied (superseded or the player
 * left its track). Only fires while the entry is still loading and no newer run owns it, so it
 * can never clobber a fresh detection or an already-resolved value.
 */
const endAbandonedLoading = (trackUrl: string, generation: number): void => {
  const state = trackRequests.get(trackUrl);
  if (state && state.generation !== generation) return;

  const entry = getAppCoreInstance().getState().trackBpms[trackUrl];
  if (!entry?.loading) return;

  // Finish the abandoned loading state without clobbering a previously known value.
  const appCore = getAppCoreInstance();
  if (entry.bpm != null) appCore.dispatch(coreActions.setTrackBpmSuccess(trackUrl, entry.bpm));
  else appCore.dispatch(coreActions.setTrackBpmError(trackUrl));
};

/** A run's result is stale when a newer run replaced it, or it was started for the track that
 * was playing and the player has since moved to another track. */
const isStaleResult = (trackUrl: string, generation: number, wasCurrent: boolean): boolean =>
  !isLatestRequest(trackUrl, generation) || (wasCurrent && trackUrl !== getCurrentTrackUrl());

const runDetectBpm = async (
  trackUrl: string,
  audioStreamUrl: string,
  generation: number,
  wasCurrent: boolean
): Promise<void> => {
  const appCore = getAppCoreInstance();
  const trackAudio = getTrackAudioInstance();

  appCore.dispatch(coreActions.setTrackBpmLoading(trackUrl));
  logger(CPL.INFO, getString("INFO__BPM__DETECT_START", [trackUrl]));

  try {
    const buffer = await fetchAudioViaBackground(audioStreamUrl);
    const bpm = await analyzeAudioBuffer(buffer);

    // Superseded by a newer run, or the player left this track while we were analyzing:
    // discard the result — no store write, no persistent cache write.
    if (isStaleResult(trackUrl, generation, wasCurrent)) {
      endAbandonedLoading(trackUrl, generation);
      return;
    }

    appCore.dispatch(coreActions.setTrackBpmSuccess(trackUrl, bpm));
    // Persist only once the value is confirmed to belong to the current request.
    await trackAudio.setCachedBpm(trackUrl, bpm);
    logger(CPL.INFO, getString("INFO__BPM__DETECT_SUCCESS", [String(Math.round(bpm * 10) / 10), trackUrl]));
  } catch (error) {
    if (isStaleResult(trackUrl, generation, wasCurrent)) {
      endAbandonedLoading(trackUrl, generation);
      return;
    }

    appCore.dispatch(coreActions.setTrackBpmError(trackUrl));
    logger(CPL.WARN, getString("WARN__BPM__DETECT_FAILED", [trackUrl]), error);
  }
};

export const detectBpmForTrack = async (trackUrl: string, audioStreamUrl: string): Promise<void> => {
  const appCore = getAppCoreInstance();
  const existing = appCore.getState().trackBpms[trackUrl];

  // Already resolved for this track — reuse the result instead of fetching the audio again.
  if (existing?.bpm != null && !existing.loading && !existing.error) return;

  const previous = trackRequests.get(trackUrl);
  // The same track is already being detected — join the existing run rather than refetching.
  if (previous?.inFlight) {
    await previous.inFlight;
    return;
  }

  const generation = (previous?.generation ?? 0) + 1;
  const state: TrackRequestState = { generation, inFlight: null, wasCurrent: trackUrl === getCurrentTrackUrl() };
  trackRequests.set(trackUrl, state);

  const inFlight = runDetectBpm(trackUrl, audioStreamUrl, generation, state.wasCurrent).finally(() => {
    const current = trackRequests.get(trackUrl);
    if (current?.generation === generation) current.inFlight = null;
  });

  state.inFlight = inFlight;
  await inFlight;
};

/**
 * Marks a track's in-flight detection as superseded so its late result is ignored, and ends
 * its loading state. Called when the player switches tracks so a stale detector cannot leave
 * a track pinned in "detecting" (or bleed into the new track's state).
 */
export const abandonBpmDetection = (trackUrl: string): void => {
  const state = trackRequests.get(trackUrl);
  if (!state?.inFlight) return;

  trackRequests.set(trackUrl, { generation: state.generation + 1, inFlight: null, wasCurrent: state.wasCurrent });
  endAbandonedLoading(trackUrl, state.generation + 1);
};

/** Same as {@link abandonBpmDetection}, resolving the track from the store's *previous* counter.
 * Only collection pages change tracks, so a single-track page is a no-op (avoids cancelling a
 * legitimate detection when the counter is merely first populated). */
export const abandonBpmDetectionForTrackNumber = (previousTrackNumberText: string | null): void => {
  const infos = tryGetTrackAudioInfos();
  if (infos.length <= 1) return;

  const previousTrack = resolveCurrentTrackAudioInfo(infos, previousTrackNumberText);
  if (previousTrack?.trackUrl) abandonBpmDetection(previousTrack.trackUrl);
};

/** Clears per-track request bookkeeping (test helper). */
export const clearBpmRequestState = (): void => {
  trackRequests.clear();
};

export const detectBpmForAllTracks = async (): Promise<void> => {
  const appCore = getAppCoreInstance();
  const trackAudio = getTrackAudioInstance();

  const infos = trackAudio.getTrackAudioInfos();
  if (infos.length === 0) return;

  const trackUrls = infos.map((info) => info.trackUrl);
  const cached = await trackAudio.getCachedBpms(trackUrls);

  // Seed store with cached BPMs
  for (const [url, bpm] of cached) {
    appCore.dispatch(coreActions.setTrackBpmSuccess(url, bpm));
  }

  // Detect BPM for tracks that don't have a cached value (sequential to avoid overwhelming the worker)
  const uncached = infos.filter((info) => !cached.has(info.trackUrl));
  for (const info of uncached) {
    await detectBpmForTrack(info.trackUrl, info.audioStreamUrl);
  }
};
