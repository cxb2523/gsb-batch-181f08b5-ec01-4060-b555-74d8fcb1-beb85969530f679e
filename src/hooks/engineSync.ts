import type { Graph, ModuleParams } from '../types/graph';
import type { LoadGraphMessage, SetParamMessage } from '../types/messages';

/**
 * Structure that forces a full engine reload: the module set (id + kind) and
 * the cables. Canvas positions and parameter values are deliberately excluded.
 */
export function structureKey(graph: Graph): string {
  return JSON.stringify({
    modules: graph.modules.map(({ id, kind }) => ({ id, kind })),
    connections: graph.connections,
  });
}

/**
 * Pure bookkeeping for the UI side of the audio engine. It knows nothing about
 * React or AudioWorklet nodes: callers feed graph changes in and post the
 * returned messages. Keeping this class pure makes the reload / parameter
 * reconciliation logic unit-testable without a browser.
 *
 * Two invariants are maintained:
 *
 *  1. `sentParams` always reflects what the engine is believed to hold once
 *     the in-flight reload (if any) is acknowledged. After a reload the map is
 *     snapshotted from the graph itself, so a later slider move is never
 *     mistaken for an already-synced value.
 *  2. Parameter edits that arrive while a reload is in flight are queued and
 *     replayed (coalesced, latest value wins) only after the matching
 *     `graphLoaded` ack comes back, so they can never be lost or applied
 *     against a graph that is still being rebuilt.
 */
export class EngineSync {
  private sentParams = new Map<string, ModuleParams | undefined>();
  private pendingEdits: SetParamMessage[] = [];
  private generation = 0;
  private pendingGeneration: number | null = null;
  private lastStructureKey: string;

  constructor(initialGraph: Graph) {
    this.lastStructureKey = structureKey(initialGraph);
    this.sentParams = new Map(initialGraph.modules.map((m) => [m.id, { ...(m.params ?? {}) }]));
  }

  /**
   * Applies a graph change. Returns the messages the caller must post, in
   * order. A structural change yields one loadGraph; a parameter-only change
   * yields setParam messages (or queues them while a reload is in flight).
   */
  sync(graph: Graph): Array<LoadGraphMessage | SetParamMessage> {
    const key = structureKey(graph);
    if (key !== this.lastStructureKey) {
      this.lastStructureKey = key;
      return [this.beginReload(graph)];
    }
    return this.diffParams(graph);
  }

  /**
   * Forces a full graph load regardless of whether the structure changed
   * (engine start, manual reload). Snapshots params and opens a reload
   * generation; queued edits are dropped because the graph itself carries
   * every current parameter value.
   */
  postGraph(graph: Graph): LoadGraphMessage {
    this.lastStructureKey = structureKey(graph);
    return this.beginReload(graph);
  }

  /** True while a loadGraph has been sent but not yet acknowledged. */
  get isReloading(): boolean {
    return this.pendingGeneration !== null;
  }

  /** Generation of the in-flight reload (test/introspection). */
  get currentGeneration(): number {
    return this.generation;
  }

  private beginReload(graph: Graph): LoadGraphMessage {
    this.generation += 1;
    this.pendingGeneration = this.generation;
    this.pendingEdits = [];
    this.sentParams = new Map(graph.modules.map((m) => [m.id, { ...(m.params ?? {}) }]));
    return { type: 'loadGraph', graph, generation: this.generation };
  }

  private diffParams(graph: Graph): SetParamMessage[] {
    const messages: SetParamMessage[] = [];

    for (const module of graph.modules) {
      const previous = this.sentParams.get(module.id);
      if (previous === module.params) continue;

      const moduleEdits: SetParamMessage[] = [];
      for (const [param, value] of Object.entries(module.params ?? {})) {
        if (value === undefined) continue;
        if ((previous as Record<string, unknown> | undefined)?.[param] === value) continue;
        moduleEdits.push({ type: 'setParam', id: module.id, param, value });
      }

      this.sentParams.set(module.id, module.params);

      if (this.pendingGeneration !== null) {
        // The engine is still rebuilding. The loadGraph already contains this
        // module's current params, but a newer edit may land before the ack:
        // queue it and replay once the rebuild completes.
        this.pendingEdits.push(...moduleEdits);
      } else {
        messages.push(...moduleEdits);
      }
    }

    return messages;
  }

  /**
   * Handles a graphLoaded ack. Stale acks (from an earlier, superseded
   * reload) are ignored. Returns the queued parameter edits that must now be
   * re-sent, latest value per (id, param) winning.
   */
  ackLoaded(generation: number): SetParamMessage[] {
    if (this.pendingGeneration === null || generation !== this.pendingGeneration) {
      return [];
    }
    this.pendingGeneration = null;

    const coalesced = new Map<string, SetParamMessage>();
    for (const edit of this.pendingEdits) {
      coalesced.set(`${edit.id}\u0000${edit.param}`, edit);
    }
    this.pendingEdits = [];

    // Fold the flushed values into the snapshot so the next graph diff does
    // not re-send them.
    for (const edit of coalesced.values()) {
      const current = this.sentParams.get(edit.id) ?? {};
      this.sentParams.set(edit.id, { ...current, [edit.param]: edit.value });
    }

    return [...coalesced.values()];
  }

  /**
   * Handles a worklet error for a reload. Returns true when the caller should
   * retry the full graph load; pending edits are discarded because their
   * target graph was never installed.
   */
  ackError(generation: number): boolean {
    if (this.pendingGeneration === null || generation !== this.pendingGeneration) {
      return false;
    }
    this.pendingGeneration = null;
    this.pendingEdits = [];
    // Nothing about the failed graph can be trusted as engine state; a
    // fresh postGraph re-snapshots before retrying.
    this.sentParams = new Map();
    return true;
  }
}
