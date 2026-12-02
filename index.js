import { makeCanvasManager } from "./canvas.js";
import { BLAST_MAX_DURATION, FONT, FONT_WEIGHT_BOLD } from "./constants.js";
import {
  animate,
  clampedProgress,
  findBallAtPoint,
  randomBetween,
  transition,
  getBoundedPosition,
} from "./helpers.js";
import { background } from "./colors.js";
import {
  checkParticleCollision,
  adjustParticlePositions,
  resolveParticleCollision,
} from "./particle.js";
import { makeRipple } from "./ripple.js";
import { makeAudioManager } from "./audio.js";
import { makeLifeManager } from "./lifeManager.js";
import { makeLevelManager } from "./level.js";
import { makeInterstitialButtonManager } from "./interstitialButton.js";
import { makeActivePointer } from "./activePointer.js";
import { makeTextBlock } from "./textBlock.js";
import { makeScoreDisplay } from "./scoreDisplay.js";
import { makeLevelBalls, decodeLevel } from "./levelData.js";
import { makeScoreStore } from "./scoreStore.js";
import { makeTutorialManager } from "./tutorial.js";
import { makeFirework } from "./firework.js";
import { makeShareImageManager } from "./shareImage.js";
import {
  makeLevelTransition,
  SETTLEMENT_DELAY_MS,
} from "./levelTransition.js";

function parsePreviewData(encodedLevel) {
  if (!encodedLevel) return false;

  try {
    const parsed = decodeLevel(encodedLevel);
    return Array.isArray(parsed?.balls) ? parsed : false;
  } catch (e) {
    return false;
  }
}

const URLParams = new URLSearchParams(window.location.search);
const previewData = parsePreviewData(URLParams.get("level"));
const previewDataPresent = !!previewData;

if (previewDataPresent) {
  const previewTitle = `Bubbles! - “${previewData.name}”`;
  const previewDesc = "Click to play this custom level preview";
  document.title = previewTitle;
  document
    .querySelector('meta[property="og:title"]')
    .setAttribute("content", previewTitle);
  document
    .querySelector('meta[name="description"]')
    .setAttribute("content", previewDesc);
  document
    .querySelector('meta[property="og:description"]')
    .setAttribute("content", previewDesc);
}

const canvasManager = makeCanvasManager({
  initialWidth: window.innerWidth,
  initialHeight: window.innerHeight,
  maxWidth: 800,
  attachNode: "#canvas",
});
const audioManager = makeAudioManager();
const lifeManager = makeLifeManager(canvasManager);
const levelManager = makeLevelManager(
  canvasManager,
  onInterstitial,
  previewDataPresent ? onPreviewAdvance : onLevelAdvance,
  previewData
);
const scoreStore = makeScoreStore(levelManager);
const scoreDisplay = makeScoreDisplay(canvasManager, scoreStore, levelManager);
const interstitialButtonManager = makeInterstitialButtonManager(canvasManager);
const interstitialText = makeTextBlock(
  canvasManager,
  {
    xPos: () => canvasManager.getWidth() / 2,
    yPos: () => canvasManager.getHeight() / 2,
    textAlign: "center",
    verticalAlign: "center",
  },
  []
);

const tutorialManager = makeTutorialManager(
  canvasManager,
  onTutorialStart,
  onTutorialAdvance,
  resetGame
);
const shareImageManager = makeShareImageManager(scoreStore, levelManager);
const CTX = canvasManager.getContext();

levelManager.setScoreStore(scoreStore);

// These are all reset on game restart
let activePointers;
let pointerTriggerOutput;
let previousLevelBalls;
let balls;
let ripples;
let fireworks;

// Small in-memory event log used by the repeatable browser verification
// scripts (verification/verify-browser.mjs) and handy when debugging the
// clear -> settlement -> advance chain.
const gameEventLog = [];
const logGameEvent = (type, details = {}) => {
  gameEventLog.push({ t: Math.round(performance.now()), type, ...details });
  if (gameEventLog.length > 300) gameEventLog.shift();
};

// Owns the single "level cleared -> wait 600ms -> settlement" chain for
// normal and preview levels. The tutorial never requests a settlement.
const levelTransition = makeLevelTransition({
  delay: SETTLEMENT_DELAY_MS,
  onSettle: () => presentSettlementPage("clear-delay"),
});

// True while the post-clear delay is running (settlement not yet shown).
// Gameplay input is locked during this window so a stray tap on empty
// space can never create a miss, life loss, ripple, or pointer effect.
const isTransitionInputLocked = () =>
  levelTransition.isPending() || levelManager.isInterstitialShowing();

// Single entry point for showing the level settlement page. Every path
// (delayed clear, immediate missed-last-bubble, ...) goes through here so
// any pending clear timer is cancelled first and the chain phase is
// coherent.
function presentSettlementPage(via) {
  levelTransition.markSettlementShown();
  logGameEvent("settlement-shown", { via });
  levelManager.showLevelInterstitial();
}

function clearTransientLevelEffects() {
  // Pointer gestures/effects from the completed level must not survive
  // into the next one.
  activePointers = [];
  pointerTriggerOutput = [];
  ripples = [];
  // Combo "xN!" prompts are visual-only; keep the score records but stop
  // their messages from animating over the new level.
  scoreStore.dismissComboMessages();
}

function resetGame() {
  // Cancels any not-yet-fired settlement timer and returns the chain to
  // its active phase before tearing the level down.
  levelTransition.reset();
  logGameEvent("game-reset");

  activePointers = [];
  pointerTriggerOutput = [];
  previousLevelBalls = [];
  balls = [];
  ripples = [];
  fireworks = [];
  lifeManager.reset();
  levelManager.reset();
  if (tutorialManager.isTutorialComplete()) {
    logGameEvent("interstitial-shown", { via: "reset-intro" });
    levelManager.showLevelInterstitial();
  } else {
    tutorialManager.showTutorial();
  }
  audioManager.resetPluckSequence();
  scoreStore.reset();
}
resetGame();

function resetLevelData() {
  fireworks = [];
  audioManager.resetPluckSequence();
}

function resetPreviewData() {
  audioManager.resetPluckSequence();
  lifeManager.reset();
  scoreStore.reset();
}

function resetOngoingVisuals() {
  activePointers = [];
  pointerTriggerOutput = pointerTriggerOutput.filter((b) => !b.isGone());
  ripples = [];
}

function advanceFromInterstitial() {
  // The player left the settlement: cancel a settlement timer that has not
  // fired yet (defensive; the page is normally only clickable after the
  // timer fired and the button intro delay passed) and unlock the chain
  // for the next level.
  levelTransition.reset();
  logGameEvent("settlement-action", {
    action:
      levelManager.isGameOver() ||
      levelManager.isLastLevel() ||
      levelManager.missedFirstBubble()
        ? "restart"
        : "continue",
  });

  levelManager.isGameOver() ||
  levelManager.isLastLevel() ||
  levelManager.missedFirstBubble()
    ? resetGame()
    : levelManager.dismissInterstitialAndAdvanceLevel();
}

canvasManager.getElement().addEventListener("pointerdown", (e) => {
  const { pointerId, offsetX: x, offsetY: y } = e;

  if (levelManager.isInterstitialShowing()) {
    interstitialButtonManager.handleClick(
      { x, y },
      advanceFromInterstitial,
      shareImageManager.share
    );
  } else if (levelTransition.isPending()) {
    // All bubbles are cleared and the 600ms settlement delay is running.
    // Swallow stray presses (including taps on empty space) so they cannot
    // record misses, subtract lives, spawn ripples, or start gestures.
    logGameEvent("input-ignored", { reason: "settlement-pending", x, y });
  } else {
    try {
      canvasManager.getElement().setPointerCapture(pointerId);
    } catch (e) {}

    activePointers.push(
      makeActivePointer(
        canvasManager,
        audioManager,
        scoreStore,
        tutorialManager,
        pointerId,
        { x, y },
        findBallAtPoint(
          balls.filter((b) => b.inPlay() && b.inViewport()),
          { x, y }
        ),
        onPointerTrigger,
        handleGameClick
      )
    );
  }

  e.preventDefault();
});

canvasManager.getElement().addEventListener("pointerup", (e) => {
  const { pointerId, offsetX: x, offsetY: y } = e;
  const releasedPointers = activePointers.filter(
    (pointer) => pointerId === pointer.getId()
  );

  activePointers = activePointers.filter(
    (pointer) => pointerId !== pointer.getId()
  );

  releasedPointers.forEach((pointer) => {
    pointer.setPosition({ x, y });
    if (!isTransitionInputLocked()) pointer.trigger();
  });

  e.preventDefault();
});

canvasManager.getElement().addEventListener("pointercancel", (e) => {
  activePointers = activePointers.filter(
    (pointer) => e.pointerId !== pointer.getId()
  );
});

canvasManager.getElement().addEventListener("pointermove", (e) => {
  const { pointerId, offsetX: x, offsetY: y } = e;

  activePointers.forEach((pointer) => {
    if (pointerId === pointer.getId()) pointer.setPosition({ x, y });
  });

  if (levelManager.isInterstitialShowing())
    interstitialButtonManager.handleHover({ x, y });

  e.preventDefault();
});

document.addEventListener("keydown", ({ key }) => {
  const validKey = key === " " || key === "Enter";

  if (
    validKey &&
    levelManager.isInterstitialShowing() &&
    interstitialButtonManager.hasDelayPassed()
  ) {
    document.body.classList.remove("buttonHover");
    advanceFromInterstitial();
  }
});

// Scale or translate the entire game
const cameraWrapper = (drawFunc) => {
  const cameraShake = (magnitudeProgress) => {
    const rotationAmount = transition(0, Math.PI / 90, magnitudeProgress);
    const shakeAmount = transition(0, 4, magnitudeProgress);

    // Translate to center and rotate randomly
    CTX.translate(canvasManager.getWidth() / 2, canvasManager.getHeight() / 2);
    CTX.rotate(randomBetween(-rotationAmount, rotationAmount));

    // Translate back to top left to reset w/o calling restore()
    CTX.translate(
      -canvasManager.getWidth() / 2,
      -canvasManager.getHeight() / 2
    );

    // Move canvas randomly
    CTX.translate(
      randomBetween(-shakeAmount, shakeAmount),
      randomBetween(-shakeAmount, shakeAmount)
    );
  };

  if (
    pointerTriggerOutput.filter((o) => !o.isGone() && o.causesShake()).length
  ) {
    CTX.save();
    cameraShake(0.5);
    drawFunc();
    CTX.restore();
  } else {
    drawFunc();
  }
};

const triggerTimedOutHoldBlasts = () => {
  const timedOut = activePointers.filter(
    (p) => p.isHoldBlast() && p.getDuration() >= BLAST_MAX_DURATION
  );

  if (timedOut.length) {
    activePointers = activePointers.filter((p) => !timedOut.includes(p));
    timedOut.forEach((p) => p.trigger());
  }
};

const detectCollisionsForGameObjects = () => {
  // Run collision detection on bubbles and bounce bubbles off eachother
  // Run collision detection on blasts + slingshots and pop colliding bubbles
  const ballsInPlay = balls.filter((b) => b.inPlay());
  const outputsInPlay = pointerTriggerOutput.filter((p) => !p.isGone());

  ballsInPlay.forEach((ballA, indexA) => {
    for (let indexB = indexA + 1; indexB < ballsInPlay.length; indexB++) {
      const ballB = ballsInPlay[indexB];
      const collision = checkParticleCollision(ballA, ballB);
      if (collision[0]) {
        adjustParticlePositions(ballA, ballB, collision[1]);
        resolveParticleCollision(ballA, ballB);
      }
    }

    if (ballA.inViewport()) {
      outputsInPlay.forEach((output) => {
        if (ballA.isPopped()) return;

        const collision = checkParticleCollision(ballA, output);
        if (collision[0]) {
          output.isHoldBlast()
            ? ballA.pop(output.getRelativeVelocity(ballA.getPosition()))
            : ballA.pop(output.getVelocity());

          output.logCollision();

          audioManager.playSequentialPluck();
        }
      });
    }
  });
};

const drawComboMessages = (deltaTime) => {
  scoreStore
    .getCombos()
    .filter(({ hasShownCombo }) => !hasShownCombo)
    .forEach(({ popped, position, spring }) => {
      spring.update(deltaTime);

      const boundedPosition = getBoundedPosition(canvasManager, position, 100);
      const text = `x${popped}!`;
      const textHeight = 48;

      const fadeIn = transition(
        0,
        1,
        clampedProgress(0, 1, spring.getCurrentValue())
      );
      const slideUp = transition(
        boundedPosition.y + 100,
        boundedPosition.y + textHeight / 2,
        spring.getCurrentValue()
      );
      const rotateIn = transition(
        -Math.PI / 2,
        Math.PI / 80,
        spring.getCurrentValue()
      );
      const scaleIn = transition(0.01, 1, spring.getCurrentValue());

      CTX.save();
      CTX.globalAlpha = fadeIn;
      CTX.translate(boundedPosition.x, slideUp);
      CTX.rotate(rotateIn);
      CTX.scale(scaleIn, scaleIn);
      CTX.font = `${FONT_WEIGHT_BOLD} 64px ${FONT}`;

      // Shadow
      CTX.fillStyle = "#000";
      CTX.textAlign = "center";
      CTX.fillText(text, 0, 0);

      // Text
      CTX.translate(-2, -3);
      CTX.fillStyle = "#fff";
      CTX.fillText(text, 0, 0);

      CTX.restore();
    });
};

animate((deltaTime) => {
  CTX.save();
  CTX.fillStyle = background;
  CTX.fillRect(0, 0, canvasManager.getWidth(), canvasManager.getHeight());
  CTX.restore();

  cameraWrapper(() => {
    // Trigger holdBlasts that have been held down past the max time.
    // The clear->settlement window and the settlement page itself lock
    // gameplay input, so a held pointer may not spawn a new blast then.
    if (!isTransitionInputLocked()) {
      triggerTimedOutHoldBlasts();
    }

    // Collision resolution is gameplay-only. While the settlement page is
    // up, the final burst bubbles remain visible and keep animating (their
    // particles update inside ball.draw), but they are excluded from all
    // hit/collision counting and can no longer pop anything.
    if (!levelManager.isInterstitialShowing()) {
      detectCollisionsForGameObjects();
    }

    // Draw text elements (level, life, interstitial) underneath bubbles
    levelManager.drawInterstitialMessage({
      previewInitialMessage: (msElapsed) => {
        const text = `Preview of “${previewData.name}”`;
        if (interstitialText.getLines()[0] !== text)
          interstitialText.updateLines([text]);

        interstitialText.draw(deltaTime);

        interstitialButtonManager.draw(deltaTime, msElapsed, {
          delay: 80,
          text: "Play Preview",
        });
      },
      initialMessage: (msElapsed) => {
        const text = tutorialManager.isTutorialCompletedThisSession()
          ? "Bubbles fall from the top"
          : "Pop the bubble";
        if (interstitialText.getLines()[0] !== text)
          interstitialText.updateLines([text]);

        interstitialText.draw(deltaTime);

        interstitialButtonManager.draw(deltaTime, msElapsed, {
          delay: 80,
          text: "Play",
        });
      },
      retryFirstLevelMessage: (msElapsed) => {
        const textArray = ["Whoops, try to get", "that bubble"];
        if (interstitialText.getLines()[0] !== textArray[0])
          interstitialText.updateLines(textArray);

        interstitialText.draw(deltaTime);

        interstitialButtonManager.draw(deltaTime, msElapsed, {
          delay: 80,
          text: "Try Again",
        });
      },
      defaultMessage: (msElapsed) => {
        scoreDisplay.draw(deltaTime);
        shareImageManager.draw(deltaTime, msElapsed);
        interstitialButtonManager.draw(deltaTime, msElapsed, {
          delay: 960,
          isSharable: true,
        });
      },
      endGameMessage: (msElapsed) => {
        scoreDisplay.draw(deltaTime);
        shareImageManager.draw(deltaTime, msElapsed);
        interstitialButtonManager.draw(deltaTime, msElapsed, {
          delay: 1920,
          text: "Try Again",
          isSharable: true,
        });
      },
      reachedEndOfGameMessage: (msElapsed) => {
        scoreDisplay.draw(deltaTime);
        shareImageManager.draw(deltaTime, msElapsed);
        interstitialButtonManager.draw(deltaTime, msElapsed, {
          delay: 1920,
          text: "Play Again",
          isSharable: true,
        });
      },
    });

    if (tutorialManager.isTutorialComplete()) {
      levelManager.drawLevelNumber();

      if (!levelManager.isInterstitialShowing() && !levelManager.isGameOver()) {
        lifeManager.draw();
      }
    } else {
      tutorialManager.draw(deltaTime);
    }

    // Draw main game elements
    ripples.forEach((r) => r.draw());
    previousLevelBalls.forEach((b) => b.draw(deltaTime));
    fireworks.forEach((f) => f.draw(deltaTime));

    levelManager.drawLevelCountdown(deltaTime);
    if (!levelManager.levelCountingDown()) {
      balls.forEach((b) => b.draw(deltaTime));
    }

    pointerTriggerOutput.forEach((b) => b.draw(deltaTime));
    activePointers.forEach((p) => p.draw());

    // Draw combo messages over everything
    if (tutorialManager.isTutorialComplete()) {
      drawComboMessages(deltaTime);
    }
  });
});

function handleGameClick(currentTapPosition, ballAtPointOfInitialTap) {
  // The level is cleared and the settlement chain is in flight or the
  // settlement page is already up. Ignore the tap entirely: no score tap
  // record, no miss, no life deduction, no ripple, no miss sound.
  if (isTransitionInputLocked()) {
    logGameEvent("game-click-ignored", {
      x: currentTapPosition?.x,
      y: currentTapPosition?.y,
    });
    return;
  }

  // In case of an active tutorial, the ball pop may be the first interaction
  // Subsequent calls are ignored.
  audioManager.initialize();

  // Taps are delayed until pointerup so that we can determine whether a tap
  // is a slingshot, blast, or tap, and not trigger two events from one gesture.
  // So that taps don't feel slow, and the game isn't frustrating, we detect
  // what ball the user would have popped on pointerdown as well as pointerup
  // and let them have the pop in either case.
  const collisionOnPointerUp = findBallAtPoint(
    balls.filter((b) => b.inPlay() && b.inViewport()),
    currentTapPosition
  );
  const collidingBall =
    ballAtPointOfInitialTap && ballAtPointOfInitialTap.inPlay()
      ? ballAtPointOfInitialTap
      : collisionOnPointerUp;

  if (collidingBall) {
    scoreStore.recordTap(currentTapPosition, 1, collidingBall.getFill());
    collidingBall.pop();
    audioManager.playSequentialPluck();
  } else {
    scoreStore.recordTap(currentTapPosition, 0);
    ripples.push(makeRipple(canvasManager, currentTapPosition));
    audioManager.playMiss();
  }
}

function onPointerTrigger(output) {
  pointerTriggerOutput.push(output);
}

function onPop() {
  // A pop only completes the level when no bubble is still in play.
  if (balls.some((b) => b.inPlay())) return;

  // The transition machine makes the schedule idempotent: the first clear
  // arms the single 600ms settlement timer; concurrent/later pop callbacks
  // cannot stack or restart it.
  if (levelTransition.requestSettlement()) {
    logGameEvent("clear-scheduled", { delay: SETTLEMENT_DELAY_MS });
  }
}

function onMiss() {
  if (levelManager.isGameOver()) return;

  scoreStore.recordMiss();
  lifeManager.subtract();
  audioManager.playRandomFireworks();

  if (lifeManager.getLives() <= 0) {
    onGameEnd();
    return;
  }

  // Other bubbles are still in play: this escaped bubble only costs a life.
  if (balls.some((b) => b.inPlay())) return;

  // The last active bubble escaped (no pop animation to wait for): end the
  // level immediately. Routing through presentSettlementPage cancels any
  // pending clear timer so the two settlement paths cannot race.
  if (levelManager.getLevel() === 1 && !previewDataPresent) {
    levelManager.setMissedFirstBubble();
  }
  presentSettlementPage("miss-last-bubble");
}

function onTutorialPop() {
  if (balls.filter((b) => b.inPlay()).length === 0) {
    tutorialManager.advance();
  }
}

function onGameEnd() {
  // Cancel a pending clear delay and lock input before the game-over page.
  levelTransition.markSettlementShown();
  logGameEvent("game-over");
  audioManager.playLose();
  levelManager.onGameOver();
}

function onInterstitial() {
  scoreDisplay.update();
  shareImageManager.update();
  resetOngoingVisuals();
  logGameEvent("interstitial-entered", {
    gameOver: levelManager.isGameOver(),
    lastLevel: levelManager.isLastLevel(),
  });

  if (!levelManager.isGameOver() && levelManager.isLastLevel()) {
    fireworks = new Array(8)
      .fill()
      .map(() => makeFirework(canvasManager, audioManager));
  }
}

function onLevelAdvance() {
  resetLevelData();

  // Boundary cleanup: drop the completed level's residual burst bubbles
  // (they stayed visible on the settlement page because `balls` is untouched
  // while the interstitial is up), pointer gestures/effects, and pending
  // combo prompts so none of them enter the next level.
  clearTransientLevelEffects();
  previousLevelBalls = [];

  balls = makeLevelBalls(
    canvasManager,
    levelManager.getLevelData(),
    onPop,
    onMiss
  );

  // Call on first interaction. Subsequent calls are ignored.
  audioManager.initialize();
  audioManager.playRandomLevel();
  logGameEvent("level-advance", { level: levelManager.getLevel() });
}

function onPreviewAdvance() {
  resetPreviewData();

  // Same boundary cleanup as normal levels; the preview replays the same
  // custom level from a clean state.
  clearTransientLevelEffects();
  previousLevelBalls = [];

  balls = makeLevelBalls(canvasManager, previewData, onPop, onMiss);

  // Call on first interaction. Subsequent calls are ignored.
  audioManager.initialize();
  audioManager.playRandomLevel();
  logGameEvent("preview-advance", { name: previewData.name });
}

function onTutorialStart() {
  balls = tutorialManager.generateBalls(onTutorialPop, () => {});
}

function onTutorialAdvance() {
  previousLevelBalls = balls.filter((b) => b.isPopping());
  balls = tutorialManager.generateBalls(onTutorialPop, () => {});
}

// ---------------------------------------------------------------------------
// Verification / debugging surface. Read-only game state for the repeatable
// browser checks in verification/verify-browser.mjs (and anyone driving the
// page with DevTools). The mutating seam is only exposed when the page is
// loaded with `?verify=1`.
// ---------------------------------------------------------------------------
const verifyMode = new URLSearchParams(window.location.search).has("verify");

window.__bubbles = {
  verifyMode,
  getState: () => ({
    phase: levelTransition.getPhase(),
    transitionPending: levelTransition.isPending(),
    settlementTimerPending: levelTransition.hasPendingTimer(),
    clearScheduleCount: levelTransition.getScheduleCount(),
    clearFireCount: levelTransition.getFireCount(),
    interstitialShowing: levelManager.isInterstitialShowing(),
    interstitialButtonText: interstitialButtonManager.getCurrentText(),
    continueButtonCenter:
      interstitialButtonManager.getContinueButtonCenter(),
    gameOver: levelManager.isGameOver(),
    missedFirstBubble: levelManager.missedFirstBubble(),
    level: levelManager.getLevel(),
    preview: previewDataPresent,
    previewName: previewData ? previewData.name : null,
    tutorialComplete: tutorialManager.isTutorialComplete(),
    tutorialStep: tutorialManager.getCurrentStepIndex(),
    lives: lifeManager.getLives(),
    canvasWidth: canvasManager.getWidth(),
    canvasHeight: canvasManager.getHeight(),
    balls: balls.map((b) => ({
      x: b.getPosition().x,
      y: b.getPosition().y,
      radius: b.getRadius(),
      inPlay: b.inPlay(),
      inViewport: b.inViewport(),
      popped: b.isPopped(),
      popping: b.isPopping(),
    })),
    previousLevelBalls: previousLevelBalls.length,
    activePointers: activePointers.length,
    pointerOutputs: pointerTriggerOutput.length,
    ripples: ripples.length,
    fireworks: fireworks.length,
    combosTotal: scoreStore.getCombos().length,
    combosPending: scoreStore
      .getCombos()
      .filter((combo) => !combo.hasShownCombo).length,
    missedBubbles: scoreStore.sumCategoryLevelEvents("missedBubbles").num,
    taps: scoreStore.getTaps().length,
  }),
  events: gameEventLog,
  ...(verifyMode
    ? {
        // Test seam: inject a non-gone pointer output (e.g. a lingering
        // slingshot/blast) into the real effect list. The advance cleanup
        // must discard it together with all other previous-level effects.
        injectLingeringPointerOutput: () => {
          pointerTriggerOutput.push({
            getPosition: () => ({
              x: 8,
              y: canvasManager.getHeight() - 8,
            }),
            getRadius: () => 6,
            getVelocity: () => ({ x: 0, y: 0 }),
            getRelativeVelocity: () => ({ x: 0, y: 0 }),
            logCollision: () => {},
            draw: () => {},
            isGone: () => false,
            causesShake: () => false,
            isSlingshot: () => true,
            isHoldBlast: () => false,
          });
          return pointerTriggerOutput.length;
        },
        // Create a real multi-pop blast combo through the production
        // score store + combo spring/render path so verification can prove
        // the Continue cleanup dismisses pending combo prompts.
        injectComboForVerification: () => {
          const id = scoreStore.recordBlast(
            { x: canvasManager.getWidth() / 2, y: canvasManager.getHeight() / 2 - 60 },
            120,
            2
          );
          scoreStore.updateBlast(id, 2);
          return scoreStore
            .getCombos()
            .filter((combo) => !combo.hasShownCombo).length;
        },
      }
    : {}),
};
