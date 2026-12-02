import type { ModuleParams } from '../../types/graph';

export interface ConnectionSource {
  buffer: Float32Array;
  sourceId: string;
  sourcePort: string;
}

export abstract class Module {
  id: string;
  kind: string;
  params: ModuleParams;
  inputs: Record<string, Float32Array>;
  outputs: Record<string, Float32Array>;
  inputConnections: Record<string, ConnectionSource[]>;
  scratchBuffers: Map<string, Float32Array>;

  constructor(id: string, kind: string, params: ModuleParams = {}) {
    this.id = id;
    this.kind = kind;
    this.params = params;
    this.inputs = {};
    this.outputs = {};
    this.inputConnections = {};
    this.scratchBuffers = new Map();
  }

  abstract process(): void;

  /**
   * Live parameter update from the UI. Subclasses that cache params in
   * fields override applyParams() to re-read them; there is no rebuild, so
   * oscillator phases and delay buffers survive the change.
   */
  setParam(key: string, value: number | string): void {
    (this.params as Record<string, number | string>)[key] = value;
    this.applyParams();
  }

  /**
   * Adopts a parameter snapshot from a reloaded graph and refreshes any
   * cached fields. DSP state (phase, delay buffers, slew position) is left
   * untouched, so a reused instance keeps sounding with the new values.
   */
  rebindParams(params: ModuleParams): void {
    this.params = { ...(params || {}) };
    this.applyParams();
  }

  protected applyParams(): void {}

  /**
   * Release DSP resources (delay buffers, scratch memory) when the module is
   * removed from the graph. Stateless modules can keep the default no-op.
   * Called once by ModularProcessor when the module's id disappears.
   */
  dispose(): void {
    this.scratchBuffers.clear();
  }

  getScratchBuffer(): Float32Array {
    if (!this.scratchBuffers.has('temp')) {
      this.scratchBuffers.set('temp', new Float32Array(128));
    }
    return this.scratchBuffers.get('temp')!;
  }
}
