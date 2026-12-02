# Acceptance samples — session switching

Runnable, dependency-free (beyond the repo's existing `tsx`) acceptance tests for
the demo ↔ Yandex session-switching chain described in the task.

## Run

```bash
npm install
npm test
```

`npm test` runs Node's built-in test runner through `tsx` against the two
 suites:

```
node --import tsx --test tests/acceptance.server.test.ts tests/acceptance.client.test.ts
```

Type-check the tests (included in `npm run typecheck`):

```bash
npm run typecheck:tests   # tsc -p tests/tsconfig.json --noEmit
```

The server suite boots the **real Express route table** (`server/src/app.ts`)
on an ephemeral loopback port with a deterministic fake Yandex upstream
(`tests/helpers/fake-yandex.ts`) — no network, no credentials, no real Yandex
account. The client suite exercises the extracted session/player mechanisms
with in-memory fakes (no browser needed).

## What is covered

### `acceptance.server.test.ts` — the three required paths

1. **Normal switch** — `path 1 — normal switch: demo → yandex alice → yandex bob …`
   - Initial `GET /api/status` is `demo` with a server-issued `sessionId`
     (`demo-g1-…`) and the demo catalog is served.
   - `POST /api/token` with `alice-token` validates against the fake and mints
     `yandex-g2-…`; `/api/status`, search, liked-ids and wave feedback all use
     **alice's token**; the feedback carries the current app session id and
     rotor batch id.
   - Posting `bob-token` performs an account A → B switch with a new
     `yandex-g3-…` id; subsequent requests/feedback are forwarded with
     **bob's** token.

2. **Late old requests during a switch** — `path 2 — late old requests / stale
   feedback / old stream cannot affect the new session`
   - An old-session `GET /api/wave` upstream batch is held by a deferred gate
     and resolved **after** the alice → bob switch; the old HTTP response
     still completes (the client epoch guard is what discards it — covered in
     the client suite), while server state stays on bob's session.
   - Wave feedback stamped with the **old** app session id gets HTTP 204 but
     is dropped before reaching the Yandex client (zero recorded upstream
     feedback); feedback stamped with bob's id is forwarded with bob's token.
   - `POST /api/like` carrying the old `X-App-Session` header is rejected with
     **409** and never calls the upstream; the same write with the current id
     succeeds and is recorded against bob (uid 2002).
   - An actively proxied audio stream (trickling chunks from a local fake
     audio host) is registered with the session generation; the switch
     destroys it server-side — the client reader terminates and the upstream
     socket closes, i.e. the interrupted stream ends cleanly.

3. **No-token / expired-token fallback to demo** — `path 3 — no token starts in
   demo; expired token forces fallback …`
   - A never-authenticated server reports `demo-g1-…`, serves all 6 demo
     tracks, and demo wave feedback / likes have **zero** upstream side
     effects.
   - After connecting alice, the fake upstream is switched to reject every
     authenticated call with `UpstreamError(401)`; the first failing request
     triggers the server's centralized auth handling → `SessionManager` falls
     back to a fresh `demo-g3-…` generation (asserted via HTTP and the
     in-process manager).
   - Subsequent search returns the demo catalog again; feedback stamped with
     the dead yandex session is dropped and feedback stamped with the new
     demo id is a no-op — nothing reaches a Yandex account.

### `acceptance.client.test.ts` — client state machine

- `Player.resetForSessionSwitch()` pauses, removes `src`, calls `load()`,
  empties the queue/selection, emits `stopped`, and **suppresses the media
  error queued by the abort** (no `error` event → no error popup); a genuine
  media error with a loaded track still reports.
- `SessionCoordinator` runs the switch chain exactly once per server session
  id (unchanged status → no duplicate switch), increments a monotonic
  `epoch`, and a loader that captured the old epoch cannot apply a late
  result (`isCurrent(epoch)` false).
- Rapid consecutive `adopt()` calls serialize their switch chains in order
  (`start:A → end:A → start:B → end:B`) even when chain A awaits a gate.

## Manual browser check (optional)

The production app can also be exercised in a browser:

```bash
npm run build:all          # client/dist + server/dist/index.mjs
PORT=8058 node server/dist/index.mjs
# open http://localhost:8058
```

In demo mode the app boots into the 22-track simulated My Wave queue. Paste a
real Yandex OAuth token into the connect field to switch to account mode; the
player stops, the queue/like cache/wave batch are cleared and reloaded for
the new session. If the stored token expires, any 401/403 (or the 3 s status
poll) reconciles `/api/status` and the UI switches back to demo through the
same chain.
