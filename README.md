# FALLINGFORYOU // LYRIC CODE

**A reusable CRT code-editor lyric visualizer engine in vanilla JavaScript and CSS, configured for "fallingforyou" by The 1975.**

Built by [evyarcvs](https://github.com/evyarcvs) · **Live Demo:** [evyarcvs.github.io/fallingforyou](https://evyarcvs.github.io/fallingforyou/)

```text
  fallingforyou.js *   your_coat.ts   smoke.css   between_the_lines.md
  --------------------------------------------------------------------
   1  /** fallingforyou.js · the 1975 // ryo-builds */
   2  import { you } from "./your_coat";
   3  // TODO: say it before the song ends
   4 > if ( i.read === "between_the_lines" ) return again;█
                      +-----------------------------+
                      | abc  again           string |
                      | f    again_again         fn |
                      | <>   about_you          var |
                      +-----------------------------+
  --------------------------------------------------------------------
  * 94 bpm   0 replies   Ln 4, Col 52   fallingforyou.js · ryo-builds
```

---

## Overview

**Lyric Code** turns timestamped LRC lyrics into live-typed JavaScript inside a 3D perspective CRT monitor — complete with human keystroke hesitation, adjacent-key QWERTY typos that pause and backspace themselves, a live-filtering IntelliSense popup populated with song-themed decoys, a reactive backlit mechanical keyboard, depth-of-field line blur, chromatic aberration trauma shakes, and an interactive post-song terminal sequence before CRT power-down.

Zero frameworks. Zero npm packages. Runs directly from `file://` or any static host.

### Engine Capabilities

- **Procedural AST-Style Lyric Transpiler:** Converts plain lyric lines on the fly into five rotating JavaScript syntactic forms (method calls, object literals, arrow/block bodies, `if (...) return` guards, and `const ... = await` statements) with syntax-highlighted tokens.
- **Humanized Keystroke & Typo Simulation:** Computes deterministic uneven inter-key intervals (`hash(i, j)`), pauses before delimiters, occasionally hits a physical QWERTY neighbor key with a red wavy lint underline, pauses in realization, presses `Backspace`, and corrects the token before the next timestamp.
- **3D Perspective Camera & CRT Optics:** Smoothly interpolates across seven cinematography presets (`standard`, `close`, `wide`, `dutch`, `side`, `far`, `warm`) with trauma-driven rotational shake, RGB split `drop-shadow` chromatic aberration, scanline moire, animated SVG film grain, and drifting foreground lens bokeh.
- **Dual-Mode Beat Synchronization:** Drives camera punches and keyboard underglow from precomputed drum hit maps (`beats` + quarter-note `pulse`) or live Web Audio FFT bass analysis (`AudioContext` + `AnalyserNode`) when an audio file is dropped onto the window.
- **Clock Fallback:** Runs the full choreography cleanly on `performance.now()` when no audio file is present, and locks onto `HTMLAudioElement.currentTime` automatically when audio is supplied.

---

## Architecture

```mermaid
flowchart LR
    subgraph INPUT["Song Definition (window.SONG)"]
        CFG["Palette, Tabs, Theme Words, Decoys"] --> ENG["Lyric Code Engine (lyric-code.js)"]
        LRC["Inline LRC / lyrics.lrc / LRCLIB API"] --> PARSE["LRC Parser + Offset"]
    end

    subgraph COMPILER["Procedural Code & Keystroke Planner"]
        PARSE --> AST["toCode() JS Token Generator"]
        AST --> TYPO["keySteps() QWERTY Neighbor Typos + Timing"]
    end

    subgraph LOOP["60 FPS Frame Loop (requestAnimationFrame)"]
        TYPO --> SYNC["Hybrid Clock (Audio currentTime or Perf Timer)"]
        ENG --> SYNC
        SYNC --> DOM["Token Renderer + Decoy Autocomplete + Minimap"]
        SYNC --> CAM["3D Perspective Camera + Trauma + Chromatic Split"]
        SYNC --> KB["Backlit 3D Mechanical Keyboard + Heartbeat HUD"]
        SYNC --> TERM["Post-Song Terminal Script + CRT Power-Off"]
    end
```

---

## Quick Start

### 1. Run Online (Visual Clock Mode + Drag-and-Drop Audio)

Open the live deployment in any modern browser:

**[https://ryo-builds.github.io/fallingforyou/](https://ryo-builds.github.io/fallingforyou/)**

Click or press any key at the `$ node fallingforyou.js` prompt to boot the CRT sequence. To run with synced sound, drag and drop your own `.mp3` clip anywhere onto the browser window before or during playback.

### 2. Run Locally

```bash
git clone https://github.com/ryo-builds/fallingforyou.git
cd fallingforyou
```

Open `songs/fallingforyou/index.html` (or the root `index.html`) directly in your browser — no local server is required for visual playback or local `file://` audio:

```powershell
# Windows PowerShell
Start-Process .\songs\fallingforyou\index.html
```

```bash
# macOS
open songs/fallingforyou/index.html

# Linux
xdg-open songs/fallingforyou/index.html
```

---

## Supplying Audio

Copyrighted audio files (`*.mp3`, `*.wav`, `*.m4a`, `*.flac`, `*.ogg`, `*.aac`) are intentionally excluded from this repository via `.gitignore`.

To run **fallingforyou** with synchronized audio, supply your own legally obtained `35.8s` audio clip (`1:52.4` to `2:28.2` of *"fallingforyou"* by The 1975) using either method:

1. **Local file placement:** Save the clip as `songs/fallingforyou/audio.mp3` and open `songs/fallingforyou/index.html`.
2. **Live drag-and-drop:** Drag any `.mp3`, `.wav`, `.m4a`, or `.ogg` file directly onto the open browser tab at any point.

---

## Controls & URL Parameters

| Input | Action |
| :--- | :--- |
| `Click` / `Any Key` | Dismiss initial terminal gate and trigger CRT boot sequence |
| `Space` | Pause or resume audio and typing timeline |
| `Left Arrow` / `Right Arrow` | Seek backward or forward by `5` seconds |
| `R` | Restart from the `-4.3s` silent CRT lead-in |
| `F` | Toggle browser fullscreen |
| `Drag & Drop Audio File` | Attach local audio on the fly and sync to current timestamp |
| `?t=12` *(URL query)* | Jump immediately to `0:12` (skips CRT boot animation) |

---

## Project Structure & Adding Songs

```text
fallingforyou/
├── index.html                      # Root entry redirect (forwards query/hash to active song)
├── engine/
│   ├── lyric-code.css              # 3D CRT, editor syntax theme, glitch/glow keyframes, keyboard
│   └── lyric-code.js               # LRC-to-JS transpiler, typo planner, camera rig, Web Audio sync
├── songs/
│   └── fallingforyou/
│       └── index.html              # Declarative window.SONG config, beat map, ending script, LRC
├── .gitignore                      # Excludes copyrighted audio formats and OS/editor clutter
└── LICENSE                         # MIT License
```

### Creating Another Song

1. Create a new folder under `songs/<track-name>/index.html` linking `../../engine/lyric-code.css` and `../../engine/lyric-code.js`.
2. Define `window.SONG` before loading `lyric-code.js`:
   - `title`, `artist`, `tabs`, `file`, and `colors` (`accent`, `cursor`, `keys`, `glow`).
   - Provide lyrics via inline `lrc: "..."`, a sibling `lyrics.lrc` file, or `lrclib: { artist, track }` for automatic synced-lyric lookup from `lrclib.net`.
   - Configure `kinds` to trigger chromatic glitches, warm glows, BPM spikes, or lens bokeh bursts whenever specific theme words are typed.
   - Optionally define `ending` (`mood: "happy" | "sad"` and `script: [...]`) for a post-track terminal sequence.

---

## License

Engine and project code are released under the [MIT License](./LICENSE) by [ryo-builds](https://github.com/evyarcvs). Song lyrics and audio belong to their respective rights holders.
