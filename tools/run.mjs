// run.mjs: play the scripted Lantern Shallows film under the virtual clock.
//   node run.mjs --mode try --out ../out/try1 [--page DIR] [--lib FILE] [--scenario FILE]
//                [--from scan] [--to journal] [--dsf 0.75] [--every 2] [--max 0]
//   node run.mjs --mode rec --out ../out/rec1 [--dsf 1.4] [--fps 60] [--preset slow]
// try: stills (JPEG) of captured frames every N seconds + named stills, no video.
// rec: every captured frame -> JPEG q100 -> ffmpeg (lanczos 1920x1080, x264). The virtual-time spans of the captured frames go to edl.json,
//      and the whole page audio goes to audio.wav; assemble.py cuts the audio to the same spans.
//
// Graceful termination: normal completion, --max, the free-memory guard, a page/runtime error and
// SIGINT/SIGTERM/SIGHUP (SIGBREAK on Windows) all funnel through finalize(), which closes the open
// capture segment into edl.json FIRST, then ends the ffmpeg input and waits for its exit, then runs
// the exact same PCM export as the happy path (audio.wav + audio.json), and only then tears down
// Chrome / the server / the temp profile. Exit codes: 0 = film finished or --max cap reached;
// 1 = run/finalize error; 129/130/143/149 = SIGHUP/SIGINT/SIGTERM/SIGBREAK interruption.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { launch, serve } from './cdp.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const MODE = arg('mode', 'try');
const out = path.resolve(arg('out', path.join(here, '..', 'out', MODE)));
fs.mkdirSync(out, { recursive: true });
const PAGE_DIR = path.resolve(arg('page', path.join(here, '..', 'page')));
const LIB_JS = arg('lib', path.join(here, 'lib.js'));
const SCENARIO_JS = arg('scenario', path.join(here, 'scenario.js'));
const DSF = +arg('dsf', MODE === 'rec' ? 1.4 : 0.75), FPS = 60, DT = 1000 / FPS;
const FROM = arg('from', 'title'), TO = arg('to', 'end'), EVERY = +arg('every', 2), MAX = +arg('max', 0);
const AUDIO_LEN = +arg('audiolen', 600);
const CRF = arg('crf', '15');
const PRESET = arg('preset', 'slow');
const MEM_MIN = +arg('memmin', process.env.LS_MEM_MIN_PCT ?? 8);
const FF = process.env.FFMPEG || 'ffmpeg';
const EDL_PATH = path.join(out, 'edl.json');
const AUDIO_WAV = path.join(out, 'audio.wav');
const AUDIO_JSON = path.join(out, 'audio.json');
const PROFILE_DIR = path.join(out, 'chrome-profile');
const log = (...a) => { const s = a.join(' '); console.log(s); try { fs.appendFileSync(path.join(out, 'run.log'), s + '\n'); } catch {} };

// Free memory percentage of the machine running the recorder. The original macOS sysctl probe is
// kept; Windows/Linux get native probes so the memory guard is usable (and testable) everywhere.
const freeMemPct = () => {
  try {
    if (process.platform === 'win32') return (os.freemem() / os.totalmem()) * 100;
    if (process.platform === 'linux') {
      const mi = fs.readFileSync('/proc/meminfo', 'utf8');
      const total = +(/^MemTotal:\s+(\d+)/m.exec(mi)?.[1] ?? 1);
      const avail = +(/^MemAvailable:\s+(\d+)/m.exec(mi)?.[1] ?? /^MemFree:\s+(\d+)/m.exec(mi)?.[1] ?? 0);
      return (avail / total) * 100;
    }
    return +execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level']).toString().trim();
  } catch { return 100; }
};

// ---- termination coordination -----------------------------------------------------------
// A stop reason is set by a signal handler (or by explicit stops). The capture loop observes it
// only at frame boundaries AFTER the current frame's screenshot/pipe write is fully accounted, so
// edl frame counts can never disagree with the frames ffmpeg received.
const SIGNAL_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143, SIGBREAK: 149 };
let stopReason = null;
const stopError = (reason) => { const e = new Error('stop: ' + reason.label); e.stopReason = reason; return e; };
function requestStop(reason) {
  if (stopReason) { log('stop already requested (' + stopReason.label + '); continuing graceful finalize'); return; }
  stopReason = reason;
  log('STOP REQUESTED:', reason.label);
}
function installSignalHandlers() {
  const onSignal = (sig) => requestStop({ kind: sig.toLowerCase(), code: SIGNAL_CODES[sig] ?? 130, label: 'received ' + sig, interrupted: true });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, onSignal);
  // Windows consoles deliver Ctrl-Break as SIGBREAK (and some harnesses use it instead of Ctrl-C).
  if (process.platform === 'win32') process.on('SIGBREAK', onSignal);
  process.on('uncaughtException', (e) => requestStop({ kind: 'uncaught', code: 1, label: 'uncaughtException: ' + (e?.message || e), error: e, interrupted: true }));
  process.on('unhandledRejection', (e) => requestStop({ kind: 'rejection', code: 1, label: 'unhandledRejection: ' + (e?.message || e), error: e, interrupted: true }));
}
installSignalHandlers();

// ---- mutable run state -------------------------------------------------------------------
let srv = null, b = null;
let ff = null, ffExit = null, ffGone = null;
const edl = [];
let seg = null;
let capCount = 0, stepCount = 0, shotN = 0, lastStill = -1e9, lastCh = '', lastSt = '';
let now0 = null, nowEnd = null;
const events = [];
const real0 = Date.now();
const stillsDir = path.join(out, 'stills');
if (MODE === 'try') fs.mkdirSync(stillsDir, { recursive: true });
const pad = (n, w = 5) => String(n).padStart(w, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function spawnFfmpeg() {
  const vf = `scale=1920:1080:flags=lanczos+accurate_rnd+full_chroma_int:in_range=pc:in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv`;
  ff = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', vf, '-c:v', 'libx264', '-preset', PRESET, '-crf', CRF, '-maxrate', '30M', '-bufsize', '60M', '-profile:v', 'high', '-level', '4.2',
    '-x264-params', 'aq-mode=3:deblock=-1,-1', '-g', String(FPS * 2), '-bf', '2', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-threads', '8', path.join(out, 'video.mkv')],
    // Own process group/session + no console window: a Ctrl-C / signal aimed at run.mjs must not
    // tear ffmpeg down while frames are still being counted, and our EOF drives its clean exit.
    { stdio: ['pipe', 'inherit', 'inherit'], detached: true, windowsHide: true });
  ffGone = new Promise((r) => ff.on('exit', (c) => { ffExit = c; r(); }));
  ff.stdin.on('error', (e) => log('ffmpeg stdin error:', e.message));
  // Backstop if the node process is torn down without running finalize.
  process.on('exit', () => { try { ff && ff.kill('SIGKILL'); } catch {} });
}

// Write one captured JPEG to the ffmpeg pipe, applying backpressure. Resolves only once the frame
// is buffered/handed off, so the caller can safely increment the EDL segment frame count.
function writeVideoFrame(buf) {
  if (ffExit !== null) return Promise.reject(new Error('ffmpeg already exited with code ' + ffExit));
  if (ff.stdin.destroyed) return Promise.reject(new Error('ffmpeg stdin stream is destroyed'));
  if (ff.stdin.write(buf)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => { ff.stdin.removeListener('drain', onDrain); ff.removeListener('exit', onExit); };
    const onDrain = () => { cleanup(); resolve(); };
    const onExit = (code) => { cleanup(); reject(new Error('ffmpeg exited while waiting for pipe drain (code ' + code + ')')); };
    ff.stdin.once('drain', onDrain);
    ff.once('exit', onExit);
  });
}

// Close the ffmpeg input (EOF makes image2pipe/x264 flush and finalize video.mkv) and reap it.
async function closeFfmpeg() {
  if (!ff) return;
  if (ffExit !== null) { log('ffmpeg already exited with code', ffExit); return; }
  try { ff.stdin.end(); } catch (e) { log('ffmpeg stdin end failed:', e.message); }
  const exited = await Promise.race([ffGone.then(() => true), sleep(20000).then(() => false)]);
  if (!exited) {
    log('ffmpeg did not exit 20s after input EOF; force-killing');
    try { ff.kill('SIGKILL'); } catch {}
    await Promise.race([ffGone, sleep(5000)]);
  }
  log('ffmpeg exit', ffExit, '| video.mkv frames expected by edl:', edl.reduce((n, s) => n + s.frames, 0));
}

// Same PCM export as the original happy path: pull the offline-rendered stereo PCM for the span
// [audio t0, last clock + 1s), chunk it through the CDP bridge and wrap it in a 44-byte WAV header.
async function exportAudio(clockEnd) {
  const ai = await b.ev('__audioInfo()');
  log('audio info', JSON.stringify(ai));
  const endSec = (clockEnd == null ? 0 : clockEnd / 1000) + 1;
  const bytes = await b.ev(`__finishAudio(${ai ? ai.t0 : 0}, ${endSec})`);
  log('audio bytes', bytes, 'peak', await b.ev('__pcmPeak'));
  const CH = 3 * 1024 * 1024; const parts = [];
  for (let i = 0; i < bytes; i += CH) parts.push(Buffer.from(await b.ev(`__pcmChunk(${i}, ${CH})`), 'base64'));
  const pcm = Buffer.concat(parts); const hd = Buffer.alloc(44);
  hd.write('RIFF', 0); hd.writeUInt32LE(36 + pcm.length, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(2, 22);
  hd.writeUInt32LE(48000, 24); hd.writeUInt32LE(48000 * 4, 28); hd.writeUInt16LE(4, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(AUDIO_WAV, Buffer.concat([hd, pcm]));
  fs.writeFileSync(AUDIO_JSON, JSON.stringify({ t0: ai ? ai.t0 : 0 }));
  log('wav', (pcm.length / 48000 / 4).toFixed(2), 's from t0', ai && ai.t0);
}

// Last-resort audio when the page/browser is gone before the offline PCM can be pulled. A valid
// silent stereo WAV lets assemble.py's existing zero-fill path produce a complete film instead
// of failing on missing audio; the frame-count check still guards video/edl agreement.
function writeSilentAudioFallback(clockEnd) {
  const spanSec = clockEnd != null ? clockEnd / 1000 + 1 : Math.max(1, edl.reduce((n, s) => n + s.frames, 0) / FPS + 1);
  const n = Math.round(spanSec * 48000) * 2;
  const pcm = Buffer.alloc(n * 2); const hd = Buffer.alloc(44);
  hd.write('RIFF', 0); hd.writeUInt32LE(36 + pcm.length, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(2, 22);
  hd.writeUInt32LE(48000, 24); hd.writeUInt32LE(48000 * 4, 28); hd.writeUInt16LE(4, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(AUDIO_WAV, Buffer.concat([hd, pcm]));
  fs.writeFileSync(AUDIO_JSON, JSON.stringify({ t0: 0, fallback: true }));
  log('wrote silent fallback audio', spanSec.toFixed(2), 's');
}

let finalized = false;
// The single shutdown path used by every termination cause. Never throws: it logs and best-effort
// finishes each artifact and always reaps the browser/server/profile. Returns the process exit code.
async function finalize(term) {
  if (finalized) return term?.code ?? 1;
  finalized = true;
  const code = term?.code ?? 1;
  log('FINALIZE', term?.kind || 'unknown', '-', term?.label || '', '| exit code', code);
  try {
    // 1. Close the segment currently accumulating. Its frames were all counted after their pipe
    //    write completed, so seg.frames == JPEGs handed to ffmpeg == frames in video.mkv after EOF.
    if (seg) { edl.push(seg); seg = null; }
    const totalFrames = edl.reduce((n, s) => n + s.frames, 0);
    try { nowEnd = await b.ev('__clockNow()'); } catch (e) { log('clock read failed during finalize:', e.message); }
    // 2. edl.json is durable before the video pipe is closed (required ordering).
    fs.writeFileSync(EDL_PATH, JSON.stringify({ fps: FPS, now0, nowEnd, segs: edl, events, stop: { kind: term?.kind || 'unknown', code, interrupted: code !== 0 } }, null, 1));
    log('edl.json written:', edl.length, 'segment(s),', totalFrames, 'captured frame(s) (' + (totalFrames / FPS).toFixed(2) + 's)');
    // 3. End ffmpeg input and wait for the encoder to flush/exit cleanly.
    if (MODE === 'rec') {
      await closeFfmpeg();
      // 4. Export audio with the same logic as the normal completion path.
      try {
        await exportAudio(nowEnd);
      } catch (e) {
        log('AUDIO EXPORT FAILED', e.stack || e);
        try { writeSilentAudioFallback(nowEnd); } catch (e2) { log('silent audio fallback failed:', e2.stack || e2); }
      }
    }
    try { const errs = b.logs.filter((l) => /^(EXC|error)/.test(l)); if (errs.length) log('PAGE ERRORS\n' + errs.slice(-12).join('\n')); } catch {}
  } catch (e) {
    log('FINALIZE STEP FAILED', e.stack || e);
  } finally {
    // 5. Tear down every external resource this run owns.
    try { if (b) await b.close(); } catch (e) { log('chrome close error:', e.message); }
    try { if (srv) srv.close(); } catch {}
    for (let attempt = 0; attempt < 3; attempt++) {
      try { fs.rmSync(PROFILE_DIR, { recursive: true, force: true }); break; }
      catch (e) { log('profile cleanup attempt', attempt + 1, 'failed:', e.message); await sleep(400); }
    }
    try { if (fs.existsSync(PROFILE_DIR)) log('WARNING: chrome profile still present at', PROFILE_DIR); } catch {}
    log('cleanup complete; chrome/profile/pipe reaped');
  }
  return code;
}

// ---- main run -----------------------------------------------------------------------------
let termination = null;
try {
  srv = await serve(PAGE_DIR);
  b = await launch({ width: 1920, height: 1080, dsf: DSF, profile: PROFILE_DIR, manageProcessSignals: false, detached: true });
  if (stopReason) throw stopError(stopReason);
  await b.S('Animation.enable'); await b.S('Animation.setPlaybackRate', { playbackRate: 0 });
  const inject = `window.__AUDIO_LEN_S=${AUDIO_LEN};\n` + fs.readFileSync(path.join(here, 'inject.js'), 'utf8');
  await b.S('Page.addScriptToEvaluateOnNewDocument', { source: inject });
  await b.S('Page.navigate', { url: srv.url });
  const t0 = Date.now(); let ready = false;
  while (Date.now() - t0 < 240000) {
    if (stopReason) throw stopError(stopReason);
    let r; try { r = await b.ev(`(async()=>{ if(!window.__step) return 'noclock'; await __step(${DT}); return document.body.classList.contains('ready') ? 'ready' : (document.body.classList.contains('failed') ? 'failed' : 'wait'); })()`); } catch (e) { r = 'err'; }
    if (r === 'ready') { ready = true; break; } if (r === 'failed') break; if (r !== 'wait') await b.sleep(50);
  }
  if (stopReason) throw stopError(stopReason);
  if (!ready) throw new Error('page never ready\n' + b.logs.slice(-10).join('\n'));
  log('ready in', Date.now() - t0, 'ms |', await b.ev(`(()=>{const c=document.getElementById('view');const gl=c.getContext('webgl2');const e=gl.getExtension('WEBGL_debug_renderer_info');return 'canvas '+c.width+'x'+c.height+' '+gl.getParameter(e.UNMASKED_RENDERER_WEBGL)})()`));
  for (let i = 0; i < 90; i++) { await b.ev(`__step(${DT})`); if (stopReason) throw stopError(stopReason); }   // settle at the title
  await b.ev(fs.readFileSync(LIB_JS, 'utf8'));
  await b.ev(fs.readFileSync(SCENARIO_JS, 'utf8'));
  await b.ev(`(__dir.start(()=>__film(${JSON.stringify(FROM)}, ${JSON.stringify(TO)})), 1)`);

  if (MODE === 'rec') spawnFfmpeg();

  for (;;) {
    if (stopReason) { termination = stopReason; break; }
    const r = await b.ev(`__dir.frame().then(r=>(r.now=__clockNow(), r))`);
    stepCount++;
    if (now0 === null) now0 = r.now;
    const vt = r.now;
    if (r.cap) {
      if (!seg) { seg = { v0: vt, frames: 0, ch: r.ch }; }
      if (MODE === 'rec') {
        const buf = await b.grab({ format: 'jpeg', quality: 100, fast: true });
        await writeVideoFrame(buf);   // throws if the encoder died; counted only after the write is accepted
        seg.frames++;
        capCount++;
      } else {
        const tsec = capCount / FPS;
        if (r.shot || tsec - lastStill >= EVERY) {
          const png = await b.grab({ format: 'jpeg', quality: 88, fast: true });
          fs.writeFileSync(path.join(stillsDir, `${pad(shotN++, 4)}_${r.ch}_${tsec.toFixed(1)}${r.shot ? '_' + r.shot : ''}.jpg`), png);
          lastStill = tsec;
        }
        seg.frames++;
        capCount++;
      }
    } else if (seg) { edl.push(seg); seg = null; }
    if (r.ch !== lastCh || r.st !== lastSt) { log(`[${(stepCount / FPS).toFixed(1)}s sim | ${(capCount / FPS).toFixed(1)}s cap] chapter=${r.ch} state=${r.st}`); lastCh = r.ch; lastSt = r.st; }
    const ev = await b.ev('__dir.drain()'); for (const e of ev) { events.push(e); log('  ev', e.t + 's', e.m); }
    // A signal arriving during this frame is honored only after its frame is fully accounted.
    if (stopReason) { termination = stopReason; break; }
    if (r.done) { termination = { kind: 'done', code: 0, label: 'scenario finished normally', interrupted: false }; break; }
    if (MAX && stepCount >= MAX) { termination = { kind: 'max', code: 0, label: `reached --max ${MAX} frames`, interrupted: false }; break; }
    if (stepCount % 1200 === 0) {
      const el = (Date.now() - real0) / 1000; const mem = freeMemPct();
      log(`step ${stepCount} (${(stepCount / FPS).toFixed(0)}s sim) cap ${capCount} (${(capCount / FPS).toFixed(1)}s) | ${(el / stepCount * 1000).toFixed(0)} ms/step | free mem ${mem.toFixed(1)}%`);
      if (mem < MEM_MIN) throw new Error(`free memory ${mem.toFixed(1)}% below guard ${MEM_MIN}%`);
    }
  }
  if (!termination) termination = { kind: 'done', code: 0, label: 'loop ended', interrupted: false };
  log(`capture loop ended: ${stepCount} steps (${(stepCount / FPS).toFixed(1)}s sim), ${capCount} captured frames (${(capCount / FPS).toFixed(2)}s), real ${((Date.now() - real0) / 1000).toFixed(0)}s | ${termination.kind}`);
} catch (e) {
  if (e?.stopReason) {
    termination = e.stopReason;
  } else {
    log('FAILED', e.stack || e);
    termination = { kind: 'error', code: 1, label: e?.message || String(e), error: e, interrupted: true };
  }
}

const exitCode = await finalize(termination);
log('run.mjs exiting with code', exitCode);
// Explicit exit: every artifact is durable and every child is reaped; this also drops any orphaned
// CDP call timer so the process cannot linger for the 900s call timeout.
process.exit(exitCode);
