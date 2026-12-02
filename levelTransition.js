// Level-clear -> settlement transition state machine.
//
// The game used to keep the 600ms "let the final burst play" delay in a
// module-level timer that every pop callback could re-arm, while several
// other code paths (missed last bubble, game over, restart) showed the
// settlement directly. That made the moment between "level cleared" and
// "settlement / next level" racy: duplicate timers, stray taps recording
// misses/lives, and late callbacks re-showing a settlement over a new
// level.
//
// This module owns the chain for ordinary levels and preview levels
// (the tutorial uses its own advance path and never touches it):
//
//   active --requestSettlement()--> settlement-pending
//     |                                |
//     |                                | 600ms, exactly one timer
//     |                                v
//     |                         settlement-showing --reset()--> active
//     |                                ^
//     +-- markSettlementShown() --------+  (immediate miss/game-over/intro
//                                           paths cancel any pending timer)
//
// The machine is deliberately framework/DOM-free so the timing invariants
// can be unit-tested with injected timers.

export const SETTLEMENT_DELAY_MS = 600;

export const TRANSITION_PHASE = Object.freeze({
  ACTIVE: "active",
  PENDING: "settlement-pending",
  SHOWING: "settlement-showing",
});

const noop = () => {};

export const makeLevelTransition = ({
  delay = SETTLEMENT_DELAY_MS,
  onSettle = noop,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) => {
  let phase = TRANSITION_PHASE.ACTIVE;
  let timerId = null;
  let scheduleCount = 0;
  let fireCount = 0;
  let cancelCount = 0;

  const clearPendingTimer = () => {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
      cancelCount += 1;
    }
  };

  // Arm the single settlement delay for a cleared level.
  //
  // Returns true only for the one call that actually arms the chain.
  // Every later clear notification (additional pop callbacks firing in
  // the same frame, a collision resolving after the chain started, etc.)
  // is a no-op, so repeated triggers can never stack or restart timers.
  const requestSettlement = () => {
    if (phase !== TRANSITION_PHASE.ACTIVE) return false;

    phase = TRANSITION_PHASE.PENDING;
    scheduleCount += 1;

    // Defensive: there should never be a live timer in this phase, but
    // clear first so the owner invariant is "at most one timer".
    clearPendingTimer();

    timerId = setTimer(() => {
      timerId = null;

      // A reset/cancel (restart/continue/new level) happened first.
      if (phase !== TRANSITION_PHASE.PENDING) return;

      phase = TRANSITION_PHASE.SHOWING;
      fireCount += 1;
      onSettle();
    }, delay);

    return true;
  };

  // Enter the settlement page through a path that shows it immediately
  // (the last bubble escaped -> retry settlement, lives ran out -> game
  // over, or a fresh boot intro). Any still-pending clear timer is
  // cancelled so two settlement pages can never race each other.
  const markSettlementShown = () => {
    clearPendingTimer();
    phase = TRANSITION_PHASE.SHOWING;
  };

  // Leave the transition when the player confirms the settlement
  // (Continue / Restart) or the whole game is reset. Cancels a timer that
  // has not fired yet and returns the machine to the active phase for the
  // next level.
  const reset = () => {
    clearPendingTimer();
    phase = TRANSITION_PHASE.ACTIVE;
  };

  return {
    requestSettlement,
    markSettlementShown,
    reset,
    getPhase: () => phase,
    isActive: () => phase === TRANSITION_PHASE.ACTIVE,
    isPending: () => phase === TRANSITION_PHASE.PENDING,
    isShowing: () => phase === TRANSITION_PHASE.SHOWING,
    hasPendingTimer: () => timerId !== null,
    getDelay: () => delay,
    getScheduleCount: () => scheduleCount,
    getFireCount: () => fireCount,
    getCancelCount: () => cancelCount,
  };
};
