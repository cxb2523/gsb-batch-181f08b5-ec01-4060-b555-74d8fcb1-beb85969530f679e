// Run tests/verify.html in a headless Chrome/Edge and print the structured
// result. Zero dependencies (Node >= 18; uses only built-in modules).
//
// Usage: node tests/run-headless.mjs
//   (set CHROME_BIN to override the browser executable)
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const verifyPage = path.join(here, "verify.html");

const candidates = [
  process.env.CHROME_BIN,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
  "google-chrome",
  "chromium",
].filter(Boolean);

const browser = candidates.find((c) => (c.includes("/") || c.includes("\\")) ? existsSync(c) : true);
if (!browser) {
  console.error("未找到 Chrome/Edge。请用浏览器直接打开 tests/verify.html，或设置 CHROME_BIN。");
  process.exit(2);
}

const profileDir = mkdtempSync(path.join(os.tmpdir(), "bowls-verify-"));
const url = pathToFileURL(verifyPage).href;
const args = [
  "--headless=new",
  "--disable-gpu",
  "--no-sandbox",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-background-networking",
  `--user-data-dir=${profileDir}`,
  "--dump-dom",
  url,
];

console.log(`Using browser: ${browser}`);
console.log(`Loading: ${url}\n`);

const res = spawnSync(browser, args, { encoding: "utf8", timeout: 90000, maxBuffer: 64 * 1024 * 1024 });
if (res.error) {
  console.error("启动浏览器失败:", res.error.message);
  process.exit(2);
}
const dom = res.stdout || "";
const m = dom.match(/<script type="application\/json" id="verify-result-json">([\s\S]*?)<\/script>/);
if (!m) {
  console.error("未能从浏览器输出中读取验证结果（可能页面未执行完）。");
  console.error("---- DOM 末尾 2000 字符 ----");
  console.error(dom.slice(-2000));
  process.exit(2);
}

let result;
try {
  result = JSON.parse(m[1]);
} catch (e) {
  console.error("验证结果 JSON 解析失败:", e.message);
  console.error(m[1].slice(0, 2000));
  process.exit(2);
}

for (const c of result.checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.id}  ${c.name}`);
  if (!c.pass || process.env.VERBOSE) console.log(`       ${c.detail}`);
}
console.log("\n" + result.summary);
if (result.pageErrors && result.pageErrors.length) {
  console.log("\n页面错误:");
  result.pageErrors.forEach((e) => console.log("  - " + e));
}

const outFile = path.join(here, "verify-result.json");
writeFileSync(outFile, JSON.stringify(result, null, 2), "utf8");
console.log(`\n结构化结果已写入: ${outFile}`);

process.exit(result.ok ? 0 : 1);
