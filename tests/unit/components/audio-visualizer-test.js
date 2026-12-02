import Ember from 'ember';
import { test, moduleFor } from 'ember-qunit';
import sinon from 'sinon';

const {
  run
} = Ember;

let component;

moduleFor('component:audio-visualizer', 'Unit | Component | audio-visualizer', {
  needs: []
});

/**
 * Builds sinon fakes for the browser globals the component talks to:
 *  - requestAnimationFrame / cancelAnimationFrame with a manual callback queue
 *    (so a frame callback can be flushed or invoked out of order to reproduce
 *    the stream-switch / AudioContext.close() race),
 *  - a fake AudioContext that records every graph node it creates,
 *  - a fake canvas and 2d context whose drawing methods are sinon spies.
 *
 * The returned `restore()` puts the original globals back; call it from a
 * finally block so tests never leak stubs into each other.
 */
function setupFakes() {
  // ---- requestAnimationFrame queue ---------------------------------------
  const frameCallbacks = {};
  let frameSequence = 0;

  const requestAnimationFrame = sinon.spy(function (callback) {
    const id = ++frameSequence;
    frameCallbacks[id] = callback;
    return id;
  });

  const cancelAnimationFrame = sinon.spy(function (id) {
    delete frameCallbacks[id];
  });

  function queuedIds() {
    return Object.keys(frameCallbacks).map(Number);
  }

  // Run one pass over the callbacks currently queued. Callbacks scheduled by
  // a running frame are added to the queue and picked up by a later flush.
  function flushFrames() {
    queuedIds().forEach((id) => {
      const callback = frameCallbacks[id];
      delete frameCallbacks[id];
      if (typeof callback === 'function') {
        callback();
      }
    });
  }

  // Grab the callback that is currently queued last (the next frame of the
  // active session). The test may keep the reference and invoke it after the
  // session has been torn down to simulate a racing stale callback.
  function lastQueuedCallback() {
    const ids = queuedIds();
    if (ids.length === 0) {
      return null;
    }
    return frameCallbacks[ids[ids.length - 1]];
  }

  // ---- canvas / 2d context -----------------------------------------------
  function createCanvas(width, height) {
    const context = {
      fillStyle: null,
      strokeStyle: null,
      lineWidth: 0,
      clearRect: sinon.spy(),
      fillRect: sinon.spy(),
      beginPath: sinon.spy(),
      moveTo: sinon.spy(),
      lineTo: sinon.spy(),
      stroke: sinon.spy()
    };

    const canvas = {
      width: width || 300,
      height: height || 150,
      getContext: sinon.stub().returns(context)
    };

    return { canvas: canvas, context: context };
  }

  // ---- AudioContext graph -------------------------------------------------
  const contexts = [];
  const analysers = [];
  const sources = [];

  function createAnalyser() {
    const analyser = {
      fftSize: 0,
      minDecibels: 0,
      maxDecibels: 0,
      smoothingTimeConstant: 0,
      // Mid-scale samples produce a flat waveform around the vertical center.
      getByteTimeDomainData: sinon.spy(function (dataArray) {
        for (let i = 0; i < dataArray.length; i++) {
          dataArray[i] = 128;
        }
      }),
      connect: sinon.spy(),
      disconnect: sinon.spy()
    };
    analysers.push(analyser);
    return analyser;
  }

  function createMediaStreamSource(stream) {
    const source = {
      stream: stream,
      connect: sinon.spy(),
      disconnect: sinon.spy()
    };
    sources.push(source);
    return source;
  }

  function FakeAudioContext() {
    const audioContext = {
      // close() is asynchronous in browsers; return a thenable so the
      // component's Promise-style handling is exercised without relying on a
      // global Promise inside the linted test file.
      close: sinon.spy(function () {
        return { then: function () {} };
      }),
      createAnalyser: sinon.spy(createAnalyser),
      createMediaStreamSource: sinon.spy(createMediaStreamSource)
    };
    contexts.push(audioContext);
    return audioContext;
  }

  const originalAudioContext = window.AudioContext;
  const originalWebkitAudioContext = window.webkitAudioContext;
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;

  window.AudioContext = FakeAudioContext;
  window.requestAnimationFrame = requestAnimationFrame;
  window.cancelAnimationFrame = cancelAnimationFrame;

  function restore() {
    if (originalAudioContext === undefined) {
      delete window.AudioContext;
    } else {
      window.AudioContext = originalAudioContext;
    }

    if (originalWebkitAudioContext === undefined) {
      delete window.webkitAudioContext;
    } else {
      window.webkitAudioContext = originalWebkitAudioContext;
    }

    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
  }

  return {
    frameCallbacks: frameCallbacks,
    requestAnimationFrame: requestAnimationFrame,
    cancelAnimationFrame: cancelAnimationFrame,
    flushFrames: flushFrames,
    lastQueuedCallback: lastQueuedCallback,
    queuedIds: queuedIds,
    createCanvas: createCanvas,
    contexts: contexts,
    analysers: analysers,
    sources: sources,
    restore: restore
  };
}

test('resetVisualization | should not run until there is an audioStream', function (assert) {
  run(() => {
    component = this.subject({
      _cleanupAnalyzer: sinon.spy(),
      _visualizeAudio: sinon.spy()
    });
  });

  assert.notOk(component.get('hasStarted'));
  sinon.assert.notCalled(component._cleanupAnalyzer);

  run(() => {
    component.set('audioStream', {});
  });

  sinon.assert.called(component._cleanupAnalyzer);
  sinon.assert.called(component._visualizeAudio);
  assert.ok(component.get('hasStarted'));
});

test('_cleanupAnalyzer | should clear legacy component-level audioCtx and animation frame', function (assert) {
  const env = setupFakes();

  try {
    component = this.subject({
      _visualizeAudio: sinon.spy()
    });

    const closeSpy = sinon.spy();
    component.set('audioCtx', { close: closeSpy });
    component.set('currentAnimationFrame', 12);

    component._cleanupAnalyzer();

    sinon.assert.calledOnce(closeSpy);
    sinon.assert.calledWith(env.cancelAnimationFrame, 12);
    assert.notOk(component.get('audioCtx'));
    assert.notOk(component.get('currentAnimationFrame'));
  } finally {
    env.restore();
  }
});

test('willDestroyElement | should cleanup the active session', function (assert) {
  assert.expect(2);

  const env = setupFakes();

  try {
    const { canvas, context } = env.createCanvas(300, 150);
    component = this.subject({
      canvasEl: canvas,
      canvasCtx: context
    });

    run(() => {
      component.set('audioStream', { label: 'destroy-me' });
    });

    assert.ok(component._session, 'a session is active before destruction');

    run(() => {
      component.willDestroyElement();
    });

    sinon.assert.calledOnce(env.contexts[0].close);
    assert.strictEqual(component._session, null);
  } finally {
    env.restore();
  }
});

test('switching audioStream | old session frame callbacks no longer draw and a new session starts clean', function (assert) {
  const env = setupFakes();

  try {
    const { canvas, context } = env.createCanvas(300, 150);
    component = this.subject({
      canvasEl: canvas,
      canvasCtx: context
    });

    const streamOne = { label: 'stream-one' };
    const streamTwo = { label: 'stream-two' };

    // --- Start session 1 -------------------------------------------------
    run(() => {
      component.set('audioStream', streamOne);
    });

    assert.strictEqual(env.contexts.length, 1, 'first stream creates one AudioContext');
    assert.ok(env.requestAnimationFrame.calledOnce, 'first frame is scheduled');
    const firstSessionId = component._session.id;
    assert.strictEqual(typeof firstSessionId, 'number');

    // Paint the first frame of session 1; it schedules the next frame.
    env.flushFrames();
    assert.strictEqual(context.fillRect.callCount, 1, 'session 1 paints a frame');

    const oldAudioContext = env.contexts[0];
    const oldAnalyser = env.analysers[0];
    const oldSource = env.sources[0];
    const oldGetDataCallsAfterFrame = oldAnalyser.getByteTimeDomainData.callCount;

    // Keep the callback of the already-queued next frame so we can invoke it
    // AFTER the switch, reproducing the asynchronous close race.
    const staleOldCallback = env.lastQueuedCallback();
    assert.ok(typeof staleOldCallback === 'function', 'old session has a queued frame callback');

    const paintCountBeforeRace = context.fillRect.callCount;

    // --- Switch to stream 2: stop session 1, start session 2 ------------
    run(() => {
      component.set('audioStream', streamTwo);
    });

    // Old session is fully torn down.
    sinon.assert.calledOnce(oldAudioContext.close);
    sinon.assert.calledOnce(oldSource.disconnect);
    sinon.assert.calledOnce(oldAnalyser.disconnect);
    assert.ok(env.cancelAnimationFrame.called, 'old frame handle is cancelled');

    // New session owns a fresh graph and buffers.
    assert.strictEqual(env.contexts.length, 2, 'second stream creates a new AudioContext');
    assert.strictEqual(component._session.audioCtx, env.contexts[1]);
    assert.notStrictEqual(component._session.analyser, oldAnalyser);
    assert.ok(component._session.dataArray instanceof Uint8Array);
    assert.strictEqual(component._session.dataArray.length, 2048);

    const rafRequestsAfterSwitch = env.requestAnimationFrame.callCount;

    // --- Race: the old draw callback executes once after the switch -------
    staleOldCallback();

    assert.strictEqual(
      context.fillRect.callCount,
      paintCountBeforeRace,
      'stale old-session callback must not write to the canvas'
    );
    assert.strictEqual(
      oldAnalyser.getByteTimeDomainData.callCount,
      oldGetDataCallsAfterFrame,
      'stale old-session callback must not read the old analyser'
    );
    assert.strictEqual(
      env.requestAnimationFrame.callCount,
      rafRequestsAfterSwitch,
      'stale old-session callback must not schedule another frame'
    );

    // --- The new session paints and keeps looping -------------------------
    env.flushFrames();
    assert.ok(context.fillRect.callCount > paintCountBeforeRace, 'new session paints its first frame');
    sinon.assert.called(env.analysers[1].getByteTimeDomainData);

    const paintsAfterFirstNewFrame = context.fillRect.callCount;
    env.flushFrames();
    assert.ok(
      context.fillRect.callCount > paintsAfterFirstNewFrame,
      'new session keeps drawing subsequent frames'
    );

    // The active session is still the new one, with a distinct session id.
    assert.notStrictEqual(component._session.id, firstSessionId);
    assert.strictEqual(component.get('audioStream'), streamTwo);
  } finally {
    env.restore();
  }
});

test('willDestroyElement | after destruction no frame callback draws or requests another frame', function (assert) {
  const env = setupFakes();

  try {
    const { canvas, context } = env.createCanvas(320, 180);
    component = this.subject({
      canvasEl: canvas,
      canvasCtx: context
    });

    run(() => {
      component.set('audioStream', { label: 'will-destroy' });
    });

    env.flushFrames(); // first frame paints and schedules the next one

    const requestCountAfterFrame = env.requestAnimationFrame.callCount;
    const paintCountAfterFrame = context.fillRect.callCount;
    const queuedIds = env.queuedIds();
    assert.strictEqual(queuedIds.length, 1, 'exactly one next frame is queued');
    const queuedId = queuedIds[0];
    const queuedCallback = env.frameCallbacks[queuedId];

    run(() => {
      component.willDestroyElement();
    });

    sinon.assert.calledOnce(env.contexts[0].close);
    sinon.assert.calledWith(env.cancelAnimationFrame, queuedId);
    assert.strictEqual(component._session, null);

    // Simulate a queued/dequeued frame callback firing after destruction.
    queuedCallback();

    assert.strictEqual(
      env.requestAnimationFrame.callCount,
      requestCountAfterFrame,
      'a post-destroy callback must not request an animation frame'
    );
    assert.strictEqual(
      context.fillRect.callCount,
      paintCountAfterFrame,
      'a post-destroy callback must not touch the canvas'
    );

    // Any other leftover callbacks are inert as well.
    env.flushFrames();
    assert.strictEqual(env.requestAnimationFrame.callCount, requestCountAfterFrame);
    assert.strictEqual(context.fillRect.callCount, paintCountAfterFrame);
  } finally {
    env.restore();
  }
});

test('audioStream set to null | stops drawing, clears the canvas and allows a new stream to start', function (assert) {
  const env = setupFakes();

  try {
    const { canvas, context } = env.createCanvas(250, 120);
    component = this.subject({
      canvasEl: canvas,
      canvasCtx: context
    });

    run(() => {
      component.set('audioStream', { label: 'first' });
    });

    env.flushFrames();
    assert.ok(context.fillRect.called, 'waveform is drawn while a stream is active');

    const requestCountWhileActive = env.requestAnimationFrame.callCount;

    // --- Empty stream: stop and clear -------------------------------------
    run(() => {
      component.set('audioStream', null);
    });

    sinon.assert.calledOnce(env.contexts[0].close);
    sinon.assert.calledWith(context.clearRect, 0, 0, 250, 120);
    assert.strictEqual(component._session, null);

    // The empty state must not run frames or clear repeatedly.
    env.flushFrames();
    assert.strictEqual(
      env.requestAnimationFrame.callCount,
      requestCountWhileActive,
      'no frames are requested while audioStream is null'
    );
    const clearCountAfterEmptyFlush = context.clearRect.callCount;
    env.flushFrames();
    assert.strictEqual(context.clearRect.callCount, clearCountAfterEmptyFlush);

    // --- Reuse the component with a brand new stream ----------------------
    run(() => {
      component.set('audioStream', { label: 'second' });
    });

    assert.strictEqual(env.contexts.length, 2, 'a new session is created for the next stream');
    assert.strictEqual(component._session.audioCtx, env.contexts[1]);

    env.flushFrames();
    assert.ok(context.fillRect.called, 'the component draws again after receiving a new stream');
    sinon.assert.called(env.analysers[1].getByteTimeDomainData);

    // Clearing the second stream works through the same path.
    run(() => {
      component.set('audioStream', null);
    });
    sinon.assert.calledOnce(env.contexts[1].close);
    assert.ok(context.clearRect.callCount >= 2, 'canvas is cleared again when the second stream is removed');
    assert.strictEqual(component._session, null);
  } finally {
    env.restore();
  }
});

test('frame loop | recomputes geometry from the current canvas width and height on every frame', function (assert) {
  const env = setupFakes();

  try {
    const { canvas, context } = env.createCanvas(100, 50);
    component = this.subject({
      canvasEl: canvas,
      canvasCtx: context
    });

    run(() => {
      component.set('audioStream', { label: 'resize' });
    });

    env.flushFrames(); // frame at the initial 100x50 size

    sinon.assert.calledWith(context.fillRect, 0, 0, 100, 50);
    assert.deepEqual(context.lineTo.lastCall.args, [100, 25]);

    // Simulate the canvas bitmap being resized.
    canvas.width = 400;
    canvas.height = 200;

    env.flushFrames(); // next frame must use the new dimensions

    sinon.assert.calledWith(context.fillRect, 0, 0, 400, 200);
    assert.deepEqual(context.lineTo.lastCall.args, [400, 100]);
  } finally {
    env.restore();
  }
});

test('didInsertElement | wires the canvas context and guards against a double initial session', function (assert) {
  const env = setupFakes();

  try {
    const { canvas, context } = env.createCanvas(200, 100);
    const fakeDollar = sinon.spy(function () {
      return { 0: canvas, length: 1 };
    });

    component = this.subject({
      canvasEl: canvas,
      canvasCtx: context,
      $: fakeDollar
    });

    // Stream arrives before insertion (e.g. bound attribute): the observer
    // starts the session using the injected canvas.
    run(() => {
      component.set('audioStream', { label: 'at-insert' });
    });

    assert.strictEqual(env.contexts.length, 1);

    // Insertion wires the same canvas/context; hasStarted prevents a second
    // session from being started.
    run(() => {
      component.didInsertElement();
    });

    sinon.assert.calledOnce(fakeDollar);
    assert.strictEqual(component.get('canvasEl'), canvas);
    assert.strictEqual(component.get('canvasCtx'), context);
    assert.strictEqual(env.contexts.length, 1, 'didInsertElement does not start a duplicate session');

    env.flushFrames();
    assert.ok(context.fillRect.called, 'the inserted component keeps drawing');
  } finally {
    env.restore();
  }
});
