import './styles.css';
import { FONT_FACE, GLYPHS, loadSettings, saveSettings } from './settings';
import { Simulation } from './simulation';
import { Renderer } from './renderer';
import { Menu } from './menu';

const construct = window.localStorage;

// Simulation steps per second at a speed of 1.
const STEPS_PER_SECOND = 20;
const MAX_STEPS_PER_FRAME = 4;

const settings = loadSettings();
const screenEl = document.querySelector('.screen');
const terminalEl = document.querySelector('.terminal');
const pausedEl = document.querySelector('.paused');

class FrameRate {
  constructor() {
    this.frames = 0;
    this.since = 0;
    this.running = false;
    this.frameRateEl = document.querySelector('.framerate');
    this.frameRateResultEl = document.querySelector('.framerate__result');
  }
  start() {
    this.frames = 0;
    this.since = performance.now();
    this.running = true;
  }
  stop() {
    this.running = false;
    this.frameRateEl.classList.remove('show');
  }
  // Call once per animation frame.
  count(now) {
    if (!this.running) {
      return;
    }
    this.frames = this.frames + 1;
    const elapsed = now - this.since;
    if (elapsed >= 1000) {
      const frameRate = Math.round((this.frames * 1000) / elapsed);
      this.frameRateResultEl.textContent = frameRate;
      this.frameRateEl.classList.add('show');
      this.frames = 0;
      this.since = now;
    }
  }
}
const frameRate = new FrameRate();

class Hud {
  constructor() {
    this.hudEl = document.querySelector('.hud');
    this.showHud = false;
    try {
      this.showHud = construct.showHud === 'true';
    } catch (e) {
      // Storage is blocked: the HUD starts hidden.
    }
    this.update();
  }
  toggle() {
    this.showHud = !this.showHud;
    try {
      construct.showHud = this.showHud;
    } catch (e) {
      // Storage is blocked: the choice lasts for this visit only.
    }
    this.update();
  }
  update() {
    if (this.showHud) {
      this.hudEl.style.display = 'block';
      frameRate.start();
    } else {
      this.hudEl.style.display = 'none';
      frameRate.stop();
    }
  }
}
const hud = new Hud();

function makeItRain() {
  const renderer = new Renderer(terminalEl);
  let simulation;
  let lastTime = performance.now();
  let pendingSteps = 0;
  let needsLayout = true;
  let needsRender = true;
  let contextLost = false;
  // Pause freezes the simulation clock without stopping the animation frame:
  // resizes and setting changes are still handled and drawn while paused.
  let paused = false;

  function layout() {
    renderer.resize(window.innerWidth, window.innerHeight, settings.fontSize);
    simulation = new Simulation(renderer.columns, renderer.rows, settings);
    renderer.setState(simulation.data);
    // A new grid starts with no step debt, so a resize can never trigger a
    // burst of catch-up steps, including after a long pause.
    pendingSteps = 0;
    needsLayout = false;
    needsRender = true;
  }

  // Wipes the current field and generates a fresh screen of code at the
  // current size and settings. Layout changes pending while paused are folded
  // in, so the reset never draws a grid built for an old size.
  function reset() {
    if (needsLayout) {
      layout();
    } else {
      simulation = new Simulation(renderer.columns, renderer.rows, settings);
      renderer.setState(simulation.data);
      pendingSteps = 0;
      needsRender = true;
    }
  }

  function setPaused(value) {
    paused = value;
    // Drop the time that passed while paused so the simulation resumes from
    // the frozen frame instead of fast-forwarding through the pause.
    lastTime = performance.now();
    pendingSteps = 0;
    pausedEl.hidden = !paused;
    menu.setPaused(paused);
  }

  function applySettings(changed) {
    if (changed.includes('fontSize')) {
      needsLayout = true;
    } else if (changed.includes('nullStreamDensity')) {
      // Rebuilding the streams applies Gaps immediately, even while paused;
      // the freshly written state is drawn on the next render.
      simulation.createStreams();
      renderer.setState(simulation.data);
    }
    screenEl.style.opacity = settings.screenTextureOpacity;
    screenEl.style.display = settings.screenTextureOpacity > 0 ? '' : 'none';
    needsRender = true;
  }

  const menu = new Menu(
    settings,
    (changed) => {
      applySettings(changed);
      saveSettings(settings);
    },
    (action) => {
      if (action === 'pause') {
        setPaused(!paused);
      } else if (action === 'reset') {
        reset();
      }
    },
  );
  applySettings([]);

  const hintEl = document.querySelector('.hint');
  hintEl.addEventListener('click', () => {
    hintEl.hidden = true;
    menu.open();
  });

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) {
      return;
    }
    // Playback keys don't fire while a menu control is focused, so a space on
    // a button or an "r" typed into a control can't trigger them.
    const target = e.target;
    const inMenu =
      target instanceof HTMLElement &&
      target.closest('.menu') &&
      target.tagName !== 'BODY';
    if (e.key === '/') {
      // Keeps Firefox from opening its quick find bar.
      e.preventDefault();
      hintEl.hidden = true;
      menu.toggle();
    } else if (e.key === 'Escape') {
      menu.close();
    } else if (e.key === 'c' || e.key === 'C') {
      hud.toggle();
    } else if (!inMenu && e.key === ' ') {
      // Space would otherwise scroll the page.
      e.preventDefault();
      setPaused(!paused);
    } else if (!inMenu && (e.key === 'r' || e.key === 'R')) {
      reset();
    }
  });

  window.addEventListener('resize', () => {
    // Rebuilding is deferred to the next frame, which keeps running while
    // paused, so the new grid is ready before the simulation resumes.
    needsLayout = true;
  });

  terminalEl.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
  });
  terminalEl.addEventListener('webglcontextrestored', () => {
    renderer.init();
    contextLost = false;
    needsLayout = true;
  });

  const rain = function (now) {
    requestAnimationFrame(rain);
    frameRate.count(now);
    // A long gap means the tab was in the background. Don't try to catch up.
    const elapsed = Math.min(now - lastTime, 250);
    lastTime = now;
    if (contextLost) {
      return;
    }
    if (needsLayout) {
      layout();
    }

    if (!paused) {
      pendingSteps += (elapsed / 1000) * STEPS_PER_SECOND * settings.speed;
      const steps = Math.min(Math.floor(pendingSteps), MAX_STEPS_PER_FRAME);
      pendingSteps -= Math.floor(pendingSteps);
      for (let i = 0; i < steps; i++) {
        simulation.step();
      }
      if (steps > 0) {
        renderer.setState(simulation.data);
        needsRender = true;
      }
    }

    // The code only changes on a step, so most frames have nothing to draw.
    // While paused the loop still renders when a layout or a setting change
    // requests one, so resized or reconfigured frames show up immediately.
    if (needsRender) {
      renderer.render(settings);
      needsRender = false;
    }
  };
  requestAnimationFrame(rain);
}

function start() {
  try {
    makeItRain();
  } catch (e) {
    console.error(e);
    document.querySelector('.unsupported').hidden = false;
  }
}

// The glyph atlas is drawn once, so the font has to be loaded first.
document.fonts
  .load(`${settings.fontSize}px ${FONT_FACE}`, GLYPHS)
  .then(start, start);
