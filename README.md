<h1 align="center">ODYSSEY</h1>
<p align="center"><b>Beyond the pale blue dot.</b> A scroll-driven 3D journey from Earth to the event horizon of Sagittarius A*.</p>
<p align="center"><a href="https://odyssey-sable-nine.vercel.app"><img src="https://img.shields.io/badge/▶_LAUNCH-ff8c00?style=for-the-badge" alt="Launch"/></a></p>

<a href="https://odyssey-sable-nine.vercel.app"><img src=".github/preview.webp" width="100%" alt="Odyssey: flying from Earth past the Moon, Mars and the asteroid belt"/></a>

## The idea
Your scrollbar is the throttle. One unbroken camera flight carries you through eight chapters, with no hard cuts, and ends at a real-time ray-marched black hole.

| # | Chapter | Signature visual |
|:--:|:--|:--|
| 00 | Earth | Procedural continents, specular oceans, city lights on the night side, atmospheric rim glow |
| 01 | Moon | Harsh terminator, maria and crater noise |
| 02 | Mars | Rust terrain, polar cap, thin dusty atmosphere |
| 03 | Asteroid Belt | ~1,800 instanced rocks the camera flies *through* |
| 04 | Jupiter | Turbulent bands and the Great Red Spot |
| 05 | Saturn | Rings with the Cassini division and the planet's shadow |
| 06 | Sagittarius A* | Full-screen gravitational lensing and a Doppler-beamed accretion disk |
| 07 | Beyond | Outro, and a dive back toward the photon ring |

## Highlights
- **Zero image textures.** Every planet is built in GLSL shaders.
- **Speed you can feel.** Scroll faster for warp streaks, an FOV kick, camera roll and chromatic aberration.
- **Live HUD.** Mission clock, distance from Earth (switching from km to light-years), velocity and the current chapter.
- **Chapter rail.** Click a chapter and the camera flies there.
- **Accessible.** Real text rather than canvas, and `prefers-reduced-motion` turns off smoothing, warp and aberration.

## Built with
Three.js · GLSL · GSAP ScrollTrigger · Lenis. Plain HTML, CSS and JS modules, with no build step.

## Run it locally
```bash
python3 -m http.server 8000   # then open http://localhost:8000
```
Product and design notes live in [`PRD.md`](PRD.md) and [`UI.md`](UI.md).

## Resizing the window
A viewport change is a full re-layout, not just a camera-curve rebuild. On every
resize the app rebuilds the position/look curves from the new aspect ratio,
re-places the asteroid-belt rocks and dust against the rebuilt path (each rock
keeps its scale, spin axis, spin rate and colour — only its position changes),
and snaps the camera for the current scroll progress onto the new curve before
the next frame is drawn. A chapter jump that is in flight when the size changes
is re-aimed at the chapter's new document position and finishes on the new
curve, and a burst of resizes collapses to the final size with no leftover or
doubled instances.

## Acceptance checks
Both are plain static pages — no build step.

- **In a browser:** serve the repo as above and open
  `http://localhost:8000/tests/acceptance.html`. It auto-runs 32 checks inside a
  live `<iframe>` copy of the site (rotate portrait/landscape, rapid size
  bursts, a resize mid chapter-jump) and prints PASS/FAIL and a summary.
- **Headless:** with [Puppeteer](https://pptr.dev) available
  (`npm i -g puppeteer`), run `node tests/acceptance.mjs http://localhost:8000`.
  It adds two reverse-direction turn-mid-jump checks (34 total), drives real
  viewport changes, and exits non-zero on failure.

Both drive the site only through the read-only `window.__odyssey` diagnostics in
`js/main.js`.


<p align="center"><sub>Built by <a href="https://github.com/Amritanshu-nirjhar">Amritanshu Nirjhar</a> · more at the <a href="https://amritanshu-portfolio-beryl.vercel.app">portfolio ↗</a></sub></p>
