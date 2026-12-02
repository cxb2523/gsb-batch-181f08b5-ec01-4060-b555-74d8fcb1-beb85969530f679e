// Headless verification of clock / pause / suspension / session-reset semantics.
// Run with: node_modules/.bin/tsx scripts/verify-game-clock.ts
// The 2D context is stubbed because no real canvas exists outside a browser.
import { GameWorld } from "../client/src/game/GameWorld";

function makeCtx(): CanvasRenderingContext2D {
  const gradient = { addColorStop() {} };
  const ctx = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "createLinearGradient") return () => gradient;
        if (prop === "measureText") return () => ({ width: 0 });
        return typeof prop === "string" ? () => {} : undefined;
      },
      set() {
        return true;
      },
    }
  ) as unknown as CanvasRenderingContext2D;
  return ctx;
}

let failures = 0;
const check = (name: string, condition: boolean, detail = "") => {
  if (condition) console.log(`PASS  ${name}`);
  else {
    failures += 1;
    console.error(`FAIL  ${name} ${detail}`);
  }
};

const huds: string[] = [];
let sessionResets = 0;
const world = new GameWorld(makeCtx(), {
  onHud: snapshot => huds.push(`${snapshot.status}:${snapshot.message}`),
  onAudioCue: () => {},
  onSessionReset: () => {
    sessionResets += 1;
  },
});

// 1. Menu ticks never advance physics; starting emits a session reset.
check("starts in menu", world.getStatus() === "menu");
world.tick(1 / 60);
world.start();
check("start() enters playing", world.getStatus() === "playing");
check("loadStage fired one session reset", sessionResets === 1, `got ${sessionResets}`);

// 2. Playing advances the player; pause freezes physics and animation.
world.setInput({ right: true });
for (let i = 0; i < 10; i += 1) world.tick(1 / 60);
const movingX = (world as unknown as { player: { x: number; vx: number; anim: number } }).player.x;
const movingAnim = (world as unknown as { player: { anim: number } }).player.anim;
check("player moves while playing", movingX > 80, `x=${movingX}`);
world.setInput({ right: false });
world.press("pause");
check("pause toggles to paused", world.getStatus() === "paused");
for (let i = 0; i < 30; i += 1) world.tick(1 / 60); // simulate half a second paused
const pausedPlayer = (world as unknown as { player: { x: number; anim: number } }).player;
check("physics frozen while paused", pausedPlayer.x === movingX, `x ${pausedPlayer.x} vs ${movingX}`);
check("animation frozen while paused", pausedPlayer.anim === movingAnim);

// 3. Suspension freezes even a "playing" world, and resume does not catch up time.
world.press("pause"); // back to playing
check("resume toggles to playing", world.getStatus() === "playing");
world.setInput({ right: true });
world.suspend();
for (let i = 0; i < 600; i += 1) world.tick(1 / 60); // 10 hidden seconds
const suspendedPlayer = (world as unknown as { player: { x: number; anim: number } }).player;
check("suspension freezes position", suspendedPlayer.x === movingX);
check("suspension freezes animation", suspendedPlayer.anim === movingAnim);
world.resume();
// The scene layer resets its clock; emulate that by feeding a normal frame delta.
world.tick(1 / 60);
const resumedPlayer = (world as unknown as { player: { x: number } }).player;
check("resume continues from suspension point (no teleport)", resumedPlayer.x < movingX + 8, `x=${resumedPlayer.x}`);

// 4. Restart rebuilds the session and resets position.
world.setInput({ right: false });
world.press("restart");
check("restart stays playing", world.getStatus() === "playing");
check("restart fires session reset", sessionResets === 2, `got ${sessionResets}`);
const resetPlayer = (world as unknown as { player: { x: number } }).player;
check("restart returns player to spawn", resetPlayer.x === 80, `x=${resetPlayer.x}`);

// 5. Pause then suspend/resume keeps the paused status (no menu-state corruption).
world.press("pause");
world.suspend();
world.resume();
check("status remains paused across suspension", world.getStatus() === "paused");
world.press("pause");

// 6. Death -> retry also rebuilds the session.
const internal = world as unknown as { lives: number; hurt: () => void };
internal.lives = 1;
internal.hurt();
check("zero lives enters dead status", world.getStatus() === "dead");
world.setInput({ jump: true });
world.setInput({ jump: false });
check("jump restarts from dead", world.getStatus() === "playing");
check("death retry fires session reset", sessionResets === 3, `got ${sessionResets}`);

// 7. Large frame deltas while playing are still clamped (backstop against jumps).
world.setInput({ right: true });
const before = (world as unknown as { player: { x: number } }).player.x;
world.tick(5); // a 5-second stall, e.g. throttled rAF
const after = (world as unknown as { player: { x: number } }).player.x;
check("huge delta is clamped to 2.2 steps max", after - before < 12, `moved=${after - before}`);

console.log(huds.length > 0 ? `\nHUD emitted ${huds.length} snapshots (first: ${huds[0]}, last: ${huds[huds.length - 1]})` : "\nNo HUD emitted");
if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll game-clock checks passed.");
