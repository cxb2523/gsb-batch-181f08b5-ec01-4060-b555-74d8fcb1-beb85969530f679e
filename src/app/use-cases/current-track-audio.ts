import { getTrackAudioInstance } from "@/app/stores/adapters";
import { getAppCoreInstance } from "@/app/stores/AppCoreImpl";
import type { TrackAudioInfo } from "@/domain/ports/track-audio";

/**
 * Resolves which `TrackAudioInfo` describes the track currently loaded in the player.
 * A single-track page only exposes one entry, so it is unambiguously current; on a
 * collection page the store's track counter ("3/12") selects the matching entry.
 */
export const resolveCurrentTrackAudioInfo = (
  infos: TrackAudioInfo[],
  trackNumberText: string | null
): TrackAudioInfo | null => {
  if (infos.length === 1) return infos[0];
  if (!trackNumberText) return null;

  const match = trackNumberText.match(/(\d+)/);
  if (!match) return null;

  const currentNum = Number(match[1]);
  return infos.find((info) => info.trackNumber === currentNum) ?? null;
};

/** Same as {@link resolveCurrentTrackAudioInfo}, reading infos and track counter from the live adapters. */
export const resolveCurrentTrackAudio = (): TrackAudioInfo | null =>
  resolveCurrentTrackAudioInfo(
    getTrackAudioInstance().getTrackAudioInfos(),
    getAppCoreInstance().getState().trackNumber
  );

/** Reads the audio adapter's track infos, returning [] when the adapter is not registered. */
export const tryGetTrackAudioInfos = (): TrackAudioInfo[] => {
  try {
    return getTrackAudioInstance().getTrackAudioInfos();
  } catch {
    return [];
  }
};

/**
 * Resolves the current track, returning null when the audio adapter or store is unavailable
 * (e.g. in partially-mocked unit tests). Callers must treat null as "unknown track identity".
 */
export const tryResolveCurrentTrackAudio = (): TrackAudioInfo | null => {
  try {
    return resolveCurrentTrackAudio();
  } catch {
    return null;
  }
};

/** Returns the URL of the track currently loaded in the player, or null when it cannot be resolved. */
export const tryResolveCurrentTrackUrl = (): string | null => tryResolveCurrentTrackAudio()?.trackUrl ?? null;
