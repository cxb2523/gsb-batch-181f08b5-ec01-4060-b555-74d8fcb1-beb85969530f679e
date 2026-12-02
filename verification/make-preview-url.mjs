// Generate a repeatable preview-level URL for manual browser checks.
//
// CLI usage:
//   node verification/make-preview-url.mjs [port]
//
// Prints a http://127.0.0.1:<port>/?level=<base64> URL whose custom level
// contains two adjacent bubbles that fall side by side (easy to pop with
// one hold-blast or two taps). The same encoded data is used by
// verification/verify-browser.mjs scenario 2.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PREVIEW_LEVEL = {
  name: "VERIFY PREVIEW",
  par: 1,
  gravity: 0.01,
  // 6-column rows; balls in cells 2 and 3 of the first row are adjacent
  // (centres ~133px apart at an 800px canvas width). Gentle gravity/velocity
  // keeps them on screen long enough for a hold-blast choreography.
  balls: [
    [
      0,
      0,
      { v: { x: 0, y: 1 }, c: "#F4BF2A" },
      { v: { x: 0, y: 1 }, c: "#79CAEC" },
      0,
      0,
    ],
  ],
};

export const encodePreviewLevel = (level = PREVIEW_LEVEL) =>
  btoa(
    String.fromCharCode(
      ...new TextEncoder().encode(JSON.stringify(level))
    )
  );

export const buildPreviewUrl = (port, level = PREVIEW_LEVEL) =>
  `http://127.0.0.1:${port}/?level=${encodeURIComponent(
    encodePreviewLevel(level)
  )}`;

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.argv[2] ?? 8123);
  console.log(buildPreviewUrl(port));
  console.log("\nEncoded level JSON:");
  console.log(JSON.stringify(PREVIEW_LEVEL, null, 2));
}
