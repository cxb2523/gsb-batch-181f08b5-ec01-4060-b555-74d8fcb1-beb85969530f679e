const assert = require('assert');
const WAT = require('web-audio-test');
const JZZ = require('jzz');
const version = require('../package.json').version;
require('..')(JZZ);

global.window = WAT;
global.setInterval = function() {};
const _startTime = Date.now();
global.performance = { now: function() { return Date.now() - _startTime; } };

describe('register', function() {
  it('register', function() {
    JZZ.synth.Tiny.register();
    JZZ.synth.Tiny.register('synth');
  });
  it('version', function() {
    assert.equal(JZZ.synth.Tiny.version(), version);
  });
});

describe('web-audio', function() {
  it('create', function() {
    var synth = JZZ.synth.Tiny();
    var info = synth.info();
    assert.equal(info.type, 'Web Audio');
    assert.equal(info.name, 'JZZ.synth.Tiny');
    assert.equal(info.manufacturer, 'virtual');
    assert.equal(info.version, version);
    assert.equal(info.engine, 'none');
    assert.equal(info.sysex, true);
  });
  it('plug', function() {
    JZZ({engine: 'none'})
    JZZ.synth.Tiny.register('synth');
    global.AudioContext = WAT.AudioContext;
    global.webkitAudioContext = WAT.AudioContext;
    var synth = JZZ().openMidiOut('synth');
    synth = JZZ().openMidiOut('synth');
    synth.plug();
    synth.plug({ context: 'dummy' });
    synth.plug({ context: JZZ.lib.getAudioContext() });
  });
  it('synth', function() {
    var synth = JZZ.synth.Tiny();
    var v1 = synth.getSynth(60);
    synth.setSynth(60, v1);
    var v2 = synth.getSynth(60, true);
    synth.setSynth(60, v2, true);
  });
  it('play note', function() {
    var synth = JZZ.synth.Tiny();
    synth.noteOn(0, 60, 127);
    synth.noteOn(0, 60, 0);
    synth.noteOff(0, 60);
    synth.noteOn(9, 60, 127);
    synth.noteOn(9, 0, 127);
    synth.noteOff(9, 60);
  });
  it('program', function() {
    var synth = JZZ.synth.Tiny();
    synth.program(1, 47);
    synth.noteOn(1, 60, 127);
    synth.noteOff(1, 60);
    synth.program(2, 55);
    synth.noteOn(2, 60, 127);
    synth.noteOff(2, 60);
  });
  it('pitch bend', function() {
    var synth = JZZ.synth.Tiny();
    synth.pitchBendF(1, 0.5);
    synth.noteOn(1, 60, 127);
    synth.pitchBendF(1, 0);
    synth.noteOff(1, 60);
  });
  it('modulation', function() {
    var synth = JZZ.synth.Tiny();
    synth.modF(1, 0.5);
    synth.noteOn(1, 60, 127);
    synth.modF(1, 0);
    synth.noteOff(1, 60);
  });
  it('volume', function() {
    var synth = JZZ.synth.Tiny();
    synth.volumeF(1, 0.5);
    synth.noteOn(1, 60, 127);
    synth.volumeF(1, 0);
    synth.noteOff(1, 60);
  });
  it('pan', function() {
    var synth = JZZ.synth.Tiny();
    synth.panF(1, 0.5);
    synth.noteOn(1, 60, 127);
    synth.panF(1, 0);
    synth.noteOff(1, 60);
  });
  it('expression', function() {
    var synth = JZZ.synth.Tiny();
    synth.expressionF(1, 0.5);
    synth.noteOn(1, 60, 127);
    synth.expressionF(1, 0);
    synth.noteOff(1, 60);
  });
  it('sustain', function() {
    var synth = JZZ.synth.Tiny();
    synth.damper(1, true);
    synth.noteOn(1, 60, 127);
    synth.damper(1, false);
    synth.noteOff(1, 60);
  });
  it('rpn/nrpn', function() {
    var synth = JZZ.synth.Tiny();
    synth.rpn(2, 0);
    synth.dataIncr(2);
    synth.dataDecr(2);
    synth.nrpn(2, 0);
    synth.dataIncr(2);
    synth.dataDecr(2);
  });
  it('reset', function() {
    var synth = JZZ.synth.Tiny();
    synth.allNotesOff(0);
    synth.allSoundOff(0);
    synth.omni(0);
    synth.resetAllControllers(0);
    synth.noteOn(0, 60, 127);
    synth.allNotesOff(0);
    synth.active();
    synth.reset();
  });
  it('rpn pitch bend range', function() {
    var synth = JZZ.synth.Tiny();
    synth.rpnPitchBendRangeF(1, 1.25);
  });
  it('rpn tuning', function() {
    var synth = JZZ.synth.Tiny();
    synth.rpnTuningF(1, 1.25);
  });
  it('master volume', function() {
    var synth = JZZ.synth.Tiny();
    synth.sxMasterVolumeF(0.9);
    synth.gsMasterVolumeF(0.9);
    synth.xgMasterVolumeF(0.9);
  });
  it('master tuning', function() {
    var synth = JZZ.synth.Tiny();
    synth.sxMasterTuningF(1.5);
    synth.gsMasterTuningF(1.5);
    synth.xgMasterTuningF(1.5);
  });
  it('scale tuning', function() {
    var synth = JZZ.synth.Tiny();
    synth.gsOctaveTuningF(5, 'Ab', 0.5);
  });
  it('drum part change', function() {
    var synth = JZZ.synth.Tiny();
    synth.sxGS([0x40, 0x17, 0x15, 0x01]); // drum part
    synth.sxGS([0x40, 0x20, 0x20, 0x00]); // dummy
    synth.sxGS([0x40, 0x17, 0x20, 0x01]); // dummy
  });
});

/* minimal recording AudioContext: records createGain/createOscillator/stop/disconnect
   and lets setInterval/clearInterval be counted via the fake timers above */
function FakeAudioParam() {
  this.value = 0;
  this.cancelScheduledValues = function() {};
  this.setValueAtTime = function(v) { this.value = v; };
  this.linearRampToValueAtTime = function() {};
  this.setTargetAtTime = function() {};
  this.exponentialRampToValueAtTime = function() {};
}
function FakeAudioNode(kind, ctx) {
  this.kind = kind;
  this.stopped = 0;
  this.disconnected = 0;
  this.connect = function() {};
  this.disconnect = function() {
    this.disconnected++;
    ctx.disconnects.push({ kind: kind, node: this });
  };
  this.start = function() { this.started = (this.started || 0) + 1; };
  this.stop = function() {
    this.stopped++;
    ctx.stops.push({ kind: kind, node: this });
  };
  if (kind == 'gain') this.gain = new FakeAudioParam();
  if (kind == 'oscillator') { this.frequency = new FakeAudioParam(); this.detune = new FakeAudioParam(); }
  if (kind == 'buffersource') this.playbackRate = new FakeAudioParam();
  if (kind == 'stereopanner') this.pan = new FakeAudioParam();
}
function FakeAudioContext() {
  var self = this;
  this.sampleRate = 44100;
  this.currentTime = 0;
  this.state = 'running';
  this.destination = {};
  this.nodes = [];
  this.stops = [];
  this.disconnects = [];
  function make(kind) {
    return function() {
      var node = new FakeAudioNode(kind, self);
      self.nodes.push(node);
      return node;
    };
  }
  this.createGain = make('gain');
  this.createOscillator = make('oscillator');
  this.createDynamicsCompressor = make('compressor');
  this.createConvolver = make('convolver');
  this.createStereoPanner = make('stereopanner');
  this.createBufferSource = make('buffersource');
  this.createPeriodicWave = function() { return {}; };
  this.createBuffer = function(channels, length) {
    var data = [];
    for (var i = 0; i < channels; i++) data.push(new Float32Array(length));
    return { getChannelData: function(ch) { return data[ch]; } };
  };
  this.resume = function() {};
}

describe('setAudioContext re-binding', function() {
  var savedWindow, savedAudioContext, savedWebkit, savedSetInterval, savedClearInterval;
  var intervals, intervalSeq;

  before(function() {
    savedWindow = global.window;
    savedAudioContext = global.AudioContext;
    savedWebkit = global.webkitAudioContext;
    savedSetInterval = global.setInterval;
    savedClearInterval = global.clearInterval;
    global.window = { AudioContext: FakeAudioContext, webkitAudioContext: FakeAudioContext };
    global.AudioContext = FakeAudioContext;
    global.webkitAudioContext = FakeAudioContext;
    intervals = {};
    intervalSeq = 0;
    global.setInterval = function(fn, ms) {
      var id = ++intervalSeq;
      intervals[id] = { fn: fn, ms: ms };
      return id;
    };
    global.clearInterval = function(id) { delete intervals[id]; };
  });

  after(function() {
    global.window = savedWindow;
    global.AudioContext = savedAudioContext;
    global.webkitAudioContext = savedWebkit;
    global.setInterval = savedSetInterval;
    global.clearInterval = savedClearInterval;
  });

  function gains(ctx) {
    return ctx.nodes.filter(function(n) { return n.kind == 'gain'; });
  }
  function panners(ctx) {
    return ctx.nodes.filter(function(n) { return n.kind == 'stereopanner'; });
  }
  function oscillators(ctx) {
    return ctx.nodes.filter(function(n) { return n.kind == 'oscillator'; });
  }

  it('releases the old context and preserves all sound settings', function() {
    var ctx1 = new FakeAudioContext();
    var ctx2 = new FakeAudioContext();
    var synth = JZZ.synth.Tiny();
    synth.plug({ context: ctx1 });

    /* populate timbre table, drum map and per-channel settings */
    synth.setSynth(40, [{ w: 'square', v: 0.99 }]);
    synth.setSynth(36, [{ w: 'sawtooth', v: 0.77 }], true);
    synth.program(3, 40);
    synth.volumeF(3, 0.25);
    synth.expressionF(3, 0.5);
    synth.panF(3, 0.75);
    synth.rpnPitchBendRangeF(3, 1.5);
    synth.damper(5, true);
    synth.sxGS([0x40, 0x17, 0x15, 0x01]);   // rhythm on channel 0
    synth.sxMasterTuningF(0.5);

    var timbreBefore = synth.getSynth(40);
    var drumBefore = synth.getSynth(36, true);
    var chvolBefore = gains(ctx1)[8].gain.value;
    var chpanBefore = panners(ctx1)[3].pan.value;

    /* an active note so notetab is non-empty */
    synth.pitchBendF(3, 1);
    synth.noteOn(3, 60, 120);
    var detuneBefore = oscillators(ctx1).pop().detune.value;

    var timersBefore = Object.keys(intervals).length;
    assert.ok(timersBefore >= 1, 'ready() created a cleanup interval');

    /* bind the same synth to another AudioContext */
    synth.plug({ context: ctx2 });

    /* timer is replaced, not stacked */
    assert.equal(Object.keys(intervals).length, timersBefore,
      're-binding must not add extra setInterval timers');

    /* getSynth returns the same timbre / drum map as before the switch */
    assert.deepEqual(synth.getSynth(40), timbreBefore, 'timbre table preserved');
    assert.deepEqual(synth.getSynth(36, true), drumBefore, 'drum map preserved');

    /* channel volume, pan and bend range are kept */
    assert.equal(gains(ctx2)[8].gain.value, chvolBefore, 'channel volume preserved');
    assert.equal(panners(ctx2)[3].pan.value, chpanBefore, 'pan preserved');
    synth.pitchBendF(3, 1);
    synth.noteOn(3, 62, 100);
    assert.equal(oscillators(ctx2).pop().detune.value, detuneBefore,
      'pitch bend range preserved');

    /* old context nodes are stopped or disconnected */
    var oldLfo = oscillators(ctx1)[0];
    assert.ok(oldLfo.stopped > 0, 'old LFO stopped');
    assert.ok(oldLfo.disconnected > 0, 'old LFO disconnected');
    assert.ok(gains(ctx1).every(function(n) { return n.disconnected > 0; }),
      'all old gain nodes disconnected');
    assert.ok(panners(ctx1).every(function(n) { return n.disconnected > 0; }),
      'all old channel panner nodes disconnected');
    assert.ok(ctx1.nodes.filter(function(n) { return n.kind == 'convolver'; })[0].disconnected > 0,
      'old convolver disconnected');
    assert.ok(ctx1.nodes.filter(function(n) { return n.kind == 'compressor'; })[0].disconnected > 0,
      'old compressor disconnected');
    assert.ok(oscillators(ctx1).every(function(n) { return n.stopped > 0; }),
      'all old oscillators (LFO and active notes) stopped');

    /* new context has its own running output chain */
    assert.ok(oscillators(ctx2).some(function(n) { return n.started; }),
      'new context LFO started');
  });

  it('re-binding the same context is idempotent', function() {
    var ctx = new FakeAudioContext();
    var synth = JZZ.synth.Tiny();
    synth.plug({ context: ctx });
    var nodesBefore = ctx.nodes.length;
    var timersBefore = Object.keys(intervals).length;

    synth.plug({ context: ctx });
    synth.plug({ context: ctx });

    assert.equal(ctx.nodes.length, nodesBefore, 'no extra nodes on same-context re-bind');
    assert.equal(Object.keys(intervals).length, timersBefore,
      'no extra timers on same-context re-bind');
  });

  it('first binding still initializes the output chain and cleanup timer', function() {
    var ctx = new FakeAudioContext();
    var timersBefore = Object.keys(intervals).length;
    var synth = JZZ.synth.Tiny();
    assert.equal(Object.keys(intervals).length, timersBefore + 1,
      'synth creation starts one cleanup timer');
    synth.plug({ context: ctx });
    assert.ok(ctx.nodes.length > 0, 'first binding creates audio nodes');
    assert.ok(oscillators(ctx).some(function(n) { return n.started; }),
      'first binding starts the LFO');
    synth.noteOn(0, 60, 127);
    synth.noteOff(0, 60);
  });
});
