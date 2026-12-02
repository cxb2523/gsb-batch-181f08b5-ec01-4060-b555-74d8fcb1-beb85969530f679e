/*
 * Timer probe for the real Tibetan Singing Bowls page.
 *
 * Usage in a normal browser:
 *   1. Open index.html (or http://localhost:8123/index.html via `node tests/serve.mjs`).
 *   2. Open DevTools (F12) -> Console.
 *   3. Paste the whole content of this file and press Enter.
 *   4. Start the sound bath, switch scale / octave / reference pitch while it
 *      runs, then stop the bath.
 *
 * What to watch:
 *   - Every timer is recorded with the sound-bath generation (`gen`) that was
 *     active when it was created.
 *   - When a tuning rebuild happens, the OLD generation's pending timers are
 *     logged as `clear` (canceled) and never get a matching `fire`.
 *   - When the bath is stopped, the chain tick AND the derived 700 ms secondary
 *     strike (and the 500 ms countdown interval) are all `clear`ed.
 *
 * The probe is also injected by tests/run-headless.mjs-style CDP drivers. It
 * only observes; it never changes app behavior.
 */
(() => {
  if (window.__timerProbe) return window.__timerProbe;

  const records = new Map(); // timer id -> record
  const events = []; // chronological event log

  const genOf = () => {
    try {
      const b = window.BowlsApp && window.BowlsApp.bath;
      return b ? { gen: b.gen, session: b } : null;
    } catch {
      return null;
    }
  };
  const now = () => (performance && performance.now ? performance.now() : Date.now());

  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeClearTimeout = window.clearTimeout.bind(window);
  const nativeSetInterval = window.setInterval.bind(window);
  const nativeClearInterval = window.clearInterval.bind(window);

  const pushEvent = (e) => {
    events.push(e);
    try {
      if (window.__timerProbePanel) window.__timerProbePanel.append(e);
    } catch {
      /* panel optional */
    }
  };

  window.setTimeout = function (fn, ms, ...args) {
    const id = nativeSetTimeout(
      function (...callArgs) {
        const r = records.get(id);
        if (r && !r.fired) {
          r.fired = true;
          r.firedAt = now();
          pushEvent({ type: "fire", id, kind: r.kind, ms: r.ms, at: r.firedAt, gen: r.gen });
        }
        if (typeof fn === "function") return fn.apply(this, callArgs);
        return undefined;
      },
      ms,
      ...args,
    );
    const g = genOf();
    records.set(id, {
      id,
      kind: "timeout",
      ms: Math.round(Number(ms) || 0),
      gen: g ? g.gen : null,
      createdAt: now(),
      fired: false,
      cleared: false,
    });
    pushEvent({
      type: "create",
      id,
      kind: "timeout",
      ms: Math.round(Number(ms) || 0),
      at: now(),
      gen: g ? g.gen : null,
    });
    return id;
  };

  window.clearTimeout = function (id) {
    const r = records.get(id);
    if (r && !r.fired && !r.cleared) {
      r.cleared = true;
      r.clearedAt = now();
      pushEvent({ type: "clear", id, kind: r.kind, ms: r.ms, at: r.clearedAt, gen: r.gen });
    }
    return nativeClearTimeout(id);
  };

  window.setInterval = function (fn, ms, ...args) {
    const id = nativeSetInterval(
      function (...callArgs) {
        const r = records.get(id);
        if (r) {
          r.firedCount = (r.firedCount || 0) + 1;
          pushEvent({ type: "interval-fire", id, kind: "interval", ms: r.ms, at: now(), gen: r.gen, n: r.firedCount });
        }
        if (typeof fn === "function") return fn.apply(this, callArgs);
        return undefined;
      },
      ms,
      ...args,
    );
    const g = genOf();
    records.set(id, {
      id,
      kind: "interval",
      ms: Math.round(Number(ms) || 0),
      gen: g ? g.gen : null,
      createdAt: now(),
      fired: false,
      cleared: false,
      firedCount: 0,
    });
    pushEvent({
      type: "create",
      id,
      kind: "interval",
      ms: Math.round(Number(ms) || 0),
      at: now(),
      gen: g ? g.gen : null,
    });
    return id;
  };

  window.clearInterval = function (id) {
    const r = records.get(id);
    if (r && !r.cleared) {
      r.cleared = true;
      r.clearedAt = now();
      pushEvent({ type: "clear", id, kind: r.kind, ms: r.ms, at: r.clearedAt, gen: r.gen });
    }
    return nativeClearInterval(id);
  };

  const probe = {
    records,
    events,
    // Human-readable evidence for the current/last bath session.
    report() {
      const byGen = new Map();
      for (const r of records.values()) {
        if (r.gen === null) continue;
        if (!byGen.has(r.gen)) byGen.set(r.gen, []);
        byGen.get(r.gen).push(r);
      }
      const lines = [];
      for (const [gen, rs] of [...byGen.entries()].sort((a, b) => a[0] - b[0])) {
        for (const r of rs) {
          const state = r.cleared ? "CANCELED" : r.fired ? "FIRED" : r.kind === "interval" ? "INTERVAL" : "PENDING";
          lines.push(
            `gen=${gen} ${r.kind.padEnd(8)} id=${String(r.id).padStart(3)} delay=${String(r.ms).padStart(5)}ms -> ${state}`,
          );
        }
      }
      return lines.join("\n");
    },
    // Timers of a given generation that were canceled without ever firing:
    // this is the exact "old timers did not trigger" evidence.
    canceledWithoutFiring(gen) {
      return [...records.values()].filter(
        (r) => (gen === undefined || r.gen === gen) && r.cleared && !r.fired,
      );
    },
  };
  window.__timerProbe = probe;

  // Optional floating log panel (created lazily so headless runs stay quiet).
  probe.showPanel = function () {
    if (window.__timerProbePanel) return window.__timerProbePanel;
    const panel = document.createElement("div");
    panel.id = "timer-probe-panel";
    panel.style.cssText =
      "position:fixed;right:8px;bottom:8px;z-index:99999;max-width:46vw;max-height:46vh;overflow:auto;" +
      "background:rgba(10,14,20,0.92);color:#9fe8b0;font:11px/1.45 ui-monospace,Consolas,monospace;" +
      "border:1px solid #3a4a5f;border-radius:8px;padding:8px 10px;white-space:pre-wrap;";
    const head = document.createElement("div");
    head.textContent = "timer probe — type __timerProbe.report() in console";
    head.style.cssText = "color:#ffd180;margin-bottom:4px;position:sticky;top:0;background:rgba(10,14,20,0.92)";
    panel.appendChild(head);
    const log = document.createElement("div");
    panel.appendChild(log);
    panel.append = (e) => {
      const line = document.createElement("div");
      line.textContent = `${e.type.padEnd(14)} id=${String(e.id).padStart(3)} gen=${e.gen ?? "-"} ${e.kind} ${e.ms}ms`;
      log.appendChild(line);
      panel.scrollTop = panel.scrollHeight;
    };
    document.body.appendChild(panel);
    window.__timerProbePanel = panel;
    return panel;
  };

  // eslint-disable-next-line no-console
  console.log(
    "%cTimer probe installed. Run the bath, switch tuning, stop it; then inspect __timerProbe.report()",
    "color:#9fe8b0",
  );
  return probe;
})();
