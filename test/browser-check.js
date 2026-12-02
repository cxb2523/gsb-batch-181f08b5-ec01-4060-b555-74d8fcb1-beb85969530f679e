/* Real-browser check for CursorFX audio lifecycle, using headless Chrome's DevTools protocol.
 *
 * Instruments the live AudioContext graph (created sources, started/stopped state) and drives
 * the public API through the same scenarios as the Node test:
 *   - rocket thruster plays after unlock
 *   - sound off stops it; switching to a silent cursor stops it
 *   - switching the trail/click leaves the thruster playing (same node)
 *   - destroy releases voices and closes the context; re-init restores sound
 *
 * Requires Chrome/Edge. No npm dependencies (uses Node's built-in fetch + WebSocket).
 * Run: node test/browser-check.js
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function findBrowser() {
  for (const p of CANDIDATES) { try { if (fs.existsSync(p)) return p; } catch (e) {} }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Synchronous wait so cleanup can release the profile locks before exiting.
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch (e) { const end = Date.now() + ms; while (Date.now() < end) {} }
}

const PROBE = `
(() => {
  const started = new WeakSet();
  const stopped = new WeakSet();
  let nextId = 1;
  const ids = new WeakMap();
  const created = [];
  function tag(n) { if (!n) return null; if (!ids.has(n)) { ids.set(n, nextId++); created.push(n); } return ids.get(n); }

  // AudioBufferSourceNode defines its own start/stop which shadow the ones inherited from
  // AudioScheduledSourceNode, so patch every concrete prototype that exists.
  const protos = [window.AudioScheduledSourceNode && AudioScheduledSourceNode.prototype,
    window.AudioBufferSourceNode && AudioBufferSourceNode.prototype,
    window.OscillatorNode && OscillatorNode.prototype,
    window.ConstantSourceNode && ConstantSourceNode.prototype].filter(Boolean);
  protos.forEach((P) => {
    const s = P.start, t = P.stop;
    if (typeof s === 'function') P.start = function () { started.add(this); return s.apply(this, arguments); };
    if (typeof t === 'function') P.stop = function () { stopped.add(this); return t.apply(this, arguments); };
  });
  const B = window.BaseAudioContext && BaseAudioContext.prototype;
  if (B) {
    ['createBufferSource', 'createOscillator'].forEach((m) => {
      const orig = B[m];
      B[m] = function () { const n = orig.apply(this, arguments); tag(n); return n; };
    });
  }

  function active(loopOnly) {
    return created.filter((n) => {
      if (!started.has(n) || stopped.has(n)) return false;
      if (loopOnly && n.loop !== true) return false;
      return true;
    }).map((n) => ids.get(n));
  }
  window.__probe = {
    activeLoopIds() { return active(true); },
    activeOscIds() { return active(false).filter((id) => { const n = created.find((x) => ids.get(x) === id); return n && n.constructor && n.constructor.name === 'OscillatorNode'; }); },
    ctxState() { const c = window.CursorFX && CursorFX.audio.ctx; return c ? c.state : 'none'; },
    voices() { return window.CursorFX ? CursorFX.audio._voices.size : -1; },
    reset() { created.length = 0; },
  };
})();
`;

function makeCdp(ws) {
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method) {
      listeners.forEach((fn) => fn(msg));
    }
  });
  return {
    send(method, params) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params: params || {} }));
      });
    },
    on(fn) { listeners.push(fn); },
  };
}

async function waitFor(fn, timeout, label) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await sleep(100);
  }
  throw new Error('Timeout: ' + label);
}

async function main() {
  const exe = findBrowser();
  if (!exe) { console.log('SKIP: no Chrome/Edge found (set CHROME_PATH)'); return; }
  const bundle = path.join(__dirname, '..', 'dist', 'cursorfx.js');
  if (!fs.existsSync(bundle)) { console.error('Missing dist/cursorfx.js — run npm run build'); process.exit(1); }

  const port = 9411;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cursorfx-audio-'));
  const url = 'file:///' + path.resolve(__dirname, 'browser-harness.html').replace(/\\/g, '/');

  const child = spawn(exe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files',
    '--mute-audio', '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
    'about:blank',
  ], { stdio: 'ignore' });

  const cleanup = () => {
    // Kill only this child's process tree if it is still alive (Chromium forks helpers);
    // never by image name. Browser.close above usually means it has already exited.
    try {
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === 'win32') {
          require('child_process').spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          child.kill('SIGKILL');
        }
      }
    } catch (e) {}
    // Wait for the browser to release its profile locks, then remove the temp profile.
    // Chromium helpers can hold the files briefly after the parent is killed, so retry.
    for (let i = 0; i < 12; i++) {
      sleepSync(400);
      try { fs.rmSync(profile, { recursive: true, force: true }); return; } catch (e) {}
    }
  };

  let ws;
  let cdp;
  const failures = [];
  let passed = 0;
  const check = (cond, msg) => { if (cond) { passed++; console.log('  ✓ ' + msg); } else { failures.push(msg); console.log('  ✗ ' + msg); } };

  try {
    await waitFor(async () => {
      try { const r = await fetch('http://127.0.0.1:' + port + '/json/version'); return r.ok; } catch (e) { return false; }
    }, 15000, 'browser DevTools endpoint');

    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = list.find((t) => t.type === 'page');
    if (!page) throw new Error('no page target');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    cdp = makeCdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
    await cdp.send('Page.navigate', { url });

    const evaluate = async (expression, awaitPromise) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: !!awaitPromise, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
      return r.result.value;
    };

    await waitFor(async () => {
      try { return await evaluate('typeof CursorFX !== "undefined" && !!document.body'); } catch (e) { return false; }
    }, 15000, 'CursorFX load');

    const move = async (x, y) => {
      await evaluate(`window.dispatchEvent(new PointerEvent('pointermove',{clientX:${x},clientY:${y},bubbles:true,pointerType:'mouse'}))`);
    };
    const frames = async (n) => {
      await evaluate(`new Promise((res)=>{let i=0;const t=()=>{if(++i>=${n})res(1);else requestAnimationFrame(t)};requestAnimationFrame(t)})`, true);
    };

    console.log('\nReal browser: rocket thruster lifecycle');
    await evaluate(`CursorFX.init({cursor:'rocket',trail:null,click:null,sound:true}); CursorFX.audio.unlock(); 1`);
    for (let i = 0; i < 4; i++) { await move(200 + i * 30, 200 + i * 20); await frames(2); }
    let loops = await evaluate('__probe.activeLoopIds()');
    check(loops.length === 1, 'one thruster loop playing after unlock (got ' + loops.length + ')');
    check((await evaluate('__probe.ctxState()')) === 'running', 'audio context is running');
    const thrId = loops[0];

    await evaluate(`CursorFX.set({sound:false}); 1`);
    await frames(6);
    check((await evaluate('__probe.activeLoopIds()')).length === 0, 'sound off: thruster loop stopped');
    check((await evaluate('__probe.voices()')) === 0, 'sound off: voice registry empty');

    await evaluate(`CursorFX.set({sound:true}); CursorFX.audio.unlock(); 1`);
    await move(500, 300); await frames(6);
    loops = await evaluate('__probe.activeLoopIds()');
    check(loops.length === 1, 'sound back on: thruster rebuilt');

    const beforeTrail = loops[0];
    await evaluate(`CursorFX.set({trail:'stars'}); 1`);
    await move(540, 340); await frames(6);
    loops = await evaluate('__probe.activeLoopIds()');
    check(loops.indexOf(beforeTrail) >= 0, 'changing the trail keeps the same thruster node playing');

    await evaluate(`CursorFX.set({click:'fireworks'}); 1`);
    await move(580, 380); await frames(6);
    loops = await evaluate('__probe.activeLoopIds()');
    check(loops.indexOf(beforeTrail) >= 0, 'changing the click effect keeps the thruster playing');

    await evaluate(`CursorFX.set({cursor:'orb'}); 1`);
    await frames(6);
    check((await evaluate('__probe.activeLoopIds()')).length === 0, 'switching to a silent cursor stops the thruster');

    console.log('\nReal browser: destroy / re-init');
    await evaluate(`CursorFX.set({cursor:'rocket'}); CursorFX.audio.unlock(); 1`);
    await move(700, 400); await frames(6);
    check((await evaluate('__probe.activeLoopIds()')).length === 1, 'thruster playing before destroy');
    await evaluate('CursorFX.destroy(); 1');
    await frames(2);
    check((await evaluate('__probe.ctxState()')) === 'none', 'destroy clears the context');
    check((await evaluate('__probe.activeLoopIds()')).length === 0, 'destroy stops all loops');
    check((await evaluate('__probe.voices()')) === 0, 'destroy empties the voice registry');

    for (let cycle = 0; cycle < 3; cycle++) {
      await evaluate(`CursorFX.init({cursor:'rocket',trail:null,click:null,sound:true}); CursorFX.audio.unlock(); 1`);
      await move(300 + cycle * 40, 250); await frames(6);
      const n = (await evaluate('__probe.activeLoopIds()')).length;
      check(n === 1, 're-init cycle ' + cycle + ': exactly one thruster playing');
      check((await evaluate('__probe.ctxState()')) === 'running', 're-init cycle ' + cycle + ': context running');
      await evaluate('CursorFX.destroy(); 1'); await frames(2);
    }

    // Static checks: F1 engine too.
    console.log('\nReal browser: f1car engine');
    await evaluate(`CursorFX.init({cursor:'f1car',trail:null,click:null,sound:true}); CursorFX.audio.unlock(); 1`);
    for (let i = 0; i < 4; i++) { await move(400 + i * 25, 300 + i * 10); await frames(2); }
    const oscs = await evaluate('__probe.activeOscIds()');
    check(oscs.length >= 3, 'f1 engine oscillators running (got ' + oscs.length + ')');
    await evaluate('CursorFX.set({sound:false}); 1'); await frames(8);
    check((await evaluate('__probe.activeOscIds()')).length === 0, 'f1 engine stops when sound is off');
    await evaluate('CursorFX.destroy(); 1');
  } finally {
    // Ask the browser to shut down cleanly first, so its helper processes exit and release
    // the profile; then fall back to killing this child's tree if it is still around.
    try { if (cdp) { await cdp.send('Browser.close'); await sleep(700); } } catch (e) {}
    try { if (ws) ws.close(); } catch (e) {}
    cleanup();
  }

  console.log('\n' + (failures.length ? failures.length + ' failing, ' : '') + passed + ' passing');
  if (failures.length) { failures.forEach((f) => console.log('FAIL: ' + f)); return 1; }
  return 0;
}

main().then((code) => {
  // Exit explicitly: the DevTools fetch keep-alive sockets are not tracked handles we clear.
  process.exit(code == null ? 0 : code);
}).catch((e) => {
  console.error(e);
  process.exit(1);
});
