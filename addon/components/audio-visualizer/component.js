import Ember from 'ember';
import layout from './template';

const {
  Component,
  observer
} = Ember;

// Monotonic id used to distinguish visualization sessions. A frame callback
// captures the session it belongs to and bails out when that session is no
// longer the active one (or has been cancelled), so a stale callback racing
// with a stream switch can never paint onto the canvas or reschedule itself.
let sessionSequence = 0;

export default Component.extend({
  classNames: ['audio-visualizer'],
  layout: layout,

  audioStream: null,
  backgroundColor: '#F5FCFF',
  lineColor: '#4F7787',

  canvasEl: null,
  canvasCtx: null,
  hasStarted: false,

  // The one currently active visualization session. Every session owns its own
  // AudioContext, AnalyserNode, source node, data array and rAF handle; the
  // component never keeps a shared audioCtx / currentAnimationFrame pair.
  _session: null,
  _isDestroyed: false,

  didInsertElement() {
    this._super(...arguments);

    const canvas = this.$('canvas')[0];
    this.set('canvasEl', canvas);
    this.set('canvasCtx', canvas.getContext('2d'));

    // The audioStream binding may already be present when the element is
    // inserted; the observer only reacts to later changes, so start here too
    // but respect hasStarted to avoid starting a second session.
    if (this.get('audioStream') && !this.get('hasStarted')) {
      this.resetVisualization();
    }
  },

  willDestroyElement() {
    this._super(...arguments);
    this._isDestroyed = true;
    this._cleanupAnalyzer();
  },

  // Single entry point for stream changes. A change always stops the previous
  // session first; an empty stream stops drawing and clears the canvas while
  // leaving the component ready to receive a new stream.
  resetVisualization: observer('audioStream', function () {
    if (this._isDestroyed) {
      return;
    }

    this.set('hasStarted', true);
    this._cleanupAnalyzer();

    const stream = this.get('audioStream');
    if (stream) {
      this._visualizeAudio(stream);
    } else {
      this._clearCanvas();
    }
  }),

  // Fully tear down the active session. The session is marked cancelled
  // synchronously before the (asynchronous) AudioContext.close() settles, so
  // any frame callback that is already queued or fires afterwards is a no-op.
  _cleanupAnalyzer() {
    const session = this._session;
    if (session) {
      session.cancelled = true;

      if (session.rafId !== null && session.rafId !== undefined) {
        const win = this._getWindow();
        if (win && typeof win.cancelAnimationFrame === 'function') {
          win.cancelAnimationFrame(session.rafId);
        }
        session.rafId = null;
      }

      this._disconnectNode(session.source);
      this._disconnectNode(session.analyser);

      const audioCtx = session.audioCtx;
      if (audioCtx && typeof audioCtx.close === 'function') {
        // close() is async (returns a Promise in modern browsers). The cancel
        // flag already neutralizes stale frames; swallow close rejections so
        // teardown never produces an unhandled rejection.
        const closeResult = audioCtx.close();
        if (closeResult && typeof closeResult.then === 'function') {
          closeResult.then(undefined, function () {
            /* context already closed / closing */
          });
        }
      }

      session.audioCtx = null;
      session.analyser = null;
      session.source = null;
      session.dataArray = null;
      this._session = null;
    }

    // Backward compatibility with the previous component-level handles and
    // older unit tests that set them directly. The new session lifecycle never
    // reads or writes these fields.
    const legacyAudioCtx = this.get('audioCtx');
    if (legacyAudioCtx) {
      if (typeof legacyAudioCtx.close === 'function') {
        legacyAudioCtx.close();
      }
      this.set('audioCtx', null);
    }

    const legacyFrame = this.get('currentAnimationFrame');
    if (legacyFrame !== null && legacyFrame !== undefined) {
      const win = this._getWindow();
      if (win && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(legacyFrame);
      }
      this.set('currentAnimationFrame', null);
    }
  },

  _disconnectNode(node) {
    if (node && typeof node.disconnect === 'function') {
      try {
        node.disconnect();
      } catch (error) {
        // The graph may already be detached; teardown of the session continues.
      }
    }
  },

  _clearCanvas() {
    const canvas = this.get('canvasEl');
    const canvasCtx = this.get('canvasCtx') || this._getCanvasContext(canvas);

    if (!canvas || !canvasCtx) {
      return;
    }

    canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  },

  _getCanvasContext(canvas) {
    if (canvas && typeof canvas.getContext === 'function') {
      return canvas.getContext('2d');
    }
    return null;
  },

  _getWindow() {
    if (typeof window !== 'undefined') {
      return window;
    }
    return null;
  },

  _visualizeAudio(stream) {
    const win = this._getWindow();
    const AudioContextConstructor = win && (win.AudioContext || win.webkitAudioContext);

    if (!AudioContextConstructor) {
      return null;
    }

    // ---- Every session gets its own graph and buffers -----------------------
    const audioCtx = new AudioContextConstructor();

    const analyser = audioCtx.createAnalyser();
    analyser.minDecibels = -90;
    analyser.maxDecibels = -10;
    analyser.smoothingTimeConstant = 0.65;
    analyser.fftSize = 2048;

    const source = audioCtx.createMediaStreamSource(stream);
    source.connect(analyser);

    const canvas = this.get('canvasEl');
    let canvasCtx = this.get('canvasCtx');
    if (!canvasCtx) {
      canvasCtx = this._getCanvasContext(canvas);
      if (canvasCtx) {
        this.set('canvasCtx', canvasCtx);
      }
    }

    const bufferLength = analyser.fftSize;
    const dataArray = new Uint8Array(bufferLength);

    const session = {
      id: ++sessionSequence,
      cancelled: false,
      audioCtx: audioCtx,
      analyser: analyser,
      source: source,
      dataArray: dataArray,
      canvas: canvas,
      canvasCtx: canvasCtx,
      rafId: null
    };

    this._session = session;

    this._scheduleFrame(session);

    return session;
  },

  _scheduleFrame(session) {
    const win = this._getWindow();
    if (!win || typeof win.requestAnimationFrame !== 'function') {
      return;
    }

    session.rafId = win.requestAnimationFrame(() => {
      this._drawFrame(session);
    });
  },

  _drawFrame(session) {
    // Lifecycle guard. A callback belonging to a cancelled session, a session
    // superseded by a newer stream, or a component that has been destroyed
    // returns immediately: no canvas access and no new animation frame. This is
    // the guarantee that covers the asynchronous AudioContext.close() race.
    if (session.cancelled || this._isDestroyed || this._session !== session) {
      return;
    }

    const canvas = session.canvas;
    const canvasCtx = session.canvasCtx;
    const analyser = session.analyser;
    const dataArray = session.dataArray;

    if (!canvas || !canvasCtx || !analyser || !dataArray) {
      return;
    }

    // Read the current bitmap dimensions on every frame so a canvas resize is
    // picked up immediately instead of reusing the dimensions of the session
    // that created the loop.
    const width = canvas.width;
    const height = canvas.height;
    const bufferLength = dataArray.length;

    analyser.getByteTimeDomainData(dataArray);

    canvasCtx.fillStyle = this.get('backgroundColor');
    canvasCtx.fillRect(0, 0, width, height);

    canvasCtx.lineWidth = 1;
    canvasCtx.strokeStyle = this.get('lineColor');

    canvasCtx.beginPath();

    const sliceWidth = width / bufferLength;
    let x = 0;

    for (let i = 0; i < bufferLength; i++) {
      const value = dataArray[i] / 128.0;
      const y = (value * height) / 2;

      if (i === 0) {
        canvasCtx.moveTo(x, y);
      } else {
        canvasCtx.lineTo(x, y);
      }

      x += sliceWidth;
    }

    canvasCtx.lineTo(width, height / 2);
    canvasCtx.stroke();

    // Schedule the next frame only while this session is still active.
    if (!session.cancelled && !this._isDestroyed && this._session === session) {
      this._scheduleFrame(session);
    }
  }
});
