import { Howl } from "howler";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { checkAudioPermission, claimSound, freeSound, getSoundGeneration, isSoundEnabled, preloadSounds, SoundName, unlockAudioContext } from "./runtime";
import { SoundHookReturn, SoundOptions } from "./types";

interface SoundContextType {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

// We'll get the actual context from components.tsx when using it
type SoundContextValue = React.Context<SoundContextType | null>;

// This will be set by SoundProvider from components.tsx
let SoundContext: SoundContextValue;

// Function to set the context from components.tsx
export function setSoundContext(context: SoundContextValue): void {
  SoundContext = context;
}

/**
 * Hook for using a sound in a React component.
 * Will use local bundled sounds if available before falling back to remote.
 */
export function useSound(soundName: SoundName, defaultOptions: SoundOptions = {}): SoundHookReturn {
  const [isLoaded, setIsLoaded] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  // One player for normal plays, one for looped plays (see PlayerOptions in runtime)
  const playersRef = useRef<Record<PlayerKind, Howl | null>>({ once: null, loop: null });
  // Which registration generation each player was claimed for. `registerSounds` releases cached
  // players when a pack URL changes, so a player from an older generation must not be reused.
  const generationsRef = useRef<Record<PlayerKind, number | null>>({ once: null, loop: null });
  const activeSoundsRef = useRef<Array<{ id: number; loop: boolean; howl: Howl; resolver?: () => void }>>([]);

  /** The cached player for `kind`, unless a pack update has invalidated it */
  function currentPlayer(kind: PlayerKind): Howl | null {
    const howl = playersRef.current[kind];
    if (!howl || generationsRef.current[kind] !== getSoundGeneration(soundName)) return null;
    return howl;
  }

  // Get sound enabled state from context if available, fall back to global state
  let enabled = isSoundEnabled();
  try {
    const soundContext = SoundContext ? useContext(SoundContext) : null;
    if (soundContext) enabled = soundContext.enabled;
  } catch (_e) { /* SoundContext may not be available */ }

  // Lazy loading approach - only load the sound when needed
  const ensureLoaded = useCallback(async (kind: PlayerKind): Promise<Howl> => {
    const existing = currentPlayer(kind);
    if (existing) return existing;

    // Drop a player whose pack was updated: release our claim on it first (the runtime swallows
    // releases of invalidated players) so the replacement starts with a clean subscription count.
    if (playersRef.current[kind]) {
      playersRef.current[kind] = null;
      generationsRef.current[kind] = null;
      release(soundName, kind);
    }

    const generation = getSoundGeneration(soundName);
    try {
      const howl = await (kind === "loop" ? claimSound(soundName, { loop: true }) : claimSound(soundName));

      // The pack may have changed while the player was being claimed; the runtime should have
      // rejected, but never keep a stale player if it did not.
      if (getSoundGeneration(soundName) !== generation) {
        release(soundName, kind);
        throw new Error(`Sound "${soundName}" was updated while it was loading`);
      }

      // Set up event listeners
      howl.on("end", (id) => {
        const soundIndex = activeSoundsRef.current.findIndex((sound) => sound.id === id && sound.howl === howl);
        if (soundIndex >= 0) {
          const sound = activeSoundsRef.current[soundIndex];

          if (sound.resolver) sound.resolver(); // Resolve sound (eg. created in play())
          if (!sound.loop) activeSoundsRef.current.splice(soundIndex, 1);
        }

        // Free this player once none of its sounds are playing
        if (!activeSoundsRef.current.some((sound) => sound.howl === howl) && playersRef.current[kind] === howl) {
          playersRef.current[kind] = release(soundName, kind);
        }
        if (activeSoundsRef.current.length === 0) setIsPlaying(false);
      });

      playersRef.current[kind] = howl;
      generationsRef.current[kind] = generation;
      setIsLoaded(true);
      return howl;
    } catch (error) {
      console.error("Error loading sound:", error);
      throw error;
    }
  }, [soundName, setIsPlaying]);

  const play = useCallback(
    async (options: SoundOptions = defaultOptions) => {
      if (!enabled) return;

      try {
        // Ensure audio context is unlocked before playing
        await unlockAudioContext();

        const loop = options.loop !== undefined ? options.loop : false;
        // Ensure the sound is loaded
        const howl = await ensureLoaded(loop ? "loop" : "once");
        // A pack update may have landed while we were claiming the player; if so, release the
        // now-stale claim and don't play outdated audio.
        if (generationsRef.current[loop ? "loop" : "once"] !== getSoundGeneration(soundName)) {
          release(soundName, loop ? "loop" : "once");
          return;
        }

        if (options.volume !== undefined) howl.volume(options.volume);
        if (options.rate !== undefined) howl.rate(options.rate);
        howl.loop(loop);

        const id = howl.play();
        setIsPlaying(true);

        if (loop) {
          // For looped sounds, we just track them but don't resolve
          activeSoundsRef.current.push({ id, loop, howl });
          return;
        }

        // For non-looped sounds, return a promise that resolves when the sound ends
        return new Promise<void>((resolve) => {
          activeSoundsRef.current.push({ id, loop, howl, resolver: () => resolve() });
        });
      } catch (error) {
        console.error("Error playing sound:", error);
        throw error;
      }
    },
    // isLoaded is a required dep for handling changed sound name
    [defaultOptions, enabled, ensureLoaded, isLoaded]
  );

  const stopAll = useCallback(() => {
    // Resolve any pending promises
    activeSoundsRef.current.forEach((sound) => {
      if (sound.resolver) sound.resolver();
    });
    activeSoundsRef.current = [];

    for (const kind of PLAYER_KINDS) {
      const howl = playersRef.current[kind];
      if (!howl) continue;
      howl.stop();
      playersRef.current[kind] = null;
      generationsRef.current[kind] = null;
      release(soundName, kind);
    }
  }, [soundName]);

  const stop = useCallback(() => {
    stopAll();
    setIsPlaying(false);
  }, [stopAll]);

  const pause = useCallback(() => {
    for (const kind of PLAYER_KINDS) playersRef.current[kind]?.pause();
    setIsPlaying(false);
  }, []);

  const resume = useCallback(() => {
    if (!enabled || activeSoundsRef.current.length === 0) return;

    // Try to unlock audio context before resuming
    unlockAudioContext().then(() => {
      activeSoundsRef.current.forEach(({ id, howl }) => howl.play(id));
      setIsPlaying(true);
    });
  }, [enabled]);

  useEffect(() => {
    if (!enabled && isPlaying) pause(); // Pause all sounds when disabled
  }, [enabled, isPlaying, pause]);

  // Cleanup on unmount
  useEffect(() => {
    preloadSounds([soundName]).then(
      () => setIsLoaded(true),
      () => { /* a failed (or superseded) preload is retried when the sound is played */ }
    );

    return () => {
      setIsLoaded(false);
      setIsPlaying(false);
      stopAll();
    };
  }, [soundName, stopAll]);

  const checkPermission = useCallback(() => checkAudioPermission(), []);

  return { play, stop, pause, resume, isPlaying, isLoaded, checkPermission };
}

type PlayerKind = "once" | "loop";
const PLAYER_KINDS: PlayerKind[] = ["once", "loop"];

/** Free a hook's player; returns null to clear the ref */
function release(soundName: SoundName, kind: PlayerKind): null {
  return kind === "loop" ? freeSound(soundName, { loop: true }) : freeSound(soundName);
}

interface UseSoundOnChangeOptions extends SoundOptions {
  initial?: boolean;
}

/**
 * Hook for playing a sound when a value changes
 */
export function useSoundOnChange<T>(soundName: SoundName, value: T, options?: UseSoundOnChangeOptions): void {
  const { play } = useSound(soundName);
  const initialRef = useRef(true);

  useEffect(() => {
    const skipThisInitialRun = initialRef.current && options?.initial === false;
    initialRef.current = false;
    if (skipThisInitialRun) return;

    play(options).catch((err) => console.error("Failed to play sound:", err));
  }, [value]);
}

/**
 * Hook for accessing and controlling the sound enabled state
 */
export function useSoundEnabled(): [boolean, (enabled: boolean) => void] {
  const context = useContext(SoundContext);
  if (!context) throw new Error("useSoundEnabled must be used within a SoundProvider");

  return [context.enabled, context.setEnabled];
}
