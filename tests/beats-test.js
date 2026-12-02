/* Runner for tests/beats.html — beat-table songs must skip FFT; gate + clock still work. */
(async () => {
  const T = window.TEST;
  // the engine's current audio = newest element that still has a src and never errored
  const cur = () => {
    const a = T.audios;
    for (let i = a.length - 1; i >= 0; i--) if (!a[i].error && a[i].el.src) return a[i].el;
    return null;
  };
  try {
    // ---------- gate page: configured (missing) audio preloads and errors out ----------
    await waitFor(() => document.getElementById("gate"), 3000, "gate shown");
    check("configured audio element preloaded", T.audios.length === 1);
    await waitFor(() => T.audios[0].error, 4000, "missing audio.mp3 errors");
    check("missing configured source detaches and falls back to internal clock",
      cur() === null && !document.getElementById("crt").classList.contains("off"));

    // dismiss the gate exactly like a user click (boot sequence begins)
    dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    await waitFor(() => !document.getElementById("gate"), 2000, "gate dismissed");
    const pos0 = document.getElementById("pos").textContent;
    await sleep(500);
    check("visual clock runs through the lead-in without audio",
      document.getElementById("pos").textContent !== pos0 || document.getElementById("crt").classList.contains("boot"));
    check("no AudioContext exists while running on the beat table", T.contexts.length === 0);

    // ---------- first drop: beat table => no FFT analyser at all ----------
    const nAud = T.audios.length;
    dropFile(makeWav(60, 220, "beats-a"));
    check("drop created a new Audio element", T.audios.length === nAud + 1);
    await waitFor(() => { const e = cur(); return e && !e.paused && e.currentTime > 0.1; }, 5000, "audio A playing");
    check("NO AudioContext/analyser when the song ships a beats table", T.contexts.length === 0);
    await sleep(500);
    check("no spectrum reads on the beat-table path", T.fft.calls === 0);

    // ---------- second drop: old element released, time continues, still no FFT ----------
    const a1 = cur();
    await waitFor(() => a1.currentTime > 2.0, 4000, "audio A past 2s");
    const timeBeforeSwap = a1.currentTime;
    dropFile(makeWav(60, 440, "beats-b"));
    check("second drop created another Audio element", T.audios.length === nAud + 2);
    const a2 = cur();
    await waitFor(() => a2 && !a2.paused && a2.currentTime > 0.1, 5000, "audio B playing");
    check("old audio paused on switch", a1.paused === true);
    check("no AudioContext ever created across both drops", T.contexts.length === 0);
    check("time continues on switch (not restarted at 0)",
      Math.abs(a2.currentTime - timeBeforeSwap) < 1.5 && a2.currentTime > 1.0,
      `before=${timeBeforeSwap.toFixed(2)} new=${a2.currentTime.toFixed(2)}`);

    // ---------- clock controls stay consistent without an analyser ----------
    pressKey("Space");
    await waitFor(() => cur().paused, 2000, "pause");
    const pAt = cur().currentTime;
    await sleep(600);
    check("paused audio holds position", Math.abs(cur().currentTime - pAt) < 0.25);
    pressKey("Space");
    await waitFor(() => !cur().paused, 2000, "resume");
    check("resume continues near the paused position", Math.abs(cur().currentTime - pAt) < 0.75);

    const s0 = cur().currentTime;
    pressKey("ArrowRight");
    await waitFor(() => Math.abs(cur().currentTime - (s0 + 5)) < 0.9, 3000, "+5s");
    check("right arrow seeks +5s without an analyser", Math.abs(cur().currentTime - (s0 + 5)) < 0.9);
    pressKey("ArrowLeft");
    await waitFor(() => cur().currentTime < s0 + 1, 3000, "-5s");
    check("left arrow seeks -5s without an analyser", true);

    pressKey("KeyR");
    // start = -4.3: the clock rewinds into the silent lead-in and the audio waits, paused, until t reaches 0
    await waitFor(() => cur().paused === true, 2000, "audio held in lead-in after R");
    check("R holds the audio during the silent lead-in", cur().paused === true);
    await waitFor(() => { const e = cur(); return e && !e.paused && e.currentTime < 1.2; }, 8000, "R restarts after lead-in");
    check("R replays from the start once the lead-in ends", cur().currentTime < 1.2);
    check("still zero AudioContext at the end", T.contexts.length === 0);
  } catch (err) {
    T.logs.push("FATAL " + err.message);
    const out = document.getElementById("result");
    if (out) { const d = document.createElement("div"); d.className = "f"; d.textContent = "FATAL " + err.message; out.appendChild(d); }
  } finally {
    finishTests();
  }
})();
