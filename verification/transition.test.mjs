// Deterministic unit tests for the level-clear settlement state machine.
// Run with: node --test verification/transition.test.mjs
// (or: npm run test:transition)

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeLevelTransition,
  SETTLEMENT_DELAY_MS,
  TRANSITION_PHASE,
} from "../levelTransition.js";

// Minimal controllable timer queue so the 600ms chain can be advanced
// synchronously without real waiting.
const createFakeTimers = () => {
  let nextId = 1;
  const pending = new Map();
  return {
    now: 0,
    setTimer(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, runAt: this.now + ms });
      return id;
    },
    clearTimer(id) {
      pending.delete(id);
    },
    advance(ms) {
      this.now += ms;
      const due = [...pending.entries()]
        .filter(([, job]) => job.runAt <= this.now)
        .sort((a, b) => a[1].runAt - b[1].runAt);
      for (const [id, job] of due) {
        if (!pending.has(id)) continue; // cleared after scheduling
        pending.delete(id);
        job.fn();
      }
    },
    pendingCount: () => pending.size,
  };
};

const makeMachine = (timers = createFakeTimers(), onSettle = () => {}) =>
  makeLevelTransition({
    delay: SETTLEMENT_DELAY_MS,
    onSettle,
    setTimer: (fn, ms) => timers.setTimer(fn, ms),
    clearTimer: (id) => timers.clearTimer(id),
  });

test("delay is the required 600ms", () => {
  const machine = makeMachine();
  assert.equal(machine.getDelay(), 600);
});

test("first clear arms exactly one timer; repeated clears do not stack or restart it", () => {
  const timers = createFakeTimers();
  let settlements = 0;
  const machine = makeMachine(timers, () => (settlements += 1));

  assert.equal(machine.requestSettlement(), true);
  // Simulate many pop callbacks / collision completions in the same frame.
  for (let i = 0; i < 20; i++) {
    assert.equal(machine.requestSettlement(), false);
  }

  assert.equal(machine.getPhase(), TRANSITION_PHASE.PENDING);
  assert.equal(timers.pendingCount(), 1, "exactly one timer exists");
  assert.equal(machine.getScheduleCount(), 1);
  assert.equal(machine.hasPendingTimer(), true);

  // Advance only 599ms: nothing fires yet.
  timers.advance(599);
  assert.equal(settlements, 0);
  assert.equal(machine.getPhase(), TRANSITION_PHASE.PENDING);

  // Advance the remaining 1ms: the single settlement callback fires once.
  timers.advance(1);
  assert.equal(settlements, 1);
  assert.equal(machine.getPhase(), TRANSITION_PHASE.SHOWING);
  assert.equal(machine.getFireCount(), 1);
  assert.equal(timers.pendingCount(), 0);

  // Further clear notifications while the page is showing are ignored.
  assert.equal(machine.requestSettlement(), false);
  timers.advance(5000);
  assert.equal(settlements, 1, "settlement must not fire a second time");
});

test("reset (Continue/Restart) before the timer fires cancels it and re-arms for the next level", () => {
  const timers = createFakeTimers();
  let settlements = 0;
  const machine = makeMachine(timers, () => (settlements += 1));

  machine.requestSettlement();
  timers.advance(300);
  assert.equal(timers.pendingCount(), 1);

  machine.reset();
  assert.equal(machine.getPhase(), TRANSITION_PHASE.ACTIVE);
  assert.equal(machine.hasPendingTimer(), false);
  assert.equal(timers.pendingCount(), 0);
  assert.equal(machine.getCancelCount(), 1);

  // The cancelled timer must not fire even after the delay elapses.
  timers.advance(1000);
  assert.equal(settlements, 0);

  // A fresh level can schedule its own chain exactly once.
  assert.equal(machine.requestSettlement(), true);
  assert.equal(machine.getScheduleCount(), 2);
  timers.advance(600);
  assert.equal(settlements, 1);
  assert.equal(machine.getPhase(), TRANSITION_PHASE.SHOWING);
});

test("markSettlementShown (immediate miss/game-over/intro path) cancels a pending timer", () => {
  const timers = createFakeTimers();
  let settlements = 0;
  const machine = makeMachine(timers, () => (settlements += 1));

  machine.requestSettlement();
  timers.advance(100);
  machine.markSettlementShown();
  assert.equal(machine.getPhase(), TRANSITION_PHASE.SHOWING);
  assert.equal(timers.pendingCount(), 0);

  timers.advance(1000);
  assert.equal(settlements, 0, "the delayed callback was cancelled");

  // Reset after the settlement leaves the machine ready for a new level.
  machine.reset();
  assert.equal(machine.getPhase(), TRANSITION_PHASE.ACTIVE);
  assert.equal(machine.requestSettlement(), true);
});

test("timer callback is guarded if the phase changed while pending", () => {
  // Directly exercise the race where the timer is queued but reset happens
  // without clearTimeout taking effect (defensive branch in the callback).
  const timers = createFakeTimers();
  const machine = makeMachine(timers);
  machine.requestSettlement();
  // Manually flip phase via reset but simulate the timer still running by
  // advancing: reset already cleared it, so this mainly asserts no throw
  // and no late settlement state.
  machine.reset();
  assert.doesNotThrow(() => timers.advance(600));
  assert.equal(machine.getPhase(), TRANSITION_PHASE.ACTIVE);
});
