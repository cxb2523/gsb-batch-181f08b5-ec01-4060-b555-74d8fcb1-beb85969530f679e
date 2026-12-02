/**
 * Headless acceptance runner for the viewport-re-layout work.
 *
 *   python3 -m http.server 8000        # serve the repo, no build step
 *   node tests/acceptance.mjs          # or: node tests/acceptance.mjs http://localhost:8000
 *
 * Requires Puppeteer (`npm i -g puppeteer`) or an existing install on NODE_PATH;
 * it is the only dependency and is never part of the site itself.
 *
 * Every assertion talks to the app through the read-only `window.__odyssey`
 * diagnostics that `js/main.js` exposes for tests. Resizes are performed with a
 * real viewport change, exactly like a phone rotation or a window drag.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let puppeteer;
try { puppeteer = require('puppeteer'); }
catch { console.error('Puppeteer not found. Install it with: npm i -g puppeteer'); process.exit(2); }

const base = (process.argv[2] || 'http://localhost:8000').replace(/\/$/, '');
const url = `${base}/index.html`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ·  ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });

await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__odyssey && document.body.classList.contains('is-ready'), { timeout: 90000 });
await new Promise((r) => setTimeout(r, 1500));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snap = () => page.evaluate(() => window.__odyssey.snapshot());
// Poll until the eased camera follow has reached the current curve (software
// WebGL renders slowly, so a fixed sleep would be flaky).
const settle = async (maxMs = 3000) => {
  const start = Date.now();
  let s = await snap();
  while (s.curveGap > 0.05 && Date.now() - start < maxMs) {
    await sleep(150);
    s = await snap();
  }
  return s;
};
const clearance = () => page.evaluate(() => window.__odyssey.beltClearance());
const frame = () => page.evaluate(() => window.__odyssey.frame());
const setProgress = async (x) => { await page.evaluate((v) => window.__odyssey.command.scrollToProgress(v), x); await sleep(400); };
const setSize = async (w, h) => { await page.setViewport({ width: w, height: h }); return snap(); };
const walk = (n) => page.evaluate((k) => {
  const r = window.__odyssey.sampleCamera(k, 0.5);
  return new Promise((res) => setTimeout(() => res(r.read()), 600));
}, n);

// A. landscape baseline
await setProgress(0.05);
const a = await settle();
check('A1 landscape curve branch', !a.portrait && Math.abs(a.aspect - 1.6) < 0.01, `aspect=${a.aspect.toFixed(3)}`);
check('A2 camera sits on the curve', a.curveGap < 0.3, `gap=${a.curveGap.toFixed(3)}`);
check('A3 belt clears the flight path', (await clearance()) >= 5.9, `clearance=${(await clearance()).toFixed(2)}`);
const baseRocks = a.rocks;

// B. rotate to portrait: curves + belt + camera re-layout
await setProgress(0.42);
const before = await settle();
await setSize(820, 1180);
const b = await settle();
check('B1 portrait branch after rotation', b.portrait, `aspect=${b.aspect.toFixed(3)}`);
check('B2 camera snapped onto the NEW curve', b.curveGap < 0.3, `gap=${b.curveGap.toFixed(3)}`);
check('B3 the curve itself changed', Math.hypot(...b.want.map((v, i) => v - before.want[i])) > 5);
check('B4 belt rebuilt against the new curve', b.layoutCount > before.layoutCount, `layouts ${before.layoutCount}→${b.layoutCount}`);
check('B5 belt clears the new flight path', (await clearance()) >= 5.9, `clearance=${(await clearance()).toFixed(2)}`);
check('B6 rock count unchanged (no duplicates / leftovers)', b.beltCount === before.beltCount && b.beltData === before.beltData, `${before.beltCount}→${b.beltCount}`);
check('B7 dust count unchanged', b.dustCount === before.dustCount);
const moved = b.rocks.filter((r, i) => Math.hypot(...r.pos.map((v, k) => v - baseRocks[i].pos[k])) > 0.01).length;
check('B8 rock positions were re-placed', moved > 0.5 * b.rocks.length, `${moved}/${b.rocks.length} moved`);
const kept = b.rocks.every((r, i) => r.scale === baseRocks[i].scale && r.speed === baseRocks[i].speed
  && r.axis.every((v, k) => v === baseRocks[i].axis[k])
  && r.color.every((v, k) => Math.abs(v - baseRocks[i].color[k]) < 1e-9));
check('B9 scale / axis / speed / colour preserved', kept);

// C. framing vs planets (fractions of a chapter land inside its dwell plateau,
// where the camera parks on the keyframe and the framing is readable)
await setSize(1440, 900); await setProgress(0 / 7);
const fLand = await settle();
const fLandFrame = await frame();
check('C1 Earth framed at a sane distance (landscape)', fLandFrame.index === 0 && fLandFrame.dist > fLandFrame.radius * 1.5 && fLandFrame.dist < fLandFrame.radius * 6, `idx=${fLandFrame.index} dist=${fLandFrame.dist.toFixed(1)} r=${fLandFrame.radius}`);
await setSize(820, 1180); await setProgress(0 / 7);
await settle();
const fPort = await frame();
check('C2 Earth framed at a sane distance (portrait)', fPort.index === 0 && fPort.dist > fPort.radius * 1.5 && fPort.dist < fPort.radius * 8, `idx=${fPort.index} dist=${fPort.dist.toFixed(1)} r=${fPort.radius}`);
await setSize(1440, 900); await setProgress(4 / 7);
await settle();
const fJup = await frame();
check('C3 camera stays outside Jupiter', fJup.index === 4 && fJup.dist > fJup.radius * 1.4, `idx=${fJup.index} dist=${fJup.dist.toFixed(1)} r=${fJup.radius}`);

// D. rapid consecutive resizes
await setSize(1440, 900);
await setProgress(0.5);
const pre = await settle();
const samplesPromise = walk(40);
for (const [w, h] of [[1000, 700], [700, 1000], [1200, 800], [800, 1200], [1440, 900]]) {
  await page.setViewport({ width: w, height: h });
  await sleep(25);
}
const samples = await samplesPromise;
const after = await settle();
check('D1 last size wins', Math.abs(after.aspect - 1.6) < 0.01, `aspect=${after.aspect.toFixed(3)}`);
check('D2 no runaway belt layouts', after.layoutCount - pre.layoutCount <= 6, `layouts +${after.layoutCount - pre.layoutCount}`);
check('D3 rock count stable', after.beltCount === pre.beltCount, `${pre.beltCount}→${after.beltCount}`);
check('D4 camera back on curve', after.curveGap < 0.3, `gap=${after.curveGap.toFixed(3)}`);
check('D5 belt clears path', (await clearance()) >= 5.9, `clearance=${(await clearance()).toFixed(2)}`);
check('D6 no flicker storm (bounded discrete pops)', samples.filter((s) => s.jump).length <= 6, `${samples.filter((s) => s.jump).length}/${samples.length} pops`);
check('D7 rock identity preserved through the storm',
  after.rocks.every((x, i) => x.scale === pre.rocks[i].scale && x.axis.every((v, k) => v === pre.rocks[i].axis[k])));

// E. rotate during a chapter jump
await setSize(820, 1180);
await setProgress(0.0);
await page.evaluate(() => window.__odyssey.command.flyTo(document.querySelectorAll('.chapter')[6], { index: 6, duration: 2.6 }));
await sleep(700);
const mid = await snap();
check('E1 jump is in flight', !!mid.flight, JSON.stringify(mid.flight));
await setSize(1440, 900);
await sleep(2800);
const end = await settle();
const endFrame = await frame();
check('E2 jump completed and cleared', !end.flight, JSON.stringify(end.flight));
check('E3 ended on the Sgr A* chapter', endFrame.index === 6, `index=${endFrame.index}`);
check('E4 end camera on the NEW landscape curve', !end.portrait && end.curveGap < 0.3, `gap=${end.curveGap.toFixed(3)}`);
check('E5 scroll lands on the chapter after re-layout', Math.abs(end.progress - 6 / 7) < 0.05, `progress=${end.progress.toFixed(3)}`);
// reverse direction
await setSize(1440, 900); await setProgress(0.0);
await page.evaluate(() => window.__odyssey.command.flyTo(0, { index: 0, duration: 2.4 }));
await sleep(600);
await setSize(820, 1180);
await sleep(2600);
const end2 = await settle();
const endFrame2 = await frame();
check('E6 reverse jump lands on Earth in portrait', end2.portrait && !end2.flight && endFrame2.index === 0, `portrait=${end2.portrait} idx=${endFrame2.index}`);
check('E7 reverse jump ends on the new portrait curve', end2.curveGap < 0.3, `gap=${end2.curveGap.toFixed(3)}`);

// F. belt behaviour unchanged
await setSize(1440, 900);
await setProgress(0.0);
const far = await settle();
await setProgress(0.45);
const near = await settle();
check('F1 belt faded out at Earth, in near the belt', far.beltOpacity < 0.05 && near.beltOpacity > 0.5, `far=${far.beltOpacity.toFixed(2)} near=${near.beltOpacity.toFixed(2)}`);
check('F2 camera reaches the belt region', near.pos[2] < -150 && near.pos[2] > -340, `z=${near.pos[2].toFixed(1)}`);
// Tumble is a function of the rendered instance matrices; sample them across a
// handful of frames so a slow first frame cannot make the test flaky.
const tumbleNear = await page.evaluate(async () => {
  const api = window.__odyssey;
  const first = api.instanceMatrices();
  let changed = 0;
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 120));
    const next = api.instanceMatrices();
    let moved = 0;
    for (let k = 0; k < next.length; k += 16) {
      const same = first.slice(k, k + 16).every((v, j) => Math.abs(v - next[k + j]) < 1e-9);
      if (!same) moved++;
    }
    changed = Math.max(changed, moved);
  }
  return changed;
});
check('F3 rocks tumble while nearby', tumbleNear > 0.4 * near.beltCount, `${tumbleNear} spinning`);
await setProgress(0.0); await settle();
const tumbleFar = await page.evaluate(async () => {
  const api = window.__odyssey;
  const first = api.instanceMatrices();
  let changed = 0;
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 120));
    const next = api.instanceMatrices();
    for (let k = 0; k < next.length; k += 16) {
      if (!first.slice(k, k + 16).every((v, j) => Math.abs(v - next[k + j]) < 1e-9)) changed++;
    }
  }
  return changed;
});
check('F4 rocks stay still far from the belt', tumbleFar < 0.05 * far.beltCount, `${tumbleFar} spinning`);

check('G1 no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
