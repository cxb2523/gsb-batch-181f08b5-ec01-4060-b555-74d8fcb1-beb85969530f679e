/*
  Offline test harness for the Lyric Code audio pipeline.
  - Generates WAV blobs in-browser (no network, no external files).
  - Instruments window.Audio / AudioContext / AnalyserNode / URL to observe the engine's
    private audio lifecycle without modifying engine/lyric-code.js.
  - Drives real drag-and-drop events and real keyboard events against the actual engine.
  - Writes PASS/FAIL lines into #result and the document.title.
*/
(() => {
  "use strict";
  window.TEST = { logs: [], audios: [], contexts: [], urls: [], fft: { calls: 0, whilePaused: 0, lastActive: false }, fail: 0, pass: 0 };

  // ---- instrument Audio ----
  const NativeAudio = window.Audio;
  window.Audio = function (src) {
    const el = new NativeAudio(src);
    const rec = { el, src: src || null, paused: true, ended: false, currentTime: 0, error: false, bornAt: performance.now() };
    window.TEST.audios.push(rec);
    el.addEventListener("error", () => { rec.error = true; }, true);
    el.addEventListener("play", () => { rec.paused = false; }, true);
    el.addEventListener("pause", () => { rec.paused = true; }, true);
    el.addEventListener("ended", () => { rec.ended = true; }, true);
    Object.defineProperty(rec, "ct", { get() { return el.currentTime; } });
    return el;
  };
  window.Audio.prototype = NativeAudio.prototype;

  // ---- instrument AudioContext ----
  const NativeCtx = window.AudioContext || window.webkitAudioContext;
  window.AudioContext = function () {
    const ctx = new NativeCtx();
    const rec = { ctx, stateAtCreate: ctx.state, closed: false };
    ctx.close = new Proxy(ctx.close.bind(ctx), { apply(fn, thiz, args) { rec.closed = true; return Reflect.apply(fn, thiz, args); } });
    window.TEST.contexts.push(rec);
    return ctx;
  };
  window.AudioContext.prototype = NativeCtx.prototype;
  if (window.webkitAudioContext) window.webkitAudioContext = window.AudioContext;

  // ---- instrument AnalyserNode reads ----
  const NativeGet = AnalyserNode.prototype.getByteFrequencyData;
  AnalyserNode.prototype.getByteFrequencyData = function (arr) {
    const el = window.TEST.audios.length ? window.TEST.audios[window.TEST.audios.length - 1].el : null;
    const active = !!el && !el.paused && !el.ended;
    window.TEST.fft.calls++;
    if (!active) window.TEST.fft.whilePaused++;
    window.TEST.fft.lastActive = active;
    return NativeGet.call(this, arr);
  };

  // ---- instrument object URLs ----
  const nativeCreate = URL.createObjectURL, nativeRevoke = URL.revokeObjectURL;
  URL.createObjectURL = function (b) { const u = nativeCreate.call(URL, b); window.TEST.urls.push({ u, revoked: false }); return u; };
  URL.revokeObjectURL = function (u) {
    const r = window.TEST.urls.find(x => x.u === u);
    if (r) r.revoked = true;
    return nativeRevoke.call(URL, u);
  };

  // ---- tiny WAV generator (16-bit PCM mono) ----
  function makeWav(seconds, freq, tag) {
    const rate = 22050, n = Math.floor(seconds * rate), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    wstr(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); wstr(8, "WAVE"); wstr(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    wstr(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const env = 0.35 + 0.65 * Math.sin(Math.PI * i / n);                    // fade in/out
      const beat = (i % Math.floor(rate * 0.5)) < rate * 0.05 ? 1.6 : 1;     // a 2 Hz thump
      const s = Math.sin(2 * Math.PI * freq * (i / rate)) * env * 0.5 * beat;
      v.setInt16(44 + i * 2, s * 32767, true);
    }
    return new File([buf], `tone-${tag || freq}.wav`, { type: "audio/wav" });
  }
  window.makeWav = makeWav;

  // ---- events ----
  window.dropFile = function (file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    const ev = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
    dispatchEvent(ev);
  };
  window.pressKey = function (code) {
    dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code }));
  };

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  window.sleep = sleep;
  window.waitFor = async function (cond, timeout = 4000, label = "condition") {
    const t0 = performance.now();
    while (performance.now() - t0 < timeout) { if (cond()) return true; await sleep(50); }
    throw new Error(`timed out waiting for: ${label}`);
  };

  window.check = function (name, ok, detail) {
    ok = !!ok;
    window.TEST[ok ? "pass" : "fail"]++;
    const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  — " + detail : ""}`;
    window.TEST.logs.push(line);
    const out = document.getElementById("result");
    if (out) { const d = document.createElement("div"); d.className = ok ? "p" : "f"; d.textContent = line; out.appendChild(d); }
    if (!ok) throw new Error(line);
  };

  window.finishTests = function () {
    const { pass, fail } = window.TEST;
    document.title = `TESTS: ${fail ? "FAIL" : "PASS"} (${pass} passed, ${fail} failed)`;
    const out = document.getElementById("result");
    if (out) {
      const d = document.createElement("div");
      d.id = "summary";
      d.textContent = `=== ${fail ? "FAIL" : "ALL PASS"}: ${pass} passed, ${fail} failed ===`;
      out.appendChild(d);
    }
  };
})();
