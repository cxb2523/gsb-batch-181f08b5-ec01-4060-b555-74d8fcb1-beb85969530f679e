/*
 * Minimal zero-dependency static file server for manually verifying the
 * webview session flow in a real browser.
 *
 *   node tests/static-server.js [port]
 *
 * Then open:
 *   http://localhost:8124/index.html   - the real game page
 *   http://localhost:8124/tests/webview-acceptance.html - driven scenarios
 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.argv[2]) || 8124;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".data": "application/octet-stream",
};

const server = http.createServer((req, res) => {
  try {
    let urlPath = decodeURIComponent(req.url.split("?")[0]);
    if (urlPath.endsWith("/")) urlPath += "index.html";
    const filePath = path.normalize(path.join(ROOT, urlPath));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("404 Not Found: " + urlPath);
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      res.end(data);
    });
  } catch (err) {
    res.writeHead(500);
    res.end("500: " + err.message);
  }
});

server.listen(PORT, () => {
  console.log("Serving " + ROOT + " at http://localhost:" + PORT);
  console.log("Game:      http://localhost:" + PORT + "/index.html");
  console.log("Test page: http://localhost:" + PORT + "/tests/webview-acceptance.html");
});
