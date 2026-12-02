import type { Graph } from './graph';

export interface LoadGraphMessage {
  type: 'loadGraph';
  graph: Graph;
  // Monotonic reload id; echoed back on graphLoaded/error so the UI can
  // match an ack to the specific loadGraph that produced it.
  generation: number;
}

export interface SetParamMessage {
  type: 'setParam';
  id: string;
  param: string;
  value: number | string;
}

export interface GraphLoadedMessage {
  type: 'graphLoaded';
  success: true;
  generation: number;
}

export interface ErrorMessage {
  type: 'error';
  message: string;
  generation?: number;
}

export interface ScopeFrame {
  id: string;
  samples: number[];
}

export interface ScopeDataMessage {
  type: 'scopeData';
  frames: ScopeFrame[];
}

export type WorkletMessage =
  LoadGraphMessage | SetParamMessage | GraphLoadedMessage | ErrorMessage | ScopeDataMessage;
