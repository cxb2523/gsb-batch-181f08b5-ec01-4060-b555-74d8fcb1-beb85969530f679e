# cycle-audio-graph

[![npm version](https://badge.fury.io/js/cycle-audio-graph.svg)](https://badge.fury.io/js/cycle-audio-graph)
[![Build Status](https://travis-ci.org/benji6/cycle-audio-graph.svg)](https://travis-ci.org/benji6/cycle-audio-graph)

Audio graph driver for [Cycle.js](https://github.com/cyclejs) based on [virtual-audio-graph](https://github.com/benji6/virtual-audio-graph).

Check out [Awesome Cycle.js](https://github.com/vic/awesome-cyclejs) for more Cycle.js resources.

## Installation

```bash
npm i -S cycle-audio-graph
```

## Usage

### makeAudioGraphDriver

The default export of `cycle-audio-graph` is `makeAudioGraphDriver` which takes an optional configuration object with two optional key-value pairs:

```javascript
import makeAudioGraphDriver from 'cycle-audio-graph'

const audioContext = new AudioContext()

// if no configuration object is provided the defaults
// detailed below will be used
const audioGraphDriver = makeAudioGraphDriver({
  // if audioContext is not provided then cycle-audio-graph
  // will attempt to construct its own instance
  audioContext,
  // output could be any valid AudioNode destination.
  // If not provided then cycle-audio-graph will use
  // the destination of its audioContext instance.
  //
  // output may also be an observable stream (e.g. an xstream
  // Stream or any RxJS-style Observable) that emits AudioNode
  // targets. The driver always uses the latest emitted value:
  // when a new target arrives the current graph is rebuilt onto
  // it and every node the driver created on the previous output
  // is removed.
  output: audioContext.destination,
})

// The driver is a regular Cycle.js driver: call it with the
// graph$ sink stream and it returns a disposable sink handle.
const audioGraphSink = audioGraphDriver(graph$)

// Keep pushing graph updates to graph$ for as long as the driver
// should run. When the channel is torn down, dispose the sink to
// unsubscribe from graph$ (and from an observable output stream)
// and release all audio nodes created by the driver:
audioGraphSink.dispose()
// `unsubscribe()` is an alias that follows the xstream Subscription
// protocol and performs the same teardown.
```

### Lifecycle and output switching

The value returned by `audioGraphDriver(graph$)` is a sink with two
idempotent teardown methods, `dispose()` and `unsubscribe()`. Calling
either one stops the subscriptions and destroys/disconnects every audio
node created by the driver (an empty graph `{}` has the same clearing
effect while the driver is still running). The output node itself is
owned by the caller and is never closed or disconnected.

When `config.output` is an observable stream, switching the output is
safe even if it happens between two graph updates: the driver remembers
the last graph it received and replays it onto the newest output, so the
observable node structure always matches the last graph update combined
with the latest output. Nodes from the previous graph are torn down
first, leaving no residual connections on the old output.

### Very Basic Example

```javascript
import {run} from '@cycle/core'
import makeAudioGraphDriver from 'cycle-audio-graph'

const audioContext = new AudioContext()

const main = responses => {
  // ... example$ could be some sort of user input
  graph$ = example$.map(_ => {
    // ...
    const {currentTime} = audioContext
    return {
      0: ['gain', 'output', {gain: 0.2}],
      1: ['oscillator', 0, {
        type: 'square',
        frequency: 440,
        startTime: currentTime + 1,
        stopTime: currentTime + 2,
      }],
    }
  })
  return {
    audioGraph: graph$,
    // ... etc.
  }
}

const drivers = {
  audioGraph: makeAudioGraphDriver({
    audioContext,
    output: audioContext.destination,
  }),
  // ... etc.
}

run(main, drivers)
```

### virtual-audio-graph

For more info on the `graph` objects in the `graph$` check out the documentation for [virtual-audio-graph](https://github.com/benji6/virtual-audio-graph).
