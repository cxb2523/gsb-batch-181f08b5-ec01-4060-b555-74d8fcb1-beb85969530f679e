// Minimal CDP driver: one private headless Chrome on the GPU + a static server for the page copy.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Set CHROME_PATH to override. Defaults cover macOS, Linux and Windows installs of Google Chrome.
const CHROME = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
// Set ANGLE to pick the GPU backend (default: metal on macOS, otherwise Chrome's own choice).
const ANGLE = process.env.ANGLE || (process.platform === 'darwin' ? 'metal' : '');
export const MARK = 'ls-rec-chrome';

export function serve(root) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(root, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => srv.close() })));
}

// Kill a spawned browser (and, on Windows, its whole child tree / on POSIX its process group).
// Only ever called on the process handle this driver launched.
function killProcessTree(proc, force) {
  if (!proc || proc.pid === undefined) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    try {
      execFileSync(taskkill, ['/pid', String(proc.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
      return;
    } catch { /* already gone, or taskkill unavailable: fall through to direct kill */ }
  } else {
    try { process.kill(-proc.pid, force ? 'SIGKILL' : 'SIGTERM'); return; } catch { /* not a group leader */ }
  }
  try { proc.kill(force ? 'SIGKILL' : 'SIGTERM'); } catch {}
}

// Environment for the Chrome child. Some agent/sandbox wrappers redirect USERPROFILE/HOME/
// LOCALAPPDATA into a per-session config home; Chrome 158+ then rejects remote debugging even
// with an explicit --user-data-dir ("requires a non-default data directory"). Anchor the
// profile-location variables to the real profile from the process token (os.userInfo), which is
// a no-op on a normal machine. The recording itself still uses the explicit --user-data-dir.
function chromeEnv() {
  const env = { ...process.env };
  if (process.platform === 'win32') {
    let home = env.USERPROFILE;
    try { home = os.userInfo().homedir || home; } catch {}
    if (home) {
      env.USERPROFILE = home;
      env.HOME = home;
      env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
      env.APPDATA = path.join(home, 'AppData', 'Roaming');
      const m = /^([A-Za-z]:)[\\/]/.exec(home);
      if (m) { env.HOMEDRIVE = m[1]; env.HOMEPATH = home.slice(m[1].length); }
    }
  }
  return env;
}

export async function launch({ width = 1920, height = 1080, dsf = 1, profile, callTimeout = 900000, manageProcessSignals = true, detached = true }) {
  fs.mkdirSync(profile, { recursive: true });
  const args = [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    ...(ANGLE ? [`--use-angle=${ANGLE}`] : []), '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--hide-scrollbars', '--disable-features=Translate,MediaRouter',
    '--autoplay-policy=no-user-gesture-required',
    `--window-size=${width},${height}`, `--force-device-scale-factor=${dsf}`,
    `--${MARK}`, 'about:blank',
  ];
  // detached puts Chrome in its own process group/session: a Ctrl-C aimed at the recorder's group
  // (or a signal sent to the recorder pid) never reaches the browser, so the recorder can still
  // drain the page's audio and shut the browser down itself.
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'], detached, env: chromeEnv() });
  // Last-resort backstop if the node process exits without calling close().
  process.on('exit', () => { try { killProcessTree(proc, true); } catch {} });
  let wsUrl;
  try {
    wsUrl = await new Promise((res, rej) => {
      let buf = '';
      const to = setTimeout(() => rej(new Error('chrome start timeout: ' + buf.slice(-400))), 20000);
      proc.stderr.on('data', (d) => {
        buf += d;
        const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) { clearTimeout(to); res(m[1]); }
      });
      proc.on('exit', (c) => { clearTimeout(to); rej(new Error('chrome exited ' + c + ' ' + buf.slice(-400))); });
    });
  } catch (e) {
    // Startup failed (bad Chrome, blocked debugging, timeout): never leave the browser behind.
    killProcessTree(proc, true);
    throw e;
  }
  const ws = new WebSocket(wsUrl);
  try {
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  } catch (e) {
    try { ws.close(); } catch {}
    killProcessTree(proc, true);
    throw e;
  }
  let id = 0; const pend = new Map(); const listeners = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) {
      const p = pend.get(m.id); pend.delete(m.id); clearTimeout(p.to);
      m.error ? p.rej(new Error(p.method + ': ' + m.error.message)) : p.res(m.result);
    } else if (m.method) for (const l of listeners) l(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++id;
    const to = setTimeout(() => { pend.delete(i); rej(new Error('timeout ' + method)); }, callTimeout);
    pend.set(i, { res, rej, to, method });
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile: false });
  const logs = [];
  listeners.push((m) => {
    if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
    if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 400));
  });
  const ev = async (expr, awaitPromise = true) => {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  // returns the encoded image as a Buffer
  const grab = async ({ format = 'png', quality = 95, fast = true } = {}) => {
    const p = { format, optimizeForSpeed: fast };
    if (format !== 'png') p.quality = quality;
    const { data } = await S('Page.captureScreenshot', p);
    return Buffer.from(data, 'base64');
  };
  const mouse = (type, x, y, extra = {}) => S('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, clickCount: 0, ...extra });
  let closed = false;
  const close = async () => {
    if (closed) return; closed = true;
    try { ws.close(); } catch {}
    killProcessTree(proc, false);
    await new Promise((r) => setTimeout(r, 600));
    killProcessTree(proc, true);
  };
  // Default lifecycle for the standalone diagnostics; run.mjs installs its own cooperative
  // shutdown (it must finish edl.json/audio before the browser goes away), so it opts out.
  if (manageProcessSignals) {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { close().then(() => process.exit(1)); });
    process.on('uncaughtException', (e) => { console.error(e); close().then(() => process.exit(1)); });
  }
  return { S, ev, grab, mouse, close, logs, pid: proc.pid, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
}
