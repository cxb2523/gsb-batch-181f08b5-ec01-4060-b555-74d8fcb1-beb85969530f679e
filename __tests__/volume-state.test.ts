/**
 * @fileoverview Tests for the shared volume state spanning pause/resume,
 * volume ducking, the global volume multiplier and resource cleanup on
 * end/stop/destroy. All audio elements are local mocks; no real network or
 * audio files are used.
 */

import {
  queueAudio,
  stopCurrentAudioInChannel,
  stopAllAudioInChannel,
  destroyChannel,
  playAudioQueue
} from '../src/core';
import { pauseChannel, resumeChannel, pauseWithFade, resumeWithFade } from '../src/pause';
import {
  setChannelVolume,
  setGlobalVolume,
  getGlobalVolume,
  setVolumeDucking,
  clearVolumeDucking,
  applyVolumeDucking,
  restoreVolumeLevels
} from '../src/volume';
import { audioChannels, onAudioProgress } from '../src/info';
import { toMockAudioElement, MockAudioElement } from './setup';
import { FadeType } from '../src/types';

beforeEach(async () => {
  jest.clearAllMocks();
  audioChannels.length = 0;
  clearVolumeDucking();
  await setGlobalVolume(1.0);
});

/**
 * Configures ducking with priority on channel 1 and instant transitions so the
 * assertions are deterministic and independent of timer behaviour.
 */
const configureInstantDucking = (duckingVolume: number = 0.2): void => {
  setVolumeDucking({
    duckTransitionDuration: 0,
    duckingVolume,
    priorityChannel: 1,
    priorityVolume: 1.0,
    restoreTransitionDuration: 0
  });
};

/**
 * Returns the event types for which removeEventListener was invoked on a mock
 * audio element. Used to prove specific listeners were detached without relying
 * on exact function-identity matching (some handlers are stored cast).
 */
const removedEventTypes = (element: MockAudioElement): string[] =>
  element.removeEventListener.mock.calls.map((call) => call[0] as string);

describe('Shared volume state: pause/resume with global volume multiplier', () => {
  it('recomputes output as channel volume x global volume on resume', async () => {
    await queueAudio('song.mp3', 0);
    const audio = toMockAudioElement(audioChannels[0].queue[0]);
    audio.paused = false;

    await setChannelVolume(0, 0.8);
    expect(audio.volume).toBeCloseTo(0.8, 5);

    // Pause and remember the actual output level
    await pauseChannel(0);
    expect(audioChannels[0].isPaused).toBe(true);
    expect(audioChannels[0].pausedVolume).toBeCloseTo(0.8, 5);

    // Change the global multiplier while the channel is paused
    await setGlobalVolume(0.5);

    // Resume must reflect the NEW multiplier rather than the old element value
    await resumeChannel(0);
    expect(audioChannels[0].isPaused).toBe(false);
    expect(audio.volume).toBeCloseTo(0.8 * 0.5, 5); // 0.4
    // Desired channel volume is preserved
    expect(audioChannels[0].volume).toBeCloseTo(0.8, 5);
    // The transient paused-volume marker is released after resume
    expect(audioChannels[0].pausedVolume).toBeUndefined();
  });

  it('does not carry the stale pre-pause element volume through resume', async () => {
    await queueAudio('song.mp3', 0);
    const audio = toMockAudioElement(audioChannels[0].queue[0]);
    audio.paused = false;

    await setChannelVolume(0, 0.6);
    await pauseChannel(0);

    // Tamper with the element volume while paused (simulates external writes)
    audio.volume = 0.6;

    await setGlobalVolume(0.25);
    await resumeChannel(0);

    // Output comes from shared state, not the stale element value
    expect(audio.volume).toBeCloseTo(0.6 * 0.25, 5); // 0.15
  });

  it('applies a global-volume change made during pause after a fade resume', async () => {
    await queueAudio('song.mp3', 0);
    const audio = toMockAudioElement(audioChannels[0].queue[0]);
    audio.paused = false;
    await setChannelVolume(0, 0.8);

    await pauseWithFade(FadeType.Gentle, 0, 0); // instant fade pause
    expect(audioChannels[0].isPaused).toBe(true);

    await setGlobalVolume(0.5);
    await resumeWithFade(undefined, 0, 0); // instant fade resume

    expect(audioChannels[0].isPaused).toBe(false);
    expect(audio.volume).toBeCloseTo(0.8 * 0.5, 5); // 0.4
  });
});

describe('Shared volume state: pause/resume while ducking is active', () => {
  it('keeps a background channel ducked across pause/resume', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1); // priority channel triggers ducking

    const background = toMockAudioElement(audioChannels[0].queue[0]);
    background.paused = false;
    await setChannelVolume(0, 0.8); // desired level
    await applyVolumeDucking(1);

    // Background is ducked to duckingVolume (0.2) x global (1.0)
    expect(audioChannels[0].isDucked).toBe(true);
    expect(background.volume).toBeCloseTo(0.2, 5);

    // Pause while ducked - the actual (ducked) output is preserved
    await pauseChannel(0);
    expect(audioChannels[0].pausedVolume).toBeCloseTo(0.2, 5);

    // Resume while still ducked: must remain suppressed, not jump to 0.8
    await resumeChannel(0);
    expect(audioChannels[0].isDucked).toBe(true);
    expect(background.volume).toBeCloseTo(0.2, 5);
    // Desired channel volume untouched by ducking
    expect(audioChannels[0].volume).toBeCloseTo(0.8, 5);
  });

  it('restores the un-ducked level once ducking lifts after a paused interval', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    background.paused = false;
    await setChannelVolume(0, 0.8);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    // Pause the background channel during ducking
    await pauseChannel(0);

    // Priority channel empties -> ducking baseline restored for every channel
    audioChannels[1].queue.shift();
    await restoreVolumeLevels(1);

    expect(audioChannels[0].isDucked).toBe(false);

    // Resuming now returns to the un-ducked desired level (x global)
    await resumeChannel(0);
    expect(background.volume).toBeCloseTo(0.8, 5);
  });

  it('combines ducking and a global-volume change made while paused', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    background.paused = false;
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    await pauseChannel(0);
    // Global multiplier changes during the paused + ducked window
    await setGlobalVolume(0.5);
    await resumeChannel(0);

    // Still ducked, now scaled by the new global multiplier: 0.2 * 0.5 = 0.1
    expect(audioChannels[0].isDucked).toBe(true);
    expect(background.volume).toBeCloseTo(0.1, 5);
  });

  it('retains the ducked state across a fade pause/resume cycle', async () => {
    configureInstantDucking(0.25);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    background.paused = false;
    await setChannelVolume(0, 0.9);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.25, 5);

    await pauseWithFade(FadeType.Linear, 0, 0);
    await resumeWithFade(undefined, 0, 0);

    // After the fade cycle the effective output is re-asserted and stays ducked
    expect(audioChannels[0].isDucked).toBe(true);
    expect(background.volume).toBeCloseTo(0.25, 5);
    expect(audioChannels[0].volume).toBeCloseTo(0.9, 5);
  });
});

describe('Shared volume state: global volume while ducking', () => {
  it('keeps a ducked channel ducked (re-scaled) when global volume changes', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    await setChannelVolume(0, 0.8);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    // A global-volume change must not undo the ducking suppression
    await setGlobalVolume(0.5);
    expect(audioChannels[0].isDucked).toBe(true);
    expect(background.volume).toBeCloseTo(0.2 * 0.5, 5); // 0.1

    // After ducking lifts, output returns to desired x global
    audioChannels[1].queue.shift();
    await restoreVolumeLevels(1);
    expect(audioChannels[0].isDucked).toBe(false);
    expect(background.volume).toBeCloseTo(0.8 * 0.5, 5); // 0.4
  });

  it('scales the priority channel by the global multiplier too', async () => {
    configureInstantDucking(0.2);

    await queueAudio('voice.mp3', 1);
    const priority = toMockAudioElement(audioChannels[1].queue[0]);
    await applyVolumeDucking(1);

    await setGlobalVolume(0.4);
    // priorityVolume 1.0 x global 0.4
    expect(priority.volume).toBeCloseTo(0.4, 5);
  });
});

describe('Resource cleanup on natural end', () => {
  it('removes progress listeners and resets pause/ducking state when audio ends', async () => {
    configureInstantDucking(0.2);

    await queueAudio('first.mp3', 0);
    await queueAudio('second.mp3', 0);
    const first = toMockAudioElement(audioChannels[0].queue[0]);

    const progressCallback = jest.fn();
    onAudioProgress(0, progressCallback);

    first.paused = false;
    first.simulateTimeUpdate(1);
    const progressCallsWhileAttached = progressCallback.mock.calls.length;
    expect(progressCallsWhileAttached).toBeGreaterThan(0);

    // Natural end of the first track
    first.simulateEnded();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The first element left the queue
    expect(audioChannels[0].queue[0]).not.toBe(first);

    // Its progress listener was detached: inspect the mock's own listener map.
    // The internal map is private but exposed through the mock's behaviour, so
    // assert via removeEventListener calls which cleanup must have made.
    const removedProgressTypes = first.removeEventListener.mock.calls
      .map((call) => call[0])
      .filter((type) => ['timeupdate', 'loadedmetadata', 'play', 'pause', 'ended'].includes(type));
    expect(removedProgressTypes).toEqual(expect.arrayContaining(['timeupdate', 'ended']));

    // Pause/ducking transient state does not leak into the next track
    expect(audioChannels[0].isPaused).toBe(false);
    expect(audioChannels[0].pausedVolume).toBeUndefined();
    expect(audioChannels[0].fadeState).toBeUndefined();
  });

  it('restores ducked background channels when the priority track ends naturally', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    const priority = toMockAudioElement(audioChannels[1].queue[0]);
    await setChannelVolume(0, 0.7);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    // Priority audio ends naturally (non-looping), emptying its queue
    priority.paused = false;
    priority.simulateEnded();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(audioChannels[1].queue.length).toBe(0);
    expect(audioChannels[0].isDucked).toBe(false);
    expect(background.volume).toBeCloseTo(0.7, 5);
  });
});

describe('Resource cleanup on stopCurrentAudioInChannel', () => {
  it('detaches progress and lifecycle listeners and resets playback state', async () => {
    await queueAudio('first.mp3', 0);
    await queueAudio('second.mp3', 0);
    const first = toMockAudioElement(audioChannels[0].queue[0]);

    const progressCallback = jest.fn();
    onAudioProgress(0, progressCallback);
    first.simulateTimeUpdate(1);
    expect(progressCallback).toHaveBeenCalled();

    await stopCurrentAudioInChannel(0);

    // First element removed, second now current
    expect(audioChannels[0].queue).toHaveLength(1);
    expect(audioChannels[0].queue[0]).not.toBe(first);

    // Lifecycle and progress listeners were removed by event type
    expect(removedEventTypes(first)).toEqual(
      expect.arrayContaining(['ended', 'play', 'loadedmetadata', 'timeupdate'])
    );

    expect(audioChannels[0].isPaused).toBe(false);
    expect(audioChannels[0].pausedVolume).toBeUndefined();
    expect(audioChannels[0].fadeState).toBeUndefined();
  });

  it('does not leave ducking active when the priority channel stops its last audio', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    await setChannelVolume(0, 0.7);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    await stopCurrentAudioInChannel(1);

    expect(audioChannels[1].queue.length).toBe(0);
    expect(audioChannels[0].isDucked).toBe(false);
    expect(background.volume).toBeCloseTo(0.7, 5);
  });
});

describe('Resource cleanup on stopAllAudioInChannel', () => {
  it('clears listeners and Web Audio nodes for every queued element', async () => {
    await queueAudio('a.mp3', 0);
    await queueAudio('b.mp3', 0);
    const elements = audioChannels[0].queue.map((audio) => toMockAudioElement(audio));

    // Attach a fake Web Audio node set so cleanup has something to remove
    const disconnected = jest.fn();
    const fakeGain = {
      connect: jest.fn(),
      context: { currentTime: 0 },
      disconnect: disconnected,
      gain: {
        cancelScheduledValues: jest.fn(),
        linearRampToValueAtTime: jest.fn(),
        setValueAtTime: jest.fn(),
        value: 1
      }
    };
    const fakeSource = { connect: jest.fn(), disconnect: disconnected };
    audioChannels[0].webAudioContext = {} as AudioContext;
    audioChannels[0].webAudioNodes = new Map();
    elements.forEach((element) => {
      audioChannels[0].webAudioNodes!.set(element as unknown as HTMLAudioElement, {
        gainNode: fakeGain as unknown as GainNode,
        sourceNode: fakeSource as unknown as MediaElementAudioSourceNode
      });
    });

    await stopAllAudioInChannel(0);

    expect(audioChannels[0].queue).toHaveLength(0);
    // Both elements' nodes disconnected and unregistered
    expect(disconnected).toHaveBeenCalled();
    elements.forEach((element) => {
      expect(audioChannels[0].webAudioNodes!.has(element as unknown as HTMLAudioElement)).toBe(
        false
      );
    });
    // The element that was actually playing had its lifecycle/progress listeners
    // detached; the never-played queued element had none to begin with
    expect(removedEventTypes(elements[0])).toEqual(expect.arrayContaining(['ended', 'timeupdate']));
    expect(audioChannels[0].isPaused).toBe(false);
    expect(audioChannels[0].isDucked).toBe(false);
    expect(audioChannels[0].pausedVolume).toBeUndefined();
  });

  it('restores background volume instead of leaving ducking stuck on', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    await setChannelVolume(0, 0.6);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    // Stop EVERYTHING on the priority channel. Previously restore ran while the
    // queue was still populated and early-returned, leaving ducking stuck.
    await stopAllAudioInChannel(1);

    expect(audioChannels[1].queue.length).toBe(0);
    expect(audioChannels[0].isDucked).toBe(false);
    expect(background.volume).toBeCloseTo(0.6, 5);
  });
});

describe('Resource cleanup on destroyChannel', () => {
  it('tears down all queued audio nodes/listeners and clears ducking baseline', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    await queueAudio('voice2.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    const priorityElements = audioChannels[1].queue.map((audio) => toMockAudioElement(audio));
    await setChannelVolume(0, 0.7);
    await applyVolumeDucking(1);
    expect(background.volume).toBeCloseTo(0.2, 5);

    await destroyChannel(1);

    // Channel removed entirely
    expect(audioChannels[1]).toBeUndefined();
    // Ducking cannot remain active for a destroyed priority channel
    expect(audioChannels[0].isDucked).toBe(false);
    expect(background.volume).toBeCloseTo(0.7, 5);

    // The priority element that was playing had its listeners detached; the
    // never-played queued element had no listeners registered yet
    expect(removedEventTypes(priorityElements[0])).toEqual(
      expect.arrayContaining(['ended', 'timeupdate'])
    );
  });

  it('releases paused/fade state and progress callbacks', async () => {
    await queueAudio('song.mp3', 2);
    const audio = toMockAudioElement(audioChannels[2].queue[0]);
    audio.paused = false;
    await pauseWithFade(FadeType.Gentle, 2, 0);
    expect(audioChannels[2].fadeState).toBeDefined();

    const progressCallback = jest.fn();
    onAudioProgress(2, progressCallback);

    await destroyChannel(2);

    expect(audioChannels[2]).toBeUndefined();
    // Detached element no longer drives any callback
    audio.simulateTimeUpdate(9);
    expect(progressCallback).not.toHaveBeenCalled();
  });
});

describe('Concurrent stop and resume calls', () => {
  it('ends self-consistent when resume runs against a channel stopped in parallel', async () => {
    await queueAudio('song.mp3', 0);
    const audio = toMockAudioElement(audioChannels[0].queue[0]);
    audio.paused = false;
    await pauseChannel(0);
    expect(audioChannels[0].isPaused).toBe(true);

    // Fire resume and stop concurrently; both operate under the channel lock
    await Promise.all([resumeChannel(0), stopCurrentAudioInChannel(0)]);

    // Whichever order the lock serialized them in, the final state is coherent:
    // the queue is empty and no playback/ducking state lingers
    expect(audioChannels[0].queue).toHaveLength(0);
    expect(audioChannels[0].isPaused).toBe(false);
    expect(audioChannels[0].isDucked ?? false).toBe(false);
    expect(audioChannels[0].pausedVolume).toBeUndefined();
  });

  it('never leaves ducking active with an empty priority queue under contention', async () => {
    configureInstantDucking(0.2);

    await queueAudio('background.mp3', 0);
    await queueAudio('voice.mp3', 1);
    const background = toMockAudioElement(audioChannels[0].queue[0]);
    await setChannelVolume(0, 0.7);
    await applyVolumeDucking(1);
    expect(audioChannels[0].isDucked).toBe(true);

    const priority = toMockAudioElement(audioChannels[1].queue[0]);
    priority.paused = false;
    await pauseChannel(1);

    // Contend resume against both stop variants across repeated runs
    for (let i = 0; i < 5; i++) {
      // Re-queue a fresh priority track for iterations after the first
      if (audioChannels[1].queue.length === 0) {
        await queueAudio(`voice-${i}.mp3`, 1);
        await applyVolumeDucking(1);
        const fresh = toMockAudioElement(audioChannels[1].queue[0]);
        fresh.paused = false;
        await pauseChannel(1);
      }

      await Promise.all([
        resumeChannel(1),
        i % 2 === 0 ? stopCurrentAudioInChannel(1) : stopAllAudioInChannel(1)
      ]);

      // The invariant: empty priority queue => ducking fully lifted
      if (audioChannels[1].queue.length === 0) {
        expect(audioChannels[0].isDucked).toBe(false);
        expect(background.volume).toBeCloseTo(0.7, 5);
      }
    }
  });

  it('keeps a single coherent current audio when stop races resume', async () => {
    await queueAudio('first.mp3', 0);
    await queueAudio('second.mp3', 0);
    const first = toMockAudioElement(audioChannels[0].queue[0]);
    first.paused = false;
    await pauseChannel(0);

    await Promise.all([resumeChannel(0), stopCurrentAudioInChannel(0)]);

    // Exactly one audio remains (the second), never a dangling reference to first
    expect(audioChannels[0].queue).toHaveLength(1);
    expect(audioChannels[0].queue[0]).not.toBe(first);
    expect(audioChannels[0].isPaused).toBe(false);
  });
});

describe('Playback restart uses the shared volume state', () => {
  it('applies the effective volume to a track that starts after a global change', async () => {
    await setGlobalVolume(0.4);
    await queueAudio('first.mp3', 0);
    await queueAudio('second.mp3', 0);
    await setChannelVolume(0, 0.5);

    await stopCurrentAudioInChannel(0);
    await new Promise((resolve) => setTimeout(resolve, 20));

    const next = toMockAudioElement(audioChannels[0].queue[0]);
    // New current audio plays at channel volume 0.5 x global 0.4 = 0.2
    expect(next.volume).toBeCloseTo(0.2, 5);
  });

  it('starts a background track ducked when the priority channel is active', async () => {
    configureInstantDucking(0.2);

    // Background channel with two tracks
    await queueAudio('bg1.mp3', 0);
    await queueAudio('bg2.mp3', 0);
    await setChannelVolume(0, 0.9);
    // Priority channel active and ducking
    await queueAudio('voice.mp3', 1);
    await applyVolumeDucking(1);

    // Advance the background queue to its second track while ducking is active
    await stopCurrentAudioInChannel(0);
    await new Promise((resolve) => setTimeout(resolve, 20));

    const nextBackground = toMockAudioElement(audioChannels[0].queue[0]);
    expect(audioChannels[0].isDucked).toBe(true);
    expect(nextBackground.volume).toBeCloseTo(0.2, 5);

    // playAudioQueue directly must also honour the shared state
    await playAudioQueue(0);
    expect(nextBackground.volume).toBeCloseTo(0.2, 5);
  });
});

describe('Mock audio element construction (no network dependency)', () => {
  it('uses only locally constructed mock audio elements', () => {
    const local = new MockAudioElement('local.mp3');
    expect(local.src).toBe('local.mp3');
    expect(typeof local.play).toBe('function');
    expect(typeof local.pause).toBe('function');
    // No src points at a remote resource; the element is an in-memory mock
    expect(audioChannels.length).toBe(0);
    expect(getGlobalVolume()).toBe(1.0);
  });
});
