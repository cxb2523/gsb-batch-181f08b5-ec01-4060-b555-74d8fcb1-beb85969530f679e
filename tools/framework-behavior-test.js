/**
 * Node-side behavior checks for lib/game-framework.js.
 *
 * The framework is browser code, so this file stubs the small DOM/Audio
 * surface it touches. Run with:
 *
 *   node tools/framework-behavior-test.js
 *
 * It exits non-zero on the first failed assertion.
 */

const path = require('path');
const assert = require('assert');

// ---- Minimal browser stubs ------------------------------------------------

let now = 0;
const rafQueue = [];
let rafSeq = 0;

global.performance = { now: () => now };
global.requestAnimationFrame = (cb) => {
    const id = ++rafSeq;
    rafQueue.push({ id, cb });
    return id;
};
global.cancelAnimationFrame = (id) => {
    const i = rafQueue.findIndex(t => t.id === id);
    if (i > -1) rafQueue.splice(i, 1);
};

function makeCanvas() {
    const ctx = {
        fillStyle: '',
        globalAlpha: 1,
        fillRectCalls: 0,
        fillRect() { ctx.fillRectCalls++; },
        clearRect() {},
    };
    return {
        width: 400,
        height: 300,
        ctx,
        getContext: () => ctx,
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
}

global.document = {
    getElementById: () => makeCanvas(),
    addEventListener: () => {},
};

// Fake AudioContext that records construction / close / oscillator life.
let audioContextsCreated = 0;
let audioContextsClosed = 0;
const liveOscillators = new Set();

class FakeAudioContext {
    constructor() {
        audioContextsCreated++;
        this.state = 'running';
        this.currentTime = 0;
        this.destination = {};
        this.closed = false;
    }
    createOscillator() {
        const osc = {
            frequency: { value: 0 },
            onended: null,
            stopped: true,
            connect() {},
            disconnect() {},
            start() { this.stopped = false; liveOscillators.add(this); },
            stop() {
                if (this.stopped) throw new Error('oscillator already stopped');
                this.stopped = true;
                liveOscillators.delete(this);
                // Real AudioContext fires onended asynchronously, not inline.
            },
        };
        return osc;
    }
    createGain() {
        return {
            gain: {
                _v: 0,
                setValueAtTime(v) { this._v = v; },
                exponentialRampToValueAtTime() {},
            },
            connect() {},
            disconnect() {},
        };
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() {
        if (this.closed) throw new Error('context already closed');
        this.closed = true;
        this.state = 'closed';
        audioContextsClosed++;
        return Promise.resolve();
    }
}

global.window = { AudioContext: FakeAudioContext };
global.AudioContext = FakeAudioContext;

// ---- Load framework ------------------------------------------------------

const { GameFramework } = require(path.join(__dirname, '..', 'lib', 'game-framework.js'));

let passed = 0;
function ok(message, fn) {
    fn();
    passed++;
    console.log(`  PASS  ${message}`);
}

function section(message) {
    console.log(`\n${message}`);
}

function pumpFrames(count) {
    for (let i = 0; i < count; i++) {
        const task = rafQueue.shift();
        if (!task) throw new Error('no queued frame to run');
        task.cb();
    }
}

// ---- Tests ---------------------------------------------------------------

section('Pause / resume');
{
    const game = new GameFramework('c', 400, 300);
    let updates = 0;
    const e = { x: 0, y: 0, update() { updates++; } };
    game.addEntity(e);
    game.start();
    pumpFrames(3);
    const drawsBeforePause = game.ctx.fillRectCalls;

    game.pause();
    ok('pause cancels the queued frame', () => assert.strictEqual(rafQueue.length, 0));
    // Simulate 10 seconds of wall clock elapsing while paused.
    now += 10000;
    // Invoking the loop while paused must not draw or update.
    game.gameLoop();
    ok('update does not run while paused', () => assert.strictEqual(updates, 3));
    ok('draw does not run while paused',
        () => assert.strictEqual(game.ctx.fillRectCalls, drawsBeforePause));

    game.resume();
    ok('resume redraws exactly once',
        () => assert.strictEqual(game.ctx.fillRectCalls, drawsBeforePause + 1));
    ok('deltaTime is zeroed on resume', () => assert.strictEqual(game.deltaTime, 0));

    pumpFrames(1);
    ok('first post-resume frame advances the simulation', () => assert.strictEqual(updates, 4));
    ok('first post-resume deltaTime excludes the paused 10s',
        () => assert(game.deltaTime < 0.1, `got ${game.deltaTime}`));
    game.stop();
}

section('Spatial grid');
{
    const game = new GameFramework('c', 400, 300);
    const a = { x: 10, y: 10 };
    const b = { x: 300, y: 200 };
    game.addEntity(a);
    game.addEntity(b);

    ok('entity is found at its initial cell',
        () => assert(game.getNearbyEntities(10, 10, 30).includes(a)));

    // Move a, then run an update pass: the grid must follow.
    a.x = 320;
    a.y = 220;
    game.update();
    ok('stale cell no longer returns the moved entity',
        () => assert(!game.getNearbyEntities(10, 10, 30).includes(a)));
    ok('new cell returns the moved entity',
        () => assert(game.getNearbyEntities(320, 220, 30).includes(a)));

    // Re-adding after a manual move re-indexes immediately.
    b.x = 400;
    b.y = 300;
    game.addEntity(b);
    ok('re-adding after a move indexes the new cell',
        () => assert(game.getNearbyEntities(400, 300, 30).includes(b)));
    ok('re-adding after a move drops the old cell',
        () => assert(!game.getNearbyEntities(300, 200, 30).includes(b)));

    // removeEntity clears it from queries and the list immediately.
    game.removeEntity(b);
    ok('removeEntity drops it from the entity list',
        () => assert.strictEqual(game.entities.indexOf(b), -1));
    ok('removeEntity drops it from spatial queries',
        () => assert(!game.getNearbyEntities(400, 300, 30).includes(b)));

    game.addEntity(a);
    game.addEntity(a); // idempotent add
    ok('no duplicate grid entries after repeated adds',
        () => assert.strictEqual(
            game.getNearbyEntities(320, 220, 30).filter(e => e === a).length, 1));

    game.stop();
}

section('Audio');
{
    const game = new GameFramework('c', 400, 300);
    for (let i = 0; i < 50; i++) game.playSound(440, 100);
    ok('a single AudioContext is reused across playSound calls',
        () => assert.strictEqual(audioContextsCreated, 1));
    ok('active voices are tracked while sounding',
        () => assert(game._activeVoices.size > 0));

    game.stop();
    ok('stop closes the shared context',
        () => assert.strictEqual(audioContextsClosed, 1));
    ok('stop releases the context reference',
        () => assert.strictEqual(game._audioContext, null));
    ok('stop releases all oscillators',
        () => assert.strictEqual(liveOscillators.size, 0));

    game.stop();
    game.stop();
    ok('repeated stop does not double-close',
        () => assert.strictEqual(audioContextsClosed, 1));

    game.playSound(440, 100);
    ok('a fresh context is created after stop',
        () => assert.strictEqual(audioContextsCreated, 2));
    game.stop();
}

console.log(`\nAll ${passed} checks passed.`);
