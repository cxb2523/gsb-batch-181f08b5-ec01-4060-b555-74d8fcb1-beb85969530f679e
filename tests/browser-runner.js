/*
 * Headless real-browser verification without the DevTools/CDP protocol
 * (which is blocked in this environment). It:
 *
 *   1. generates a self-contained HTML page that inlines the REAL
 *      js/script.js together with the Emscripten stubs and scenario driver;
 *   2. launches the system Chrome/Edge with --headless --dump-dom and
 *      --virtual-time-budget so all async/await, timers, iframe loads and
 *      postMessage calls run to completion;
 *   3. parses the serialized DOM for the verdict and any failure lines.
 *
 * Only the single browser process spawned by this script is touched; it is
 * cleaned up via its own handle, never by a global process-name kill.
 */
"use strict";

const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const TESTS = __dirname;

const BROWSER_CANDIDATES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];

function findBrowser() {
  if (process.env.BROWSER_PATH && fs.existsSync(process.env.BROWSER_PATH)) {
    return process.env.BROWSER_PATH;
  }
  for (const candidate of BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("No Chrome/Edge found at expected paths.");
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function buildPage() {
  const stubs = read(path.join("tests", "webview-stubs.js"));
  const glue = read(path.join("js", "script.js"));
  const scenarios = read(path.join("tests", "webview-scenarios.js"));

  const driver = `
    (function () {
      var logEl = document.getElementById("log");
      var verdictEl = document.getElementById("verdict");
      var passed = 0, failed = 0;
      function line(text, cls) {
        var d = document.createElement("div");
        d.className = cls || "";
        d.textContent = text;
        logEl.appendChild(d);
      }
      function check(name, cond, detail) {
        if (cond) { passed++; line("PASS  " + name, "pass"); }
        else { failed++; line("FAIL  " + name + (detail ? " -> " + detail : ""), "fail"); }
      }
      WebviewTestEnv.installCcall();
      WebviewScenarios.run(WebviewTestEnv, { check: check, line: line })
        .then(function () {
          WebviewTestEnv.problems.forEach(function (p) {
            failed++;
            line("FAIL  " + p, "fail");
          });
          finish();
        })
        .catch(function (err) {
          failed++;
          line("FAIL  UNCAUGHT " + (err && err.stack ? err.stack : err), "fail");
          finish();
        });
      function finish() {
        verdictEl.setAttribute("data-verdict", failed === 0 ? "PASSED" : "FAILED");
        verdictEl.setAttribute("data-passed", String(passed));
        verdictEl.setAttribute("data-failed", String(failed));
        verdictEl.textContent =
          (failed === 0 ? "ALL PASSED" : failed + " FAILED") +
          " (passed=" + passed + ", failed=" + failed + ")";
      }
    })();
  `;

  return `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>webview dump run</title></head>
  <body>
    <div id="verdict" data-verdict="PENDING">PENDING</div>
    <div id="log"></div>
    <div id="canvas_border">
      <div id="play_content"></div>
      <canvas id="canvas" tabindex="-1"></canvas>
      <div id="gradient"></div>
      <div id="webview_content"></div>
    </div>
    <progress id="progress" value="0" max="100"></progress>
    <script>${stubs}<\/script>
    <script>${glue}<\/script>
    <script>${scenarios}<\/script>
    <script>${driver}<\/script>
  </body>
</html>`;
}

function runBrowser(browser, pagePath) {
  return new Promise((resolve, reject) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "drivemad-dump-"));
    const args = [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--user-data-dir=" + profile,
      "--virtual-time-budget=15000",
      "--dump-dom",
      "file:///" + pagePath.replace(/\\/g, "/"),
    ];
    const child = execFile(
      browser,
      args,
      { timeout: 90000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        try {
          fs.rmSync(profile, { recursive: true, force: true });
        } catch (cleanupErr) {
          /* best effort */
        }
        if (err) return reject(new Error(err.message + "\n" + stderr));
        resolve(stdout);
      }
    );
    // Safety net: only this spawned child is ever terminated.
    child.on("error", () => {});
  });
}

function extractAttr(dom, attr) {
  const m = dom.match(new RegExp('id="verdict"[^>]*' + attr + '="([^"]*)"'));
  return m ? m[1] : null;
}

(async function main() {
  const browser = findBrowser();
  const pagePath = path.join(TESTS, "_dump-page.html");
  fs.writeFileSync(pagePath, buildPage(), "utf8");

  let dom;
  try {
    console.log("Launching " + browser + " (headless dump-dom)");
    dom = await runBrowser(browser, pagePath);
  } finally {
    try {
      fs.rmSync(pagePath, { force: true });
    } catch (err) {
      /* best effort */
    }
  }

  const verdict = extractAttr(dom, "data-verdict");
  const passCount = extractAttr(dom, "data-passed");
  const failCount = extractAttr(dom, "data-failed");

  // Print the rendered scenario lines.
  const lines = dom
    .replace(/<[^>]+>/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  console.log("\n================ real-browser scenario output ================");
  for (const l of lines) {
    if (/^(PASS|FAIL|\[)/.test(l)) console.log(l);
  }
  console.log("==============================================================");

  if (verdict === "PENDING" || verdict === null) {
    console.error("VERDICT: scenarios did not finish within the virtual-time budget.");
    process.exit(1);
  }

  console.log(
    "VERDICT: " + verdict + " (passed=" + passCount + ", failed=" + failCount + ")"
  );
  process.exit(verdict === "PASSED" ? 0 : 1);
})();
