# ferro toggle, made with claude opus 5.5

a ferrofluid dark mode switch that claude opus 5.5 made in one html file

[![the switch turning dark mode on and off](demo.webp)](https://argofowl.github.io/ferro-toggle/)

**[try it live](https://argofowl.github.io/ferro-toggle/)**

people asked if this is really html only

it is. one [`index.html`](index.html), about 64 kb, no libraries, no build step, nothing loaded from outside

the liquid is drawn by webgl 2 shaders on one canvas, and the sound is made in the browser too

## controls

- click, drag or press space
- `m` mutes the sound
- add `?hq` to the url for full resolution
- add `?debug` for frame-by-frame inspection (`window.__ferro.step(ms)`, `.info()`, …)

## render state

window sizing, tab visibility and adaptive quality all share one render state,
so resizing, switching to the background and back, and frame-rate dips never
teleport the fluid or distort its proportions:

- the drawing buffer and the offscreen scene/bloom targets are rebuilt together
  from the CSS size, device pixel ratio and one quality coefficient, capped at a
  maximum pixel count; old targets are released before new ones are created
- while the tab is hidden the simulation pauses and the hidden time gap is never
  replayed on return, so motion continues smoothly from the current state
- adaptive resolution only changes while the page is visible and focused, steps
  down under sustained slow frames, and recovers with a hysteresis deadband and
  a cooldown so it does not hunt; `?hq` and `?debug` lock the resolution

`window.__ferro.info()` reports the current render size, pixel ratio, quality
coefficient and whether the resolution is locked (it also works in the no-WebGL2
fallback, reporting `webgl2:false`).

## tests

a dependency-free acceptance harness lives in [`tests/`](tests/). it needs only
perl and a Chrome/Chromium/Edge binary:

```sh
bash tests/run.sh
```

## run it

download `index.html` and open it in a browser with webgl 2

that's the whole install

## license

[mit](LICENSE)
