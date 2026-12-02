/**
 * @fileoverview Per-channel operation lock used to serialize mutating playback
 * operations (pause/resume/stop/destroy) so concurrent calls cannot leave the
 * shared volume/ducking state inconsistent.
 */

import { ExtendedAudioQueueChannel } from './types';
import { audioChannels } from './info';

/**
 * Operation lock timeout in milliseconds
 */
const OPERATION_LOCK_TIMEOUT: number = 100;

/**
 * Acquires an operation lock for a channel to prevent race conditions
 * @param channelNumber - The channel number to lock
 * @param operationName - Name of the operation for debugging
 * @returns Promise that resolves when lock is acquired
 * @internal
 */
export const acquireChannelLock = async (
  channelNumber: number,
  operationName: string
): Promise<void> => {
  const channel: ExtendedAudioQueueChannel | undefined = audioChannels[channelNumber];
  if (!channel) return;

  const startTime: number = Date.now();

  // Wait for any existing lock to be released
  while (channel.isLocked) {
    // Prevent infinite waiting with timeout
    if (Date.now() - startTime > OPERATION_LOCK_TIMEOUT) {
      // eslint-disable-next-line no-console
      console.warn(
        `Operation lock timeout for channel ${channelNumber} during ${operationName}. ` +
          `Forcibly acquiring lock.`
      );
      break;
    }

    // Small delay to prevent tight polling
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  channel.isLocked = true;
};

/**
 * Releases an operation lock for a channel
 * @param channelNumber - The channel number to unlock
 * @internal
 */
export const releaseChannelLock = (channelNumber: number): void => {
  const channel: ExtendedAudioQueueChannel | undefined = audioChannels[channelNumber];
  if (channel) {
    channel.isLocked = false;
  }
};

/**
 * Executes an operation with channel lock protection
 * @param channelNumber - The channel number to operate on
 * @param operationName - Name of the operation for debugging
 * @param operation - The operation to execute
 * @returns Promise that resolves with the operation result
 * @internal
 */
export const withChannelLock = async <T>(
  channelNumber: number,
  operationName: string,
  operation: () => Promise<T>
): Promise<T> => {
  try {
    await acquireChannelLock(channelNumber, operationName);
    return await operation();
  } finally {
    releaseChannelLock(channelNumber);
  }
};
