# Framework behavior tests

Two checks for `lib/game-framework.js` covering pause/resume timing, spatial
grid consistency, and audio lifecycle.

## Browser page (manual)

Open `tools/framework-behavior-test.html` directly in a browser — no server
needed. It renders three probe blocks and buttons for pause, resume, sound,
and grid checks, logging PASS/FAIL lines.

Watch the blue block: pause, wait several seconds, then resume. It must
continue from where it stopped rather than jumping forward.

## Headless (automated)

```bash
node tools/framework-behavior-test.js      # Node-side unit checks (no browser)
node tools/framework-browser-test.js       # Drives the HTML page via CDP
```

The browser script launches Chrome or Edge headless on a free port and drives
the page through the DevTools protocol. Override the binary with
`BROWSER_PATH`, or pin the debug port with `CHROME_PORT`.

Requires Node 18+ (global `WebSocket` and `fetch`-era built-ins).
