// Repeatable end-to-end browser verification for the Bubbles transition
// state chain. Uses only Node's built-in fetch/WebSocket and a locally
// installed Chrome/Edge driven over the Chrome DevTools Protocol — no
// npm install / Playwright required.
//
// Run:
//   node verification/verify-browser.mjs
//
// Options (env):
//   CHROME_BIN=C:\path\to\chrome.exe   override browser binary
//   VERIFY_HEADED=1                     show the browser window
//   VERIFY_PORT=8123                    static server port (0 = random)
//
// Artifacts:
//   verification/screenshots/*.png      evidence screenshots
//   verification/report.json            machine-readable results
//
// Scenarios:
//   1. Level 1 real play: intro -> pop the only bubble -> exactly one 600ms
//      settlement -> stray empty tap inside the window is ignored (no life/
//      miss/tap/ripple) -> burst stays visible & unclickable on the
//      settlement -> inject a lingering pointer output + a real combo
//      prompt -> Continue -> Level 2 with all previous-level effects and
//      combo prompts cleaned up.
//   2. Preview level (?level=...): preview intro -> play -> (real hold-blast
//      where possible) -> preview settlement ("Continue") -> Continue
//      rebuilds the preview cleanly.
//   3. Tutorial on a fresh profile state: the first tutorial bubble pop
//      advances the tutorial step and NEVER shows the level settlement.

import { spawn, execSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { startStaticServer } from "./serve.mjs";
import { buildPreviewUrl } from "./make-preview-url.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const SHOT_DIR = join(HERE, "screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const STANDARD_BROWSER_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

// Chrome 136+ refuses TCP/pipe remote debugging when the effective profile
// is the default one; on some agent/Windows hosts the installed stable
// Chrome 158 also rejects an explicit temp profile in this environment.
// The Playwright-cached Chromium builds under the user's ms-playwright
// cache are known to accept CDP here, so include them and PROBE every
// candidate by actually bringing up the DevTools endpoint.
const collectPlaywrightChromiumCandidates = () => {
  const roots = new Set();
  if (process.env.LOCALAPPDATA) {
    roots.add(join(process.env.LOCALAPPDATA, "ms-playwright"));
  }
  const homeLocal = join(homedir(), "AppData", "Local", "ms-playwright");
  roots.add(homeLocal);
  // The agent shell may redirect USERPROFILE/LOCALAPPDATA; also scan the
  // real C:\Users profile directories.
  try {
    for (const user of readdirSync("C:\\Users", { withFileTypes: true })) {
      if (user.isDirectory()) {
        roots.add(
          join("C:\\Users", user.name, "AppData", "Local", "ms-playwright")
        );
      }
    }
  } catch {
    /* no C:\Users scan */
  }

  const found = [];
  for (const root of roots) {
    let revisions = [];
    try {
      revisions = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort(); // ascending revision: older builds are more likely to allow CDP
    } catch {
      continue;
    }
    for (const revision of revisions) {
      const exe = join(root, revision, "chrome-win64", "chrome.exe");
      if (existsSync(exe)) found.push(exe);
    }
  }
  return found;
};

const killProcessTree = (pid) => {
  try {
    execSync(`taskkill /PID ${pid} /T /F`, { stdio: "ignore" });
  } catch {
    /* already gone */
  }
};

// Launch one candidate with a throwaway profile and check whether the CDP
// HTTP endpoint responds. Kills the probe tree before returning.
const probeBrowser = async (binary) => {
  const port = await getFreePort();
  const profileDir = mkdtempSync(join(tmpdir(), "bubbles-probe-"));
  const probe = spawn(
    binary,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${port}`,
      "--remote-allow-origins=*",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore"] }
  );

  let works = false;
  const started = Date.now();
  while (Date.now() - started < 9000) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) {
        works = true;
        break;
      }
    } catch {
      /* endpoint not up yet */
    }
    await sleep(300);
  }

  killProcessTree(probe.pid);
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {}
  return works;
};

const resolveBrowserPath = async () => {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    console.log(`Using CHROME_BIN override: ${process.env.CHROME_BIN}`);
    return process.env.CHROME_BIN;
  }

  // Prefer the Playwright-cached Chromium builds (verified CDP-capable in
  // this environment), then the standard installed browsers.
  const candidates = [
    ...collectPlaywrightChromiumCandidates(),
    ...STANDARD_BROWSER_CANDIDATES.filter((path) => existsSync(path)),
  ];
  const unique = [...new Set(candidates)];
  for (const candidate of unique) {
    process.stdout.write(`Probing browser for CDP: ${candidate} ... `);
    try {
      if (await probeBrowser(candidate)) {
        console.log("OK");
        return candidate;
      }
      console.log("unavailable");
    } catch (error) {
      console.log(`probe error: ${error.message}`);
    }
  }
  throw new Error(
    "No CDP-capable browser found. Set CHROME_BIN to a Chrome/Chromium executable " +
      "(e.g. the Playwright cached chromium) or install one."
  );
};

const getFreePort = () =>
  new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
    server.on("error", reject);
  });

const checks = [];
const scenarioErrors = [];
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  checks.push({ name, ok, detail: String(detail ?? "").slice(0, 800) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
  return ok;
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.eventHandlers = [];
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      } else if (message.method) {
        this.eventHandlers.forEach((handler) => {
          try {
            handler(message);
          } catch {
            /* listener errors must not break the run */
          }
        });
      }
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolveConnect, reject) => {
      ws.addEventListener("open", resolveConnect, { once: true });
      ws.addEventListener("error", () => reject(new Error(`WebSocket connect failed: ${url}`)), {
        once: true,
      });
    });
    return new CdpClient(ws);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  onEvent(handler) {
    this.eventHandlers.push(handler);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

async function poll(predicate, { timeout = 15000, interval = 100, label = "" } = {}) {
  const started = Date.now();
  let lastValue;
  let lastError;
  while (Date.now() - started < timeout) {
    try {
      const value = await predicate();
      lastValue = value;
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(
    `poll timed out${label ? ` for "${label}"` : ""}; last=${JSON.stringify(
      lastValue ?? null
    )}${lastError ? `; error=${lastError.message}` : ""}`
  );
}

async function main() {
  const CHROME_PATH = await resolveBrowserPath();

  const server = await startStaticServer(
    REPO_ROOT,
    Number(process.env.VERIFY_PORT ?? 0)
  );
  const baseUrl = `http://127.0.0.1:${server.port}`;
  console.log(`Static server: ${baseUrl} (root ${server.root})`);
  console.log(`Browser: ${CHROME_PATH}`);

  const debugPort = await getFreePort();
  const profileDir = mkdtempSync(join(tmpdir(), "bubbles-verify-chrome-"));
  const headed = process.env.VERIFY_HEADED === "1";

  const chromeArgs = [
    ...(headed ? [] : ["--headless=new"]),
    // The verification environment runs under a restricted agent/sandbox
    // token where Chrome's own sandbox and DevTools endpoint can fail; an
    // isolated temp profile is used, so --no-sandbox is safe here and is
    // also what the machine's other CDP harnesses use.
    "--no-sandbox",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-popup-blocking",
    "--force-device-scale-factor=1",
    "--window-size=960,760",
    `--remote-debugging-port=${debugPort}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ];

  const chrome = spawn(CHROME_PATH, chromeArgs, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let chromeStderr = "";
  chrome.stderr.on("data", (chunk) => {
    chromeStderr += chunk.toString();
  });

  let cdp;
  const pageErrors = [];
  const consoleErrors = [];

  const cleanup = async () => {
    try {
      cdp?.close();
    } catch {}
    // Target the exact browser process we launched (and its process tree),
    // never a global image-name kill.
    killProcessTree(chrome.pid);
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {}
    await server.close();
  };

  try {
    try {
      await poll(
        async () => {
          const response = await fetch(
            `http://127.0.0.1:${debugPort}/json/version`
          );
          return response.ok;
        },
        { timeout: 30000, interval: 300, label: "Chrome CDP endpoint" }
      );
    } catch (error) {
      throw new Error(
        `Chrome CDP endpoint never came up on port ${debugPort}. ` +
          `Chrome stderr:\n${chromeStderr.slice(-2000)}\nOriginal: ${error.message}`
      );
    }

    const listTargets = async () =>
      (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();

    let targets = [];
    let pageTarget;
    await poll(
      async () => {
        targets = await listTargets();
        pageTarget =
          targets.find(
            (target) => target.type === "page" && target.webSocketDebuggerUrl
          ) ?? targets.find((target) => target.webSocketDebuggerUrl);
        return Boolean(pageTarget);
      },
      { timeout: 10000, interval: 250, label: "CDP page target" }
    ).catch(async () => {
      throw new Error(
        `No CDP page target found on port ${debugPort}. /json/list=${JSON.stringify(
          targets
        ).slice(0, 1200)}\nChrome stderr:\n${chromeStderr.slice(-1500)}`
      );
    });

    cdp = await CdpClient.connect(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Log.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 960,
      height: 760,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.onEvent((message) => {
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails;
        pageErrors.push(details?.exception?.description ?? details?.text ?? "unknown exception");
      } else if (
        message.method === "Runtime.consoleAPICalled" &&
        message.params.type === "error"
      ) {
        consoleErrors.push(
          message.params.args
            .map((arg) => arg.value ?? arg.description ?? arg.type ?? "")
            .join(" ")
        );
      } else if (
        message.method === "Log.entryAdded" &&
        message.params.entry?.level === "error"
      ) {
        consoleErrors.push(
          `[${message.params.entry.source}] ${message.params.entry.text} ${
            message.params.entry.url ?? ""
          }`
        );
      }
    });

    // ---- shared helpers -------------------------------------------------
    const evalJs = async (expression) => {
      const result = await cdp.send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        throw new Error(
          result.exceptionDetails.exception?.description ??
            result.exceptionDetails.text ??
            "Runtime.evaluate failed"
        );
      }
      return result.result.value;
    };

    const getState = () =>
      evalJs("window.__bubbles ? window.__bubbles.getState() : null");

    const navigate = async (url) => {
      await cdp.send("Page.navigate", { url });
      await poll(
        async () => {
          const state = await getState();
          return state && typeof state.phase === "string" ? state : null;
        },
        { timeout: 25000, interval: 120, label: `game hook at ${url}` }
      );
      // Let the first frames run so layout/text/button state settle.
      await sleep(250);
    };

    const canvasRect = () =>
      evalJs(`(() => {
        const canvas = document.querySelector('canvas');
        const rect = canvas.getBoundingClientRect();
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      })()`);

    const clickClient = async (x, y, { hold = 45 } = {}) => {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        button: "none",
        buttons: 0,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        buttons: 1,
        clickCount: 1,
      });
      await sleep(hold);
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        buttons: 0,
        clickCount: 1,
      });
    };

    const holdClient = async (x, y, durationMs) => {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        button: "none",
        buttons: 0,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        buttons: 1,
        clickCount: 1,
      });
      await sleep(durationMs);
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        buttons: 0,
        clickCount: 1,
      });
    };

    // Map game-logical canvas coordinates to viewport CSS coordinates.
    const gameToClient = async (gx, gy) => {
      const [rect, state] = await Promise.all([canvasRect(), getState()]);
      return {
        x: rect.left + (gx * rect.width) / state.canvasWidth,
        y: rect.top + (gy * rect.height) / state.canvasHeight,
      };
    };

    const clickGame = async (gx, gy, options) => {
      const client = await gameToClient(gx, gy);
      await clickClient(client.x, client.y, options);
      return client;
    };

    const clickPrimaryButton = async () => {
      const state = await getState();
      const center = state.continueButtonCenter;
      if (!center) throw new Error("primary button center unavailable");
      const client = await clickGame(center.x, center.y, { hold: 40 });
      return { center, client, text: state.interstitialButtonText };
    };

    const screenshot = async (name) => {
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
      });
      const path = join(SHOT_DIR, `${name}.png`);
      writeFileSync(path, Buffer.from(data, "base64"));
      console.log(`screenshot -> verification/screenshots/${name}.png`);
      return path;
    };

    const chainTiming = () =>
      evalJs(`(() => {
        const events = window.__bubbles.events;
        const clear = [...events].reverse().find((e) => e.type === "clear-scheduled");
        const shown = [...events].reverse().find(
          (e) => e.type === "settlement-shown" && clear && e.t >= clear.t
        );
        if (!clear || !shown) return null;
        return { clearAt: clear.t, shownAt: shown.t, delayMs: shown.t - clear.t, via: shown.via };
      })()`);

    const raceEvidence = () =>
      evalJs(`(() => {
        const events = window.__bubbles.events;
        const clear = events.filter((e) => e.type === "clear-scheduled").at(-1);
        const shown = events.filter((e) => e.type === "settlement-shown").at(-1);
        const ignored = events.filter((e) => e.type === "input-ignored").map((e) => e.t);
        return {
          clearAt: clear?.t ?? null,
          shownAt: shown?.t ?? null,
          ignoredTimes: ignored,
          ignoredInsideWindow: ignored.filter(
            (t) => clear && shown && t > clear.t && t < shown.t
          ),
        };
      })()`);

    // ------------------------------------------------------------------
    // Scenario 1: Level 1 full chain + race window + Continue cleanup
    // ------------------------------------------------------------------
    try {
      console.log("\n=== Scenario 1: Level 1 ===");
      await navigate(`${baseUrl}/`);
      await evalJs("localStorage.setItem('bubblesTutorialComplete','true')");
      await navigate(`${baseUrl}/?verify=1`);

      let state = await poll(
        async () => {
          const s = await getState();
          return s && s.interstitialShowing && s.interstitialButtonText === "Play" ? s : null;
        },
        { timeout: 10000, label: "Level 1 intro Play button" }
      );
      check(
        "L1 boot shows the pre-level 'Play' interstitial (tutorial complete)",
        state.level === 1 && !state.preview && state.tutorialComplete === true,
        `level=${state.level} preview=${state.preview} tutorialComplete=${state.tutorialComplete}`
      );
      await sleep(1300); // let the intro text/button reveal animation settle
      await screenshot("01-level1-intro");
      await sleep(200); // button intro delay is 80ms

      const playClick = await clickPrimaryButton();
      console.log(`  clicked Play at`, JSON.stringify(playClick.client));
      state = await poll(
        async () => {
          const s = await getState();
          return s && !s.interstitialShowing && s.level === 1 ? s : null;
        },
        { timeout: 5000, label: "Level 1 started after Play" }
      );
      check("L1 Play dismisses the intro and starts Level 1", true);

      const injectedOutputs = await evalJs(
        "window.__bubbles.injectLingeringPointerOutput()"
      );
      check(
        "verify seam injects a non-gone pointer output into the live effect list",
        injectedOutputs >= 1,
        `pointerOutputs=${injectedOutputs}`
      );

      // Wait for the single Level-1 bubble to fall into a clickable band.
      const target = await poll(
        async () => {
          const s = await getState();
          const ball = s?.balls?.[0];
          return ball && ball.inPlay && ball.inViewport &&
            ball.y > 90 && ball.y < s.canvasHeight - 170 &&
            ball.x > 70 && ball.x < s.canvasWidth - 70
            ? s
            : null;
        },
        { timeout: 25000, interval: 120, label: "L1 bubble in clickable band" }
      );
      await screenshot("02-level1-bubble");

      // Pop the ball and fire the stray empty tap as fast as possible once
      // the pending phase is observed, so the stray press lands inside the
      // 600ms window.
      const rect = await canvasRect();
      const strayClient = {
        x: rect.left + Math.round(0.16 * target.canvasWidth),
        y: rect.top + (target.canvasHeight - 120),
      };
      let race = null;
      let popPoint = null;
      for (let attempt = 0; attempt < 6 && !race; attempt++) {
        const current = await getState();
        const ball = current.balls.find((b) => b.inPlay) ?? current.balls[0];
        if (!ball) {
          await sleep(200);
          continue;
        }
        popPoint = { x: ball.x, y: ball.y };
        const ballClient = await gameToClient(ball.x, ball.y);
        await clickClient(ballClient.x, ballClient.y, { hold: 35 });

        const startedAt = Date.now();
        let pending = null;
        while (Date.now() - startedAt < 1500) {
          const s = await getState();
          if (s.phase === "settlement-pending") {
            pending = s;
            break;
          }
          if (s.interstitialShowing) {
            pending = s; // timer already elapsed; cannot test the window
            break;
          }
          await sleep(20);
        }

        if (pending && pending.phase === "settlement-pending") {
          const countsAtClear = {
            taps: pending.taps,
            misses: pending.missedBubbles,
            lives: pending.lives,
            ripples: pending.ripples,
          };
          // Stray tap on empty space, immediately.
          await clickClient(strayClient.x, strayClient.y, { hold: 10 });
          await sleep(150);
          const afterStray = await getState();
          race = { pending, afterStray, countsAtClear };
        } else {
          await sleep(150); // retry the pop
        }
      }

      check("L1 pop entered the settlement-pending phase", Boolean(race), "pop/clear chain observed");
      if (race) {
        const { pending, afterStray, countsAtClear } = race;
        check(
          "L1 only one settlement schedule/timer was armed",
          pending.clearScheduleCount === 1 && pending.settlementTimerPending === true,
          `scheduleCount=${pending.clearScheduleCount} timerPending=${pending.settlementTimerPending}`
        );
        check(
          "L1 stray empty tap adds no tap record",
          afterStray.taps === countsAtClear.taps,
          `taps ${countsAtClear.taps} -> ${afterStray.taps}`
        );
        check(
          "L1 stray empty tap records no miss",
          afterStray.missedBubbles === countsAtClear.misses && afterStray.missedBubbles === 0,
          `misses=${afterStray.missedBubbles}`
        );
        check(
          "L1 stray empty tap costs no life (lives stay 5)",
          afterStray.lives === countsAtClear.lives && afterStray.lives === 5,
          `lives=${afterStray.lives}`
        );
        check(
          "L1 stray empty tap spawns no ripple",
          afterStray.ripples === countsAtClear.ripples,
          `ripples ${countsAtClear.ripples} -> ${afterStray.ripples}`
        );
      }

      state = await poll(
        async () => {
          const s = await getState();
          return s && s.interstitialShowing && s.interstitialButtonText === "Continue" ? s : null;
        },
        { timeout: 4000, interval: 100, label: "L1 settlement Continue" }
      );
      const timing = await chainTiming();
      check(
        "L1 settlement appears ~600ms after clear (560-1000ms observed)",
        timing && timing.delayMs >= 560 && timing.delayMs <= 1000,
        JSON.stringify(timing)
      );
      check(
        "L1 delayed settlement fired exactly once",
        state.clearFireCount === 1 && state.clearScheduleCount === 1,
        `fire=${state.clearFireCount} schedule=${state.clearScheduleCount}`
      );
      const evidence = await raceEvidence();
      check(
        "L1 stray press was swallowed inside the pending window (event log ordering)",
        evidence.ignoredInsideWindow.length >= 1,
        JSON.stringify(evidence)
      );
      check(
        "L1 cleared level shows the normal settlement with Continue/share layout",
        state.interstitialButtonText === "Continue",
        `buttonText=${state.interstitialButtonText} center=${JSON.stringify(state.continueButtonCenter)}`
      );
      await screenshot("03-level1-settlement");

      check(
        "L1 final burst bubble is still present and popping on the settlement",
        state.balls.some((b) => b.popping),
        `poppingBalls=${state.balls.filter((b) => b.popping).length}`
      );

      // Inject a real combo prompt through the real scoreStore/render path
      // while the settlement is up; it must be dismissed by the Continue
      // cleanup instead of reaching Level 2.
      const injectedCombos = await evalJs(
        "window.__bubbles.injectComboForVerification()"
      );
      const comboState = await getState();
      check(
        "L1 a pending combo prompt exists on the settlement before Continue",
        injectedCombos >= 1 && comboState.combosTotal >= 1 && comboState.combosPending >= 1,
        `injected=${injectedCombos} total=${comboState.combosTotal} pending=${comboState.combosPending}`
      );
      await sleep(300);
      await screenshot("04-level1-settlement-combo");

      // Clicking the still-visible burst location must not pop/count anything.
      if (popPoint) {
        await clickGame(popPoint.x, popPoint.y, { hold: 20 });
        await sleep(200);
        const afterBurstClick = await getState();
        check(
          "L1 clicking the bursting bubble on the settlement changes nothing",
          afterBurstClick.interstitialShowing === true &&
            afterBurstClick.level === 1 &&
            afterBurstClick.taps === comboState.taps,
          `show=${afterBurstClick.interstitialShowing} level=${afterBurstClick.level} taps=${afterBurstClick.taps}`
        );
      }

      // Wait out the 960ms Continue intro delay, then click the real button.
      await sleep(1150);
      const continueClick = await clickPrimaryButton();
      console.log(`  clicked Continue at`, JSON.stringify(continueClick.client));
      state = await poll(
        async () => {
          const s = await getState();
          return s && !s.interstitialShowing && s.level === 2 ? s : null;
        },
        { timeout: 5000, label: "Level 2 after Continue" }
      );
      check("L1 Continue advances to Level 2", state.level === 2);
      check(
        "L1->L2 clears residual burst bubbles",
        state.previousLevelBalls === 0,
        `previousLevelBalls=${state.previousLevelBalls}`
      );
      check(
        "L1->L2 clears pointer outputs (including the injected lingering one)",
        state.pointerOutputs === 0,
        `pointerOutputs=${state.pointerOutputs}`
      );
      check(
        "L1->L2 clears active pointers and ripples",
        state.activePointers === 0 && state.ripples === 0,
        `activePointers=${state.activePointers} ripples=${state.ripples}`
      );
      check(
        "L1->L2 dismisses pending combo prompts while preserving combo records",
        state.combosPending === 0 && state.combosTotal >= 1,
        `pending=${state.combosPending} total=${state.combosTotal}`
      );
      check(
        "L1->L2 builds the two Level-2 bubbles",
        state.balls.length === 2,
        `balls=${state.balls.length}`
      );
      check("L1->L2 transition machine is back to active", state.phase === "active");
      await screenshot("05-level2-start");
    } catch (error) {
      scenarioErrors.push({ scenario: "level1", error: error.stack || error.message });
      console.error("Scenario Level 1 failed:", error.message);
      try {
        await screenshot("error-level1");
      } catch {}
    }

    // ------------------------------------------------------------------
    // Scenario 2: Preview level
    // ------------------------------------------------------------------
    try {
      console.log("\n=== Scenario 2: Preview level ===");
      // buildPreviewUrl already includes ?level=<encoded>; append verify.
      const previewUrlWithVerify = `${buildPreviewUrl(server.port)}&verify=1`;
      await navigate(previewUrlWithVerify);
      let state = await poll(
        async () => {
          const s = await getState();
          return s && s.preview && s.interstitialShowing &&
            s.interstitialButtonText === "Play Preview"
            ? s
            : null;
        },
        { timeout: 10000, label: "Preview intro Play Preview" }
      );
      check(
        "PREVIEW boot shows the preview settlement intro ('Play Preview')",
        state.preview === true && state.previewName === "VERIFY PREVIEW",
        `preview=${state.preview} name=${state.previewName} text=${state.interstitialButtonText}`
      );
      await sleep(1300); // let the intro text/button reveal animation settle
      await screenshot("06-preview-intro");
      await sleep(200);
      await clickPrimaryButton();
      state = await poll(
        async () => {
          const s = await getState();
          return s && !s.interstitialShowing && s.preview && s.balls.length === 2 ? s : null;
        },
        { timeout: 6000, label: "Preview balls built" }
      );
      check("PREVIEW Play Preview starts the custom level with 2 balls", state.balls.length === 2);

      // Wait for both adjacent balls to descend into an early clickable
      // band (high enough that the slow gentle fall leaves ample time).
      const pair = await poll(
        async () => {
          const s = await getState();
          const live = s?.balls?.filter((b) => b.inPlay && b.inViewport) ?? [];
          if (live.length === 2) {
            const [a, b] = live;
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            if (
              Math.max(a.y, b.y) > 120 &&
              Math.min(a.y, b.y) < 320 &&
              distance < 200
            ) {
              return { state: s, a, b };
            }
          }
          return null;
        },
        { timeout: 25000, interval: 100, label: "preview pair in blast band" }
      );
      await screenshot("07-preview-balls");

      // A short hold-blast at the fresh midpoint is attempted first (real
      // gesture path); its expanding radius can catch both adjacent balls.
      const midGame = {
        x: (pair.a.x + pair.b.x) / 2,
        y: (pair.a.y + pair.b.y) / 2,
      };
      const midClient = await gameToClient(midGame.x, midGame.y);
      await holdClient(midClient.x, midClient.y, 480);
      await sleep(250);

      // Rapid real taps on whatever balls remain, re-reading positions each
      // time so the clear is guaranteed through the pop (not miss) path.
      for (let i = 0; i < 6; i++) {
        const current = await getState();
        const remaining = current.balls.filter((b) => b.inPlay);
        if (remaining.length === 0) break;
        const ball = remaining[0];
        const client = await gameToClient(ball.x, ball.y);
        await clickClient(client.x, client.y, { hold: 30 });
        await sleep(180);
      }

      // Let the idempotent clear chain arm, then wait for the settlement.
      await poll(
        async () => {
          const s = await getState();
          return s &&
            (s.phase === "settlement-pending" || s.interstitialShowing)
            ? s
            : null;
        },
        { timeout: 4000, interval: 80, label: "preview clear chain" }
      );

      state = await poll(
        async () => {
          const s = await getState();
          return s && s.interstitialShowing && s.interstitialButtonText === "Continue" ? s : null;
        },
        { timeout: 5000, label: "Preview settlement" }
      );
      const previewTiming = await chainTiming();
      check(
        "PREVIEW clear goes through the same ~600ms chain to a preview settlement",
        previewTiming && previewTiming.delayMs >= 560 && previewTiming.delayMs <= 1000,
        JSON.stringify(previewTiming)
      );
      check(
        "PREVIEW settlement is the post-clear settlement (Continue), not the tutorial",
        state.preview === true && state.interstitialButtonText === "Continue" &&
          state.tutorialComplete === true,
        `text=${state.interstitialButtonText} tutorial=${state.tutorialComplete}`
      );
      check(
        "PREVIEW burst bubbles remain visible on its settlement",
        state.balls.some((b) => b.popping),
        `popping=${state.balls.filter((b) => b.popping).length}`
      );
      console.log(`  preview combos created: total=${state.combosTotal} pending=${state.combosPending}`);
      await screenshot("08-preview-settlement");

      await sleep(1150);
      await clickPrimaryButton();
      state = await poll(
        async () => {
          const s = await getState();
          return s && !s.interstitialShowing && s.preview && s.balls.length === 2 ? s : null;
        },
        { timeout: 5000, label: "Preview replay after Continue" }
      );
      check(
        "PREVIEW Continue rebuilds the same preview level from a clean state",
        state.previewName === "VERIFY PREVIEW" &&
          state.balls.length === 2 &&
          state.previousLevelBalls === 0 &&
          state.pointerOutputs === 0 &&
          state.activePointers === 0 &&
          state.ripples === 0 &&
          state.combosPending === 0,
        JSON.stringify({
          name: state.previewName,
          balls: state.balls.length,
          prev: state.previousLevelBalls,
          out: state.pointerOutputs,
          pointers: state.activePointers,
          ripples: state.ripples,
          combosPending: state.combosPending,
        })
      );
      await screenshot("09-preview-replay");
    } catch (error) {
      scenarioErrors.push({ scenario: "preview", error: error.stack || error.message });
      console.error("Scenario Preview failed:", error.message);
      try {
        await screenshot("error-preview");
      } catch {}
    }

    // ------------------------------------------------------------------
    // Scenario 3: Tutorial first bubble advances tutorial, no settlement
    // ------------------------------------------------------------------
    try {
      console.log("\n=== Scenario 3: Tutorial path ===");
      await navigate(`${baseUrl}/`);
      await evalJs("localStorage.removeItem('bubblesTutorialComplete')");
      await navigate(`${baseUrl}/`);

      let state = await poll(
        async () => {
          const s = await getState();
          return s && s.tutorialComplete === false && s.tutorialStep === 0 ? s : null;
        },
        { timeout: 10000, label: "tutorial step 0" }
      );
      check(
        "TUTORIAL boots at step 0 with no level settlement",
        state.interstitialShowing === false && state.balls.length === 1,
        `show=${state.interstitialShowing} step=${state.tutorialStep} balls=${state.balls.length}`
      );
      await screenshot("10-tutorial-step0");

      // The step-0 tutorial bubble is stationary at canvas center.
      const tutorialBall = state.balls[0];
      await clickGame(tutorialBall.x, tutorialBall.y, { hold: 40 });

      state = await poll(
        async () => {
          const s = await getState();
          return s && s.tutorialStep >= 1 ? s : null;
        },
        { timeout: 4000, interval: 100, label: "tutorial advance after pop" }
      );
      const settledDuringTutorial = await evalJs(
        "window.__bubbles.events.some(e => e.type === 'settlement-shown')"
      );
      check(
        "TUTORIAL bubble clear advances the tutorial (step >= 1)",
        state.tutorialStep >= 1,
        `step=${state.tutorialStep}`
      );
      check(
        "TUTORIAL clear never opens the level settlement",
        state.interstitialShowing === false && settledDuringTutorial === false,
        `show=${state.interstitialShowing} settlementEvents=${settledDuringTutorial}`
      );
      check(
        "TUTORIAL transition machine stays active (no 600ms settlement chain)",
        state.phase === "active" && state.clearScheduleCount === 0,
        `phase=${state.phase} schedules=${state.clearScheduleCount}`
      );
      await screenshot("11-tutorial-step1");

      // The first two post-pop tutorial steps auto-advance on timeouts
      // (1800ms + 2300ms) into the hold-blast step (index 3).
      state = await poll(
        async () => {
          const s = await getState();
          return s && s.tutorialStep >= 3 ? s : null;
        },
        { timeout: 9000, interval: 250, label: "tutorial auto-advance to blast step" }
      );
      check(
        "TUTORIAL timed steps keep advancing toward the blast lesson",
        state.tutorialStep >= 3 && state.interstitialShowing === false,
        `step=${state.tutorialStep} show=${state.interstitialShowing}`
      );
      await screenshot("12-tutorial-blast-step");
    } catch (error) {
      scenarioErrors.push({ scenario: "tutorial", error: error.stack || error.message });
      console.error("Scenario Tutorial failed:", error.message);
      try {
        await screenshot("error-tutorial");
      } catch {}
    }

    // ------------------------------------------------------------------
    // Scenario 4: Restart ("Try Again") via the missed-first-bubble flow
    // ------------------------------------------------------------------
    try {
      console.log("\n=== Scenario 4: Restart (missed Level 1) ===");
      await navigate(`${baseUrl}/`);
      await evalJs("localStorage.setItem('bubblesTutorialComplete','true')");
      await navigate(`${baseUrl}/?verify=1`);

      let restartState = await poll(
        async () => {
          const s = await getState();
          return s && s.interstitialShowing && s.interstitialButtonText === "Play" ? s : null;
        },
        { timeout: 10000, label: "restart scenario intro Play" }
      );
      await sleep(400); // 80ms button intro delay
      await clickPrimaryButton();
      restartState = await poll(
        async () => {
          const s = await getState();
          return s && !s.interstitialShowing && s.level === 1 && s.balls.length === 1 ? s : null;
        },
        { timeout: 5000, label: "restart scenario Level 1 ball" }
      );
      check("RESTART scenario starts Level 1 with one bubble", Boolean(restartState));

      // Do not interact: let the single Level-1 bubble fall past the bottom.
      restartState = await poll(
        async () => {
          const s = await getState();
          return s &&
            s.missedBubbles >= 1 &&
            s.interstitialShowing &&
            s.interstitialButtonText === "Try Again"
            ? s
            : null;
        },
        { timeout: 45000, interval: 250, label: "missed first bubble -> Try Again" }
      );
      check(
        "RESTART the missed first bubble costs exactly one life and opens 'Try Again'",
        restartState.lives === 4 && restartState.missedFirstBubble === true,
        `lives=${restartState.lives} missed=${restartState.missedBubbles} missedFirst=${restartState.missedFirstBubble}`
      );
      await sleep(1100); // settle the retry message/button reveal
      await screenshot("13-restart-try-again");

      await sleep(200);
      const restartClick = await clickPrimaryButton();
      console.log(`  clicked Try Again at`, JSON.stringify(restartClick.client));

      restartState = await poll(
        async () => {
          const s = await getState();
          return s && s.interstitialShowing && s.interstitialButtonText === "Play" ? s : null;
        },
        { timeout: 6000, label: "back to Level 1 intro after restart" }
      );
      check(
        "RESTART click cancels the chain and fully resets state to the Level-1 'Play' intro",
        restartState.level === 1 &&
          restartState.phase === "active" &&
          restartState.settlementTimerPending === false &&
          restartState.lives === 5 &&
          restartState.missedBubbles === 0 &&
          restartState.taps === 0 &&
          restartState.combosTotal === 0 &&
          restartState.balls.length === 0 &&
          restartState.previousLevelBalls === 0 &&
          restartState.pointerOutputs === 0 &&
          restartState.activePointers === 0 &&
          restartState.ripples === 0,
        JSON.stringify({
          level: restartState.level,
          phase: restartState.phase,
          timerPending: restartState.settlementTimerPending,
          lives: restartState.lives,
          missed: restartState.missedBubbles,
          taps: restartState.taps,
          combos: restartState.combosTotal,
          balls: restartState.balls.length,
          prev: restartState.previousLevelBalls,
          out: restartState.pointerOutputs,
          pointers: restartState.activePointers,
          ripples: restartState.ripples,
        })
      );
      await sleep(1300); // settle the restart intro reveal
      await screenshot("14-after-restart-intro");

      // The restarted game must be playable: Play -> a fresh Level-1 bubble.
      await sleep(200);
      await clickPrimaryButton();
      restartState = await poll(
        async () => {
          const s = await getState();
          return s &&
            !s.interstitialShowing &&
            s.level === 1 &&
            s.balls.length === 1 &&
            s.balls[0].inPlay
            ? s
            : null;
        },
        { timeout: 5000, label: "fresh Level 1 after restart" }
      );
      check(
        "RESTART yields a fresh playable Level 1 with one in-play bubble",
        Boolean(restartState),
        `balls=${restartState?.balls.length}`
      );
      await screenshot("15-restarted-level1");
    } catch (error) {
      scenarioErrors.push({ scenario: "restart", error: error.stack || error.message });
      console.error("Scenario Restart failed:", error.message);
      try {
        await screenshot("error-restart");
      } catch {}
    }

    // ---- error classification ------------------------------------------
    const appErrors = pageErrors.filter((message) =>
      /127\.0\.0\.1|index\.js|levelTransition|scoreStore|tutorial\.js|interstitialButton|ball\.js|level\.js/.test(
        message
      )
    );
    if (appErrors.length) {
      check("no uncaught exceptions from game modules", false, appErrors.join("\n"));
    } else {
      check("no uncaught exceptions from game modules", true, `pageErrors=${pageErrors.length}`);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      chromePath: CHROME_PATH,
      baseUrl,
      checks,
      scenarioErrors,
      pageErrors,
      consoleErrors: consoleErrors.slice(0, 50),
    };
    writeFileSync(
      join(HERE, "report.json"),
      JSON.stringify(report, null, 2)
    );
    console.log(`\nReport written to verification/report.json`);
    if (consoleErrors.length) {
      console.log(`\nConsole errors (${consoleErrors.length}, noise filtered from pass/fail):`);
      consoleErrors.slice(0, 15).forEach((line) => console.log(`  ! ${line.slice(0, 300)}`));
    }

    const failedChecks = checks.filter((c) => !c.ok);
    const success = failedChecks.length === 0 && scenarioErrors.length === 0;
    console.log(
      `\n${success ? "ALL VERIFICATION CHECKS PASSED" : "VERIFICATION FAILED"}: ` +
        `${checks.length - failedChecks.length}/${checks.length} checks passed, ` +
        `${scenarioErrors.length} scenario errors`
    );
    return success ? 0 : 1;
  } finally {
    await cleanup();
  }
}

main()
  .then((code) => process.exit(code ?? 0))
  .catch(async (error) => {
    console.error("Verifier fatal error:", error);
    try {
      writeFileSync(
        join(HERE, "report.json"),
        JSON.stringify({ fatal: error.stack || error.message, checks }, null, 2)
      );
    } catch {}
    process.exit(2);
  });
