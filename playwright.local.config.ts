// Local-only Playwright override for this sandbox.
//
// A pre-existing `vite dev --port 4173` server (started before this session,
// IPv6-only) already serves the app. The default config tries to launch its
// own server on the same port and health-checks over IPv4, which hangs here.
// Reusing the running server avoids touching that unrelated process.
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  webServer: {
    ...(base.webServer as object),
    reuseExistingServer: true,
  },
});
