// Zero-dependency static file server for the Bubbles game.
//
// Usage:
//   node verification/serve.mjs [port] [root]
//
// Defaults: port 8123, root = repository root (parent of this file).
// It serves ES modules with the correct JavaScript MIME type and is used
// by verification/verify-browser.mjs (which also imports startStaticServer
// so the browser run is a single self-contained process).

import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(import.meta.url);
const defaultRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

export const startStaticServer = (root = defaultRoot, port = 0) => {
  const resolvedRoot = resolve(root);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === "/") pathname = "/index.html";

      // Prevent path traversal outside the served root.
      const filePath = normalize(join(resolvedRoot, pathname));
      if (!filePath.startsWith(resolvedRoot)) {
        res.writeHead(403).end("Forbidden");
        return;
      }

      if (!existsSync(filePath)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Not found: ${pathname}`);
        return;
      }

      const data = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(filePath).toLowerCase()] ??
          "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(data);
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Server error: ${error.message}`);
    }
  });

  return new Promise((resolveServer, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      resolveServer({
        server,
        port: address.port,
        root: resolvedRoot,
        close: () =>
          new Promise((resolveClose) => server.close(resolveClose)),
      });
    });
  });
};

// Run standalone: node verification/serve.mjs [port] [root]
if (process.argv[1] && resolve(process.argv[1]) === resolve(here)) {
  const requestedPort = Number(process.argv[2] ?? 8123);
  const root = process.argv[3] ? resolve(process.argv[3]) : defaultRoot;

  let started;
  try {
    started = await startStaticServer(root, requestedPort);
  } catch (error) {
    // Port already in use (common on shared dev/CI hosts): fall back to a
    // random free port instead of failing the manual verification flow.
    if (error?.code === "EADDRINUSE") {
      console.warn(
        `Port ${requestedPort} is in use; falling back to a random free port.`
      );
      started = await startStaticServer(root, 0);
    } else {
      throw error;
    }
  }

  console.log(
    `Bubbles static server serving ${started.root} at http://127.0.0.1:${started.port}/`
  );

  const shutdown = () => {
    started.close().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
