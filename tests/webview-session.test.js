/*
 * Deterministic tests for the session-based webview flow in js/script.js.
 *
 * Runs under plain Node (no dependencies). A minimal fake DOM reproduces the
 * browser semantics the glue code relies on:
 *   - iframe.contentWindow with its own event listeners and document
 *   - window.addEventListener("message") and cross-frame postMessage routing
 *   - DOMContentLoaded dispatch
 *   - parent/child node management
 *
 * The same suite runs against the inline glue extracted from index.html so
 * the two copies cannot drift apart.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const REPO_ROOT = path.resolve(__dirname, "..");

// --------------------------------------------------------------------------
// Fake DOM
// --------------------------------------------------------------------------

class FakeEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    const set = this._listeners.get(type);
    if (set) set.delete(fn);
  }
  listenerCount(type) {
    const set = this._listeners.get(type);
    return set ? set.size : 0;
  }
  dispatchEvent(event) {
    const set = this._listeners.get(event.type);
    if (set) for (const fn of Array.from(set)) fn.call(this, event);
  }
}

class FakeDocument {
  constructor(win) {
    this._win = win;
    this._elements = new Map();
    this._open = false;
    this.written = "";
    // Real documents always expose a documentElement; iframe contentWindow
    // access relies on it existing.
    this.documentElement = new FakeElement("html");
    this.readyState = "loading";
  }
  open() {
    this._open = true;
    this.written = "";
  }
  write(s) {
    this.written += String(s);
  }
  close() {
    this._open = false;
    // Default stays "loading": Node tests drive load completion explicitly
    // via markFrameLoaded()/DOMContentLoaded so the pre-load script queueing
    // path remains deterministic. The browser acceptance page covers the real
    // behavior, where document.write frames reach "complete" immediately.
    this.readyState = "loading";
  }
  getElementById(id) {
    // Both the host document and frame documents share this lookup; ids are
    // unique enough for the elements under test, and instances stay stable.
    if (!this._elements.has(id)) {
      this._elements.set(id, new FakeElement("div", id));
    }
    return this._elements.get(id);
  }
  createElement(tag) {
    if (tag === "iframe") return new FakeIframe();
    return new FakeElement(tag);
  }
}

class FakeElement extends FakeEventTarget {
  constructor(tagName, id) {
    super();
    this.tagName = tagName;
    this.id = id || "";
    this.style = {};
    this.parentNode = null;
    this.childNodes = [];
    this.classList = {
      _classes: new Set(),
      add: (c) => this.classList._classes.add(c),
      contains: (c) => this.classList._classes.has(c),
    };
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.childNodes.indexOf(child);
    if (i === -1) throw new Error("removeChild: node is not a child");
    this.childNodes.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  focus() {
    this.focused = true;
  }
}

class FakeIframe extends FakeElement {
  constructor() {
    super("iframe");
    this.allowtransparency = false;
    this.contentWindow = new FakeWindow(this);
  }
}

class FakeWindow extends FakeEventTarget {
  constructor(ownerIframe) {
    super();
    this._owner = ownerIframe;
    this.document = new FakeDocument(this);
  }
  // postMessage from the host page targets this frame. Deliver both to the
  // frame's own "message" listeners (what a real iframe page would receive)
  // and, for source tracking, the event carries this window as its source.
  postMessage(data) {
    const self = this;
    queueMicrotask(() => {
      self.dispatchEvent({ type: "message", data, source: self });
    });
  }
}

// The host (top) window.
class FakeHostWindow extends FakeEventTarget {
  constructor() {
    super();
    this.document = new FakeDocument(this);
    this.onmessage = null;
  }
  // Simulates an inner frame posting a message up to the host window.
  // A real MessageEvent always carries type "message"; normalize it here
  // so tests can pass lightweight {data, source} descriptors.
  _deliverMessage(event) {
    const normalized =
      event && event.type ? event : Object.assign({ type: "message" }, event);
    if (typeof this.onmessage === "function") this.onmessage(normalized);
    this.dispatchEvent(normalized);
  }
  postMessage() {
    // Host-side postMessage is not used by the glue; no-op for safety.
  }
}

let hostWindow = null;

// --------------------------------------------------------------------------
// Load a glue source into a sandboxed environment
// --------------------------------------------------------------------------

function loadGlue(glueSource) {
  hostWindow = new FakeHostWindow();

  const ccallLog = [];
  const timerQueue = [];
  const sandbox = {
    console,
    queueMicrotask,
    setTimeout: (fn) => {
      // Timers are queued so tests can deterministically flush the 100ms
      // focus-restore callback instead of racing the real event loop.
      timerQueue.push(fn);
      return timerQueue.length;
    },
    clearTimeout: () => {},
    TextDecoder,
    Math,
    Date,
    parseInt,
    isNaN,
    Uint8Array,
    matchMedia: () => ({ matches: false }),
    window: hostWindow,
    document: hostWindow.document,
    fetch: async () => ({ status: 404 }),
    FS: {
      open() {
        return { position: 0 };
      },
      llseek(stream, offset, whence) {
        stream.position = whence === 2 ? (sandbox.__fileBytes || []).length : offset;
      },
      read(stream, buf) {
        const bytes = sandbox.__fileBytes || [];
        let n = 0;
        while (stream.position < bytes.length && n < buf.length) {
          buf[n++] = bytes[stream.position++];
        }
        return n;
      },
      close() {},
      write() {},
    },
    // Emscripten helpers used elsewhere in script.js (not under test here)
    _malloc: () => 0,
    lengthBytesUTF8: () => 0,
    stringToUTF8: () => {},
  };
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(glueSource, sandbox, { filename: "glue.js" });

  // The glue declares its own `var Module = {...}`, which shadows any
  // pre-existing Module. Emscripten attaches ccall onto that object at
  // runtime, so install the recording stub on the declared object here.
  sandbox.Module.ccall = (name, ret, types, args) => {
    ccallLog.push({ name, args: args || [] });
  };

  return {
    sandbox,
    ccallLog,
    host: hostWindow,
    flushTimers() {
      while (timerQueue.length) timerQueue.shift()();
    },
    setFileBytes(bytes) {
      sandbox.__fileBytes = bytes;
    },
    setReadShouldThrow(flag) {
      if (flag) {
        sandbox.FS.open = () => {
          throw new Error("simulated FS.open failure");
        };
      } else {
        sandbox.FS.open = () => ({ position: 0 });
      }
    },
  };
}

function scriptJsSource() {
  return fs.readFileSync(path.join(REPO_ROOT, "js", "script.js"), "utf8");
}

function indexHtmlGlueSource() {
  const html = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
  // The first inline block contains nested "</script>" strings, so a
  // non-greedy match would truncate. Collect every block and pick the one
  // that actually contains the webview glue.
  const re = /<script type="text\/javascript">([\s\S]*?)<\/script>/g;
  let match;
  let block = null;
  while ((match = re.exec(html))) {
    if (match[1].indexOf("webViewOpen") !== -1) {
      block = match[1];
      break;
    }
  }
  if (!block) throw new Error("webview inline script block not found");
  // The block is indented to 10 spaces; dedent so it parses standalone.
  return block.replace(/\n {10}/g, "\n").replace(/^ {10}/, "");
}

// --------------------------------------------------------------------------
// Tiny assertion framework
// --------------------------------------------------------------------------

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log("  ✓ " + name);
  } else {
    failed++;
    failures.push(name + (detail ? " -> " + detail : ""));
    console.log("  ✗ " + name + (detail ? " -> " + detail : ""));
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

// Drives a fake frame to its loaded state: sets readyState and emits
// DOMContentLoaded, then flushes the poll timers the glue scheduled.
function markFrameLoaded(env, frameWindow) {
  frameWindow.document.readyState = "complete";
  frameWindow.dispatchEvent({ type: "DOMContentLoaded" });
  env.flushTimers();
}

// Drains any poll timers left scheduled by sessions a test abandoned, so
// they do not run against later test state.
function drainPollTimers(env) {
  env.flushTimers();
}

function evalMessages(win) {
  // Collect "eval:" messages delivered to an iframe window. The real webapp
  // page would execute them; here we just record what reached the frame.
  const received = [];
  win.addEventListener("message", (e) => {
    if (typeof e.data === "string" && e.data.startsWith("eval:")) {
      received.push(e.data.slice("eval:".length));
    }
  });
  return received;
}

// --------------------------------------------------------------------------
// Scenarios (mirrors the requested acceptance cases)
// --------------------------------------------------------------------------

async function runScenarios(label, getSource) {
  console.log("\n=== " + label + " ===");

  // --- T1: open then immediately close, before DOMContentLoaded ----------
  {
    const env = loadGlue(getSource());
    env.setFileBytes([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]); // "<html>"
    const content = env.host.document.getElementById("webview_content");

    env.sandbox.webViewOpen("/page1.html");
    const session = env.sandbox.webViewSession;
    check("T1 open creates a session", !!session);
    const iframe = session.iframe;
    check("T1 iframe attached to container", content.contains(iframe));
    check("T1 container visible", content.style.display === "block");
    check(
      "T1 DOMContentLoaded listener registered on frame",
      iframe.contentWindow.listenerCount("DOMContentLoaded") === 1
    );

    env.sandbox.webViewClose();
    check("T1 session cleared after close", env.sandbox.webViewSession === null);
    check("T1 iframe removed from DOM", iframe.parentNode === null);
    check(
      "T1 DOMContentLoaded listener detached",
      iframe.contentWindow.listenerCount("DOMContentLoaded") === 0
    );
    check("T1 container hidden", content.style.display === "none");
    env.flushTimers();
    check(
      "T1 focus restored via set_game_focus",
      env.ccallLog.some((c) => c.name === "set_game_focus" && c.args[0] === true)
    );

    // A late DOMContentLoaded from the dead frame must be harmless.
    let threw = false;
    try {
      iframe.contentWindow.dispatchEvent({ type: "DOMContentLoaded" });
    } catch (e) {
      threw = true;
    }
    check("T1 late DOMContentLoaded on closed frame does not throw", !threw);
  }

  // --- T2: repeated close is a no-op and never throws --------------------
  {
    const env = loadGlue(getSource());
    let threw = false;
    try {
      env.sandbox.webViewClose();
      env.sandbox.webViewClose();
    } catch (e) {
      threw = true;
    }
    check("T2 double close without open does not throw", !threw);
    env.flushTimers();
    check(
      "T2 close without open still restores focus",
      env.ccallLog.filter((c) => c.name === "set_game_focus").length === 2
    );
  }

  // --- T3: two pages opened in a row; old frame and queue are abandoned --
  {
    const env = loadGlue(getSource());
    env.setFileBytes([0x3c]);
    env.sandbox.webViewOpen("/a.html");
    const first = env.sandbox.webViewSession;
    const firstFrame = first.iframe;
    const firstWindow = firstFrame.contentWindow;
    const firstReceived = evalMessages(firstWindow);

    // Scripts queued while page A is still loading.
    env.sandbox.webViewExecuteJS("scriptA1");
    env.sandbox.webViewExecuteJS("scriptA2");
    check(
      "T3 scripts queued on first session",
      first.pendingScripts.length === 2
    );

    // Open page B before A's DOMContentLoaded.
    env.sandbox.webViewOpen("/b.html");
    const second = env.sandbox.webViewSession;
    const bWindow = second.iframe.contentWindow;
    const bReceived = evalMessages(bWindow);
    check("T3 new session created", second && second !== first);
    check("T3 first iframe detached", firstFrame.parentNode === null);
    check("T3 first session marked closed", first.closed === true);
    check(
      "T3 queued scripts of first session discarded",
      first.pendingScripts.length === 0
    );
    check(
      "T3 first frame listener detached",
      firstWindow.listenerCount("DOMContentLoaded") === 0
    );
    check(
      "T3 only current iframe remains in container",
      env.host.document
        .getElementById("webview_content")
        .childNodes.length === 1
    );

    // A's late DOMContentLoaded must not deliver its scripts anywhere.
    firstWindow.dispatchEvent({ type: "DOMContentLoaded" });
    await flushMicrotasks();
    check(
      "T3 stale frame's scripts never posted",
      firstReceived.length === 0
    );

    // B's load completes: nothing from A leaks into B.
    markFrameLoaded(env, bWindow);
    check("T3 second session reaches loaded state", second.domLoaded === true);

    env.sandbox.webViewExecuteJS("scriptB1");
    await flushMicrotasks();
    check(
      "T3 B iframe received only B's own script",
      JSON.stringify(bReceived) === JSON.stringify(["scriptB1"])
    );
    check(
      "T3 A's queued scripts never reached B either",
      !bReceived.includes("scriptA1") && !bReceived.includes("scriptA2")
    );
  }

  // --- T4: multiple scripts before load flush only into owning session ---
  {
    const env = loadGlue(getSource());
    env.setFileBytes([0x3c]);
    env.sandbox.webViewOpen("/p.html");
    const session = env.sandbox.webViewSession;
    const frameWindow = session.iframe.contentWindow;
    const received = evalMessages(frameWindow);

    env.sandbox.webViewExecuteJS("one");
    env.sandbox.webViewExecuteJS("two");
    env.sandbox.webViewExecuteJS("three");
    check("T4 three scripts queued", session.pendingScripts.length === 3);

    markFrameLoaded(env, frameWindow);
    check("T4 queue flushed on own load", session.pendingScripts.length === 0);
    await flushMicrotasks();
    check(
      "T4 all three delivered to owning iframe in order",
      JSON.stringify(received) === JSON.stringify(["one", "two", "three"])
    );

    // After load, scripts go straight to the same frame.
    env.sandbox.webViewExecuteJS("four");
    await flushMicrotasks();
    check(
      "T4 post-load script delivered immediately",
      received.length === 4 && received[3] === "four"
    );

    // Close, then an attempted execute must be dropped.
    env.sandbox.webViewClose();
    env.sandbox.webViewExecuteJS("after-close");
    await flushMicrotasks();
    check(
      "T4 execute after close does not reach removed frame",
      received.length === 4
    );
  }

  // --- T5: failed open rolls back and leaves no hanging state ------------
  {
    const env = loadGlue(getSource());
    env.setReadShouldThrow(true);
    let threw = false;
    try {
      env.sandbox.webViewOpen("/missing.html");
    } catch (e) {
      threw = true;
    }
    check("T5 open failure does not throw", !threw);
    check("T5 no session left behind", env.sandbox.webViewSession === null);
    const content = env.host.document.getElementById("webview_content");
    check("T5 no iframe left in container", content.childNodes.length === 0);
    // Read failure happens before any DOM is touched: no hidden container
    // state must be created and an already-hidden container stays hidden.
    check(
      "T5 container not shown after read failure",
      content.style.display !== "block"
    );
    check(
      "T5 error reported to game",
      env.ccallLog.some(
        (c) => c.name === "app_webview_message" &&
          String(c.args[0]).startsWith("error|open|")
      )
    );

    // The page must still be usable after the failure.
    env.setReadShouldThrow(false);
    env.setFileBytes([0x3c]);
    env.sandbox.webViewOpen("/retry.html");
    check("T5 open works again after failure", !!env.sandbox.webViewSession);
  }

  // --- T6: message listener registered once and source-filtered ----------
  {
    const env = loadGlue(getSource());
    env.setFileBytes([0x3c]);
    env.sandbox.webViewOpen("/x.html");
    env.sandbox.webViewOpen("/y.html");
    env.sandbox.webViewOpen("/z.html");
    check(
      "T6 single window message listener across opens",
      env.host.listenerCount("message") === 1
    );

    const live = env.sandbox.webViewSession;
    const liveWindow = live.iframe.contentWindow;
    // Message from the live iframe is forwarded.
    env.host._deliverMessage({ data: "hello-from-live", source: liveWindow });
    check(
      "T6 live frame message forwarded to game",
      env.ccallLog.some(
        (c) => c.name === "app_webview_message" && c.args[0] === "hello-from-live"
      )
    );

    // A foreign/old source (e.g. a detached frame) is dropped.
    const rogue = new FakeWindow(new FakeIframe());
    env.host._deliverMessage({ data: "rogue", source: rogue });
    check(
      "T6 foreign frame message is dropped",
      !env.ccallLog.some(
        (c) => c.name === "app_webview_message" && c.args[0] === "rogue"
      )
    );

    env.sandbox.webViewClose();
    env.host._deliverMessage({ data: "post-close", source: rogue });
    check(
      "T6 messages after close are dropped",
      !env.ccallLog.some(
        (c) => c.name === "app_webview_message" && c.args[0] === "post-close"
      )
    );
  }

  // --- T7: rapid open/close/open cycle keeps exactly one live frame ------
  {
    const env = loadGlue(getSource());
    env.setFileBytes([0x3c]);
    const content = env.host.document.getElementById("webview_content");
    let maxFrames = 0;
    const seenIds = new Set();
    for (let i = 0; i < 5; i++) {
      env.sandbox.webViewOpen("/cycle" + i + ".html");
      const cur = env.sandbox.webViewSession;
      seenIds.add(cur.id);
      maxFrames = Math.max(maxFrames, content.childNodes.length);
      if (i % 2 === 0) env.sandbox.webViewClose();
    }
    check("T7 never more than one iframe at a time", maxFrames === 1);
    check("T7 every open produced a unique session id", seenIds.size === 5);
    // Last iteration (i=4) closes, so the final state is fully torn down.
    check("T7 final state is closed", env.sandbox.webViewSession === null);
    check("T7 no iframe left in container", content.childNodes.length === 0);
    check("T7 container hidden at end", content.style.display === "none");

    // And an open after the storm works normally.
    env.sandbox.webViewOpen("/after.html");
    const live = env.sandbox.webViewSession;
    check("T7 open after rapid cycle works", !!live);
    check(
      "T7 exactly one iframe in container",
      content.childNodes.length === 1 && content.childNodes[0] === live.iframe
    );
  }
}

(async function main() {
  await runScenarios("js/script.js", scriptJsSource);
  await runScenarios("index.html inline glue", indexHtmlGlueSource);

  console.log("\n----------------------------------------");
  console.log("passed: " + passed + "   failed: " + failed);
  if (failed) {
    console.log("\nFAILURES:");
    for (const f of failures) console.log("  - " + f);
    process.exit(1);
  }
  console.log("ALL TESTS PASSED");
})();
