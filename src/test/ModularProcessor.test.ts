import './audioWorkletHarness';
import { describe, expect, it } from 'vitest';
import { ModularProcessor } from '../worklet/ModularProcessor';
import { VCO } from '../worklet/modules/VCO';
import { Delay } from '../worklet/modules/Delay';
import { Slew } from '../worklet/modules/Slew';
import { ModuleKind } from '../types/graph';
import type { Connection, Graph, ModuleDefinition } from '../types/graph';
import { createRenderOutputs, FakeMessagePort } from './audioWorkletHarness';

const mod = (id: string, kind: ModuleDefinition['kind'], params?: ModuleDefinition['params']) =>
  ({ id, kind, params }) as ModuleDefinition;

const conn = (from: string, fromPort: string, to: string, toPort: string): Connection => ({
  from: { id: from, port: fromPort },
  to: { id: to, port: toPort },
});

const processorPort = (processor: ModularProcessor): FakeMessagePort =>
  (processor as unknown as { port: FakeMessagePort }).port;

const load = (processor: ModularProcessor, graph: Graph, generation = 1): unknown[] => {
  processor.handleMsg({ type: 'loadGraph', graph, generation });
  return processorPort(processor).posted;
};

const render = (processor: ModularProcessor): Float32Array[][] => {
  const outputs = createRenderOutputs();
  processor.process([], outputs, {});
  return outputs;
};

describe('ModularProcessor instance reuse', () => {
  it('keeps the VCO instance, phase and live frequency across an unrelated rewiring', () => {
    const processor = new ModularProcessor();

    const graph1: Graph = {
      modules: [
        mod('vco', ModuleKind.VCO, { freq: 0, vcoShape: 'saw' }),
        mod('out', ModuleKind.OUTPUT),
      ],
      connections: [conn('vco', 'out', 'out', 'in')],
    };
    const ack1 = load(processor, graph1, 1);
    expect(ack1).toContainEqual({ type: 'graphLoaded', success: true, generation: 1 });

    const vco = processor.getModule('vco') as VCO;
    expect(vco).toBeInstanceOf(VCO);

    // Let the oscillator run so its phase moves away from zero.
    render(processor);
    render(processor);
    const phaseBefore = vco.phaseValue;
    expect(phaseBefore).toBeGreaterThan(0);

    // User drags the frequency slider: applied live, no rebuild.
    processor.handleMsg({ type: 'setParam', id: 'vco', param: 'freq', value: 2 });
    expect(vco.freqValue).toBe(2);

    // Structural change that has nothing to do with the VCO's signal path:
    // add a second cable onto the output module.
    const graph2: Graph = {
      modules: graph1.modules,
      connections: [conn('vco', 'out', 'out', 'in'), conn('vco', 'out', 'out', 'inL')],
    };
    const ack2 = load(processor, graph2, 2);
    expect(ack2).toContainEqual({ type: 'graphLoaded', success: true, generation: 2 });

    // Same instance => phase was never reset, frequency still in effect.
    expect(processor.getModule('vco')).toBe(vco);
    expect(vco.phaseValue).toBe(phaseBefore);
    expect(vco.freqValue).toBe(2);

    // Processing continues from the retained phase rather than restarting.
    render(processor);
    const phaseAfter = vco.phaseValue;
    const advance = (phaseAfter - phaseBefore + 1) % 1;
    expect(advance).toBeGreaterThan(0);
    expect(advance).toBeLessThan(0.5);
  });

  it('creates instances only for new modules', () => {
    const processor = new ModularProcessor();
    const graph1: Graph = {
      modules: [mod('vco', ModuleKind.VCO), mod('out', ModuleKind.OUTPUT)],
      connections: [conn('vco', 'out', 'out', 'in')],
    };
    load(processor, graph1);
    const vco = processor.getModule('vco');

    const graph2: Graph = {
      modules: [
        mod('vco', ModuleKind.VCO),
        mod('lfo', ModuleKind.LFO),
        mod('out', ModuleKind.OUTPUT),
      ],
      connections: graph1.connections,
    };
    load(processor, graph2, 2);

    expect(processor.getModule('vco')).toBe(vco);
    expect(processor.getModule('lfo')).toBeDefined();
    expect(processor.getModule('out')).toBeDefined();
  });

  it('disposes a deleted delay module: ring buffer released and no wiring references it', () => {
    const processor = new ModularProcessor();
    const graph1: Graph = {
      modules: [
        mod('vco', ModuleKind.VCO),
        mod('d1', ModuleKind.DELAY, { delayTime: 0.25, feedback: 0.35, mix: 0.4 }),
        mod('out', ModuleKind.OUTPUT),
      ],
      connections: [conn('vco', 'out', 'd1', 'in'), conn('d1', 'out', 'out', 'in')],
    };
    load(processor, graph1);
    render(processor);

    const delay = processor.getModule('d1') as Delay;
    expect(delay).toBeInstanceOf(Delay);
    expect(delay.hasBuffer).toBe(true);

    // Delete the delay; the VCO is re-routed straight to the output.
    const graph2: Graph = {
      modules: [mod('vco', ModuleKind.VCO), mod('out', ModuleKind.OUTPUT)],
      connections: [conn('vco', 'out', 'out', 'in')],
    };
    load(processor, graph2, 2);

    expect(processor.getModule('d1')).toBeUndefined();
    expect(delay.hasBuffer).toBe(false);

    // Nothing in the rebuilt wiring may still point at the removed module.
    for (const binding of processor.getConnectionBindings()) {
      expect(binding.sourceId).not.toBe('d1');
      expect(binding.targetId).not.toBe('d1');
    }
  });

  it('retains the delay tail when the delay module itself survives a reload', () => {
    const processor = new ModularProcessor();
    // Short delay (480 samples) so a few rendered blocks already fill the
    // region the read pointer looks at.
    const graph1: Graph = {
      modules: [
        mod('vco', ModuleKind.VCO),
        mod('d1', ModuleKind.DELAY, { delayTime: 0.01, feedback: 0.5, mix: 0.9 }),
        mod('out', ModuleKind.OUTPUT),
      ],
      connections: [conn('vco', 'out', 'd1', 'in'), conn('d1', 'out', 'out', 'in')],
    };
    load(processor, graph1);
    // Fill the ring buffer with several blocks of signal.
    for (let i = 0; i < 8; i++) render(processor);
    const delay = processor.getModule('d1') as Delay;

    // Reload with the delay input disconnected: a fresh buffer would now
    // output silence, a retained tail keeps ringing.
    const graph2: Graph = {
      modules: graph1.modules,
      connections: [conn('d1', 'out', 'out', 'in')],
    };
    load(processor, graph2, 2);
    expect(processor.getModule('d1')).toBe(delay);
    expect(delay.hasBuffer).toBe(true);

    const outputs = render(processor);
    const tailEnergy = outputs[0][0].reduce((sum, sample) => sum + Math.abs(sample), 0);
    expect(tailEnergy).toBeGreaterThan(0);
  });

  it('rebinds reused modules to fresh buffers and drops stale connection references', () => {
    const processor = new ModularProcessor();
    const graph1: Graph = {
      modules: [
        mod('vco', ModuleKind.VCO),
        mod('vca', ModuleKind.VCA),
        mod('out', ModuleKind.OUTPUT),
      ],
      connections: [conn('vco', 'out', 'vca', 'in'), conn('vca', 'out', 'out', 'in')],
    };
    load(processor, graph1);

    const vco = processor.getModule('vco')!;
    const oldOutputBuffer = vco.outputs.out;

    // Rewire: VCO drives the output directly, VCA gets a fresh destination.
    const graph2: Graph = {
      modules: graph1.modules,
      connections: [conn('vco', 'out', 'out', 'in'), conn('vco', 'out', 'vca', 'cv')],
    };
    load(processor, graph2, 2);

    // The reused VCO received brand new output buffers.
    expect(vco.outputs.out).not.toBe(oldOutputBuffer);

    // Every stored connection reference points at a *current* output buffer.
    for (const binding of processor.getConnectionBindings()) {
      const sourceModule = processor.getModule(binding.sourceId)!;
      expect(binding.buffer).toBe(sourceModule.outputs[binding.sourcePort]);
      expect(binding.buffer).not.toBe(oldOutputBuffer);
    }

    // The old wiring is gone: nothing feeds the VCA input any more.
    const vca = processor.getModule('vca')!;
    expect(vca.inputConnections.in).toEqual([]);
    expect(vca.inputConnections.cv).toHaveLength(1);
  });

  it('preserves slew limiter position across a reload', () => {
    const processor = new ModularProcessor();
    const graph: Graph = {
      modules: [mod('slew', ModuleKind.SLEW, { riseTime: 0.5, fallTime: 0.5 })],
      connections: [],
    };
    load(processor, graph);
    const slew = processor.getModule('slew') as Slew;
    for (let i = 0; i < 4; i++) render(processor);
    const valueBefore = slew.currentValue;
    expect(valueBefore).toBeGreaterThan(0);

    // Unrelated structural change: add an output module without rewiring.
    processor.handleMsg({
      type: 'loadGraph',
      graph: {
        modules: [
          mod('slew', ModuleKind.SLEW, { riseTime: 0.5, fallTime: 0.5 }),
          mod('out', ModuleKind.OUTPUT),
        ],
        connections: [],
      },
      generation: 2,
    });

    expect(processor.getModule('slew')).toBe(slew);
    expect(slew.currentValue).toBe(valueBefore);
  });
});

describe('ModularProcessor topology and feedback', () => {
  it('processes modules in topological dependency order', () => {
    const processor = new ModularProcessor();
    const graph: Graph = {
      modules: [
        mod('out', ModuleKind.OUTPUT),
        mod('vca', ModuleKind.VCA),
        mod('vco', ModuleKind.VCO),
      ],
      connections: [conn('vco', 'out', 'vca', 'in'), conn('vca', 'out', 'out', 'in')],
    };
    load(processor, graph);

    const order = processor.getSortedModuleIds();
    expect(order.indexOf('vco')).toBeLessThan(order.indexOf('vca'));
    expect(order.indexOf('vca')).toBeLessThan(order.indexOf('out'));
  });

  it('keeps every module scheduled when the patch contains a feedback loop', () => {
    const processor = new ModularProcessor();
    const graph: Graph = {
      modules: [
        mod('vco', ModuleKind.VCO),
        mod('d1', ModuleKind.DELAY),
        mod('att', ModuleKind.ATTEN, { gain: -0.5, offset: 0 }),
        mod('out', ModuleKind.OUTPUT),
      ],
      connections: [
        conn('vco', 'out', 'd1', 'in'),
        conn('d1', 'out', 'att', 'in'),
        conn('att', 'out', 'd1', 'feedback'),
        conn('d1', 'out', 'out', 'in'),
      ],
    };
    expect(() => load(processor, graph)).not.toThrow();

    const order = processor.getSortedModuleIds();
    expect(order.sort()).toEqual(['att', 'd1', 'out', 'vco']);

    const outputs = render(processor);
    for (const channel of outputs[0]) {
      for (const sample of channel) {
        expect(Number.isFinite(sample)).toBe(true);
      }
    }
  });

  it('rejects connections to missing modules and reports the generation on error', () => {
    const processor = new ModularProcessor();
    const graph: Graph = {
      modules: [mod('vco', ModuleKind.VCO)],
      connections: [conn('vco', 'out', 'ghost', 'in')],
    };
    const posted = load(processor, graph, 7);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'error', generation: 7 });
  });

  it('ignores parameter messages for unknown ids without throwing', () => {
    const processor = new ModularProcessor();
    expect(() =>
      processor.handleMsg({ type: 'setParam', id: 'nope', param: 'freq', value: 1 })
    ).not.toThrow();
  });
});
