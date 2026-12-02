/* Runner for tests/nobeats.html — FFT path, source switching, clock, failure fallback. */
(async () => {
  const T = window.TEST;
  // the engine's current audio = newest element that still has a src and never errored
  // (detachAudio() removes the src attribute, so discarded elements drop out here)
  const cur = () => {
    const a = T.audios;
    for (let i = a.length - 1; i >= 0; i--) if (!a[i].error && a[i].el.src) return a[i].el;
    return null;
  };
  try {
    // no SONG.audio -> engine boots straight into internal-clock mode
    await waitFor(() => document.getElementById("crt") && !document.getElementById("crt").classList.contains("wait"), 3000, "boot");
    await sleep(400);
    check("internal clock advances without audio", document.getElementById("pos").textContent !== "Ln 1, Col 1");

    // ---------- first drop: pipeline + analyser ----------
    const before = T.audios.length;
    dropFile(makeWav(60, 220, "a"));
    check("drop created an Audio element", T.audios.length === before + 1);
    await waitFor(() => { const e = cur(); return e && !e.paused && e.currentTime > 0.1; }, 5000, "audio A playing");
    check("AudioContext created for FFT (no beats table)", T.contexts.length === 1);
    check("analyser reads spectrum while playing", await (async () => {
      const c0 = T.fft.calls;
      await sleep(700);
      return T.fft.calls > c0;
    })());
    check("spectrum reads only happen in active playback", T.fft.whilePaused === 0, `whilePaused=${T.fft.whilePaused}`);
    const tAtDrop1 = cur().currentTime;

    // ---------- second drop: old pipeline fully released, time continues ----------
    await sleep(600);
    const timeBeforeSwap = cur().currentTime;   // capture before detachAudio() resets the old element
    dropFile(makeWav(60, 440, "b"));
    check("second drop created another Audio element", T.audios.length === before + 2);
    const [a1, a2] = T.audios.slice(-2);
    await waitFor(() => !a2.el.paused && a2.el.currentTime > 0.1, 5000, "audio B playing");
    check("old audio element is paused on source switch", a1.el.paused === true);
    check("old AudioContext was closed", T.contexts[0].closed === true);
    check("old blob URL was revoked", T.urls[0].revoked === true);
    check("new source resumes near the current song time (not from 0)",
      Math.abs(a2.el.currentTime - timeBeforeSwap) < 1.5,
      `before=${timeBeforeSwap.toFixed(2)} new=${a2.el.currentTime.toFixed(2)}`);
    check("a second AudioContext exists for the new analyser", T.contexts.length === 2 && !T.contexts[1].closed);

    // ---------- space: pause / resume keep audio and clock locked ----------
    pressKey("Space");
    await waitFor(() => cur().paused === true, 2000, "pause via space");
    const pausedAt = cur().currentTime;
    const fftCallsWhenPaused = T.fft.calls;
    await sleep(700);
    check("no spectrum reads while paused", T.fft.calls === fftCallsWhenPaused);
    check("audio time frozen while paused", Math.abs(cur().currentTime - pausedAt) < 0.25);
    const pos1 = document.getElementById("pos").textContent;
    await sleep(400);
    check("lyric typing frozen while paused", document.getElementById("pos").textContent === pos1);
    pressKey("Space");
    await waitFor(() => !cur().paused, 2000, "resume via space");
    check("resume continues from the paused position", Math.abs(cur().currentTime - pausedAt) < 0.75,
      `pausedAt=${pausedAt.toFixed(2)} now=${cur().currentTime.toFixed(2)}`);

    // ---------- arrow seeks move both audio and clock ----------
    const s0 = cur().currentTime;
    pressKey("ArrowRight");
    await waitFor(() => Math.abs(cur().currentTime - (s0 + 5)) < 0.9, 3000, "+5s seek");
    check("right arrow seeks audio +5s", Math.abs(cur().currentTime - (s0 + 5)) < 0.9);
    const s1 = cur().currentTime;
    pressKey("ArrowLeft");
    await waitFor(() => Math.abs(cur().currentTime - (s1 - 5)) < 0.9, 3000, "-5s seek");
    check("left arrow seeks audio -5s", Math.abs(cur().currentTime - (s1 - 5)) < 0.9);

    // ---------- R restarts from the lead-in ----------
    pressKey("KeyR");
    await waitFor(() => { const e = cur(); return !e.paused && e.currentTime < 1.0; }, 3000, "restart via R");
    check("R restarts audio from the beginning", cur().currentTime < 1.0);

    // ---------- drop while paused stays paused and resumes correctly ----------
    await sleep(500);
    pressKey("Space");
    await waitFor(() => cur().paused, 2000, "pause before drop");
    const nBefore = T.audios.length;
    dropFile(makeWav(60, 660, "c"));
    check("paused drop creates a new element", T.audios.length === nBefore + 1);
    await sleep(800);
    const pausedEl = cur();
    check("new source stays paused after a paused drop", pausedEl.paused === true);
    pressKey("Space");
    await waitFor(() => !cur().paused && cur().currentTime > 0.1, 3000, "resume after paused drop");
    check("resume after paused drop starts playback", cur().currentTime > 0.1);

    // ---------- corrupt source: error fallback, clock keeps running ----------
    const nUrls = T.urls.length, nAud = T.audios.length;
    const posBefore = document.getElementById("pos").textContent;
    dropFile(new File([new Uint8Array([1, 2, 3, 4, 5])], "broken.mp3", { type: "audio/mpeg" }));
    check("corrupt drop still allocates a pipeline", T.audios.length === nAud + 1);
    const broken = T.audios[T.audios.length - 1];
    await waitFor(() => broken.error, 4000, "error event on corrupt file");
    check("corrupt source is detached on error", cur() !== broken.el);
    check("corrupt blob URL revoked", T.urls[nUrls].revoked === true);
    check("no live audio remains after the failed source is dropped", cur() === null);
    await sleep(600);
    check("internal clock keeps the visuals moving after failure",
      document.getElementById("pos").textContent !== posBefore,
      `${posBefore} -> ${document.getElementById("pos").textContent}`);
    // recovery: a good drop after failure rebuilds a working pipeline
    const ctxBefore = T.contexts.length;
    dropFile(makeWav(60, 330, "d"));
    await waitFor(() => { const e = cur(); return e && !e.paused && e.currentTime > 0.1; }, 5000, "recovered audio playing");
    check("a fresh good source recovers after failure", T.contexts.length === ctxBefore + 1);
    check("recovered source resumes near the current song time", cur().currentTime > 1.0,
      `resumedAt=${cur().currentTime.toFixed(2)}`);
  } catch (err) {
    T.logs.push("FATAL " + err.message);
    const out = document.getElementById("result");
    if (out) { const d = document.createElement("div"); d.className = "f"; d.textContent = "FATAL " + err.message; out.appendChild(d); }
  } finally {
    finishTests();
  }
})();
