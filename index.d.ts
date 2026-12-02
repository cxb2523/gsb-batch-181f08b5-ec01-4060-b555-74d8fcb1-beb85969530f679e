/**
 * A declarative virtual-audio-graph graph object: a map from node ids to the
 * virtual nodes produced by `virtual-audio-graph`'s node factories (or the
 * equivalent array/tuple descriptors).
 */
interface AudioGraph {
  [nodeId: string]: any;
}

/**
 * Minimal subscription handle returned by observable streams. Compatible with
 * both xstream `Subscription` and RxJS `Subscription`.
 */
interface AudioGraphSubscription {
  unsubscribe(): void;
}

/**
 * Minimal observer accepted by an observable output stream.
 */
interface AudioOutputObserver {
  next(output: AudioNode): void;
  error?(error: any): void;
  complete?(): void;
}

/**
 * An observable stream of audio output targets. The driver subscribes to it
 * and always uses the latest emitted `AudioNode` as the graph output; emitting
 * a new target rebuilds the current graph onto it. Structurally compatible
 * with xstream `Stream<AudioNode>` and RxJS `Observable<AudioNode>`.
 */
interface AudioOutputObservable {
  subscribe(listener: AudioOutputObserver): AudioGraphSubscription;
}

/**
 * The disposable handle returned when the Cycle.js audio graph driver is
 * invoked with `graph$`. It keeps receiving graph updates until disposed.
 * `dispose` stops the `graph$` (and observable `output`) subscriptions and
 * releases every audio node created by the driver; `unsubscribe` is an alias
 * following the xstream Subscription protocol. Both are idempotent.
 */
interface AudioGraphSink {
  dispose(): void;
  unsubscribe(): void;
}

/**
 * The graph input stream accepted by the driver. Structurally compatible with
 * xstream `Stream<AudioGraph>` and any other stream implementing the
 * `subscribe`/`addListener` protocols.
 */
interface AudioGraphStream {
  subscribe(listener: {
    next(graph: AudioGraph): void;
    error?(error: any): void;
    complete?(): void;
  }): AudioGraphSubscription;
  addListener?(listener: {
    next(graph: AudioGraph): void;
    error?(error: any): void;
    complete?(): void;
  }): void;
  removeListener?(listener: any): void;
}

interface Arg {
  /**
   * The AudioContext used to create audio nodes. When omitted the driver
   * creates its own `AudioContext`.
   */
  audioContext?: AudioContext;
  /**
   * The output target the graph is connected to. May be a single AudioNode
   * (defaults to `audioContext.destination` when omitted) or an observable
   * stream of AudioNodes whose latest value is used, allowing the output to
   * be switched at runtime.
   */
  output?: AudioNode | AudioOutputObservable;
}

/**
 * Creates a Cycle.js audio graph driver backed by virtual-audio-graph.
 *
 * @param arg Optional configuration for the AudioContext and output target.
 * @returns A driver function that takes the `graph$` stream and returns a
 *   disposable {@link AudioGraphSink}.
 */
declare function _exports(
  arg?: Arg
): (nodeParams$: AudioGraphStream | any) => AudioGraphSink;

export = _exports;
