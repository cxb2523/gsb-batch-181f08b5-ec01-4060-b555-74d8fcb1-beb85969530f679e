import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

/**
 * Cancellable conversion lifecycle end-to-end coverage.
 *
 * The app exposes read-only diagnostics under `?e2e=1` at `window.__beadStudio`.
 * `conversion()` reports the live job id, whether a Worker is attached, and how
 * many pixel bytes are still retained, so these tests can observe termination
 * and buffer release that are otherwise invisible from the DOM.
 */

async function prepare(page) {
  await page.goto('/?lang=en-US&e2e=1');
  await page.setInputFiles('#imageInput', resolve('tests/fixtures/rocket-badge.png'));
  await waitForIdle(page);
}

async function waitForIdle(page) {
  await expect(page.locator('#convertOverlay')).not.toHaveClass(/is-visible/, { timeout: 30_000 });
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.conversion().busy)).toBe(false);
}

async function stats(page) {
  return page.evaluate(() => window.__beadStudio.stats());
}

test('normal completion commits one result and releases the worker', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'lifecycle instrumentation runs once in Chromium');
  await prepare(page);

  const initial = await stats(page);
  expect(initial.total).toBeGreaterThan(0);
  const conversion = await page.evaluate(() => window.__beadStudio.conversion());
  expect(conversion.busy).toBe(false);
  expect(conversion.hasWorker).toBe(false);
  expect(conversion.pendingPixelBytes).toBe(0);
  // Canvas, material counts, and color total must come from the same grid.
  const crossCheck = await page.evaluate(() => {
    const grid = window.__beadStudio.gridCodes();
    const dom = {
      beads: Number((document.querySelector('#totalBeads').textContent || '0').replace(/[^0-9]/g, '')),
      colors: Number((document.querySelector('#usedColors').textContent || '0').replace(/[^0-9]/g, '')),
    };
    const nonEmpty = grid.filter(Boolean).length;
    const distinct = new Set(grid.filter(Boolean)).size;
    return { dom, nonEmpty, distinct };
  });
  expect(crossCheck.dom.beads).toBe(crossCheck.nonEmpty);
  expect(crossCheck.dom.colors).toBe(crossCheck.distinct);
});

test('cancelling mid-conversion terminates the worker and returns to a ready state', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'worker lifecycle runs once in Chromium');
  await prepare(page);
  const before = await stats(page);

  // Kick off a fresh conversion and cancel it while it is still running.
  await page.evaluate(() => { window.__beadStudio.forceConvert(); });
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.conversion().busy)).toBe(true);
  const running = await page.evaluate(() => window.__beadStudio.conversion());
  expect(running.latestId).toBeGreaterThan(0);

  await page.locator('#cancelConvertBtn').click();
  await expect(page.locator('#convertOverlay')).not.toHaveClass(/is-visible/);

  // The cancelled job must be torn down: no running worker, no retained pixels.
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.conversion())).toMatchObject({ busy: false, hasWorker: false, pendingPixelBytes: 0 });
  // The UI returns to an editable state rather than staying "loading".
  await expect(page.locator('#convertBtn')).toBeEnabled();
  const after = await stats(page);
  expect(after).toEqual(before);

  // And a new conversion can be started again.
  await page.evaluate(() => { window.__beadStudio.forceConvert(); });
  await waitForIdle(page);
  expect((await stats(page)).total).toBeGreaterThan(0);
});

test('rapid palette switching remaps one grid and never mixes palettes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'palette switching runs once in Chromium');
  await prepare(page);
  const base = await stats(page);
  expect(base.total).toBeGreaterThan(0);

  const sequence = ['starter-12', 'monochrome-8', 'mard-compatible-base-221', 'starter-12'];
  for (const id of sequence) {
    await page.evaluate((providerId) => window.__beadStudio.switchPalette(providerId), id);
    await expect.poll(async () => page.evaluate(() => window.__beadStudio.paletteProviderId())).toBe(id);
    await expect.poll(async () => page.evaluate(() => window.__beadStudio.conversion().busy)).toBe(false);
    const snapshot = await page.evaluate(() => ({
      stats: window.__beadStudio.stats(),
      palette: window.__beadStudio.paletteCodes(),
      grid: [...new Set(window.__beadStudio.gridCodes().filter(Boolean))],
    }));
    // Every remaining cell code must exist in the active palette.
    expect(snapshot.grid.every((code) => snapshot.palette.includes(code))).toBe(true);
    // Material counts derive from that same remapped grid.
    expect(snapshot.stats.codes).toEqual([...snapshot.grid].sort());
  }

  // Switching back to the base palette must not lose the non-empty cells.
  await page.evaluate(() => window.__beadStudio.switchPalette('mard-compatible-base-221'));
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.paletteProviderId())).toBe('mard-compatible-base-221');
  const restored = await stats(page);
  expect(restored.total).toBe(base.total);

  // Undo/redo must keep indices consistent with the palette that owns them.
  await page.locator('#undoBtn').click();
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.paletteProviderId())).toBe('starter-12');
  const undone = await page.evaluate(() => ({
    palette: window.__beadStudio.paletteCodes(),
    codes: [...new Set(window.__beadStudio.gridCodes().filter(Boolean))],
  }));
  expect(undone.codes.every((code) => undone.palette.includes(code))).toBe(true);

  await page.locator('#redoBtn').click();
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.paletteProviderId())).toBe('mard-compatible-base-221');
});

test('a palette switch requested during conversion applies only after the new result lands', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'deferred palette switch runs once in Chromium');
  await prepare(page);

  await page.evaluate(() => { window.__beadStudio.forceConvert(); });
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.conversion().busy)).toBe(true);
  await page.evaluate(() => window.__beadStudio.switchPalette('starter-12'));
  // Deferred: the active provider is still the base until the job finishes.
  expect(await page.evaluate(() => window.__beadStudio.paletteProviderId())).toBe('mard-compatible-base-221');
  expect(await page.evaluate(() => window.__beadStudio.pendingPalette())).toBe('starter-12');

  await waitForIdle(page);
  await expect.poll(async () => page.evaluate(() => window.__beadStudio.paletteProviderId())).toBe('starter-12');
  expect(await page.evaluate(() => window.__beadStudio.pendingPalette())).toBeNull();
  const snapshot = await page.evaluate(() => ({
    palette: window.__beadStudio.paletteCodes(),
    grid: [...new Set(window.__beadStudio.gridCodes().filter(Boolean))],
    stats: window.__beadStudio.stats(),
  }));
  expect(snapshot.palette.every((code) => /^S\d+$/.test(code))).toBe(true);
  expect(snapshot.grid.every((code) => snapshot.palette.includes(code))).toBe(true);
});
