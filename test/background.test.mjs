/* Background-tab and mute handling for looping cues. The full pause/resume
   lifecycle is exercised behaviorally in loop.test.mjs with a fake
   AudioContext and a manual clock; these guards pin the structural decisions
   that are easy to undo by accident. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const src = read("src/foley.js");

test("loop repetitions are gated on tab visibility, not just mute", () => {
  const gate = src.match(/function loopAudible\(\)[\s\S]*?\n\}/);
  assert.ok(gate, "loopAudible() not found");
  assert.ok(/document\.hidden/.test(gate[0]), "the gate must consult document.hidden");
  assert.ok(/T\.settings\.muted/.test(gate[0]), "the gate must still honor mute");
  assert.ok(/typeof document/.test(gate[0]),
    "guard the document reference - the module is imported in node by this very suite");
});

test("a gate change reconciles every registered loop's timer", () => {
  /* the gate is no longer consulted inside a firing interval: pausing is a real
     lifecycle transition that tears the timer down. Both gate entry points must
     sweep the registered loops, or mute/visibility changes become dead code. */
  assert.ok(/for \(const loop of activeLoops\) loop\.sync\(\)/.test(src),
    "mute and visibility changes must reconcile every active loop");
  assert.ok(/document\.addEventListener\("visibilitychange"/.test(src),
    "the visibility gate needs a visibilitychange listener to re-arm timers");
  assert.ok(/function makeLoop\(/.test(src) && /loop\.sync\(\)/.test(src),
    "each loop owns a sync() that arms or pauses its own timer");
});

test("one-shots are NOT gated: a background ping is the whole point of a ping", () => {
  /* only the loop machinery may consult the gate; the initial once() must not */
  const perform = src.match(/function perform\([\s\S]*?\n\}\n/);
  assert.ok(perform, "perform() not found");
  const beforeLoop = perform[0].slice(0, perform[0].indexOf("if (opts.loop)"));
  assert.ok(!/loopAudible|makeLoop/.test(beforeLoop),
    "the first performance must fire regardless of visibility");
});

test("the behavior is documented where users and agents will look", () => {
  assert.ok(/background tab/i.test(read("README.md")),
    "README must mention background-tab silence");
  assert.ok(/hidden/i.test(read("agents.md")),
    "agents.md must say loops go quiet while hidden, so agents stop hand-rolling it");
});
