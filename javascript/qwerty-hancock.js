/*
 * Qwerty Hancock keyboard library v0.5.1
 * The web keyboard for now people.
 * Copyright 2012-15, Stuart Memo
 *
 * Licensed under the MIT License
 * http://opensource.org/licenses/mit-license.php
 *
 * http://stuartmemo.com/qwerty-hancock
 *
 * A single DOM container keeps at most one QwertyHancock instance (and thus
 * one set of window/container event listeners). The instance is shared by
 * every MIDI port opened on the same container and is torn down only after
 * the last port is closed.
 */

(function () {
    var root = this;
    /* In <script> context, `this` is the window.
     * In node context (browserify), `this` is the node global.
     */
    var globalWindow = typeof global === 'undefined' ? root : root.window;
    var version = '0.5.1',
        key_map = {
            65: 'Cl',
            87: 'C#l',
            83: 'Dl',
            69: 'D#l',
            68: 'El',
            70: 'Fl',
            84: 'F#l',
            71: 'Gl',
            89: 'G#l',
            90: 'G#l',
            72: 'Al',
            85: 'A#l',
            74: 'Bl',
            75: 'Cu',
            79: 'C#u',
            76: 'Du',
            80: 'D#u',
            59: 'Eu',
            186: 'Eu',
            222: 'Fu',
            221: 'F#u',
            220: 'Gu'
        };

    // Marker property used to find the keyboard owned by a DOM container.
    var QH_INSTANCE = '__qwertyHancock__';

    /**
     * Create (or return the already existing) QwertyHancock instance
     * bound to the container given in us.id.
     * @param {object} us User settings.
     */
    var QwertyHancock = function (us) {
        this.version = version;

        var user_settings = us || {};
        var container = document.getElementById(user_settings.id || 'keyboard');

        // Same container, same instance: never stack listeners or keys.
        if (container && container[QH_INSTANCE]) return container[QH_INSTANCE];

        var instance = this;
        var settings = {},
            mouse_is_down = false,
            keysDown = {},
            // Notes currently sounding (computer keyboard or mouse/touch).
            activeNotes = {},
            // Note held by the current mouse/touch gesture, if any.
            pointerNote = null,
            listeners = [],
            keyboard_el = null;

        this.keyDown = function () {
            // Placeholder function.
        };

        this.keyUp = function () {
            // Placeholder function.
        };

        /**
         * Register an event listener and remember it so it can be removed
         * verbatim when the keyboard is destroyed.
         */
        var on = function (target, type, handler) {
            target.addEventListener(type, handler);
            listeners.push({ target: target, type: type, handler: handler });
        };

        /**
         * Calculate width of white key.
         * @return {number} Width of a single white key in pixels.
         */
        var getWhiteKeyWidth = function (number_of_white_keys) {
            return Math.floor((settings.width - number_of_white_keys) / number_of_white_keys);
        };

        /**
         * Merge user settings with defaults.
         * @param  {object} user_settings
         */
        var init = function () {
            settings = {
                id:             user_settings.id || 'keyboard',
                octaves:        user_settings.octaves || 3,
                width:          user_settings.width,
                height:         user_settings.height,
                startNote:      user_settings.startNote || 'A3',
                whiteKeyColour: user_settings.whiteKeyColour || '#fff',
                blackKeyColour: user_settings.blackKeyColour || '#000',
                activeColour:   user_settings.activeColour || 'yellow',
                borderColour:   user_settings.borderColour || '#000',
                keyboardLayout: user_settings.keyboardLayout || 'en'
            };

            if (typeof settings.width === 'undefined') {
                settings.width = container.offsetWidth;
            }

            if (typeof settings.height === 'undefined') {
                settings.height = container.offsetHeight;
            }

            settings.startOctave = parseInt(settings.startNote.charAt(1), 10);

            createKeyboard();
            addListeners(container);
        };

        /**
         * Get frequency of a given note.
         * @param  {string} note Musical note to convert into hertz.
         * @return {number} Frequency of note in hertz.
         */
        var getFrequencyOfNote = function (note) {
            var notes = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'],
                key_number,
                octave;

            if (note.length === 3) {
                octave = note.charAt(2);
            } else {
                octave = note.charAt(1);
            }

            key_number = notes.indexOf(note.slice(0, -1));

            if (key_number < 3) {
                key_number = key_number + 12 + ((octave - 1) * 12) + 1;
            } else {
                key_number = key_number + ((octave - 1) * 12) + 1;
            }

            return 440 * Math.pow(2, (key_number - 49) / 12);
        };

        /**
         * Lighten up man. Change the colour of a key.
         * @param  {element} el DOM element to change colour of.
         */
        var lightenUp = function lightenUp (el) {
            if (el !== null && typeof el !== 'undefined') {
                el.style.backgroundColor = settings.activeColour;
            }
        };

        /**
         * Revert key to original colour.
         * @param  {element} el DOM element to change colour of.
         */
        var darkenDown = function darkenDown (el) {
            if (el !== null && typeof el !== 'undefined') {
                if (el.getAttribute('data-note-type') === 'white') {
                    el.style.backgroundColor = settings.whiteKeyColour;
                } else {
                    el.style.backgroundColor = settings.blackKeyColour;
                }
            }
        };

        /**
         * Order notes into order defined by starting key in settings.
         * @param {array} notes_to_order Notes to be ordered.
         * @return {array{ ordered_notes Ordered notes.
         */
        var orderNotes = function (notes_to_order) {
            var i,
                keyOffset = 0,
                number_of_notes_to_order = notes_to_order.length,
                ordered_notes = [];

            for (i = 0; i < number_of_notes_to_order; i++) {
                if (settings.startNote.charAt(0) === notes_to_order[i]) {
                    keyOffset = i;
                    break;
                }
            }

            for (i = 0; i < number_of_notes_to_order; i++) {
                if (i + keyOffset > number_of_notes_to_order - 1) {
                    ordered_notes[i] = notes_to_order[i + keyOffset - number_of_notes_to_order];
                } else {
                    ordered_notes[i] = notes_to_order[i + keyOffset];
                }
            }

            return ordered_notes;
        };

        /**
         * Add styling to individual white key.
         * @param  {element} el White key DOM element.
         */
        var styleWhiteKey = function (key) {
            key.el.style.backgroundColor = settings.whiteKeyColour;
            key.el.style.border = '1px solid ' + settings.borderColour;
            key.el.style.borderRight = 0;
            key.el.style.height = settings.height + 'px';
            key.el.style.width = key.width + 'px';
            key.el.style.borderRadius = '0 0 5px 5px';

            if (key.noteNumber === getTotalWhiteKeys() - 1) {
                key.el.style.border = '1px solid ' + settings.borderColour;
            }
        };

        /**
         * Add styling to individual black key.
         * @param  {element} el Black key DOM element.
         */
        var styleBlackKey = function (key) {
            var white_key_width = getWhiteKeyWidth(getTotalWhiteKeys()),
                black_key_width = Math.floor(white_key_width / 2);

            key.el.style.backgroundColor = settings.blackKeyColour;
            key.el.style.border = '1px solid ' + settings.borderColour;
            key.el.style.position = 'absolute';
            key.el.style.left = Math.floor(((white_key_width + 1) * (key.noteNumber + 1)) - (black_key_width / 2)) + 'px';
            key.el.style.width = black_key_width + 'px';
            key.el.style.height = (settings.height / 1.5) + 'px';
            key.el.style.borderRadius = '0 0 3px 3px';
        };

        /**
        * Add styling to individual key on keyboard.
        * @param  {object} key Element of key.
        */
        var styleKey = function (key) {
            key.el.style.display = 'inline-block';
            key.el.style['-webkit-user-select'] = 'none';

            if (key.colour === 'white') {
                styleWhiteKey(key);
            } else {
                styleBlackKey(key);
            }
        };

        /**
        * Reset styles on keyboard container and list element.
        * @param {element} keyboard Keyboard container DOM element.
        */
        var styleKeyboard = function (keyboard) {
            var styleElement = function (el) {
                el.style.cursor = 'default';
                el.style.fontSize = '0px';
                el.style.height = settings.height + 'px';
                el.style.padding = 0;
                el.style.position = 'relative';
                el.style.listStyle = 'none';
                el.style.margin = 0;
                el.style.width = settings.width + 'px';
                el.style['-webkit-user-select'] = 'none';
            };

            styleElement(keyboard.container);
            styleElement(keyboard.el);
        };

        /**
         * Fire keyDown for a note unless it is already sounding. Several
         * sources (computer keyboard + mouse/touch) may hold the same note,
         * so the keyDown/keyUp pair is reference counted.
         */
        var noteOn = function (note) {
            activeNotes[note] = (activeNotes[note] || 0) + 1;
            if (activeNotes[note] === 1) {
                instance.keyDown(note, getFrequencyOfNote(note));
            }
        };

        /**
         * Release one source of a note; the user's keyUp fires only once
         * the last source lets go.
         */
        var noteOff = function (note) {
            if (!activeNotes[note]) return;
            activeNotes[note]--;
            if (activeNotes[note] === 0) {
                delete activeNotes[note];
                instance.keyUp(note, getFrequencyOfNote(note));
            }
        };

        /**
         * Call user's mouseDown event.
         */
        var mouseDown = function (element) {
            if (!element || element.tagName.toLowerCase() != 'li') return;
            mouse_is_down = true;
            pointerNote = element.title;
            lightenUp(element);
            noteOn(pointerNote);
        };

        /**
         * Call user's mouseUp event.
         */
        var mouseUp = function (element) {
            if (!element || element.tagName.toLowerCase() != 'li') return;
            mouse_is_down = false;
            darkenDown(element);
            noteOff(element.title);
            pointerNote = null;
        };

        /**
         * Call user's mouseDown if required.
         */
        var mouseOver = function (element) {
            if (!mouse_is_down || !element || element.tagName.toLowerCase() != 'li') return;
            pointerNote = element.title;
            lightenUp(element);
            noteOn(pointerNote);
        };

        /**
         * Call user's mouseUp if required.
         */
        var mouseOut = function (element) {
            if (!mouse_is_down || !element || element.tagName.toLowerCase() != 'li') return;
            // Dragging out of a key: close its note and restore its colour.
            darkenDown(element);
            noteOff(element.title);
            if (pointerNote === element.title) pointerNote = null;
        };

        /**
         * The mouse/touch was released anywhere (including outside the
         * keyboard): make sure the gesture state is fully reset so no key
         * stays highlighted and no note hangs open.
         */
        var releasePointer = function () {
            if (pointerNote !== null) {
                darkenDown(document.getElementById(pointerNote));
                noteOff(pointerNote);
                pointerNote = null;
            }
            mouse_is_down = false;
        };

        /**
         * Create key DOM element.
         * @return {object} Key DOM element.
         */
        var createKey = function (key) {
            key.el = document.createElement('li');
            key.el.id = key.id;
            key.el.title = key.id;
            key.el.setAttribute('data-note-type', key.colour);

            styleKey(key);

            return key;
        };

        var getTotalWhiteKeys = function () {
            return settings.octaves * 7;
        };

        var createKeys = function () {
            var that = this,
                i,
                key,
                bizarre_note_counter,
                keys = [],
                note_counter = 0,
                octave_counter = settings.startOctave,
                total_white_keys = getTotalWhiteKeys();

            for (i = 0; i < total_white_keys; i++) {

                if (i % this.whiteNotes.length === 0) {
                    note_counter = 0;
                }

                bizarre_note_counter = this.whiteNotes[note_counter];

                if ((bizarre_note_counter === 'C') && (i !== 0)) {
                    octave_counter++;
                }

                key = createKey({
                    colour: 'white',
                    octave: octave_counter,
                    width: getWhiteKeyWidth(total_white_keys),
                    id: this.whiteNotes[note_counter] + octave_counter,
                    noteNumber: i
                });

                keys.push(key.el);

                if (i !== total_white_keys - 1) {
                    this.notesWithSharps.forEach(function (note, index) {
                        if (note === that.whiteNotes[note_counter]) {
                            key = createKey({
                                colour: 'black',
                                octave: octave_counter,
                                width: getWhiteKeyWidth(total_white_keys) / 2,
                                id: that.whiteNotes[note_counter] + '#' + octave_counter,
                                noteNumber: i
                            });

                            keys.push(key.el);
                        }
                    });
                }
                note_counter++;
            }

            return keys;
        };

        var addKeysToKeyboard = function (keyboard) {
            keyboard.keys.forEach(function (key) {
                keyboard.el.appendChild(key);
            });
        };

        var setKeyPressOffset = function (sorted_white_notes) {
            settings.keyPressOffset = sorted_white_notes[0] === 'C' ? 0 : 1;
        };

        var createKeyboard = function () {
            var keyboard = {
                container: container,
                el: document.createElement('ul'),
                whiteNotes: orderNotes(['C', 'D', 'E', 'F', 'G', 'A', 'B']),
                notesWithSharps: orderNotes(['C', 'D', 'F', 'G', 'A']),
            };

            keyboard.keys = createKeys.call(keyboard);

            setKeyPressOffset(keyboard.whiteNotes);
            styleKeyboard(keyboard);

            // Add keys to keyboard, and keyboard to container.
            addKeysToKeyboard(keyboard);

            keyboard.container.appendChild(keyboard.el);
            keyboard_el = keyboard.el;

            return keyboard;
        };

        var getKeyPressed = function (keyCode) {
            return key_map[keyCode]
                    .replace('l', parseInt(settings.startOctave, 10) + settings.keyPressOffset)
                    .replace('u', (parseInt(settings.startOctave, 10) + settings.keyPressOffset + 1)
                    .toString());
        };

        /**
         * Handle a keyboard key being pressed.
         * @param {object} key The keyboard event of the currently pressed key.
         */
        var keyboardDown = function (key) {
            var key_pressed;

            if (key.keyCode in keysDown) {
               return;
            }

           keysDown[key.keyCode] = true;

           if (typeof key_map[key.keyCode] !== 'undefined') {
                key_pressed = getKeyPressed(key.keyCode);

                // Call user's noteDown function.
                noteOn(key_pressed);
                lightenUp(document.getElementById(key_pressed));
           }
        };

        /**
         * Handle a keyboard key being released.
         * @param {element} key The DOM element of the key that was released.
         */
        var keyboardUp = function (key) {
            var key_pressed;

            if (!(key.keyCode in keysDown)) return;

            delete keysDown[key.keyCode];

            if (typeof key_map[key.keyCode] !== 'undefined') {
                key_pressed = getKeyPressed(key.keyCode);
                // Call user's noteUp function.
                noteOff(key_pressed);
                darkenDown(document.getElementById(key_pressed));
            }
        };

        /**
         * Add event listeners to keyboard. There is exactly one listener
         * of each kind per container instance.
         * @param {element} keyboard_element
         */
        var addListeners = function (keyboard_element) {
            // Key is pressed down on keyboard.
            on(globalWindow, 'keydown', function (key) {
                keyboardDown(key);
            });

            // Key is released on keyboard.
            on(globalWindow, 'keyup', function (key) {
                keyboardUp(key);
            });

            // Mouse is clicked down on keyboard element.
            on(keyboard_element, 'mousedown', function (event) {
                mouseDown(event.target);
            });

            // Mouse is released from keyboard element.
            on(keyboard_element, 'mouseup', function (event) {
                mouseUp(event.target);
            });

            // Mouse is moved over keyboard element.
            on(keyboard_element, 'mouseover', function (event) {
                mouseOver(event.target);
            });

            // Mouse is moved out of keyboard element.
            on(keyboard_element, 'mouseout', function (event) {
                mouseOut(event.target);
            });

            // A release outside the container must still end the gesture.
            on(globalWindow, 'mouseup', releasePointer);

            // Device supports touch events.
            if ('ontouchstart' in document.documentElement) {
                on(keyboard_element, 'touchstart', function (event) {
                    mouseDown(event.target);
                });

                on(keyboard_element, 'touchend', function (event) {
                    mouseUp(event.target);
                });

                on(keyboard_element, 'touchleave', function (event) {
                    mouseOut(event.target);
                });

                on(keyboard_element, 'touchcancel', function (event) {
                    mouseOut(event.target);
                });

                // Touch released/cancelled anywhere resets the gesture.
                on(globalWindow, 'touchend', releasePointer);
                on(globalWindow, 'touchcancel', releasePointer);
            }
        };

        /**
         * Remove every event listener, restore all key colours and drop all
         * gesture/note state. Safe to call when the keyboard is idle.
         */
        this.destroy = function () {
            var i, entry;

            for (i = 0; i < listeners.length; i++) {
                entry = listeners[i];
                entry.target.removeEventListener(entry.type, entry.handler);
            }
            listeners = [];

            for (i in activeNotes) {
                if (activeNotes.hasOwnProperty(i)) {
                    darkenDown(document.getElementById(i));
                }
            }
            activeNotes = {};
            keysDown = {};
            pointerNote = null;
            mouse_is_down = false;

            if (keyboard_el && keyboard_el.parentNode) {
                keyboard_el.parentNode.removeChild(keyboard_el);
            }
            keyboard_el = null;

            if (container) delete container[QH_INSTANCE];

            this.keyDown = function () {};
            this.keyUp = function () {};
        };

        init();

        // Publish only after a successful build; a failed constructor must
        // not leave a half-initialised instance attached to the container.
        if (container) container[QH_INSTANCE] = this;
    };

    if (typeof exports !== 'undefined') {
      if (typeof module !== 'undefined' && module.exports) {
        exports = module.exports = QwertyHancock;
      }
      exports.QwertyHancock = QwertyHancock;
    } else {
      root.QwertyHancock = QwertyHancock;
    }
})(this);
