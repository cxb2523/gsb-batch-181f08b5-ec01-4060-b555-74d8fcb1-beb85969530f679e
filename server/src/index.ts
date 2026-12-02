/**
 * ya-namp server entry point (composition root).
 *
 * Builds the session manager and the Express app (route table in ./app.ts),
 * optionally boots straight into yandex mode from YANDEX_TOKEN / .env, and
 * listens. All session-switching semantics live in ./session.ts + ./app.ts so
 * they can be exercised by the acceptance suite with a fake Yandex upstream.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { SessionManager } from './session';
import { errorMessage, validateToken } from './yandex';

const sessions = new SessionManager();
const app = createApp({ sessions });

// ---------------------------------------------------------------------------
// Optional .env token: boot straight into yandex mode for a local real-account
// demo. The token is supplied by the user (see scripts/set-token.mjs); it is
// never logged. An invalid/expired token just stays in demo mode.
// ---------------------------------------------------------------------------
function readEnvToken(): string | null {
  const fromEnv = process.env.YANDEX_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const envPath = path.resolve(__dirname, '../../.env');
  let text: string;
  try {
    text = fs.readFileSync(envPath, 'utf8');
  } catch {
    return null; // no .env file — expected in demo-only setups
  }
  for (const line of text.split('\n')) {
    const m = /^\s*YANDEX_TOKEN\s*=\s*(.*)\s*$/.exec(line);
    if (m) {
      const raw = (m[1] as string).trim();
      return raw.replace(/^["']|["']$/g, '') || null;
    }
  }
  return null;
}

async function bootstrapSession(): Promise<void> {
  const token = readEnvToken();
  if (!token) return;
  try {
    const account = await validateToken(token);
    if (account) {
      sessions.replaceWithYandex(token, account, 'boot token from YANDEX_TOKEN/.env');
      console.log(`[auth] .env token accepted — yandex mode for "${account.login}"`);
    } else {
      console.warn('[auth] .env YANDEX_TOKEN was rejected (expired?) — staying in demo mode');
    }
  } catch (err) {
    console.warn(`[auth] could not validate .env token: ${errorMessage(err)} — staying in demo mode`);
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
const port = Number(process.env.PORT) || 8058;
void bootstrapSession().finally(() => {
  app.listen(port, () => {
    const s = sessions.session;
    const mode = s.mode === 'yandex' ? `yandex (${s.login})` : 'demo';
    console.log(`[ya-namp] server listening on http://localhost:${port} (mode: ${mode}, session ${s.id})`);
  });
});
