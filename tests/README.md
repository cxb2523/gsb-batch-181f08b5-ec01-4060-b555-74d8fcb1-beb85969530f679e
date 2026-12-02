# Webview session tests

These tests cover the session-based webview open / execute / close flow in
[`../js/script.js`](../js/script.js) (the same logic is inlined in
[`../index.html`](../index.html)).

## What they verify

- Opening a page and closing it again **before it finishes loading** removes
  the iframe, detaches its listener, discards its queued scripts and restores
  game focus.
- Opening **two different pages in a row** tears down the first session (iframe,
  listener, queued scripts) before the second is created; scripts queued for the
  first page can never reach the second.
- **Multiple scripts injected before load** stay bound to the session that
  requested them and flush into that frame (and only that frame), in order.
- Repeated close, open failure and execute-after-close never throw and leave no
  hanging iframe, listener or session.
- A single host `message` listener forwards only messages whose `source` is the
  currently live iframe; messages from old/foreign/closed frames are dropped.

## How to run

### 1. Deterministic Node suite (no dependencies, no browser)

```bash
node tests/webview-session.test.js
```

Runs every assertion against both `js/script.js` and the glue extracted from the
inline block in `index.html`, using a minimal fake DOM that models iframe
windows, `postMessage` and `DOMContentLoaded`.

### 2. Real browser verification

```bash
node tests/browser-runner.js
```

Generates a self-contained page that inlines the **real** `js/script.js` and
runs it in the system Chrome/Edge via `--headless --dump-dom` with virtual time,
so async/await, timers, real iframes, `document.write` and `postMessage` all run
in an actual browser. Set `BROWSER_PATH` to override the browser executable.

### 3. Interactive page over a static server

```bash
node tests/static-server.js          # serves http://localhost:8124
```

Then open
`http://localhost:8124/tests/webview-acceptance.html` and read the on-page
verdict, or click the manual Open A / Open B / Inject / Close buttons. The
browser console should show no uncaught exceptions.

## Files

| File | Purpose |
| --- | --- |
| `webview-session.test.js` | Dependency-free Node + fake-DOM suite (90 assertions, both glue copies). |
| `webview-acceptance.html` | Interactive real-browser page with manual controls. |
| `webview-scenarios.js` | Shared scenario driver used by the HTML page and headless runner. |
| `webview-stubs.js` | In-memory Emscripten stubs (`FS`, `Module.ccall`, slow-loading frames). |
| `browser-runner.js` | Drives the system Chrome/Edge headless via `--dump-dom` (no CDP needed). |
| `static-server.js` | Zero-dependency static file server. |

> Note on loading detection: current Chrome does not deliver `DOMContentLoaded`
> for an `about:blank` iframe populated with synchronous `document.write`; the
> document jumps straight to `readyState "complete"`. The glue therefore watches
> both the event and `readyState` (with a bounded fallback). The "slow" virtual
> pages in `webview-stubs.js` deliberately hold a frame in `loading` so the
> pre-load queueing path is exercised deterministically.
