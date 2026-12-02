import { describe, expect, it } from 'vitest';
import { EngineSync, structureKey } from '../hooks/engineSync';
import { ModuleKind } from '../types/graph';
import type { Graph } from '../types/graph';

const vco = (id: string, freq = 0) => ({
  id,
  kind: ModuleKind.VCO,
  params: { freq, vcoShape: 'saw' as const },
});

const output = (id: string) => ({
  id,
  kind: ModuleKind.OUTPUT,
  params: { drive: 0.2 },
});

const baseGraph = (): Graph => ({
  modules: [vco('vco1'), output('out1')],
  connections: [{ from: { id: 'vco1', port: 'out' }, to: { id: 'out1', port: 'in' } }],
});

describe('structureKey', () => {
  it('ignores canvas positions and parameter values', () => {
    const a = baseGraph();
    const b: Graph = {
      modules: [
        { ...vco('vco1'), params: { freq: 3, vcoShape: 'sine' }, x: 10, y: 20 },
        output('out1'),
      ],
      connections: a.connections,
    };
    expect(structureKey(a)).toBe(structureKey(b));
  });

  it('changes when a cable is added or removed', () => {
    const a = baseGraph();
    const b: Graph = {
      modules: a.modules,
      connections: [
        ...a.connections,
        { from: { id: 'vco1', port: 'out' }, to: { id: 'out1', port: 'inL' } },
      ],
    };
    expect(structureKey(a)).not.toBe(structureKey(b));
  });
});

describe('EngineSync parameter diffing', () => {
  it('sends only changed params on a parameter-only graph update', () => {
    const sync = new EngineSync(baseGraph());
    const next = baseGraph();
    next.modules = [{ ...vco('vco1', 2.5) }, output('out1')];

    const messages = sync.sync(next);
    expect(messages).toEqual([{ type: 'setParam', id: 'vco1', param: 'freq', value: 2.5 }]);
  });

  it('emits nothing when nothing changed', () => {
    const sync = new EngineSync(baseGraph());
    expect(sync.sync(baseGraph())).toEqual([]);
  });

  it('treats a structural change as a loadGraph and snapshots params', () => {
    const sync = new EngineSync(baseGraph());
    const next: Graph = {
      modules: [vco('vco1'), vco('vco2'), output('out1')],
      connections: baseGraph().connections,
    };

    const messages = sync.sync(next);
    expect(messages).toHaveLength(1);
    expect(messages[0].type).toBe('loadGraph');
    if (messages[0].type !== 'loadGraph') throw new Error('expected loadGraph');
    expect(messages[0].generation).toBe(1);
    expect(messages[0].graph.modules.map((m) => m.id)).toEqual(['vco1', 'vco2', 'out1']);
    expect(sync.isReloading).toBe(true);
  });

  it('keeps sending params after a reload is acknowledged (no false "in sync")', () => {
    const sync = new EngineSync(baseGraph());

    // Slider move before any reload.
    const moved = baseGraph();
    moved.modules = [{ ...vco('vco1', 1) }, output('out1')];
    expect(sync.sync(moved)).toEqual([{ type: 'setParam', id: 'vco1', param: 'freq', value: 1 }]);

    // Unrelated cable change triggers a full reload carrying the current value.
    const rewired: Graph = {
      modules: moved.modules,
      connections: [
        ...moved.connections,
        { from: { id: 'vco1', port: 'out' }, to: { id: 'out1', port: 'inL' } },
      ],
    };
    const reload = sync.sync(rewired);
    expect(reload[0].type).toBe('loadGraph');

    // The ack arrives; the snapshot must reflect the engine's actual params.
    const gen = reload[0].type === 'loadGraph' ? reload[0].generation : 0;
    expect(sync.ackLoaded(gen)).toEqual([]);
    expect(sync.isReloading).toBe(false);

    // Another slider move must go out immediately, not be judged "already synced".
    const movedAgain: Graph = {
      modules: [{ ...vco('vco1', 2.25) }, output('out1')],
      connections: rewired.connections,
    };
    expect(sync.sync(movedAgain)).toEqual([
      { type: 'setParam', id: 'vco1', param: 'freq', value: 2.25 },
    ]);
  });

  it('queues parameter edits made during a reload and replays them on ack', () => {
    const sync = new EngineSync(baseGraph());

    const rewired: Graph = {
      modules: baseGraph().modules,
      connections: [
        ...baseGraph().connections,
        { from: { id: 'vco1', port: 'out' }, to: { id: 'out1', port: 'inL' } },
      ],
    };
    const reload = sync.sync(rewired);
    const gen = reload[0].type === 'loadGraph' ? reload[0].generation : 0;

    // Two slider drags land while the worklet is rebuilding.
    const drag1: Graph = {
      modules: [{ ...vco('vco1', 1.5) }, output('out1')],
      connections: rewired.connections,
    };
    expect(sync.sync(drag1)).toEqual([]); // queued, nothing posted yet

    const drag2: Graph = {
      modules: [{ ...vco('vco1', 1.75) }, output('out1')],
      connections: rewired.connections,
    };
    expect(sync.sync(drag2)).toEqual([]);

    // Ack flushes the queue, coalesced to the latest value.
    expect(sync.ackLoaded(gen)).toEqual([
      { type: 'setParam', id: 'vco1', param: 'freq', value: 1.75 },
    ]);

    // Once flushed, the value is part of the snapshot: no duplicate send.
    expect(sync.sync(drag2)).toEqual([]);
  });

  it('replays edits for multiple modules and params after a reload', () => {
    const initial: Graph = {
      modules: [
        vco('vco1'),
        { id: 'd1', kind: ModuleKind.DELAY, params: { mix: 0.4 } },
        output('out1'),
      ],
      connections: [],
    };
    const sync = new EngineSync(initial);
    const reload = sync.sync({
      ...initial,
      connections: [{ from: { id: 'vco1', port: 'out' }, to: { id: 'd1', port: 'in' } }],
    });
    const gen = reload[0].type === 'loadGraph' ? reload[0].generation : 0;

    const edited: Graph = {
      modules: [
        { ...vco('vco1', 3) },
        { id: 'd1', kind: ModuleKind.DELAY, params: { mix: 0.9, feedback: 0.5 } },
        output('out1'),
      ],
      connections: [{ from: { id: 'vco1', port: 'out' }, to: { id: 'd1', port: 'in' } }],
    };
    sync.sync(edited);

    const flushed = sync.ackLoaded(gen);
    expect(flushed).toHaveLength(3);
    expect(flushed).toContainEqual({ type: 'setParam', id: 'vco1', param: 'freq', value: 3 });
    expect(flushed).toContainEqual({ type: 'setParam', id: 'd1', param: 'mix', value: 0.9 });
    expect(flushed).toContainEqual({ type: 'setParam', id: 'd1', param: 'feedback', value: 0.5 });
  });

  it('ignores stale acks from superseded reloads', () => {
    const sync = new EngineSync(baseGraph());
    const first = sync.sync({ modules: baseGraph().modules, connections: [] });
    const firstGen = first[0].type === 'loadGraph' ? first[0].generation : 0;

    // A second structural reload supersedes the first before its ack arrives.
    const second = sync.sync({
      modules: [vco('vco1'), vco('vco2'), output('out1')],
      connections: [],
    });
    const secondGen = second[0].type === 'loadGraph' ? second[0].generation : 0;
    expect(secondGen).toBeGreaterThan(firstGen);

    // Late ack for the old generation must not clear the pending reload.
    expect(sync.ackLoaded(firstGen)).toEqual([]);
    expect(sync.isReloading).toBe(true);
    expect(sync.ackLoaded(secondGen)).toEqual([]);
    expect(sync.isReloading).toBe(false);
  });

  it('a failed reload clears pending state and signals a retry', () => {
    const sync = new EngineSync(baseGraph());
    const reload = sync.sync({ modules: baseGraph().modules, connections: [] });
    const gen = reload[0].type === 'loadGraph' ? reload[0].generation : 0;

    expect(sync.ackError(gen)).toBe(true);
    expect(sync.isReloading).toBe(false);
    // After a failure the next postGraph opens a fresh generation.
    const retry = sync.postGraph(baseGraph());
    expect(retry.generation).toBe(gen + 1);
    expect(sync.isReloading).toBe(true);
  });
});
