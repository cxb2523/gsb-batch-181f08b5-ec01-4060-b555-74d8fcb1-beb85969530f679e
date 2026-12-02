// SourceSwitcher — single, deterministic path for replacing the active media
// source (file drop, file picker, webcam, math shader).
//
// Lifecycle contract for every switch request:
//
//   1. A monotonically increasing generation token is minted.
//   2. The currently committed source is stopped and disposed SYNCHRONOUSLY
//      (GPU texture released; video and MediaStream tracks stopped), and
//      the renderer is detached from the source texture.  From this moment
//      loop has no source texture and must clear to the background instead
//      of sampling the old (possibly already destroyed) texture.
//   3. The new source is loaded asynchronously by the supplied factory.
//   4. When the factory resolves, the result is committed ONLY if its
//      generation is still the latest request.  A result belonging to a
//      superseded request (user dropped another file in the meantime) is
//      stopped/disposed immediately and never reaches the renderer.
//   5. The winner is started and handed to the renderer through
//      onSourceCommitted.
//
// The switcher is framework-agnostic: React owns the status text/state and
// the AsciiRenderer owns the WebGL texture binding; this class only owns
// the race-free lifecycle ordering.

import type { BaseSource } from './BaseSource';

export type SourceLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface SourceSwitcherHandlers {
  /**
   * Fired synchronously when a switch begins (or the switcher is disposed):
   * the renderer must detach its source sampler so the loop can never render
   * the previous source's texture during the async load window.
   */
  onSourceDetached?: () => void;
  /**
   * Fired once, only for the latest request, after the new source has been
   * constructed and started: the renderer should bind `source.texture`.
   */
  onSourceCommitted?: (source: BaseSource) => void;
  /** Status line / overlay state transitions. */
  onStatus?: (status: SourceLoadStatus, message: string) => void;
}

export type SourceFactory = () => Promise<BaseSource>;

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** Best-effort stop + dispose; never throws into the switch chain. */
function releaseSource(source: BaseSource | null): void {
  if (!source) return;
  try {
    source.stop();
  } catch (err) {
    console.warn('[SourceSwitcher] source.stop() failed:', err);
  }
  try {
    source.dispose();
  } catch (err) {
    console.warn('[SourceSwitcher] source.dispose() failed:', err);
  }
}

export class SourceSwitcher {
  /** The currently committed, renderer-bound source (null between switches). */
  private current:    BaseSource | null = null;
  /** Monotonic request generation; every switch bumps it. */
  private generation = 0;
  private disposed   = false;

  private readonly handlers: SourceSwitcherHandlers;

  constructor(handlers: SourceSwitcherHandlers = {}) {
    this.handlers = handlers;
  }

  get active(): BaseSource | null {
    return this.current;
  }

  /** Forward one animation-frame tick to the active dynamic source. */
  tick(): void {
    this.current?.tick();
  }

  /**
   * Replace the active source with the one produced by `factory`.
   * Resolves when the request has either committed, failed (and reported
   * through onStatus), or been discarded as stale.  Never rejects — load
   * errors are reported via the status handler.
   */
  async switchTo(factory: SourceFactory, label: string): Promise<void> {
    if (this.disposed) return;

    // ── Step 1: mint a new generation and immediately tear down the old ──
    // All of this is synchronous so a second drop arriving in the next
    // event task observes a fully released, detached previous source.
    const gen = ++this.generation;
    const previous = this.current;
    this.current = null;

    releaseSource(previous);
    this.handlers.onSourceDetached?.();
    this.handlers.onStatus?.('loading', 'Loading…');

    // ── Step 2: asynchronously construct the candidate ──────────────────
    let candidate: BaseSource;
    try {
      candidate = await factory();
    } catch (err) {
      // A newer request (or disposal) owns the state now; this failure is stale.
      if (gen !== this.generation || this.disposed) return;
      this.handlers.onStatus?.(
        'error',
        errorMessage(err, 'Failed to load media.'),
      );
      return;
    }

    // ── Step 3: discard results superseded while loading ────────────────
    if (gen !== this.generation || this.disposed) {
      releaseSource(candidate);
      return;
    }

    // ── Step 4: start playback (video.play() etc.) ──────────────────────
    try {
      await candidate.start();
    } catch (err) {
      releaseSource(candidate);
      if (gen === this.generation && !this.disposed) {
        this.handlers.onStatus?.(
          'error',
          errorMessage(err, 'Failed to start media.'),
        );
      }
      return;
    }

    // The request can be superseded while start() was awaiting (e.g. an
    // autoplay promise or a video canplay chain).
    if (gen !== this.generation || this.disposed) {
      releaseSource(candidate);
      return;
    }

    // ── Step 5: commit — only now does the renderer see the new texture ──
    this.current = candidate;
    this.handlers.onSourceCommitted?.(candidate);
    this.handlers.onStatus?.('ready', label);
  }

  /**
   * Permanently shut the switcher down (React unmount).  Invalidates every
   * in-flight request and releases the active source.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1; // invalidate all awaited continuations

    const previous = this.current;
    this.current = null;
    releaseSource(previous);

    this.handlers.onSourceDetached?.();
  }
}
