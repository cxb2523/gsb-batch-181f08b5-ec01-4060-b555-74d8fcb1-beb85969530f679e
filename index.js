"use strict";

var createVirtualAudioGraph = require("virtual-audio-graph").default;

/**
 * Returns true when `value` looks like an observable stream. Both xstream
 * Streams and RxJS-style Observables expose a `subscribe` method; xstream
 * streams also support the lower-level `addListener` protocol. Plain AudioNodes
 * only expose `addEventListener`, so they are never mistaken for streams.
 */
function isObservableStream(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    (typeof value.subscribe === "function" ||
      typeof value.addListener === "function")
  );
}

/**
 * Subscribes to a stream using whichever protocol it supports and returns a
 * subscription-like object with an idempotent `unsubscribe` method. Works with
 * xstream Streams, RxJS-style Observables and minimal `addListener` streams.
 */
function subscribeStream(stream, listener) {
  var rawSubscription = null;

  if (typeof stream.subscribe === "function") {
    rawSubscription = stream.subscribe(listener);
  } else {
    rawSubscription = stream.addListener(listener);
  }

  var unsubscribed = false;
  function releaseRaw() {
    if (rawSubscription && typeof rawSubscription.unsubscribe === "function") {
      rawSubscription.unsubscribe();
    } else if (rawSubscription && typeof rawSubscription.dispose === "function") {
      rawSubscription.dispose();
    } else if (typeof stream.removeListener === "function") {
      stream.removeListener(listener);
    }
  }

  return {
    unsubscribe: function unsubscribe() {
      if (unsubscribed) return;
      unsubscribed = true;
      releaseRaw();
    },
  };
}

/**
 * Creates the Cycle.js audio graph driver factory.
 *
 * @param {Object} [config]
 * @param {AudioContext} [config.audioContext] The AudioContext to use. A new
 *   one is created when omitted.
 * @param {AudioNode|{subscribe: Function}} [config.output] The output target
 *   for the graph. This may be a single AudioNode (defaults to
 *   `audioContext.destination`) or an observable stream of AudioNodes whose
 *   latest emitted value is used as the current output. Emitting a new target
 *   rebuilds the last graph on top of it and removes every node this driver
 *   created from the previous output.
 * @returns {Function} A Cycle.js driver: `(graph$: Stream<Graph>) => AudioGraphSink`.
 *   The returned sink keeps receiving graph updates until its `dispose` (or
 *   `unsubscribe`) method is called; disposal unsubscribes from `graph$` (and
 *   from an observable `output` stream) and releases all audio nodes created
 *   by the driver.
 */
module.exports = function makeAudioGraphDriver(arg) {
  var config = arg || {};
  var audioContext = config.audioContext || new AudioContext();

  var outputSource = config.output;
  var outputStream = isObservableStream(outputSource) ? outputSource : null;
  // Before an observable output emits its first value the driver targets the
  // context destination, so graph updates always have a valid destination.
  var currentOutput = outputStream
    ? audioContext.destination
    : outputSource || audioContext.destination;

  // The declarative graph engine. It is shared by every graph$ stream handed
  // to the returned driver so successive driver invocations keep updating one
  // graph (matching the original behaviour). The engine's output is fixed at
  // construction time by virtual-audio-graph, so an output switch is handled
  // by clearing the current graph and rebuilding it against the new output.
  var virtualAudioGraph = null;
  var lastGraph = null;
  var hasLastGraph = false;

  function createGraph(output) {
    return createVirtualAudioGraph({
      audioContext: audioContext,
      output: output,
    });
  }

  function ensureGraph() {
    if (virtualAudioGraph === null) {
      virtualAudioGraph = createGraph(currentOutput);
    }
    return virtualAudioGraph;
  }

  /**
   * Destroys and disconnects every virtual node currently managed by the
   * engine. Nodes belonging to the caller (such as the output target itself)
   * are left untouched.
   */
  function clearGraph() {
    if (virtualAudioGraph !== null) {
      virtualAudioGraph.update({});
      virtualAudioGraph = null;
    }
    lastGraph = null;
    hasLastGraph = false;
  }

  function applyGraph(graph) {
    // Remember the newest graph so it can be rebuilt onto a newly selected
    // output if an output switch happens between graph updates.
    lastGraph = graph;
    hasLastGraph = true;
    ensureGraph().update(graph);
  }

  function switchOutput(nextOutput) {
    if (!nextOutput) return;
    if (nextOutput === currentOutput) return;

    currentOutput = nextOutput;

    if (virtualAudioGraph === null) {
      // No graph has been rendered yet; the next graph update is built
      // directly against the newest output.
      return;
    }

    // Clear the old graph first: this stops sources and disconnects/destroys
    // every driver-created node so nothing remains attached to the previous
    // output. Then rebuild the last graph on the new output. This makes the
    // observable result a pure function of (last graph update, latest output)
    // regardless of the interleaving of the two streams.
    var graphToReplay = lastGraph;
    virtualAudioGraph.update({});
    virtualAudioGraph = createGraph(currentOutput);
    if (hasLastGraph) {
      virtualAudioGraph.update(graphToReplay);
    }
  }

  return function audioGraphDriver(nodeParams$) {
    var session = { disposed: false };
    var graphSubscription = null;
    var outputSubscription = null;

    function dispose() {
      if (session.disposed) return;
      session.disposed = true;

      if (graphSubscription !== null) {
        graphSubscription.unsubscribe();
        graphSubscription = null;
      }
      if (outputSubscription !== null) {
        outputSubscription.unsubscribe();
        outputSubscription = null;
      }

      // Release all audio nodes created by this driver. After this point no
      // further graph updates can arrive because the graph$ listener has been
      // removed.
      clearGraph();
    }

    // Wire the output stream first so a synchronous first emission establishes
    // the target before a synchronous graph emission is processed.
    if (outputStream !== null) {
      outputSubscription = subscribeStream(outputStream, {
        next: function onOutput(nextOutput) {
          if (session.disposed) return;
          switchOutput(nextOutput);
        },
      });
    }

    graphSubscription = subscribeStream(nodeParams$, {
      next: function onGraph(graph) {
        if (session.disposed) return;
        applyGraph(graph);
      },
    });

    // A Cycle.js driver returns the source/sink handle for its channel. Here
    // the handle is a disposable subscription: `dispose` is the canonical
    // lifecycle hook and `unsubscribe` keeps it compatible with the xstream
    // Subscription protocol. Both tear down the subscription and the audio
    // graph exactly once.
    return {
      dispose: dispose,
      unsubscribe: dispose,
    };
  };
};
