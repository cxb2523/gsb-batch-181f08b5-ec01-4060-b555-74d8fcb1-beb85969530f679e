/**
 * @fileoverview Pause and resume management functions for the audioq package
 */

import {
  ExtendedAudioQueueChannel,
  AudioInfo,
  FadeType,
  FadeConfig,
  ChannelFadeState
} from './types';
import { audioChannels } from './info';
import { getAudioInfoFromElement } from './utils';
import { emitAudioPause, emitAudioResume } from './events';
import {
  transitionVolume,
  getFadeConfig,
  getEffectiveChannelVolume,
  applyEffectiveVolume
} from './volume';
import { setWebAudioVolume } from './web-audio';
import { withChannelLock } from './channel-lock';

/**
 * Gets the current volume for a channel, accounting for synchronous state
 * @param channelNumber - The channel number
 * @returns Current volume level (0-1)
 */
const getChannelVolumeSync = (channelNumber: number): number => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];
  return channel?.volume ?? 1.0;
};

/**
 * Sets the channel volume synchronously in internal state
 * @param channelNumber - The channel number
 * @param volume - Volume level (0-1)
 */
const setChannelVolumeSync = (channelNumber: number, volume: number): void => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];
  if (channel) {
    channel.volume = volume;
    if (channel.queue.length > 0) {
      const audio = channel.queue[0];
      if (channel.webAudioNodes) {
        const nodes = channel.webAudioNodes.get(audio);
        if (nodes) {
          // Update the gain node when Web Audio is active
          setWebAudioVolume(nodes.gainNode, volume);
        }
      }
      audio.volume = volume;
    }
  }
};

/**
 * Pauses the currently playing audio in a specific channel with smooth volume fade
 * @param fadeType - Type of fade transition to apply
 * @param channelNumber - The channel number to pause (defaults to 0)
 * @param duration - Optional custom fade duration in milliseconds (uses fadeType default if not provided)
 * @returns Promise that resolves when the pause and fade are complete
 * @example
 * ```typescript
 * await pauseWithFade(FadeType.Gentle, 0); // Pause with gentle fade out over 800ms
 * await pauseWithFade(FadeType.Dramatic, 1, 1500); // Pause with dramatic fade out over 1.5s
 * await pauseWithFade(FadeType.Linear, 2, 500); // Linear pause with custom 500ms fade
 * ```
 */
export const pauseWithFade = async (
  fadeType: FadeType = FadeType.Gentle,
  channelNumber: number = 0,
  duration?: number
): Promise<void> => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];

  if (!channel || channel.queue.length === 0) {
    return;
  }

  const currentAudio: HTMLAudioElement = channel.queue[0];

  // Don't pause if already paused or ended
  if (currentAudio.paused || currentAudio.ended) {
    return;
  }

  const config: FadeConfig = getFadeConfig(fadeType);
  const effectiveDuration: number = duration ?? config.duration;

  // Remember the actual output level in effect before any fade so the paused
  // session records the real audible volume (channel volume x global multiplier,
  // including ducking), not the zero the fade ends at.
  const preFadeVolume: number = getEffectiveChannelVolume(channel);

  // Race condition fix: Use existing fadeState originalVolume if already transitioning,
  // otherwise capture current volume
  let originalVolume: number;
  if (channel.fadeState?.isTransitioning) {
    // We're already in any kind of transition (pause or resume), preserve original volume
    originalVolume = channel.fadeState.originalVolume;
  } else {
    // First fade or no transition in progress, capture current volume
    // But ensure we don't capture a volume of 0 during a transition
    const currentVolume = getChannelVolumeSync(channelNumber);
    originalVolume = currentVolume > 0 ? currentVolume : (channel.fadeState?.originalVolume ?? 1.0);
  }

  // Store fade state for resumeWithFade to use (including custom duration)
  channel.fadeState = {
    customDuration: duration,
    fadeType,
    isPaused: true,
    isTransitioning: true,
    originalVolume
  };

  if (effectiveDuration === 0) {
    // Instant pause
    await pauseChannel(channelNumber);
    // pauseChannel captures the effective level itself; normalize to the
    // pre-fade value so the recorded paused volume is never a transient zero
    channel.pausedVolume = preFadeVolume;
    // Reset volume to original for resume (synchronously to avoid state issues)
    setChannelVolumeSync(channelNumber, originalVolume);
    // Mark transition as complete for instant pause
    if (channel.fadeState) {
      channel.fadeState.isTransitioning = false;
    }
    return;
  }

  // Fade to 0 with pause curve, then pause
  await transitionVolume(channelNumber, 0, effectiveDuration, config.pauseCurve);
  // Pause the audio
  await pauseChannel(channelNumber);
  // The fade ended at zero; restore the real pre-fade output level as the
  // recorded paused volume for observability and consistent shared state
  channel.pausedVolume = preFadeVolume;

  // Restore channel.volume for resume, but DON'T restore gain node to prevent blip
  // The gain node will be restored during the resume fade
  channel.volume = originalVolume;

  // Mark transition as complete
  if (channel.fadeState) {
    channel.fadeState.isTransitioning = false;
  }
};

/**
 * Resumes the currently paused audio in a specific channel with smooth volume fade
 * Uses the complementary fade curve automatically based on the pause fade type, or allows override
 * @param fadeType - Optional fade type to override the stored fade type from pause
 * @param channelNumber - The channel number to resume (defaults to 0)
 * @param duration - Optional custom fade duration in milliseconds (uses stored or fadeType default if not provided)
 * @returns Promise that resolves when the resume and fade are complete
 * @example
 * ```typescript
 * await resumeWithFade(); // Resume with automatically paired fade curve from pause
 * await resumeWithFade(FadeType.Dramatic, 0); // Override with dramatic fade
 * await resumeWithFade(FadeType.Linear, 0, 1000); // Override with linear fade over 1 second
 * ```
 */
export const resumeWithFade = async (
  fadeType?: FadeType,
  channelNumber: number = 0,
  duration?: number
): Promise<void> => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];

  if (!channel || channel.queue.length === 0) {
    return;
  }
  const audio = channel.queue[0];
  const fadeState: ChannelFadeState | undefined = channel.fadeState;

  if (!fadeState?.isPaused) {
    // Fall back to regular resume if no fade state
    await resumeChannel(channelNumber);
    return;
  }
  // Use provided fadeType or fall back to stored fadeType from pause
  const effectiveFadeType: FadeType = fadeType ?? fadeState.fadeType;
  const config: FadeConfig = getFadeConfig(effectiveFadeType);

  // Determine effective duration: custom parameter > stored custom > fadeType default
  let effectiveDuration: number;
  if (duration !== undefined) {
    effectiveDuration = duration;
  } else if (fadeState.customDuration !== undefined) {
    effectiveDuration = fadeState.customDuration;
  } else {
    effectiveDuration = config.duration;
  }

  if (effectiveDuration === 0) {
    // Instant resume
    const targetVolume = fadeState.originalVolume > 0 ? fadeState.originalVolume : 1.0;

    setChannelVolumeSync(channelNumber, targetVolume);
    // Skip the internal volume re-apply: setChannelVolumeSync just wrote the
    // desired level and we re-assert the effective level explicitly below so
    // ducking/global-volume state stays authoritative.
    await resumeChannelInternal(channelNumber, true);
    await applyEffectiveVolume(channelNumber);

    fadeState.isPaused = false;
    fadeState.isTransitioning = false;
    return;
  }

  // Race condition fix: Ensure we have a valid original volume to restore to
  const targetVolume = fadeState.originalVolume > 0 ? fadeState.originalVolume : 1.0;

  // Mark as transitioning to prevent volume capture during rapid toggles
  fadeState.isTransitioning = true;

  // Ensure gain node is at 0 before resuming (should already be from pause)
  // Don't touch audio.volume when Web Audio is active - iOS may reset it
  // Don't touch channel.volume - it should stay at originalVolume
  if (channel.webAudioNodes) {
    const nodes = channel.webAudioNodes.get(audio);
    if (nodes) {
      setWebAudioVolume(nodes.gainNode, 0);
    }
  } else {
    // Fallback for non-Web Audio: set audio.volume directly
    audio.volume = 0;
  }

  // Resume playback without re-applying volume here; the fade-in below owns the
  // output level until it completes.
  await resumeChannelInternal(channelNumber, true);

  // Use the stored original volume, not current volume, to prevent race conditions
  await transitionVolume(channelNumber, targetVolume, effectiveDuration, config.resumeCurve);

  // The fade ends at the desired channel volume; re-assert the effective output
  // so a ducking suppression active during pause, or a global-volume change made
  // while paused, is reflected immediately instead of leaving a stale level.
  await applyEffectiveVolume(channelNumber);

  fadeState.isPaused = false;
  fadeState.isTransitioning = false;
};

/**
 * Toggles pause/resume state for a specific channel with integrated fade
 * @param fadeType - Type of fade transition to apply when pausing
 * @param channelNumber - The channel number to toggle (defaults to 0)
 * @param duration - Optional custom fade duration in milliseconds (uses fadeType default if not provided)
 * @returns Promise that resolves when the toggle and fade are complete
 * @example
 * ```typescript
 * await togglePauseWithFade(FadeType.Gentle, 0); // Toggle with gentle fade
 * await togglePauseWithFade(FadeType.Dramatic, 0, 500); // Toggle with custom 500ms fade
 * ```
 */
export const togglePauseWithFade = async (
  fadeType: FadeType = FadeType.Gentle,
  channelNumber: number = 0,
  duration?: number
): Promise<void> => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];

  if (!channel || channel.queue.length === 0) return;

  const currentAudio: HTMLAudioElement = channel.queue[0];

  if (currentAudio.paused) {
    await resumeWithFade(undefined, channelNumber, duration);
  } else {
    await pauseWithFade(fadeType, channelNumber, duration);
  }
};

/**
 * Pauses all currently playing audio across all channels with smooth volume fade
 * @param fadeType - Type of fade transition to apply to all channels
 * @param duration - Optional custom fade duration in milliseconds (uses fadeType default if not provided)
 * @returns Promise that resolves when all channels are paused and faded
 * @example
 * ```typescript
 * await pauseAllWithFade(FadeType.Dramatic); // Pause everything with dramatic fade
 * await pauseAllWithFade(FadeType.Gentle, 1200); // Pause all channels with custom 1.2s fade
 * ```
 */
export const pauseAllWithFade = async (
  fadeType: FadeType = FadeType.Gentle,
  duration?: number
): Promise<void> => {
  const pausePromises: Promise<void>[] = [];

  audioChannels.forEach((_channel: ExtendedAudioQueueChannel, index: number) => {
    pausePromises.push(pauseWithFade(fadeType, index, duration));
  });

  await Promise.all(pausePromises);
};

/**
 * Resumes all currently paused audio across all channels with smooth volume fade
 * Uses automatically paired fade curves based on each channel's pause fade type, or allows override
 * @param fadeType - Optional fade type to override stored fade types for all channels
 * @param duration - Optional custom fade duration in milliseconds (uses stored or fadeType default if not provided)
 * @returns Promise that resolves when all channels are resumed and faded
 * @example
 * ```typescript
 * await resumeAllWithFade(); // Resume everything with paired fade curves
 * await resumeAllWithFade(FadeType.Gentle, 800); // Override all channels with gentle fade over 800ms
 * await resumeAllWithFade(undefined, 600); // Use stored fade types with custom 600ms duration
 * ```
 */
export const resumeAllWithFade = async (fadeType?: FadeType, duration?: number): Promise<void> => {
  const resumePromises: Promise<void>[] = [];

  audioChannels.forEach((_channel: ExtendedAudioQueueChannel, index: number) => {
    resumePromises.push(resumeWithFade(fadeType, index, duration));
  });

  await Promise.all(resumePromises);
};

/**
 * Toggles pause/resume state for all channels with integrated fade
 * If any channels are playing, all will be paused with fade
 * If all channels are paused, all will be resumed with fade
 * @param fadeType - Type of fade transition to apply when pausing
 * @param duration - Optional custom fade duration in milliseconds (uses fadeType default if not provided)
 * @returns Promise that resolves when all toggles and fades are complete
 * @example
 * ```typescript
 * await togglePauseAllWithFade(FadeType.Gentle); // Global toggle with gentle fade
 * await togglePauseAllWithFade(FadeType.Dramatic, 600); // Global toggle with custom 600ms fade
 * ```
 */
export const togglePauseAllWithFade = async (
  fadeType: FadeType = FadeType.Gentle,
  duration?: number
): Promise<void> => {
  let hasPlayingChannel: boolean = false;

  // Check if any channel is currently playing
  for (let i: number = 0; i < audioChannels.length; i++) {
    const channel: ExtendedAudioQueueChannel = audioChannels[i];
    if (channel && channel.queue.length > 0) {
      const currentAudio: HTMLAudioElement = channel.queue[0];
      if (!currentAudio.paused && !currentAudio.ended) {
        hasPlayingChannel = true;
        break;
      }
    }
  }

  // If any channel is playing, pause all with fade
  // If no channels are playing, resume all with fade
  if (hasPlayingChannel) {
    await pauseAllWithFade(fadeType, duration);
  } else {
    await resumeAllWithFade(fadeType, duration);
  }
};

/**
 * Pauses the currently playing audio in a specific channel
 * @param channelNumber - The channel number to pause (defaults to 0)
 * @returns Promise that resolves when the audio is paused
 * @example
 * ```typescript
 * await pauseChannel(0); // Pause audio in channel 0
 * await pauseChannel(); // Pause audio in default channel
 * ```
 */
export const pauseChannel = async (channelNumber: number = 0): Promise<void> => {
  return withChannelLock(channelNumber, 'pauseChannel', async () => {
    const channel: ExtendedAudioQueueChannel | undefined = audioChannels[channelNumber];

    if (channel && channel.queue.length > 0) {
      const currentAudio: HTMLAudioElement = channel.queue[0];

      if (!currentAudio.paused && !currentAudio.ended) {
        // Preserve the ACTUAL output volume in effect right now (channel volume
        // x global multiplier, including any active ducking) so the paused
        // session remembers exactly what it sounded like.
        channel.pausedVolume = getEffectiveChannelVolume(channel);

        currentAudio.pause();
        channel.isPaused = true;

        const audioInfo: AudioInfo | null = getAudioInfoFromElement(
          currentAudio,
          channelNumber,
          audioChannels
        );
        if (audioInfo) {
          emitAudioPause(channelNumber, audioInfo, audioChannels);
        }
      }
    }
  });
};

/**
 * Resumes the currently paused audio in a specific channel
 * @param channelNumber - The channel number to resume (defaults to 0)
 * @returns Promise that resolves when the audio starts playing
 * @example
 * ```typescript
 * await resumeChannel(0); // Resume audio in channel 0
 * await resumeChannel(); // Resume audio in default channel
 * ```
 */
export const resumeChannel = async (channelNumber: number = 0): Promise<void> => {
  return resumeChannelInternal(channelNumber, false);
};

/**
 * Internal resume implementation that can skip the effective-volume re-apply.
 * The skip is used by fade resume, which animates the volume itself and
 * re-asserts the effective (possibly ducked / globally scaled) level afterwards.
 * @param channelNumber - The channel number to resume
 * @param skipVolumeReapply - Whether to leave output volume untouched on resume
 * @internal
 */
const resumeChannelInternal = async (
  channelNumber: number,
  skipVolumeReapply: boolean
): Promise<void> => {
  return withChannelLock(channelNumber, 'resumeChannel', async () => {
    const channel: ExtendedAudioQueueChannel | undefined = audioChannels[channelNumber];

    if (channel && channel.queue.length > 0) {
      const currentAudio: HTMLAudioElement = channel.queue[0];

      // Only resume if both the channel is marked as paused AND the audio element is actually paused AND not ended
      if (channel.isPaused && currentAudio.paused && !currentAudio.ended) {
        await currentAudio.play();
        channel.isPaused = false;
        channel.pausedVolume = undefined;

        if (!skipVolumeReapply) {
          // Recompute the output from the shared state rather than reusing the
          // stale element volume. This picks up global-volume changes made while
          // paused and preserves an active ducking suppression.
          await applyEffectiveVolume(channelNumber);
        }

        const audioInfo: AudioInfo | null = getAudioInfoFromElement(
          currentAudio,
          channelNumber,
          audioChannels
        );
        if (audioInfo) {
          emitAudioResume(channelNumber, audioInfo, audioChannels);
        }
      }
    }
  });
};

/**
 * Toggles pause/resume state for a specific channel
 * @param channelNumber - The channel number to toggle (defaults to 0)
 * @returns Promise that resolves when the toggle is complete
 * @example
 * ```typescript
 * await togglePauseChannel(0); // Toggle pause state for channel 0
 * ```
 */
export const togglePauseChannel = async (channelNumber: number = 0): Promise<void> => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];

  if (channel && channel.queue.length > 0) {
    const currentAudio: HTMLAudioElement = channel.queue[0];

    if (currentAudio.paused) {
      await resumeChannel(channelNumber);
    } else {
      await pauseChannel(channelNumber);
    }
  }
};

/**
 * Pauses all currently playing audio across all channels
 * @returns Promise that resolves when all audio is paused
 * @example
 * ```typescript
 * await pauseAllChannels(); // Pause everything
 * ```
 */
export const pauseAllChannels = async (): Promise<void> => {
  const pausePromises: Promise<void>[] = [];

  audioChannels.forEach((_channel: ExtendedAudioQueueChannel, index: number) => {
    pausePromises.push(pauseChannel(index));
  });

  await Promise.all(pausePromises);
};

/**
 * Resumes all currently paused audio across all channels
 * @returns Promise that resolves when all audio is resumed
 * @example
 * ```typescript
 * await resumeAllChannels(); // Resume everything that was paused
 * ```
 */
export const resumeAllChannels = async (): Promise<void> => {
  const resumePromises: Promise<void>[] = [];

  audioChannels.forEach((_channel: ExtendedAudioQueueChannel, index: number) => {
    resumePromises.push(resumeChannel(index));
  });

  await Promise.all(resumePromises);
};

/**
 * Checks if a specific channel is currently paused
 * @param channelNumber - The channel number to check (defaults to 0)
 * @returns True if the channel is paused, false otherwise
 * @example
 * ```typescript
 * const isPaused = isChannelPaused(0);
 * console.log(`Channel 0 is ${isPaused ? 'paused' : 'playing'}`);
 * ```
 */
export const isChannelPaused = (channelNumber: number = 0): boolean => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];
  return channel?.isPaused ?? false;
};

/**
 * Gets the pause state of all channels
 * @returns Array of boolean values indicating pause state for each channel
 * @example
 * ```typescript
 * const pauseStates = getAllChannelsPauseState();
 * pauseStates.forEach((isPaused, index) => {
 *   console.log(`Channel ${index}: ${isPaused ? 'paused' : 'playing'}`);
 * });
 * ```
 */
export const getAllChannelsPauseState = (): boolean[] => {
  return audioChannels.map((channel: ExtendedAudioQueueChannel) => channel?.isPaused ?? false);
};

/**
 * Toggles pause/resume state for all channels globally
 * If any channels are currently playing, all channels will be paused
 * If all channels are paused, all channels will be resumed
 * @returns Promise that resolves when the toggle is complete
 * @example
 * ```typescript
 * await togglePauseAllChannels(); // Pause all if any are playing, resume all if all are paused
 * ```
 */
export const togglePauseAllChannels = async (): Promise<void> => {
  let hasPlayingChannel: boolean = false;

  // Check if any channel is currently playing
  for (let i: number = 0; i < audioChannels.length; i++) {
    const channel: ExtendedAudioQueueChannel = audioChannels[i];
    if (channel && channel.queue.length > 0) {
      const currentAudio: HTMLAudioElement = channel.queue[0];
      if (!currentAudio.paused && !currentAudio.ended) {
        hasPlayingChannel = true;
        break;
      }
    }
  }

  // If any channel is playing, pause all channels
  // If no channels are playing, resume all channels
  if (hasPlayingChannel) {
    await pauseAllChannels();
  } else {
    await resumeAllChannels();
  }
};
