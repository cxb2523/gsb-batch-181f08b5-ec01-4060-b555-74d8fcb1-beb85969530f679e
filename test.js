require('web-audio-test-api')

const {gain, oscillator} = require('virtual-audio-graph')

const xs = require('xstream').default
const of = xs.of
const test = require('tape')
const makeAudioGraphDriver = require('./')

WebAudioTestAPI.setState({
  'AudioContext#createStereoPanner': 'enabled',
  'AnalyserNode#getFloatTimeDomainData': 'enabled'
})

// A graph using a gain node routed to the special 'output' id plus an
// oscillator feeding it. `variant` selects the two graphs used across tests.
function graphFor(variant) {
  if (variant === 'second') {
    return {
      0: gain('output', {gain: 0.1}),
      1: oscillator(0, {type: 'sine', frequency: 220})
    }
  }
  return {
    0: gain('output', {gain: 0.2}),
    1: oscillator(0, {type: 'square', frequency: 440})
  }
}

// The serialised shape of graphFor('first')'s gain node as observed through
// web-audio-test-api's toJSON.
function expectedGraphJson(overrides) {
  const options = Object.assign(
    {gain: 0.2, type: 'square', frequency: 440},
    overrides || {}
  )
  return {
    gain: {inputs: [], value: options.gain},
    inputs: [
      {
        detune: {value: 0, inputs: []},
        frequency: {value: options.frequency, inputs: []},
        inputs: [],
        name: 'OscillatorNode',
        type: options.type
      }
    ],
    name: 'GainNode'
  }
}

// A controllable xstream: the test holds the emitter and can push values
// after the driver has subscribed.
function controlledStream() {
  let listener
  const stream = xs.create({
    start(l) {
      listener = l
    },
    stop() {}
  })
  return {
    stream,
    next(value) {
      listener.next(value)
    }
  }
}

test('no destination in config', function (t) {
  const audioContext = new AudioContext

  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
  })

  audioGraphDriver(of({
    0: gain('output', {gain: 0.2}),
    1: oscillator(0, {type: 'square', frequency: 440})
  }))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [
      {
        gain: {inputs: [], value: 0.2},
        inputs: [
          {
            detune: {value: 0, inputs: []},
            frequency: {value: 440, inputs: []},
            inputs: [],
            name: 'OscillatorNode',
            type: 'square'
          }
        ],
        name: 'GainNode'
      }
    ]
  })
  t.end()
})

test('a few graphs', function(t) {
  const audioContext = new AudioContext

  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: audioContext.destination
  })

  audioGraphDriver(of({
    0: gain('output', {gain: 0.2}),
    1: oscillator(0, {type: 'square', frequency: 440})
  }))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [
      {
        gain: {inputs: [], value: 0.2},
        inputs: [
          {
            detune: {value: 0, inputs: []},
            frequency: {value: 440, inputs: []},
            inputs: [],
            name: 'OscillatorNode',
            type: 'square'
          }
        ],
        name: 'GainNode'
      }
    ]
  })

  audioGraphDriver(of({
    0: gain('output', {gain: 0.1}),
    1: oscillator(0, {type: 'sine', frequency: 220})
  }))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [
      {
        gain: {inputs: [], value: 0.1},
        inputs: [
          {
            detune: {value: 0, inputs: []},
            frequency: {value: 220, inputs: []},
            inputs: [],
            name: 'OscillatorNode',
            type: 'sine'
          }
        ],
        name: 'GainNode'
      }
    ]
  })

  audioGraphDriver(of({}))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: []
  })

  audioGraphDriver(of({
    0: gain('output', {gain: 0.2}),
    1: oscillator(0, {type: 'square', frequency: 440})
  }))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [
      {
        gain: {inputs: [], value: 0.2},
        inputs: [
          {
            detune: {value: 0, inputs: []},
            frequency: {value: 440, inputs: []},
            inputs: [],
            name: 'OscillatorNode',
            type: 'square'
          }
        ],
        name: 'GainNode'
      }
    ]
  })
  t.end()
})

test('returned sink keeps receiving graph updates', function (t) {
  const audioContext = new AudioContext
  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: audioContext.destination
  })

  const graph$ = controlledStream()
  const sink = audioGraphDriver(graph$.stream)

  t.equal(typeof sink.dispose, 'function', 'sink exposes dispose()')
  t.equal(typeof sink.unsubscribe, 'function', 'sink exposes unsubscribe()')

  graph$.next(graphFor('first'))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [expectedGraphJson()]
  }, 'first graph is rendered to the output')

  graph$.next(graphFor('second'))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [expectedGraphJson({gain: 0.1, type: 'sine', frequency: 220})]
  }, 'subsequent graph updates are applied')

  t.end()
})

test('disposing the sink stops subscription and releases audio nodes', function (t) {
  const audioContext = new AudioContext
  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: audioContext.destination
  })

  const graph$ = controlledStream()
  const sink = audioGraphDriver(graph$.stream)

  graph$.next(graphFor('first'))
  t.equal(audioContext.toJSON().inputs.length, 1, 'graph is present before dispose')

  sink.dispose()
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: []
  }, 'dispose releases every driver-created node')
  t.equal(graph$.stream._ils.length, 0,
    'graph$ listener is removed from the stream')

  // Disposal must be idempotent and must not throw.
  t.doesNotThrow(function () {
    sink.dispose()
    sink.unsubscribe()
  }, 'repeated disposal is safe')

  const snapshotAfterDispose = audioContext.toJSON()

  // Pushing more graphs to the original stream must no longer reach the driver.
  t.doesNotThrow(function () {
    graph$.next(graphFor('second'))
    graph$.next(graphFor('first'))
    graph$.next({})
  }, 'updates after dispose do not throw')

  t.deepEqual(audioContext.toJSON(), snapshotAfterDispose,
    'output is unchanged by graph updates after disposal')
  t.deepEqual(audioContext.toJSON().inputs, [], 'no nodes reappear after dispose')

  t.end()
})

test('sink.unsubscribe() follows the xstream subscription protocol and tears down', function (t) {
  const audioContext = new AudioContext
  // No explicit output: the driver should default to audioContext.destination.
  const audioGraphDriver = makeAudioGraphDriver({audioContext: audioContext})

  const graph$ = controlledStream()
  const subscription = audioGraphDriver(graph$.stream)

  graph$.next(graphFor('first'))
  t.equal(audioContext.destination.toJSON().inputs.length, 1,
    'graph rendered to the default destination')

  subscription.unsubscribe()
  t.deepEqual(audioContext.destination.toJSON().inputs, [],
    'unsubscribe releases the audio graph')

  graph$.next(graphFor('second'))
  t.deepEqual(audioContext.destination.toJSON().inputs, [],
    'no further updates are applied after unsubscribe')

  t.end()
})

test('empty graph {} clears the active output', function (t) {
  const audioContext = new AudioContext
  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: audioContext.destination
  })

  const graph$ = controlledStream()
  const sink = audioGraphDriver(graph$.stream)

  graph$.next(graphFor('first'))
  t.equal(audioContext.destination.toJSON().inputs.length, 1, 'graph present')

  graph$.next({})
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: []
  }, 'empty graph clears the output')

  // The driver is still alive: a later non-empty graph renders again.
  graph$.next(graphFor('second'))
  t.deepEqual(audioContext.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [expectedGraphJson({gain: 0.1, type: 'sine', frequency: 220})]
  }, 'graphs after an empty graph render normally')

  sink.dispose()
  t.end()
})

test('observable output switches target and migrates the current graph', function (t) {
  const audioContext = new AudioContext
  const outputA = audioContext.createGain()
  const outputB = audioContext.createGain()
  const output$ = controlledStream()
  const graph$ = controlledStream()

  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: output$.stream
  })
  const sink = audioGraphDriver(graph$.stream)

  // Before the output stream emits anything the driver uses the context
  // destination as the latest output.
  graph$.next(graphFor('first'))
  t.deepEqual(audioContext.destination.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [expectedGraphJson()]
  }, 'graph renders to default destination before first output emission')

  // First output switch: the existing graph is rebuilt onto outputA and the
  // previous output (destination) is left without driver nodes.
  output$.next(outputA)
  t.deepEqual(outputA.toJSON(), {
    name: 'GainNode',
    gain: {value: 1, inputs: []},
    inputs: [expectedGraphJson()]
  }, 'current graph is migrated to the first switched output')
  t.deepEqual(audioContext.destination.toJSON().inputs, [],
    'previous default output has no residual driver nodes')

  // Second output switch: rebuild onto outputB, clear outputA.
  output$.next(outputB)
  t.deepEqual(outputB.toJSON(), {
    name: 'GainNode',
    gain: {value: 1, inputs: []},
    inputs: [expectedGraphJson()]
  }, 'graph is migrated to the second switched output')
  t.deepEqual(outputA.toJSON().inputs, [], 'first switched output is cleared')

  // A graph update after the switch lands on the latest output only.
  graph$.next(graphFor('second'))
  t.deepEqual(outputB.toJSON(), {
    name: 'GainNode',
    gain: {value: 1, inputs: []},
    inputs: [expectedGraphJson({gain: 0.1, type: 'sine', frequency: 220})]
  }, 'updates after switching go to the latest output')
  t.deepEqual(outputA.toJSON().inputs, [], 'old output stays empty after updates')
  t.deepEqual(audioContext.destination.toJSON().inputs, [],
    'original destination stays empty')

  sink.dispose()
  t.deepEqual(outputB.toJSON().inputs, [], 'dispose releases nodes on active output')
  t.equal(output$.stream._ils.length, 0,
    'observable output listener is removed on dispose')
  t.end()
})

test('output switch interleaved between graph updates yields last graph plus latest output', function (t) {
  // Ordering 1: graph1 -> switch to outputB (migrates graph1) -> graph2.
  {
    const audioContext = new AudioContext
    const outputA = audioContext.createGain()
    const outputB = audioContext.createGain()
    const output$ = controlledStream()
    const graph$ = controlledStream()

    const audioGraphDriver = makeAudioGraphDriver({
      audioContext: audioContext,
      output: output$.stream
    })
    audioGraphDriver(graph$.stream)

    output$.next(outputA)
    graph$.next(graphFor('first'))
    output$.next(outputB) // switch happens between two graph updates
    graph$.next(graphFor('second'))

    t.deepEqual(outputB.toJSON(), {
      name: 'GainNode',
      gain: {value: 1, inputs: []},
      inputs: [expectedGraphJson({gain: 0.1, type: 'sine', frequency: 220})]
    }, 'ordering graph-switch-graph: final structure is last graph on latest output')
    t.deepEqual(outputA.toJSON().inputs, [], 'ordering 1: old output cleared')
  }

  // Ordering 2: switch before any graph, update graph1, update graph2, then
  // switch again through outputA to outputC.
  {
    const audioContext = new AudioContext
    const outputA = audioContext.createGain()
    const outputB = audioContext.createGain()
    const outputC = audioContext.createGain()
    const output$ = controlledStream()
    const graph$ = controlledStream()

    const audioGraphDriver = makeAudioGraphDriver({
      audioContext: audioContext,
      output: output$.stream
    })
    audioGraphDriver(graph$.stream)

    output$.next(outputB)
    graph$.next(graphFor('first'))
    graph$.next(graphFor('second'))
    output$.next(outputA)
    output$.next(outputC) // latest output is outputC; graph2 must be rebuilt here

    t.deepEqual(outputC.toJSON(), {
      name: 'GainNode',
      gain: {value: 1, inputs: []},
      inputs: [expectedGraphJson({gain: 0.1, type: 'sine', frequency: 220})]
    }, 'ordering switch-update-update-switch-switch: last graph on latest output')
    t.deepEqual(outputB.toJSON().inputs, [], 'ordering 2: earlier output cleared')
    t.deepEqual(outputA.toJSON().inputs, [], 'ordering 2: intermediate output cleared')
  }

  t.end()
})

test('synchronous observable output stream uses its latest value', function (t) {
  const audioContext = new AudioContext
  const outputA = audioContext.createGain()
  const outputB = audioContext.createGain()

  // xs.of(a, b) emits both targets synchronously on subscription; the driver
  // must end up connected to the last emitted target.
  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: of(outputA, outputB)
  })

  const graph$ = controlledStream()
  const sink = audioGraphDriver(graph$.stream)
  graph$.next(graphFor('first'))

  t.deepEqual(outputB.toJSON(), {
    name: 'GainNode',
    gain: {value: 1, inputs: []},
    inputs: [expectedGraphJson()]
  }, 'latest synchronously emitted output is used')
  t.deepEqual(outputA.toJSON().inputs, [], 'earlier synchronous output is cleared')

  sink.dispose()
  t.end()
})

test('non-xstream observable output protocol is supported and unsubscribed on dispose', function (t) {
  const audioContext = new AudioContext
  const outputA = audioContext.createGain()
  let observer = null

  // A minimal RxJS-style observable: subscribe(listener) returns a subscription
  // with unsubscribe().
  const output$ = {
    subscribe(listener) {
      observer = listener
      return {
        unsubscribe() {
          observer = null
        }
      }
    }
  }

  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: output$
  })
  const graph$ = controlledStream()
  const sink = audioGraphDriver(graph$.stream)

  graph$.next(graphFor('first'))
  t.equal(observer !== null, true, 'output observable was subscribed')

  observer.next(outputA)
  t.deepEqual(outputA.toJSON(), {
    name: 'GainNode',
    gain: {value: 1, inputs: []},
    inputs: [expectedGraphJson()]
  }, 'Rx-style observable output switch works')

  sink.dispose()
  t.equal(observer, null, 'output observable subscription is released on dispose')
  t.deepEqual(outputA.toJSON().inputs, [], 'nodes released from switched output')

  t.end()
})

test('empty graph stays empty when the output is switched', function (t) {
  const audioContext = new AudioContext
  const outputA = audioContext.createGain()
  const outputB = audioContext.createGain()
  const output$ = controlledStream()
  const graph$ = controlledStream()

  const audioGraphDriver = makeAudioGraphDriver({
    audioContext: audioContext,
    output: output$.stream
  })
  audioGraphDriver(graph$.stream)

  graph$.next(graphFor('first'))
  output$.next(outputA)
  t.equal(outputA.toJSON().inputs.length, 1, 'graph on outputA')

  graph$.next({})
  t.deepEqual(outputA.toJSON().inputs, [], 'empty graph clears current output')

  // Switching after an empty last graph must rebuild the empty graph, not the
  // previous non-empty one, onto the new output.
  output$.next(outputB)
  t.deepEqual(outputB.toJSON().inputs, [], 'switched output stays empty for last graph {}')
  t.deepEqual(outputA.toJSON().inputs, [], 'old output remains empty')

  // A fresh graph after the switch is routed to the latest output.
  graph$.next(graphFor('second'))
  t.deepEqual(outputB.toJSON(), {
    name: 'GainNode',
    gain: {value: 1, inputs: []},
    inputs: [expectedGraphJson({gain: 0.1, type: 'sine', frequency: 220})]
  }, 'new graph after empty+switch lands on latest output')

  t.end()
})

test('graph stream using the addListener protocol is subscribed and released', function (t) {
  const audioContext = new AudioContext

  // Minimal xstream-less stream implementing only addListener/removeListener.
  let listener = null
  const graph$ = {
    addListener(l) {
      listener = l
    },
    removeListener(l) {
      if (listener === l) listener = null
    }
  }

  const audioGraphDriver = makeAudioGraphDriver({audioContext: audioContext})
  const sink = audioGraphDriver(graph$)

  t.equal(listener !== null, true, 'addListener subscription was registered')
  listener.next(graphFor('first'))
  t.deepEqual(audioContext.destination.toJSON(), {
    name: 'AudioDestinationNode',
    inputs: [expectedGraphJson()]
  }, 'addListener-protocol graph updates render')

  sink.unsubscribe()
  t.equal(listener, null, 'unsubscribe removes the addListener listener')
  t.deepEqual(audioContext.destination.toJSON().inputs, [], 'nodes released')

  // The removed listener must not receive further updates.
  t.doesNotThrow(function () {
    if (listener) listener.next(graphFor('second'))
  })
  t.deepEqual(audioContext.destination.toJSON().inputs, [], 'no updates after removal')

  t.end()
})

test('driver creates its own AudioContext and uses its destination by default', function (t) {
  const TestAudioContext = global.AudioContext
  let createdContext = null
  function RecordingAudioContext() {
    createdContext = new TestAudioContext()
    return createdContext
  }
  RecordingAudioContext.prototype = TestAudioContext.prototype
  global.AudioContext = RecordingAudioContext

  try {
    const audioGraphDriver = makeAudioGraphDriver()
    const graph$ = controlledStream()
    const sink = audioGraphDriver(graph$.stream)

    graph$.next(graphFor('first'))

    t.ok(createdContext, 'an AudioContext was constructed when none was provided')
    t.deepEqual(createdContext.toJSON(), {
      name: 'AudioDestinationNode',
      inputs: [expectedGraphJson()]
    }, 'self-created context destination receives the graph')

    sink.dispose()
    t.deepEqual(createdContext.toJSON().inputs, [], 'dispose cleans up the default graph')
  } finally {
    global.AudioContext = TestAudioContext
  }

  t.end()
})
