# acceptance tests

Local, zero-install verification for the three render-state chains (window
resize, foreground/background, adaptive quality) and the no-WebGL2 fallback.
There is no Node, Python or test framework: a small Perl static server plus the
system Chrome/Chromium/Edge in headless mode.

## run

```sh
bash tests/run.sh                 # everything
bash tests/run.sh --no-fallback   # skip the WebGL2-disabled check
PORT=8300 bash tests/run.sh       # choose a port if 8123 is taken
CHROME_BIN=/path/to/chrome bash tests/run.sh
```

It starts `tests/server.pl` itself, runs three suites, and exits non-zero if any
check fails.

## what is covered

| suite        | checks |
|--------------|--------|
| `resize`     | shared render state, aspect ratio kept on every resize (no stretch), one pixel ratio on both axes, offscreen targets rebuilt and the old ones released (no GL leak / error), fluid position continuous across a rebuild, DPR change through the same state and the `MAX_PIXELS` cap |
| `visibility` | simulation frozen while hidden (no time advance), the hidden time gap is never replayed on return, smooth resume from the current state, unfocused slow frames never lower quality |
| `quality`    | down-step only while visible + focused, render targets rebuilt at the lower resolution, hysteresis deadband blocks premature recovery, monotonic recovery back to full resolution with cooldown, no oscillation on a short slow blip, `?hq` / `?debug` lock resolution and never adapt |

Plus two standalone pages:

- `tests/production.html` — in a normal build `window.__ferro.info()` exists but
  the deterministic driving seams (`tick`, `setHidden`, …) are absent.
- `tests/fallback.html` — with WebGL disabled, the fallback notice renders and
  `__ferro.info()` still answers with `webgl2:false` without throwing.

## how it works

Headless Chrome's `--virtual-time-budget` advances `setTimeout`
deterministically but does not pump `requestAnimationFrame`. The app therefore
loads with `?test`, which enables a `window.__ferro` seam; the harness drives
every frame itself with `__ferro.tick(ms)`. Bulk frames skip the GPU render
(`tick(ms, { render:false })`) and only checkpoints force a real render, which
keeps the software-GL (`--use-angle=swiftshader`) run fast. Each page embeds an
`ACCEPTANCE_JSON` / `*_JSON` marker that the shell script greps and asserts on.

## `window.__ferro`

- Always present: `info()` → `{ width, height, cssWidth, cssHeight, dpr,
  pixelRatio, quality, locked, hdr, webgl2, … }`.
- Under `?test` / `?debug` additionally: `tick`, `render`, `step`, `manual`,
  `auto`, `setHidden`, `setFocused`, `setFrameMs`, `setDpr`, `resize`,
  `resetAdapt`, `glError`, plus the original `?debug` audio/input helpers.
- With no WebGL2 the same `info()` is exposed from the degraded branch and the
  rest of the GL pipeline is never entered.
