// Tests for MIDI-In port lifecycle: close detaches listeners, hot-plug
// availability tracking, explicit errors on closed/unavailable ports, and
// re-open isolation. Uses virtual ports only - no real hardware required.
var assert = require('assert');
var JZZ = require('..');

// A small virtual device: holds a single widget under a fixed name, so
// plug()/unplug() emulate a physical device hotplug.
function VirtualDevice(name) {
  this.name = name;
  this.widget = JZZ.Widget();
}
VirtualDevice.prototype.plug = function() {
  JZZ.addMidiIn(this.name, this.widget);
};
VirtualDevice.prototype.unplug = function() {
  JZZ.removeMidiIn(this.name);
};
VirtualDevice.prototype.isPlugged = function() {
  return JZZ.info().inputs.some(function(p) { return p.name === this.name; }, this);
};
VirtualDevice.prototype.emit = function(msg) {
  this.widget.emit(msg);
};

function sleep(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

describe('MIDI-In lifecycle (virtual ports)', function() {
  this.timeout(5000);

  var NAME = 'Lifecycle MIDI-In';
  var device;

  before(function() {
    device = new VirtualDevice(NAME);
    device.plug();
  });
  afterEach(async function() {
    if (!device.isPlugged()) device.plug();
    await sleep(10);
  });
  after(function() {
    if (device.isPlugged()) device.unplug();
  });

  it('normal send/receive delivers messages to a connected listener', async function() {
    var port = await JZZ().openMidiIn(NAME);
    var got = [];
    port.connect(function(msg) { got.push(msg.slice()); });
    device.emit([0x90, 0x40, 0x7f]);
    await sleep(20);
    assert.equal(got.length, 1);
    assert.deepEqual(got[0], [0x90, 0x40, 0x7f]);
    await port.close();
  });

  it('close drops internal connections and message callbacks', async function() {
    var port = await JZZ().openMidiIn(NAME);
    var calls = 0;
    port.connect(function() { calls++; });
    assert.equal(port.connected(), 1);
    await port.close();
    // the detach is scheduled on the next tick so already-queued messages drain
    await sleep(20);
    assert.equal(port.connected(), 0);
    assert.equal(port._orig._handles.length, 0);
    assert.equal(port._orig._outs.length, 0);
    device.emit([0x90, 0x41, 0x7f]);
    await sleep(20);
    assert.equal(calls, 0, 'a closed port must not deliver messages');
  });

  it('send and connect on a closed port produce explicit errors', async function() {
    var port = await JZZ().openMidiIn(NAME);
    await port.close();
    await sleep(10);
    var sendErr;
    try {
      await port.send([0x90, 0x42, 0x7f]);
    }
    catch (err) {
      sendErr = err.message;
    }
    assert.equal(sendErr, 'Closed');
    var connectErr;
    try {
      await port.connect(function() {});
    }
    catch (err) {
      connectErr = err.message;
    }
    assert.equal(connectErr, 'Closed');
  });

  it('reopening the same name only notifies the new listener', async function() {
    var oldPort = await JZZ().openMidiIn(NAME);
    var oldCalls = 0;
    oldPort.connect(function() { oldCalls++; });
    device.emit([0x90, 0x43, 0x7f]);
    await sleep(20);
    assert.equal(oldCalls, 1);
    await oldPort.close();
    await sleep(10);

    var newPort = await JZZ().openMidiIn(NAME);
    var newCalls = 0;
    newPort.connect(function() { newCalls++; });
    device.emit([0x91, 0x44, 0x7f]);
    await sleep(20);
    assert.equal(oldCalls, 1, 'the old listener must not be reused');
    assert.equal(newCalls, 1, 'only the new listener receives messages');
    assert.notEqual(oldPort, newPort);
    await newPort.close();
  });

  it('reports disconnected state and errors while the device is unplugged', async function() {
    var port = await JZZ().openMidiIn(NAME);
    var calls = 0;
    port.connect(function() { calls++; });
    assert.equal(port.info().state, 'connected');

    device.unplug();
    await JZZ().refresh().wait(20);
    assert.equal(port.info().state, 'disconnected');
    assert.equal(port.info().connection, 'open');

    // send on an unavailable input rejects explicitly rather than dropping silently
    var sendErr;
    try {
      await port.send([0x90, 0x45, 0x7f]);
    }
    catch (err) {
      sendErr = err.message;
    }
    assert.equal(sendErr, 'MIDI-In is not available');

    // connect on an unavailable input also rejects
    var connectErr;
    try {
      await port.connect(function() {});
    }
    catch (err) {
      connectErr = err.message;
    }
    assert.equal(connectErr, 'MIDI-In is not available');

    // messages emitted while unplugged are not delivered to the port
    device.emit([0x90, 0x46, 0x7f]);
    await sleep(20);
    assert.equal(calls, 0);

    // the chain is now in a broken (unavailable) state; closing it reports that
    // state through the rejected promise but never throws synchronously
    assert.doesNotThrow(function() { port.close(); });
    var closeErr;
    try {
      await port.close();
    }
    catch (err) {
      closeErr = err.message;
    }
    assert.notEqual(closeErr, undefined);
  });

  it('recovers after hot replug and isolates old/new listeners', async function() {
    var oldPort = await JZZ().openMidiIn(NAME);
    var oldCalls = 0;
    oldPort.connect(function() { oldCalls++; });

    device.unplug();
    await JZZ().refresh().wait(20);
    assert.equal(oldPort.info().state, 'disconnected');

    device.plug();
    await JZZ().refresh().wait(20);

    var newPort = await JZZ().openMidiIn(NAME);
    assert.equal(newPort.info().state, 'connected');
    var newCalls = 0;
    newPort.connect(function() { newCalls++; });
    device.emit([0x92, 0x47, 0x7f]);
    await sleep(20);
    assert.equal(oldCalls, 0, 'stale listener from before unplug stays silent');
    assert.equal(newCalls, 1);
    await newPort.close();
  });

  it('repeated close is idempotent and never throws synchronously', async function() {
    var port = await JZZ().openMidiIn(NAME);
    port.connect(function() {});
    await port.close();
    assert.doesNotThrow(function() { port.close(); });
    var err;
    try {
      await port.close();
    }
    catch (e) {
      err = e.message;
    }
    // the second close reports the Closed state but does not crash
    assert.equal(err, 'Closed');
    await sleep(10);
    assert.equal(port.connected(), 0);
  });

  it('leaves no open input handles or timers after close', async function() {
    var handlesBefore = process._getActiveHandles().length;
    var requestsBefore = process._getActiveRequests().length;
    var port = await JZZ().openMidiIn(NAME);
    port.connect(function() {});
    device.emit([0x90, 0x48, 0x7f]);
    await sleep(20);
    await port.close();
    // let the deferred detach tick run
    await sleep(50);
    assert.equal(process._getActiveHandles().length, handlesBefore, 'no extra handles (input sockets etc.) remain');
    assert.equal(process._getActiveRequests().length, requestsBefore, 'no pending requests remain');
    assert.equal(port._orig._handles.length, 0);
    assert.equal(port._orig._outs.length, 0);
    assert.equal(port._orig._detachPending, false);
  });

  it('process can exit: the closed port holds no active timer', function(done) {
    // A child process that opens, uses and closes a port must terminate on its
    // own: a lingering timer or input handle would make it time out.
    var child = require('child_process').spawn(process.execPath, ['-e',
      "var JZZ=require('" + require.resolve('..').replace(/\\/g, '/') + "');" +
      "var w=JZZ.Widget(); JZZ.addMidiIn('Exit In', w);" +
      "JZZ().openMidiIn('Exit In').and(function(){" +
      "  var p=this; p.connect(function(){}); w.emit([0x90,0x40,0x7f]);" +
      "  setTimeout(function(){ p.close(); setTimeout(function(){ JZZ.removeMidiIn('Exit In'); }, 30); }, 30);" +
      "});"
    ]);
    var killed = false;
    var timer = setTimeout(function() {
      killed = true;
      child.kill();
      done(new Error('child process did not exit - a timer or handle leaked'));
    }, 3000);
    child.on('exit', function(code) {
      if (!killed) {
        clearTimeout(timer);
        assert.equal(code, 0);
        done();
      }
    });
  });

  it('output ports keep working and are unaffected by input changes', async function() {
    var outName = 'Lifecycle MIDI-Out';
    var received = [];
    var sink = JZZ.Widget({ _receive: function(msg) { received.push(msg.slice()); } });
    JZZ.addMidiOut(outName, sink);
    var out = await JZZ().openMidiOut(outName);
    out.send([0x90, 0x50, 0x7f]);
    await sleep(20);
    assert.equal(received.length, 1);
    await out.close();
    // a closed output rejects further sends just like before this change
    var err;
    try { await out.send([0x90, 0x51, 0x7f]); }
    catch (e) { err = e.message; }
    assert.equal(err, 'Closed');
    await sleep(20);
    assert.equal(received.length, 1, 'the closed output drops no extra message through');
    JZZ.removeMidiOut(outName);
  });
});
