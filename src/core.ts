/**
 * @fileoverview Core queue management functions for the audioq package
 */

import { ExtendedAudioQueueChannel, AudioQueueOptions, MAX_CHANNELS, QueueConfig } from './types';
import { audioChannels } from './info';
import { extractFileName, validateAudioUrl } from './utils';
import {
  emitQueueChange,
  emitAudioStart,
  emitAudioComplete,
  setupProgressTracking,
  cleanupProgressTracking
} from './events';
import {
  applyVolumeDucking,
  applyEffectiveVolume,
  cancelVolumeTransition,
  cleanupWebAudioForAudio,
  initializeWebAudioForAudio,
  resetDuckingState,
  restoreVolumeLevels
} from './volume';
import { setupAudioErrorHandling, handleAudioError } from './errors';
import { withChannelLock } from './channel-lock';

/**
 * Global queue configuration
 */
let globalQueueConfig: QueueConfig = {
  defaultMaxQueueSize: undefined, // unlimited by default
  dropOldestWhenFull: false,
  showQueueWarnings: true
};

/**
 * Removes every playback resource attached to an audio element for a channel:
 * its progress listeners, its Web Audio nodes and any running volume transition.
 * Safe to call more than once for the same element.
 * @param audio - The audio element being torn down
 * @param channelNumber - The channel the audio belongs to
 * @internal
 */
const teardownAudioResources = (audio: HTMLAudioElement, channelNumber: number): void => {
  cleanupProgressTracking(audio, channelNumber, audioChannels);
  cleanupWebAudioForAudio(audio, channelNumber);
};

/**
 * Resets the per-channel playback/volume state that belongs to a single audio
 * playback session. Called whenever the current audio leaves the queue so a
 * later playback cannot inherit stale pause or fade state.
 *
 * Ducking flags are deliberately left untouched here: a background channel that
 * advances its own queue while the priority channel is still active must remain
 * ducked. The ducking lifecycle is owned exclusively by applyVolumeDucking /
 * restoreVolumeLevels / resetDuckingState.
 * @param channel - The channel whose transient state is being reset
 * @internal
 */
const resetPlaybackState = (channel: ExtendedAudioQueueChannel): void => {
  channel.isPaused = false;
  channel.pausedVolume = undefined;
  delete channel.fadeState;
};

/**
 * Lifecycle listeners (loadedmetadata/play/ended) registered in playAudioQueue,
 * kept per audio element so manual stop/destroy paths can remove exactly the
 * same handlers that were added, leaving no stale listeners behind.
 */
interface LifecycleListeners {
  handleEnded: EventListener;
  handleLoadedMetadata: EventListener;
  handlePlay: EventListener;
}
const lifecycleListeners: WeakMap<HTMLAudioElement, LifecycleListeners> = new WeakMap();

/**
 * Removes the playAudioQueue lifecycle listeners previously attached to an
 * audio element. Safe to call when no listeners were registered.
 * @param audio - The audio element whose lifecycle listeners are removed
 * @internal
 */
const removeLifecycleListenersFor = (audio: HTMLAudioElement): void => {
  const listeners: LifecycleListeners | undefined = lifecycleListeners.get(audio);
  if (listeners) {
    audio.removeEventListener('loadedmetadata', listeners.handleLoadedMetadata);
    audio.removeEventListener('play', listeners.handlePlay);
    audio.removeEventListener('ended', listeners.handleEnded);
    lifecycleListeners.delete(audio);
  }
};

/**
 * Sets the global queue configuration
 * @param config - Queue configuration options
 * @example
 * ```typescript
 * setQueueConfig({
 *   defaultMaxQueueSize: 50,
 *   dropOldestWhenFull: true,
 *   showQueueWarnings: true
 * });
 * ```
 */
export const setQueueConfig = (config: Partial<QueueConfig>): void => {
  globalQueueConfig = { ...globalQueueConfig, ...config };
};

/**
 * Gets the current global queue configuration
 * @returns Current queue configuration
 * @example
 * ```typescript
 * const config = getQueueConfig();
 * console.log(`Default max queue size: ${config.defaultMaxQueueSize}`);
 * ```
 */
export const getQueueConfig = (): QueueConfig => {
  return { ...globalQueueConfig };
};

/**
 * Sets the maximum queue size for a specific channel
 * @param channelNumber - The channel number to configure
 * @param maxSize - Maximum queue size (undefined for unlimited)
 * @throws Error if the channel number exceeds the maximum allowed channels
 * @example
 * ```typescript
 * setChannelQueueLimit(0, 25); // Limit channel 0 to 25 items
 * setChannelQueueLimit(1, undefined); // Remove limit for channel 1
 * ```
 */
export const setChannelQueueLimit = (channelNumber: number, maxSize?: number): void => {
  // Validate channel number limits BEFORE creating any channels
  if (channelNumber < 0) {
    throw new Error('Channel number must be non-negative');
  }
  if (channelNumber >= MAX_CHANNELS) {
    throw new Error(
      `Channel number ${channelNumber} exceeds maximum allowed channels (${MAX_CHANNELS})`
    );
  }

  // Ensure channel exists (now safe because we validated the limit above)
  while (audioChannels.length <= channelNumber) {
    audioChannels.push({
      audioCompleteCallbacks: new Set(),
      audioErrorCallbacks: new Set(),
      audioPauseCallbacks: new Set(),
      audioResumeCallbacks: new Set(),
      audioStartCallbacks: new Set(),
      isPaused: false,
      progressCallbacks: new Map(),
      queue: [],
      queueChangeCallbacks: new Set(),
      volume: 1.0
    });
  }

  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];
  channel.maxQueueSize = maxSize;
};

/**
 * Checks if adding an item to the queue would exceed limits and handles the situation
 * @param channel - The channel to check
 * @param channelNumber - The channel number for logging
 * @param maxQueueSize - Override max queue size from options
 * @returns true if the item can be added, false otherwise
 * @internal
 */
const checkQueueLimit = (
  channel: ExtendedAudioQueueChannel,
  channelNumber: number,
  maxQueueSize?: number
): boolean => {
  // Determine the effective queue limit
  const effectiveLimit =
    maxQueueSize ?? channel.maxQueueSize ?? globalQueueConfig.defaultMaxQueueSize;

  if (effectiveLimit === undefined) {
    return true; // No limit set
  }

  if (channel.queue.length < effectiveLimit) {
    return true; // Within limits
  }

  // Queue is at or over the limit
  if (globalQueueConfig.showQueueWarnings) {
    // eslint-disable-next-line no-console
    console.warn(
      `Queue limit reached for channel ${channelNumber}. ` +
        `Current size: ${channel.queue.length}, Limit: ${effectiveLimit}`
    );
  }

  if (globalQueueConfig.dropOldestWhenFull) {
    // Remove oldest item (but not currently playing)
    if (channel.queue.length > 1) {
      const removedAudio = channel.queue.splice(1, 1)[0];
      cleanupProgressTracking(removedAudio, channelNumber, audioChannels);

      if (globalQueueConfig.showQueueWarnings) {
        // eslint-disable-next-line no-console
        console.warn(`Dropped oldest queued item to make room for new audio`);
      }
      return true;
    }
  }

  // Cannot add - queue is full and not dropping oldest
  return false;
};

/**
 * Queues an audio file to a specific channel and starts playing if it's the first in queue
 * @param audioUrl - The URL of the audio file to queue
 * @param channelNumber - The channel number to queue the audio to (defaults to 0)
 * @param options - Optional configuration for the audio file
 * @returns Promise that resolves when the audio is queued and starts playing (if first in queue)
 * @throws Error if the audio URL is invalid or potentially malicious
 * @throws Error if the channel number exceeds the maximum allowed channels
 * @throws Error if the queue size limit would be exceeded
 * @example
 * ```typescript
 * await queueAudio('https://example.com/song.mp3', 0);
 * await queueAudio('./sounds/notification.wav'); // Uses default channel 0
 * await queueAudio('./music/loop.mp3', 1, { loop: true }); // Loop the audio
 * await queueAudio('./urgent.wav', 0, { addToFront: true }); // Add to front of queue
 * await queueAudio('./limited.mp3', 0, { maxQueueSize: 10 }); // Limit this queue to 10 items
 * ```
 */
export const queueAudio = async (
  audioUrl: string,
  channelNumber: number = 0,
  options?: AudioQueueOptions
): Promise<void> => {
  // Validate the URL for security
  const validatedUrl: string = validateAudioUrl(audioUrl);

  // Check channel number limits
  if (channelNumber < 0) {
    throw new Error('Channel number must be non-negative');
  }
  if (channelNumber >= MAX_CHANNELS) {
    throw new Error(
      `Channel number ${channelNumber} exceeds maximum allowed channels (${MAX_CHANNELS})`
    );
  }

  // Ensure the channel exists
  while (audioChannels.length <= channelNumber) {
    audioChannels.push({
      audioCompleteCallbacks: new Set(),
      audioErrorCallbacks: new Set(),
      audioPauseCallbacks: new Set(),
      audioResumeCallbacks: new Set(),
      audioStartCallbacks: new Set(),
      isPaused: false,
      progressCallbacks: new Map(),
      queue: [],
      queueChangeCallbacks: new Set(),
      volume: 1.0
    });
  }

  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];

  // Check queue size limits before creating audio element
  if (!checkQueueLimit(channel, channelNumber, options?.maxQueueSize)) {
    throw new Error(`Queue size limit exceeded for channel ${channelNumber}`);
  }

  const audio: HTMLAudioElement = new Audio(validatedUrl);

  // Set up comprehensive error handling
  setupAudioErrorHandling(audio, channelNumber, validatedUrl, async (error: Error) => {
    await handleAudioError(audio, channelNumber, validatedUrl, error);
  });

  // Initialize Web Audio API support if needed
  await initializeWebAudioForAudio(audio, channelNumber);

  // Apply options if provided
  if (options) {
    if (typeof options.loop === 'boolean') {
      audio.loop = options.loop;
    }
    if (typeof options.volume === 'number' && !isNaN(options.volume)) {
      const clampedVolume = Math.max(0, Math.min(1, options.volume));
      audio.volume = clampedVolume;
      // Set channel volume to match the audio volume
      channel.volume = clampedVolume;
    }
    // Set channel-specific queue limit if provided
    if (typeof options.maxQueueSize === 'number') {
      channel.maxQueueSize = options.maxQueueSize;
    }
  }

  // Handle addToFront option
  const shouldAddToFront = options?.addToFront;

  // Add to queue based on addToFront option
  if (shouldAddToFront && channel.queue.length > 0) {
    // Insert after currently playing track (at index 1)
    channel.queue.splice(1, 0, audio);
  } else if (shouldAddToFront) {
    // If queue is empty, add to front
    channel.queue.unshift(audio);
  } else {
    // Add to back of queue
    channel.queue.push(audio);
  }

  // Emit queue change event
  emitQueueChange(channelNumber, audioChannels);

  // Start playing if this is the first item and channel isn't paused
  if (channel.queue.length === 1 && !channel.isPaused) {
    // Await the audio setup to complete before resolving queueAudio
    await playAudioQueue(channelNumber);
  }
};

/**
 * Adds an audio file to the front of the queue in a specific channel
 * This is a convenience function that places the audio right after the currently playing track
 * @param audioUrl - The URL of the audio file to queue
 * @param channelNumber - The channel number to queue the audio to (defaults to 0)
 * @param options - Optional configuration for the audio file
 * @returns Promise that resolves when the audio is queued
 * @example
 * ```typescript
 * await queueAudioPriority('./urgent-announcement.wav', 0);
 * await queueAudioPriority('./priority-sound.mp3', 1, { loop: true });
 * ```
 */
export const queueAudioPriority = async (
  audioUrl: string,
  channelNumber: number = 0,
  options?: AudioQueueOptions
): Promise<void> => {
  const priorityOptions: AudioQueueOptions = { ...options, addToFront: true };
  return queueAudio(audioUrl, channelNumber, priorityOptions);
};

/**
 * Plays the audio queue for a specific channel
 * @param channelNumber - The channel number to play
 * @returns Promise that resolves when the audio starts playing (setup complete)
 * @example
 * ```typescript
 * await playAudioQueue(0); // Start playing queue for channel 0
 * ```
 */
export const playAudioQueue = async (channelNumber: number): Promise<void> => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];

  if (!channel || channel.queue.length === 0) return;

  const currentAudio: HTMLAudioElement = channel.queue[0];

  // Apply the effective output from the shared volume state (channel volume x
  // global multiplier, with ducking when active). This replaces any stale value
  // left on the element by a previous playback session.
  await applyEffectiveVolume(channelNumber);

  setupProgressTracking(currentAudio, channelNumber, audioChannels);

  // Apply volume ducking when audio starts
  await applyVolumeDucking(channelNumber);

  return new Promise<void>((resolve) => {
    let hasStarted: boolean = false;
    let metadataLoaded: boolean = false;
    let playStarted: boolean = false;
    let setupComplete: boolean = false;

    // Check if we should fire onAudioStart (both conditions met)
    const tryFireAudioStart = (): void => {
      if (!hasStarted && metadataLoaded && playStarted) {
        hasStarted = true;
        emitAudioStart(
          channelNumber,
          {
            channelNumber,
            duration: currentAudio.duration * 1000,
            fileName: extractFileName(currentAudio.src),
            src: currentAudio.src
          },
          audioChannels
        );

        // Resolve setup promise when audio start event is fired
        if (!setupComplete) {
          setupComplete = true;
          resolve();
        }
      }
    };

    // Event handler for when metadata loads (duration becomes available)
    const handleLoadedMetadata = (): void => {
      metadataLoaded = true;
      tryFireAudioStart();
    };

    // Event handler for when audio actually starts playing
    const handlePlay = (): void => {
      playStarted = true;
      tryFireAudioStart();
    };

    // Event handler for when audio ends
    const handleEnded = async (): Promise<void> => {
      emitAudioComplete(
        channelNumber,
        {
          channelNumber,
          fileName: extractFileName(currentAudio.src),
          remainingInQueue: channel.queue.length - 1,
          src: currentAudio.src
        },
        audioChannels
      );

      // Handle looping vs non-looping audio
      if (currentAudio.loop) {
        // For looping audio, keep in queue and try to restart playback
        currentAudio.currentTime = 0;
        try {
          await currentAudio.play();
        } catch (error) {
          await handleAudioError(currentAudio, channelNumber, currentAudio.src, error as Error);
        }
      } else {
        // For non-looping audio, remove from queue and play next
        currentAudio.pause();
        removeLifecycleListenersFor(currentAudio);
        teardownAudioResources(currentAudio, channelNumber);
        cancelVolumeTransition(channelNumber);
        channel.queue.shift();
        resetPlaybackState(channel);

        // Restore volume levels AFTER removing audio from queue (so the
        // priority-channel-empty check sees the up-to-date queue)
        await restoreVolumeLevels(channelNumber);

        emitQueueChange(channelNumber, audioChannels);

        // Play next audio immediately if there's more in queue
        await playAudioQueue(channelNumber);
      }
    };

    // Add event listeners and remember them so stop/destroy paths can detach
    // the exact handler instances later
    currentAudio.addEventListener('loadedmetadata', handleLoadedMetadata);
    currentAudio.addEventListener('play', handlePlay);
    currentAudio.addEventListener('ended', handleEnded);
    lifecycleListeners.set(currentAudio, {
      handleEnded: handleEnded as EventListener,
      handleLoadedMetadata,
      handlePlay
    });

    // Check if metadata is already loaded (in case it loads before we add the listener)
    if (currentAudio.readyState >= 1) {
      metadataLoaded = true;
    }

    // Enhanced play with error handling
    currentAudio.play().catch(async (error: Error) => {
      await handleAudioError(currentAudio, channelNumber, currentAudio.src, error);
      if (!setupComplete) {
        setupComplete = true;
        resolve(); // Resolve gracefully instead of rejecting
      }
    });
  });
};

/**
 * Stops the currently playing audio in a specific channel and plays the next audio in queue
 * @param channelNumber - The channel number (defaults to 0)
 * @example
 * ```typescript
 * await stopCurrentAudioInChannel(); // Stop current audio in default channel (0)
 * await stopCurrentAudioInChannel(1); // Stop current audio in channel 1
 * ```
 */
export const stopCurrentAudioInChannel = async (channelNumber: number = 0): Promise<void> => {
  return withChannelLock(channelNumber, 'stopCurrentAudioInChannel', async () => {
    const channel: ExtendedAudioQueueChannel | undefined = audioChannels[channelNumber];
    if (!channel || channel.queue.length === 0) {
      return;
    }

    const currentAudio: HTMLAudioElement = channel.queue[0];

    emitAudioComplete(
      channelNumber,
      {
        channelNumber,
        fileName: extractFileName(currentAudio.src),
        remainingInQueue: channel.queue.length - 1,
        src: currentAudio.src
      },
      audioChannels
    );

    currentAudio.pause();
    removeLifecycleListenersFor(currentAudio);
    teardownAudioResources(currentAudio, channelNumber);
    cancelVolumeTransition(channelNumber);
    channel.queue.shift();
    resetPlaybackState(channel);

    // Restore volume levels AFTER removing from queue (so the priority
    // channel empty check works correctly and ducking returns to baseline)
    await restoreVolumeLevels(channelNumber);

    emitQueueChange(channelNumber, audioChannels);

    // Start next audio immediately if there's more in queue
    if (channel.queue.length > 0) {
      // eslint-disable-next-line no-console
      playAudioQueue(channelNumber).catch(console.error);
    }
  });
};

/**
 * Stops all audio in a specific channel and clears the entire queue
 * @param channelNumber - The channel number (defaults to 0)
 * @example
 * ```typescript
 * await stopAllAudioInChannel(); // Clear all audio in default channel (0)
 * await stopAllAudioInChannel(1); // Clear all audio in channel 1
 * ```
 */
export const stopAllAudioInChannel = async (channelNumber: number = 0): Promise<void> => {
  return withChannelLock(channelNumber, 'stopAllAudioInChannel', async () => {
    const channel: ExtendedAudioQueueChannel | undefined = audioChannels[channelNumber];
    if (!channel) {
      return;
    }

    if (channel.queue.length > 0) {
      const currentAudio: HTMLAudioElement = channel.queue[0];

      emitAudioComplete(
        channelNumber,
        {
          channelNumber,
          fileName: extractFileName(currentAudio.src),
          remainingInQueue: 0, // Will be 0 since we're clearing the queue
          src: currentAudio.src
        },
        audioChannels
      );

      currentAudio.pause();
    }

    // Snapshot and detach every audio element BEFORE clearing the queue so each
    // one loses its progress listeners, lifecycle listeners and Web Audio nodes
    const queuedAudio: HTMLAudioElement[] = [...channel.queue];
    queuedAudio.forEach((audio: HTMLAudioElement) => {
      removeLifecycleListenersFor(audio);
      teardownAudioResources(audio, channelNumber);
    });

    // Cancel any in-flight volume transition for this channel
    cancelVolumeTransition(channelNumber);

    // Clear the queue first so restoreVolumeLevels observes an empty priority
    // channel and actually restores ducked background channels to baseline,
    // instead of early-returning and leaving them suppressed
    channel.queue = [];
    resetPlaybackState(channel);
    resetDuckingState();

    await restoreVolumeLevels(channelNumber);

    emitQueueChange(channelNumber, audioChannels);
  });
};

/**
 * Stops all audio across all channels and clears all queues
 * @example
 * ```typescript
 * await stopAllAudio(); // Emergency stop - clears everything
 * ```
 */
export const stopAllAudio = async (): Promise<void> => {
  const stopPromises: Promise<void>[] = [];
  audioChannels.forEach((_channel: ExtendedAudioQueueChannel, index: number) => {
    stopPromises.push(stopAllAudioInChannel(index));
  });
  await Promise.all(stopPromises);
};

/**
 * Completely destroys a channel and cleans up all associated resources
 * This stops all audio, cancels transitions, clears callbacks, and removes the channel
 * @param channelNumber - The channel number to destroy (defaults to 0)
 * @example
 * ```typescript
 * await destroyChannel(1); // Completely removes channel 1 and cleans up resources
 * ```
 */
export const destroyChannel = async (channelNumber: number = 0): Promise<void> => {
  const channel: ExtendedAudioQueueChannel = audioChannels[channelNumber];
  if (!channel) return;

  // Comprehensive cleanup of all audio elements in the queue
  if (channel.queue && channel.queue.length > 0) {
    channel.queue.forEach((audio: HTMLAudioElement) => {
      // Detach playback listeners and Web Audio nodes for every queued element
      removeLifecycleListenersFor(audio);
      teardownAudioResources(audio, channelNumber);

      // Properly clean up each audio element
      const cleanAudio = audio;
      cleanAudio.pause();
      cleanAudio.currentTime = 0;

      // Remove all event listeners if possible
      if (cleanAudio.parentNode) {
        cleanAudio.parentNode.removeChild(cleanAudio);
      }

      // Clean up audio attributes
      cleanAudio.removeAttribute('src');

      // Reset audio element state
      if (cleanAudio.src) {
        // Copy essential properties
        cleanAudio.src = '';
        try {
          cleanAudio.load();
        } catch {
          // Ignore load errors in tests (jsdom limitation)
        }
      }
    });
  }

  // Cancel any in-flight volume transition before tearing the channel down
  cancelVolumeTransition(channelNumber);
  // Ensure no residual ducking flag outlives the destroyed channel
  resetDuckingState();

  // Stop all audio in the channel (this handles additional cleanup)
  await stopAllAudioInChannel(channelNumber);

  // Cancel any active volume transitions
  cancelVolumeTransition(channelNumber);

  // Clear all callback sets completely
  const callbackProperties = [
    'audioCompleteCallbacks',
    'audioErrorCallbacks',
    'audioPauseCallbacks',
    'audioResumeCallbacks',
    'audioStartCallbacks',
    'queueChangeCallbacks',
    'progressCallbacks'
  ] as const;

  callbackProperties.forEach((prop) => {
    if (channel[prop]) {
      channel[prop].clear();
    }
  });

  // Remove optional channel configuration
  delete channel.fadeState;
  delete channel.retryConfig;
  delete channel.pausedVolume;

  // Reset required properties to clean state
  channel.isPaused = false;
  channel.isDucked = false;
  channel.isLocked = false;
  channel.volume = 1.0;
  channel.queue = [];

  // Remove the channel completely
  delete audioChannels[channelNumber];
};

/**
 * Destroys all channels and cleans up all resources
 * This is useful for complete cleanup when the audio system is no longer needed
 * @example
 * ```typescript
 * await destroyAllChannels(); // Complete cleanup - removes all channels
 * ```
 */
export const destroyAllChannels = async (): Promise<void> => {
  const destroyPromises: Promise<void>[] = [];

  // Collect indices of existing channels
  const channelIndices: number[] = [];
  audioChannels.forEach((_channel: ExtendedAudioQueueChannel, index: number) => {
    if (audioChannels[index]) {
      channelIndices.push(index);
    }
  });

  // Destroy all channels in parallel
  channelIndices.forEach((index: number) => {
    destroyPromises.push(destroyChannel(index));
  });

  await Promise.all(destroyPromises);

  // Clear the entire array
  audioChannels.length = 0;
};
