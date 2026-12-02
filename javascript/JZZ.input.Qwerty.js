(function() {
  if (!JZZ) return;
  if (!JZZ.input) JZZ.input = {};

  function _name(name) { return name ? name : 'Qwerty-Hancock'; }
  var _version;

  function _init() {
    _init = function(){};
    var dummy = {};
    try { QwertyHancock.call(dummy, {id:'*'}); }
    catch (e) {} // ridiculous way to obtain the version
    _version = dummy.version;
  }

  // One entry per DOM container (keyed by its id). The container owns a
  // single QwertyHancock instance, shared by every MIDI port opened on it.
  //   { id, qwerty, ports: [port, ...] }
  var _keyboards = {};

  function _find(id) {
    if (id && _keyboards.hasOwnProperty(id)) return _keyboards[id];
    return null;
  }

  function Engine() {
    _init();
  }

  Engine.prototype._info = function(name) {
    return {
      type: 'qwerty-hancock.js',
      name: _name(name),
      manufacturer: 'virtual',
      version: _version
    };
  }

  Engine.prototype._openIn = function(port, name) {
    var arg = this._arg || {};
    var id = arg.id || 'keyboard';
    var entry = _find(id);

    try {
      if (!entry) {
        // First port on this container: build the shared keyboard.
        var qwerty = new QwertyHancock(arg);
        entry = { id: id, qwerty: qwerty, ports: [] };
        _keyboards[id] = entry;
      }

      if (entry.ports.indexOf(port) < 0) entry.ports.push(port);

      // One pair of callbacks per container: fan each key event out to
      // every port currently open on the container.
      entry.qwerty.keyDown = function (note, frequency) {
        var msg = JZZ.MIDI(0x90, note, 127);
        for (var i = 0; i < entry.ports.length; i++) {
          entry.ports[i]._emit(msg);
        }
      };
      entry.qwerty.keyUp = function (note, frequency) {
        var msg = JZZ.MIDI(0x80, note, 127);
        for (var i = 0; i < entry.ports.length; i++) {
          entry.ports[i]._emit(msg);
        }
      };

      // Closing a port removes it from the fan-out list; once the last port
      // is gone the shared keyboard is destroyed and all listeners removed.
      port._close = function() {
        var idx = entry.ports.indexOf(port);
        if (idx >= 0) entry.ports.splice(idx, 1);
        if (!entry.ports.length) {
          entry.qwerty.destroy();
          delete _keyboards[entry.id];
        }
      };
    }
    catch (e) {
      port._crash(e.toString());
      return;
    }
    port._info = this._info(name);
    port._resume();
  }

  JZZ.input.Qwerty = function() {
    var name, arg;
    if (arguments.length == 1) {
      if (typeof arguments[0] == 'string') name = arguments[0];
      else arg = arguments[0];
    }
    else { name = arguments[0]; arg = arguments[1];}
    var _engine = new Engine;
    _engine._arg = arg;
    return JZZ.lib.openMidiIn(name, _engine);
  }

  JZZ.input.Qwerty.register = function() {
    var name, arg;
    if (arguments.length == 1) {
      if (typeof arguments[0] == 'string') name = arguments[0];
      else arg = arguments[0];
    }
    else { name = arguments[0]; arg = arguments[1];}
    var _engine = new Engine;
    _engine._arg = arg;
    return JZZ.lib.registerMidiIn(name, _engine);
  }

})();
