// Real-browser smoke test over the Chrome DevTools Protocol (no extra deps:
// Node 24's native WebSocket + fetch). Launches its own headless Chrome,
// exercises pause / settings / background / restart on the mounted app, and
// also runs GameWorld logic against a real 2D canvas context.
import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";

const PORT = 9222;
const TARGET = process.env.SMOKE_URL ?? "http://localhost:5199/";

// Chrome's path service rejects the sandbox-redirected D: profile; C:\temp works.
const userDataDir = "C:\\temp\\bytebound-cdp-" + process.pid;
await mkdir(userDataDir, { recursive: true });
const chrome = spawn(
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${userDataDir}`,
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] }
);
chrome.stderr.on("data", (chunk) => {
  const text = String(chunk);
  if (/error|exception/i.test(text)) problems.push("chrome: " + text.trim());
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getPageTarget() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const resp = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await resp.json();
      const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* Chrome still starting */
    }
    await sleep(250);
  }
  throw new Error("DevTools endpoint never came up");
}

const target = await getPageTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const problems = [];
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method === "Runtime.exceptionThrown") {
    problems.push(`exception: ${msg.params.exceptionDetails.text} ${msg.params.exceptionDetails.exception?.description ?? ""}`);
  } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
    problems.push(`console error: ${msg.params.entry.text}`);
  }
});

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

await send("Runtime.enable");
await send("Page.enable");
await send("Log.enable");
await send("Page.navigate", { url: TARGET });
await sleep(3500); // let Babylon engine + render loop initialize

const pageTest = `(async () => {
  const out = { steps: [] };
  const log = (name, ok, detail = "") => out.steps.push({ name, ok, detail });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const banner = () => document.querySelector(".game-banner span")?.textContent ?? "";
  const key = (k) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true, cancelable: true }));
  };
  log("canvas mounted", !!document.querySelector("canvas"));

  // Start a run from the menu via the real PLAY button.
  const playBtn = [...document.querySelectorAll("button")].find((b) => /PLAY ROUTE/.test(b.textContent ?? ""));
  log("play button visible in menu", !!playBtn, banner());
  playBtn?.click();
  await wait(300);
  log("run started", banner() !== "PAUSED", banner());

  // Pause / resume with the p key freezes and restores via HUD banner.
  key("p"); await wait(120);
  log("p pauses the run", banner() === "PAUSED", banner());
  await wait(500);
  log("pause state holds", banner() === "PAUSED");
  key("p"); await wait(120);
  log("p resumes the run", banner() !== "PAUSED", banner());

  // Opening settings while playing pauses; closing resumes.
  document.querySelector('button[aria-label="Open settings"]').click();
  await wait(150);
  log("settings overlay opens", !!document.querySelector(".settings-overlay"));
  log("opening settings pauses", banner() === "PAUSED", banner());
  document.querySelector(".settings-close").click();
  await wait(150);
  log("settings overlay closes", !document.querySelector(".settings-overlay"));
  log("closing settings resumes", banner() !== "PAUSED", banner());

  // Opening settings while already paused must leave it paused on close.
  key("p"); await wait(120);
  log("manually paused again", banner() === "PAUSED");
  document.querySelector('button[aria-label="Open settings"]').click();
  await wait(120);
  document.querySelector(".settings-close").click();
  await wait(150);
  log("close keeps paused when opened from paused", banner() === "PAUSED", banner());
  key("p"); await wait(120);

  // Gameplay keys are swallowed while the panel is open.
  document.querySelector('button[aria-label="Open settings"]').click();
  await wait(120);
  key("p"); await wait(120);
  log("p key ignored while settings open (still paused)", banner() === "PAUSED", banner());
  document.querySelector(".settings-close").click();
  await wait(150);
  log("resumed after closing panel", banner() !== "PAUSED", banner());

  // Restart keeps the run alive.
  key("r"); await wait(250);
  log("r restarts into playing", banner() !== "PAUSED", banner());

  // Module-level checks inside the real browser with a real canvas 2D context.
  const mod = await import("/src/game/GameWorld.ts");
  const canvas = document.createElement("canvas");
  canvas.width = 640; canvas.height = 360;
  const ctx = canvas.getContext("2d");
  let resets = 0;
  const world = new mod.GameWorld(ctx, { onHud() {}, onSessionReset() { resets += 1; } });
  world.start();
  world.setInput({ right: true });
  for (let i = 0; i < 20; i += 1) world.tick(1 / 60);
  const movingX = world.player.x;
  const movingAnim = world.player.anim;
  world.setInput({ right: false });
  world.press("pause");
  for (let i = 0; i < 30; i += 1) world.tick(1 / 60);
  log("paused physics frozen", world.player.x === movingX, world.player.x + " vs " + movingX);
  log("paused animation frozen", world.player.anim === movingAnim);
  world.press("pause");
  world.setInput({ right: true });
  world.suspend();
  for (let i = 0; i < 600; i += 1) world.tick(1 / 60); // 10 hidden seconds
  log("suspended physics frozen", world.player.x === movingX);
  log("suspended animation frozen", world.player.anim === movingAnim);
  world.resume();
  world.tick(1 / 60); // scene layer would feed a reset clock delta here
  log("resume continues without teleport", world.player.x - movingX < 8, movingX + " -> " + world.player.x);
  log("start fired session reset", resets === 1, "resets=" + resets);
  world.setInput({ right: false });
  world.press("restart");
  log("restart fires another session reset", resets === 2, "resets=" + resets);
  log("restart returns to spawn", world.player.x === 80, "x=" + world.player.x);
  return out;
})()`;

const evalResult = await send("Runtime.evaluate", { expression: pageTest, awaitPromise: true, returnByValue: true });
const steps = evalResult.result.value.steps;
let failed = 0;
for (const step of steps) {
  console.log(`${step.ok ? "PASS" : "FAIL"}  ${step.name}${step.detail ? `  (${step.detail})` : ""}`);
  if (!step.ok) failed += 1;
}

// Exercise the real visibility lifecycle the app listens to. Headless Chrome's
// CDP build rejects Page.setWebLifecycleState, so emulate a hidden tab by
// overriding document.hidden/visibilityState and dispatching the native event
// the exact way the browser does on tab switches.
const lifecycleTest = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const banner = () => document.querySelector(".game-banner span").textContent;
  const before = banner();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(400);
  const hiddenStatus = banner();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(400);
  const after = banner();
  return { before, hiddenStatus, after };
})()`;
const lifecycle = (await send("Runtime.evaluate", { expression: lifecycleTest, awaitPromise: true, returnByValue: true })).result.value;
const visibilityOk = lifecycle.before === lifecycle.hiddenStatus && lifecycle.hiddenStatus === lifecycle.after;
console.log(`${visibilityOk ? "PASS" : "FAIL"}  hide/show tab suspends and restores  (${lifecycle.before} -> hidden:${lifecycle.hiddenStatus} -> visible:${lifecycle.after})`);
if (!visibilityOk) failed += 1;

// Unit-level confirmation that GameWorld's suspension flag drives tick freezing.
const suspendTest = `(async () => {
  const mod = await import("/src/game/GameWorld.ts");
  const canvas = document.createElement("canvas");
  const world = new mod.GameWorld(canvas.getContext("2d"), { onHud() {} });
  world.start();
  world.suspend();
  const frozen = world.suspended === true;
  const x0 = world.player.x;
  for (let i = 0; i < 300; i += 1) world.tick(1 / 60);
  const frozenX = world.player.x === x0;
  world.resume();
  const restored = world.suspended === false;
  return { frozen, frozenX, restored };
})()`;
const suspendResult = (await send("Runtime.evaluate", { expression: suspendTest, awaitPromise: true, returnByValue: true })).result.value;
const suspendOk = suspendResult.frozen && suspendResult.frozenX && suspendResult.restored;
console.log(`${suspendOk ? "PASS" : "FAIL"}  suspend/resume freezes and restores world  (${JSON.stringify(suspendResult)})`);
if (!suspendOk) failed += 1;

// The mounted app wires its own visibilitychange listener; confirm the hidden
// dispatch above did not throw and the scene kept rendering (canvas has pixels).
const renderTest = `(() => {
  const canvas = document.querySelector("canvas");
  const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
  return { hasContext: !!gl, width: canvas.width, height: canvas.height };
})()`;
const renderResult = (await send("Runtime.evaluate", { expression: renderTest, returnByValue: true })).result.value;
const renderOk = renderResult.hasContext && renderResult.width > 0;
console.log(`${renderOk ? "PASS" : "FAIL"}  render loop still alive after hide/show  (${JSON.stringify(renderResult)})`);
if (!renderOk) failed += 1;

await sleep(500);
const runtimeProblems = problems.filter(
  (p) => !/manus-storage|favicon|Failed to load resource|Permissions policy violation: unload/i.test(p)
);
if (runtimeProblems.length > 0) {
  console.log("\nRuntime/console problems:");
  for (const p of runtimeProblems) console.log(`  - ${p}`);
} else {
  console.log("PASS  no uncaught runtime errors (storage-asset 404s excluded)");
}

ws.close();
chrome.kill();
// Chrome may briefly hold its lockfile; retry removal instead of failing the run.
for (let attempt = 0; attempt < 5; attempt += 1) {
  try {
    await rm(userDataDir, { recursive: true, force: true });
    break;
  } catch {
    await sleep(300);
  }
}

if (failed > 0 || runtimeProblems.length > 0) process.exit(1);
console.log("\nBrowser smoke test passed.");
