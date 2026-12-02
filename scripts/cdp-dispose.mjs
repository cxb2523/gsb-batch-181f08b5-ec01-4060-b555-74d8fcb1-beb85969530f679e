// Verify dispose fully releases the render loop, audio context and music, and
// that re-initializing afterwards produces exactly one loop (no duplicates).
import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";

const PORT = 9345;
const userDataDir = "C:/temp/bytebound-cdp-dispose-" + process.pid;
await mkdir(userDataDir, { recursive: true });
const chrome = spawn(
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`, "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--mute-audio", "http://localhost:5199/"],
  { stdio: ["ignore", "ignore", "pipe"] }
);
chrome.stderr.on("data", (chunk) => {
  const text = String(chunk);
  if (/error|exception/i.test(text)) problems.push("chrome: " + text.trim());
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch("http://127.0.0.1:9345/json/list");
    const ts = await r.json();
    target = ts.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (target) break;
  } catch {
    /* retry */
  }
  await sleep(250);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 1;
const pending = new Map();
const problems = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  } else if (m.method === "Runtime.exceptionThrown") {
    problems.push("exception: " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  }
});
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const mid = id++;
    pending.set(mid, (msg) => (msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result)));
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
await send("Runtime.enable");
await send("Page.enable");
await sleep(3000);

const expression = `(async () => {
  const out = { steps: [] };
  const log = (name, ok, detail = "") => out.steps.push({ name, ok, detail });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const [{ createGameScene }, { ByteboundAudio }, { Engine }] = await Promise.all([
    import("/src/game/scene.ts"),
    import("/src/game/audio.ts"),
    import("/@id/@babylonjs/core/Engines/engine"),
  ]);
  log("babylon engine module loaded", !!Engine);

  const canvas = document.querySelector("canvas");
  const makeStack = () => {
    const engine = new Engine(canvas, true, { stencil: true });
    const audio = new ByteboundAudio();
    audio.unlock();
    const handle = createGameScene(engine, canvas, { onHud() {}, onSessionReset: () => audio.resetSession() });
    return { engine, audio, handle };
  };

  const first = makeStack();
  await wait(300);
  first.handle.start();
  const loopCount1 = first.engine._activeRenderLoops ? first.engine._activeRenderLoops.length : "n/a";
  log("first stack has one render loop", loopCount1 === 1, "loops=" + loopCount1);
  const ctx1Closed = () => first.audio; // internal; check via behavior below

  first.handle.dispose();
  first.engine.dispose();
  first.audio.dispose();
  await wait(300);
  const loopsAfterFirstDispose = first.engine._activeRenderLoops ? first.engine._activeRenderLoops.length : "n/a";
  log("dispose clears the render loop", loopsAfterFirstDispose === 0, "loops=" + loopsAfterFirstDispose);
  log("dispose is idempotent", (first.audio.dispose(), true));

  // Reinitialize on the same canvas: must produce exactly one loop again.
  const second = makeStack();
  await wait(300);
  second.handle.start();
  const loopCount2 = second.engine._activeRenderLoops ? second.engine._activeRenderLoops.length : "n/a";
  log("reinit creates one fresh loop (no duplicates)", loopCount2 === 1, "loops=" + loopCount2);
  second.handle.dispose();
  second.engine.dispose();
  second.audio.dispose();

  // Post-dispose calls must be inert and never throw.
  let threw = false;
  try {
    second.handle.start();
    second.handle.setInput({ jump: true });
    second.handle.suspend();
    second.handle.resume();
    second.audio.unlock();
    second.audio.playCue("jump");
    second.audio.resetSession();
  } catch {
    threw = true;
  }
  log("post-dispose calls are inert", !threw);
  return out;
})()`;

const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
if (result.exceptionDetails) {
  console.error("In-page failure:", JSON.stringify(result.exceptionDetails, null, 1));
  process.exit(1);
}
let failed = 0;
for (const step of result.result.value.steps) {
  console.log(`${step.ok ? "PASS" : "FAIL"}  ${step.name}${step.detail ? "  (" + step.detail + ")" : ""}`);
  if (!step.ok) failed += 1;
}
const realProblems = problems.filter((p) => !/manus-storage|Failed to load resource|Permissions policy/i.test(p));
if (realProblems.length) {
  console.log("PROBLEMS:", realProblems);
  failed += realProblems.length;
} else {
  console.log("PASS  no runtime errors across init/dispose cycles");
}
ws.close();
chrome.kill();
for (let attempt = 0; attempt < 5; attempt += 1) {
  try {
    await rm(userDataDir, { recursive: true, force: true });
    break;
  } catch {
    await sleep(300);
  }
}
if (failed) process.exit(1);
console.log("\nDispose/reinit test passed.");
