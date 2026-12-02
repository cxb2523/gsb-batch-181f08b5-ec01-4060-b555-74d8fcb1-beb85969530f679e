/**
 * Minimal emulation of the AudioWorklet global scope so the processor and DSP
 * modules can run under Node/vitest without a browser. The real worklet keeps
 * the same globals; this only provides what the engine touches.
 */

export class FakeMessagePort {
  onmessage: ((ev: { data: unknown }) => void) | null = null;

  posted: unknown[] = [];

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  /** Delivers a message as if it came from the UI thread. */
  receive(message: unknown): void {
    this.onmessage?.({ data: message });
  }
}
export class FakeAudioWorkletProcessor {
  readonly port: FakeMessagePort;

  constructor() {
    this.port = new FakeMessagePort();
  }

  process(): boolean {
    return true;
  }
}

type WorkletGlobal = {
  AudioWorkletProcessor: typeof FakeAudioWorkletProcessor;
  registerProcessor: (name: string, ctor: unknown) => void;
  sampleRate: number;
  currentFrame: number;
  currentTime: number;
};

const registeredProcessors = new Map<string, unknown>();

const globalScope = globalThis as unknown as Record<string, unknown>;

globalScope.AudioWorkletProcessor = FakeAudioWorkletProcessor;
globalScope.registerProcessor = (name: string, ctor: unknown): void => {
  registeredProcessors.set(name, ctor);
};
globalScope.sampleRate = 48000;
globalScope.currentFrame = 0;
globalScope.currentTime = 0;

export function getWorkletGlobals(): WorkletGlobal {
  return {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor: globalScope.registerProcessor as WorkletGlobal['registerProcessor'],
    sampleRate: globalScope.sampleRate as number,
    currentFrame: globalScope.currentFrame as number,
    currentTime: globalScope.currentTime as number,
  };
}

export function getRegisteredProcessor(name: string): unknown {
  return registeredProcessors.get(name);
}

/** Two 128-sample output channels, shaped like a Web Audio render quantum. */
export function createRenderOutputs(): Float32Array[][] {
  return [[new Float32Array(128), new Float32Array(128)]];
}
