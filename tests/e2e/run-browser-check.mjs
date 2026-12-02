// Browser end-to-end verification for SoundView pause/resume.
//
// Zero third-party dependencies: drives an installed Chrome/Edge over the
// Chrome DevTools Protocol (Node 24 has global WebSocket/fetch) with Chromium's
// fake microphone (`--use-fake-device-for-media-stream` +
// `--use-fake-ui-for-media-stream`). It builds the app, serves dist with
// `vite preview`, and exercises the acceptance paths in a real browser:
//
//   E1. Normal start → live canvas; pause releases tracks/context and freezes
//       the exact canvas pixels (A1).
//   E2. Sliders changed while paused are observed (A4); resume paints exactly
//       one new frame whose pixels are the old frame shifted by the new scroll
//       speed — proving continuation from the preserved scroll position (A2).
//   E3. getUserMedia denial on resume shows an error and stays paused; a later
//       retry with permission succeeds (A6).
//   E4. Rapid pause/resume with a delayed getUserMedia, ending on pause: the
//       late graph is torn down and the final state is paused (A3).
//
// Run:  node tests/e2e/run-browser-check.mjs
// Env:  SOUNDVIEW_BROWSER=<path-to-chrome-or-edge>
//       SOUNDVIEW_URL=<already-running-server>  (skips build+preview spawn)
//       SOUNDVIEW_PORT=4173

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
// SOUNDVIEW_PORT pins the preview port; unset → a free port is chosen.
const PINNED_PORT = process.env.SOUNDVIEW_PORT ? Number(process.env.SOUNDVIEW_PORT) : 0;
const EXTERNAL_URL = process.env.SOUNDVIEW_URL || '';

const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { results.push({ name, ok: true }); console.log(`  PASS  ${name}`); })
    .catch((err) => {
      results.push({ name, ok: false, error: err && err.stack ? err.stack : String(err) });
      console.log(`  FAIL  ${name}\n        ${err && err.message ? err.message : err}`);
    });
}
function log(msg) { console.log(`[e2e] ${msg}`); }

function findBrowser() {
  if (process.env.SOUNDVIEW_BROWSER && fs.existsSync(process.env.SOUNDVIEW_BROWSER)) {
    return process.env.SOUNDVIEW_BROWSER;
  }
  const candidates = [];
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  if (process.platform === 'win32') {
    candidates.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch { /* ignore */ }
  }
  for (const name of ['chrome', 'google-chrome', 'chromium', 'msedge']) {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim().split(/\r?\n/)[0];
  }
  throw new Error('No Chrome/Edge/Chromium found. Set SOUNDVIEW_BROWSER to the browser executable path.');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      // Only terminate the process tree of the exact PID we spawned.
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    child.kill();
  } catch { /* already gone */ }
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return res;
    } catch (err) { lastErr = err; }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server not reachable at ${url}: ${lastErr?.message || 'timeout'}`);
}

// ── Minimal CDP client ──
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.eventListeners = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (e) => reject(new Error('CDP websocket error: ' + (e.message || 'unknown'))));
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          p.reject(new Error(`CDP ${p.method}: ${msg.error.message || JSON.stringify(msg.error)}${msg.error.data ? ' | data=' + JSON.stringify(msg.error.data) : ''}`));
        } else p.resolve(msg.result);
      } else {
        for (const h of this.eventListeners) { try { h(msg); } catch { /* listener */ } }
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  onEvent(fn) { this.eventListeners.push(fn); }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

async function cdpEval(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (res.exceptionDetails) {
    const ed = res.exceptionDetails;
    throw new Error('page exception: ' + (ed.exception?.description || ed.text || JSON.stringify(ed)));
  }
  return res.result?.value;
}

// Node-side polling with short evaluations. More robust than one long
// in-page await under heavy machine contention and gives clear timeouts.
async function waitForPage(cdp, expression, { timeout = 45000, interval = 200, label = '' } = {}) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeout) {
    try {
      const v = await cdpEval(cdp, expression);
      if (v) return v;
    } catch (err) { lastErr = err; }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`page condition timeout after ${timeout}ms${label ? ' (' + label + ')' : ''}${lastErr ? ': ' + lastErr.message : ''}`);
}

const RAF_TICK_EXPR = `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`;

// Serialize a self-contained page-side function and call it with JSON args.
async function cdpCall(cdp, fn, ...args) {
  const expression = `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;
  return cdpEval(cdp, expression);
}

const PAGE_INIT = `(() => {
  const md = navigator.mediaDevices;
  if (md && typeof md.getUserMedia === 'function') {
    const orig = md.getUserMedia.bind(md);
    window.__gum = { calls: 0, failNext: false, delayMs: 0 };
    md.getUserMedia = async function (constraints) {
      window.__gum.calls++;
      if (window.__gum.failNext) {
        window.__gum.failNext = false;
        throw new DOMException('Permission denied (CDP mock)', 'NotAllowedError');
      }
      if (window.__gum.delayMs > 0) {
        await new Promise((r) => setTimeout(r, window.__gum.delayMs));
      }
      return orig(constraints);
    };
  }
  window.__svWait = async function (predicateSource, timeoutMs) {
    const pred = new Function('return (' + predicateSource + ')')();
    const start = Date.now();
    while (true) {
      let v = false;
      try { v = pred(); } catch (e) { v = false; }
      if (v) return v;
      if (Date.now() - start > (timeoutMs || 15000)) {
        throw new Error('page wait timeout: ' + predicateSource);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  };
})();`;

function canvasSignature() {
  const c = document.getElementById('spectrogram');
  if (!c) return null;
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let nonBlack = 0;
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < d.length; i += 16) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (r + g + b > 24) nonBlack++;
    hash = Math.imul(hash ^ r, 16777619) >>> 0;
    hash = Math.imul(hash ^ g, 16777619) >>> 0;
    hash = Math.imul(hash ^ b, 16777619) >>> 0;
  }
  return { nonBlack, hash, w: c.width, h: c.height };
}

// Store the current frozen canvas pixels on the page and report geometry.
function storeFrozenFrame() {
  const c = document.getElementById('spectrogram');
  const ctx = c.getContext('2d');
  window.__svFrozen = ctx.getImageData(0, 0, c.width, c.height).data;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const arrowW = Math.round(90 * dpr);
  return {
    w: c.width, h: c.height,
    scrollW: c.width - arrowW,
    speed: window.__soundview.getDiagnostics().settings.scrollSpeed,
  };
}

// After exactly one resumed frame (observer froze the gate), compare the
// current canvas against the frozen frame shifted left by `speed`.
function compareShiftedFrame() {
  const c = document.getElementById('spectrogram');
  const ctx = c.getContext('2d');
  const F = window.__svFrozen;
  const C = ctx.getImageData(0, 0, c.width, c.height).data;
  const speed = window.__soundview.getDiagnostics().settings.scrollSpeed;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const scrollW = c.width - Math.round(90 * dpr);
  let total = 0;
  let match = 0;
  let maxDiff = 0;
  for (let y = 0; y < c.height; y += 2) {
    for (let px = 0; px < scrollW - speed; px += 2) {
      const di = (y * c.width + px) * 4;
      const si = (y * c.width + (px + speed)) * 4;
      let ok = true;
      for (let ch = 0; ch < 3; ch++) {
        const diff = Math.abs(C[di + ch] - F[si + ch]);
        if (diff > maxDiff) maxDiff = diff;
        if (diff > 4) ok = false;
      }
      total++;
      if (ok) match++;
    }
  }
  return { matchRatio: match / total, maxDiff, speed, scrollW, cw: c.width, ch: c.height };
}

async function main() {
  let preview = null;
  let browser = null;
  let userDataDir = null;
  let cdp = null;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    let baseUrl = EXTERNAL_URL;

    // 1. Build the latest app (the script is the self-contained verification)
    //    unless an external server URL was supplied.
    if (!baseUrl) {
      log('building app (vite build)…');
      const build = spawnSync(process.execPath, [path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
        cwd: REPO_ROOT, encoding: 'utf8',
      });
      if (build.status !== 0) {
        console.log(build.stdout || '');
        console.log(build.stderr || '');
        throw new Error('vite build failed');
      }

      const previewPort = PINNED_PORT || await freePort();
      baseUrl = `http://127.0.0.1:${previewPort}/soundview/`;
      log(`starting vite preview at ${baseUrl}…`);
      const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
      preview = spawn(process.execPath, [viteBin, 'preview', '--port', String(previewPort), '--strictPort', '--host', '127.0.0.1'], {
        cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let serverLogs = '';
      preview.stdout.on('data', (d) => { serverLogs += d; });
      preview.stderr.on('data', (d) => { serverLogs += d; });
      preview.on('exit', (code) => { if (code !== 0) log('preview exited: ' + code + '\n' + serverLogs); });
      await waitForHttp(baseUrl, 20000);
    }
    log('target URL: ' + baseUrl);

    // 2. Launch browser with fake mic.
    const browserPath = findBrowser();
    log('using browser: ' + browserPath);
    const cdpPort = await freePort();
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soundview-cdp-'));
    const browserArgs = [
      '--headless=new',
      '--disable-extensions',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${cdpPort}`,
      '--remote-allow-origins=*',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1280,720',
      '--force-device-scale-factor=1',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ];
    browser = spawn(browserPath, browserArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let browserLogs = '';
    browser.stderr.on('data', (d) => { browserLogs += d; });
    browser.stdout.on('data', (d) => { browserLogs += d; });

    // 3. Connect CDP to the page target.
    let version;
    for (let i = 0; i < 60; i++) {
      try { version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json(); break; }
      catch { await new Promise((r) => setTimeout(r, 250)); }
    }
    if (!version) throw new Error('Chrome DevTools endpoint never came up.\n' + browserLogs.slice(-2000));

    let targets;
    for (let i = 0; i < 40; i++) {
      targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { cdp = new CDP(page.webSocketDebuggerUrl); await cdp.ready; break; }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!cdp) throw new Error('no page target with WebSocket URL');

    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
    cdp.onEvent((msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        const ed = msg.params.exceptionDetails;
        pageErrors.push(ed.exception?.description || ed.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry?.level === 'error') {
        consoleErrors.push(msg.params.entry.text || 'log error');
      }
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_INIT });
    log('navigating to ' + baseUrl);
    await cdp.send('Page.navigate', { url: baseUrl });
    // Generous timeout: on shared/loaded CI machines a fresh headless profile
    // plus module evaluation can take a while under contention.
    await waitForPage(cdp, '!!window.__soundview && !!document.getElementById("start-btn")', {
      timeout: 90000, interval: 300, label: 'app hook ready',
    });

    // ── E1a: initial start reaches running with a live, animating canvas ──
    await check('E1a start → running, mic live, canvas animates', async () => {
      await cdpEval(cdp, "document.getElementById('start-btn').click()");
      await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'running'", { timeout: 45000, label: 'start running' });
      const diag = await cdpEval(cdp, 'window.__soundview.getDiagnostics()');
      if (diag.transport.state !== 'running') throw new Error('state=' + diag.transport.state);
      if (diag.audio.contextState !== 'running') throw new Error('context=' + diag.audio.contextState);
      if (diag.audio.trackStates.length !== 1 || diag.audio.trackStates[0].readyState !== 'live') {
        throw new Error('tracks=' + JSON.stringify(diag.audio.trackStates));
      }
      await cdpEval(cdp, 'new Promise(r=>setTimeout(r,1500))');
      const s1 = await cdpCall(cdp, canvasSignature);
      await cdpEval(cdp, 'new Promise(r=>setTimeout(r,500))');
      const s2 = await cdpCall(cdp, canvasSignature);
      if (s1.hash === s2.hash) throw new Error('canvas did not animate while running');
      if (s1.nonBlack < 500) throw new Error('canvas appears blank (nonBlack=' + s1.nonBlack + ')');
      log(`running canvas signatures: ${s1.hash}/${s2.hash} nonBlack=${s1.nonBlack}`);
    });

    // ── E1b: pause releases everything and freezes pixels ──
    let frozenSig;
    await check('E1b pause stops tracks+context and freezes the canvas', async () => {
      await cdpEval(cdp, "document.getElementById('pause-btn').click()");
      await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'paused' && !window.__soundview.getDiagnostics().transport.busy", { timeout: 20000, label: 'pause settled' });
      const diag = await cdpEval(cdp, 'window.__soundview.getDiagnostics()');
      if (diag.audio.contextState !== null) throw new Error('context still ' + diag.audio.contextState);
      if (diag.audio.trackStates.length !== 0) throw new Error('tracks still present');
      if (diag.audio.tracksStopped < 1) throw new Error('tracksStopped=' + diag.audio.tracksStopped);
      if (diag.audio.contextsClosed < 1) throw new Error('contextsClosed=' + diag.audio.contextsClosed);
      const label = await cdpEval(cdp, "document.getElementById('pause-label').textContent");
      if (label !== 'Resume') throw new Error('button label=' + label);
      const badgeHidden = await cdpEval(cdp, "document.getElementById('pause-badge').hidden");
      if (badgeHidden) throw new Error('paused badge hidden');
      const ds = await cdpEval(cdp, "document.getElementById('soundview').dataset.transportState");
      if (ds !== 'paused') throw new Error('data-transport-state=' + ds);

      frozenSig = await cdpCall(cdp, canvasSignature);
      await cdpEval(cdp, 'new Promise(r=>setTimeout(r,800))');
      const frozenSig2 = await cdpCall(cdp, canvasSignature);
      if (frozenSig.hash !== frozenSig2.hash || frozenSig.nonBlack !== frozenSig2.nonBlack) {
        throw new Error(`canvas changed while paused: ${frozenSig.hash}/${frozenSig2.hash}`);
      }
      if (frozenSig.nonBlack < 500) throw new Error('frozen canvas is blank');
      log(`frozen signature stable: hash=${frozenSig.hash} nonBlack=${frozenSig.nonBlack}`);
    });

    // ── E4-setup: sliders adjust during pause (A4 input) ──
    await check('E4 sliders adjustable while paused and reflected in diagnostics', async () => {
      const settings = await cdpEval(cdp, `(() => {
        const s = document.getElementById('sensitivity');
        s.value = '5'; s.dispatchEvent(new Event('input', { bubbles: true }));
        const v = document.getElementById('scroll-speed');
        v.value = '14'; v.dispatchEvent(new Event('input', { bubbles: true }));
        return window.__soundview.getDiagnostics().settings;
      })()`);
      if (settings.sensitivity !== 5) throw new Error('sensitivity=' + settings.sensitivity);
      if (settings.scrollSpeed !== 14) throw new Error('scrollSpeed=' + settings.scrollSpeed);
      const sensLabel = await cdpEval(cdp, "document.getElementById('sensitivity-val').textContent");
      const speedLabel = await cdpEval(cdp, "document.getElementById('scroll-speed-val').textContent");
      if (sensLabel !== '5' || speedLabel !== '14') throw new Error(`labels ${sensLabel}/${speedLabel}`);
      const state = await cdpEval(cdp, "window.__soundview.getDiagnostics().transport.state");
      if (state !== 'paused') throw new Error('slider input changed state to ' + state);
    });

    // ── E2: resume continues from the frozen pixels with the new speed ──
    await check('E2 resume shifts the preserved frame by the new scroll speed (no clear/restart)', async () => {
      const geo = await cdpCall(cdp, storeFrozenFrame);
      log('frozen geometry: ' + JSON.stringify(geo));
      // One-shot frame observer: on the first rendered frame after resume,
      // flag it and freeze the scene gate inside the frame task so exactly
      // one new frame is sampled.
      await cdpEval(cdp, `window.__probeFrameFired = false;
        window.__soundview.onFrame(() => {
          if (window.__probeFrameFired) return;
          window.__probeFrameFired = true;
          window.__soundview.onFrame(null);
          window.__soundview.setScenePaused(true);
        }); true`);
      await cdpEval(cdp, "document.getElementById('pause-btn').click()"); // Resume
      await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'running'", { timeout: 45000, label: 'resume running' });
      await waitForPage(cdp, 'window.__probeFrameFired === true', { timeout: 20000, label: 'first resumed frame' });
      await cdpEval(cdp, RAF_TICK_EXPR);
      const probe = await cdpCall(cdp, compareShiftedFrame);
      log('continuity probe: ' + JSON.stringify(probe));
      if (probe.matchRatio < 0.98) {
        throw new Error(`shift match ratio ${probe.matchRatio.toFixed(4)} (maxDiff=${probe.maxDiff}) — canvas was cleared or redrawn from scratch`);
      }
      if (probe.speed !== 14) throw new Error('probe speed=' + probe.speed);
    });

    // The probe gated the scene after one frame while the transport stayed
    // running. Pause via the real button to reach the A6 starting state.
    await cdpEval(cdp, "document.getElementById('pause-btn').click()");
    await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'paused' && !window.__soundview.getDiagnostics().transport.busy", { timeout: 20000, label: 'pause after probe' });

    // ── E3: denial on resume → error + stays paused → retry allowed (A6) ──
    await check('E3 getUserMedia denied on resume shows error and a later retry succeeds', async () => {
      const gumBefore = await cdpEval(cdp, 'window.__gum.calls');
      await cdpEval(cdp, 'window.__gum.failNext = true');
      await cdpEval(cdp, "document.getElementById('pause-btn').click()"); // Resume
      await waitForPage(cdp, "!document.getElementById('transport-error').hidden && document.getElementById('transport-error').textContent.indexOf('permission') !== -1", { timeout: 20000, label: 'permission error banner' });
      const diag = await cdpEval(cdp, 'window.__soundview.getDiagnostics()');
      if (diag.transport.state !== 'paused') throw new Error('state after denial=' + diag.transport.state);
      const errName = await cdpEval(cdp, 'window.__soundview.getDiagnostics().transport.error && window.__soundview.getDiagnostics().transport.error.name');
      if (errName !== 'NotAllowedError') throw new Error('error name=' + errName);
      if (diag.audio.contextState !== null) throw new Error('denied attempt left context ' + diag.audio.contextState);
      const gumAfterDeny = await cdpEval(cdp, 'window.__gum.calls');
      if (gumAfterDeny !== gumBefore + 1) throw new Error(`gum calls ${gumBefore}→${gumAfterDeny}`);
      const label = await cdpEval(cdp, "document.getElementById('pause-label').textContent");
      if (label !== 'Resume') throw new Error('label after denial=' + label);

      // Retry with permission allowed (failNext auto-consumed).
      await cdpEval(cdp, "document.getElementById('pause-btn').click()"); // Resume retry
      await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'running'", { timeout: 45000, label: 'retry running' });
      const diag2 = await cdpEval(cdp, 'window.__soundview.getDiagnostics()');
      if (diag2.audio.contextState !== 'running') throw new Error('retry context=' + diag2.audio.contextState);
      if (diag2.audio.trackStates.length !== 1 || diag2.audio.trackStates[0].readyState !== 'live') {
        throw new Error('retry tracks=' + JSON.stringify(diag2.audio.trackStates));
      }
      const errHidden = await cdpEval(cdp, "document.getElementById('transport-error').hidden");
      if (!errHidden) throw new Error('error banner still visible after successful retry');

      const f0 = (await cdpEval(cdp, 'window.__soundview.getDiagnostics().scene.framesRendered'));
      await cdpEval(cdp, 'new Promise(r=>setTimeout(r,400))');
      const f1 = (await cdpEval(cdp, 'window.__soundview.getDiagnostics().scene.framesRendered'));
      if (f1 <= f0) throw new Error('render frames not advancing after retry');
      log(`retry live; frames ${f0}→${f1}`);
    });

    // ── E4: delayed gUM burst ending on pause (A3 in a real browser) ──
    await check('E4 rapid pause/resume with late gUM: final pause wins, stale graph released', async () => {
      await cdpEval(cdp, "document.getElementById('pause-btn').click()"); // pause current running
      await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'paused' && !window.__soundview.getDiagnostics().transport.busy", { timeout: 20000, label: 'E4 initial pause' });
      const r0 = await cdpEval(cdp, 'window.__soundview.getDiagnostics().audio');

      await cdpEval(cdp, 'window.__gum.delayMs = 1500');
      await cdpEval(cdp, "document.getElementById('pause-btn').click()"); // Resume (gUM delayed)
      await cdpEval(cdp, 'new Promise(r=>setTimeout(r,400))');
      const mid = await cdpEval(cdp, 'window.__soundview.getDiagnostics().transport');
      if (mid.state !== 'paused') throw new Error('expected committed paused while resume pending, got ' + mid.state);

      // Last click before the delayed result lands: Pause.
      await cdpEval(cdp, "document.getElementById('pause-btn').click()");
      await cdpEval(cdp, 'window.__gum.delayMs = 0');

      await waitForPage(cdp, "window.__soundview.getDiagnostics().transport.state === 'paused' && !window.__soundview.getDiagnostics().transport.busy", { timeout: 30000, label: 'E4 race settle' });
      const diag = await cdpEval(cdp, 'window.__soundview.getDiagnostics()');
      if (diag.transport.state !== 'paused') throw new Error('final state=' + diag.transport.state);
      if (diag.audio.contextState !== null) throw new Error('stale context alive: ' + diag.audio.contextState);
      if (diag.audio.trackStates.length !== 0) throw new Error('stale tracks alive: ' + JSON.stringify(diag.audio.trackStates));
      if (diag.audio.contextsClosed < r0.contextsClosed + 1) {
        throw new Error(`contextsClosed ${r0.contextsClosed}→${diag.audio.contextsClosed}`);
      }
      if (diag.audio.tracksStopped < r0.tracksStopped + 1) {
        throw new Error(`tracksStopped ${r0.tracksStopped}→${diag.audio.tracksStopped}`);
      }
      if (diag.audio.getUserMediaCalls !== r0.getUserMediaCalls + 1) {
        throw new Error(`gUM calls ${r0.getUserMediaCalls}→${diag.audio.getUserMediaCalls}`);
      }
      const sigA = await cdpCall(cdp, canvasSignature);
      await cdpEval(cdp, 'new Promise(r=>setTimeout(r,500))');
      const sigB = await cdpCall(cdp, canvasSignature);
      if (sigA.hash !== sigB.hash) throw new Error('canvas not frozen after race settle');
      log(`race settled paused; contextsClosed=${diag.audio.contextsClosed} tracksStopped=${diag.audio.tracksStopped}`);
    });

    // ── Page error audit ──
    await cdpEval(cdp, 'new Promise(r=>setTimeout(r,300))');
    if (pageErrors.length) {
      results.push({ name: 'E0 no uncaught page exceptions', ok: false, error: pageErrors.join('\n') });
      console.log('  FAIL  E0 no uncaught page exceptions\n        ' + pageErrors.slice(0, 5).join('\n        '));
    } else {
      results.push({ name: 'E0 no uncaught page exceptions', ok: true });
      console.log('  PASS  E0 no uncaught page exceptions');
    }
    // console.error lines are non-fatal (some browser noise); report them.
    if (consoleErrors.length) {
      log('console.error output (informational): ' + consoleErrors.slice(0, 8).join(' | '));
    }
  } catch (err) {
    if (cdp) {
      try {
        const info = await cdpEval(cdp, `({
          href: location.href, ready: document.readyState,
          hasHook: !!window.__soundview, hasSvWait: !!window.__svWait,
          scripts: [...document.scripts].map(s => s.src),
          gumCalls: window.__gum ? window.__gum.calls : null,
        })`);
        console.log('[e2e] page diagnostics at failure:', JSON.stringify(info, null, 2));
      } catch (e) { console.log('[e2e] could not read page diagnostics:', e.message); }
    }
    console.log('[e2e] collected page exceptions:', pageErrors.length ? '\n' + pageErrors.slice(0, 10).join('\n') : '(none)');
    console.log('[e2e] collected console.error:', consoleErrors.length ? '\n' + consoleErrors.slice(0, 10).join('\n') : '(none)');
    results.push({ name: 'browser harness', ok: false, error: err.stack || String(err) });
    console.log('  FAIL  browser harness\n        ' + (err.stack || err));
  } finally {
    if (cdp) cdp.close();
    if (browser) killTree(browser);
    if (preview) killTree(preview);
    if (userDataDir) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* temp cleanup */ }
    }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\n[e2e] ${passed}/${results.length} checks passed`);
  if (failed > 0) {
    console.log('[e2e] FAILED checks:');
    for (const r of results.filter((r) => !r.ok)) console.log('  - ' + r.name + ': ' + String(r.error || '').split('\n')[0]);
    process.exit(1);
  }
  console.log('[e2e] all browser verification checks passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
