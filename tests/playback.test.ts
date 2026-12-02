import { expect, test } from "@playwright/test";

const playButton = "[data-testid='contol-bar--play-button']";
const icon = `${playButton} span`;

/**
 * Instrument the real Web Audio graph before any app code runs so tests can
 * observe how many buffer sources are scheduled and later cancelled.
 */
async function instrumentAudio(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    const counters = {
      sourcesCreated: 0,
      sourcesStopped: 0,
      gainsConnected: 0,
      gainsDisconnected: 0,
    };
    const w = window as unknown as { __vuedioAudio: typeof counters };
    w.__vuedioAudio = counters;

    const OriginalContext = window.AudioContext;
    const PatchedContext = function (
      this: AudioContext & {
        createBufferSource: () => AudioBufferSourceNode;
        createGain: () => GainNode;
      }
    ) {
      const context = new OriginalContext();
      const originalCreateBufferSource =
        context.createBufferSource.bind(context);
      const originalCreateGain = context.createGain.bind(context);

      context.createBufferSource = () => {
        const source = originalCreateBufferSource();
        counters.sourcesCreated += 1;
        const originalStop = source.stop.bind(source);
        source.stop = ((...args: [when?: number]) => {
          counters.sourcesStopped += 1;
          originalStop(...args);
        }) as AudioBufferSourceNode["stop"];
        return source;
      };

      context.createGain = () => {
        const gain = originalCreateGain();
        const originalConnect = gain.connect.bind(gain);
        const originalDisconnect = gain.disconnect.bind(gain);
        gain.connect = ((...args: [destination: AudioNode]) => {
          counters.gainsConnected += 1;
          return originalConnect(...args);
        }) as GainNode["connect"];
        gain.disconnect = ((...args: []) => {
          counters.gainsDisconnected += 1;
          originalDisconnect(...args);
        }) as GainNode["disconnect"];
        return gain;
      };

      return context;
    } as unknown as typeof AudioContext;
    PatchedContext.prototype = OriginalContext.prototype;
    window.AudioContext = PatchedContext;
  });
}

test.describe("sample loading and playback start timing", () => {
  test("Play requested before samples load starts automatically when ready", async ({
    page,
  }) => {
    let releaseSamples: () => void = () => {};
    const samplesBlocked = new Promise<void>((resolve) => {
      releaseSamples = resolve;
    });

    await page.route("**/data/*.wav", async (route) => {
      await samplesBlocked;
      await route.continue();
    });

    await instrumentAudio(page);
    await page.goto("/");

    // Arm the first kick note so an actual buffer source gets scheduled.
    await page
      .locator("[data-testid='note-list--kick'] > button")
      .nth(1)
      .click();
    await page.locator(playButton).click();
    await expect(page.locator(icon)).toHaveClass(/.*ph--pause-fill.*/);

    // While decoding is blocked the scheduler must not run at all.
    await page.waitForTimeout(300);
    const before = await page.evaluate(
      () =>
        (window as unknown as { __vuedioAudio: { sourcesCreated: number } })
          .__vuedioAudio.sourcesCreated
    );
    expect(before).toBe(0);

    releaseSamples();

    // Once loading finishes, playback starts without another click.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __vuedioAudio: { sourcesCreated: number };
                }
              ).__vuedioAudio.sourcesCreated
          ),
        { timeout: 5000 }
      )
      .toBeGreaterThan(0);
    await expect(page.locator(icon)).toHaveClass(/.*ph--pause-fill.*/);
  });
});

test.describe("rapid start/stop toggling", () => {
  test("Fast alternating clicks never leave a scheduler running after a final pause", async ({
    page,
  }) => {
    await instrumentAudio(page);
    await page.goto("/");
    await page.waitForFunction(
      () =>
        (window as unknown as { __vuedioAudio?: unknown }).__vuedioAudio !==
        undefined
    );
    await page
      .locator("[data-testid='note-list--kick'] > button")
      .nth(1)
      .click();

    const button = page.locator(playButton);
    // Hammer the button with rapid, alternating play/pause clicks.
    for (let i = 0; i < 8; i++) {
      await button.click();
    }
    await expect(page.locator(icon)).toHaveClass(/.*ph--play-fill.*/);

    // Whatever intermediate schedulers existed, the final state must create
    // no further sources: a single scheduler fully owned by the current run.
    const sourcesNow = await page.evaluate(
      () =>
        (window as unknown as { __vuedioAudio: { sourcesCreated: number } })
          .__vuedioAudio.sourcesCreated
    );
    await page.waitForTimeout(500);
    const sourcesLater = await page.evaluate(
      () =>
        (window as unknown as { __vuedioAudio: { sourcesCreated: number } })
          .__vuedioAudio.sourcesCreated
    );
    expect(sourcesLater).toBe(sourcesNow);

    // One more click starts cleanly and schedules again from beat one.
    await button.click();
    await expect(page.locator(icon)).toHaveClass(/.*ph--pause-fill.*/);
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __vuedioAudio: { sourcesCreated: number };
                }
              ).__vuedioAudio.sourcesCreated
          ),
        { timeout: 5000 }
      )
      .toBeGreaterThan(sourcesLater);
  });
});

test.describe("pause tears down scheduled sound", () => {
  test("Pausing stops pending sources, disconnects output and leaves no scheduler", async ({
    page,
  }) => {
    await instrumentAudio(page);
    await page.goto("/");
    await page.waitForFunction(
      () =>
        (window as unknown as { __vuedioAudio?: unknown }).__vuedioAudio !==
        undefined
    );

    await page
      .locator("[data-testid='note-list--kick'] > button")
      .nth(1)
      .click();
    await page.locator(playButton).click();

    // Let the lookahead scheduler queue its first beats.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __vuedioAudio: { sourcesCreated: number };
                }
              ).__vuedioAudio.sourcesCreated
          ),
        { timeout: 5000 }
      )
      .toBeGreaterThan(0);

    // Restart and pause immediately so the lookahead window is guaranteed to
    // hold sources scheduled for the future rather than already-played ones.
    await page.locator(playButton).click();
    await page.locator(playButton).click();
    const createdOnRestart = await page.evaluate(
      () =>
        (window as unknown as { __vuedioAudio: { sourcesCreated: number } })
          .__vuedioAudio.sourcesCreated
    );
    await page.locator(playButton).click();

    // Pending sources scheduled ahead of the playhead are cancelled...
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __vuedioAudio: { sourcesStopped: number };
                }
              ).__vuedioAudio.sourcesStopped
          ),
        { timeout: 2000 }
      )
      .toBeGreaterThanOrEqual(createdOnRestart);
    // ...and the output graph is disconnected on pause.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __vuedioAudio: { gainsDisconnected: number };
                }
              ).__vuedioAudio.gainsDisconnected
          ),
        { timeout: 2000 }
      )
      .toBeGreaterThan(0);

    // The strongest "no residual playback" guarantee: after pausing the
    // scheduler creates no new sources even while the page keeps running.
    const sourcesAtPause = await page.evaluate(
      () =>
        (window as unknown as { __vuedioAudio: { sourcesCreated: number } })
          .__vuedioAudio.sourcesCreated
    );
    await page.waitForTimeout(500);
    const sourcesAfterWaiting = await page.evaluate(
      () =>
        (window as unknown as { __vuedioAudio: { sourcesCreated: number } })
          .__vuedioAudio.sourcesCreated
    );
    expect(sourcesAfterWaiting).toBe(sourcesAtPause);
  });
});
