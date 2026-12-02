<div align="center">

# RoAnime

**Turn any video into an editable Roblox R6 animation, right in your browser.**

Drop in a clip, get a keyframed R6 animation, polish it on a timeline, and export it straight to Roblox Studio.

![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)
![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue.svg)
![Platform: Windows](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6.svg)
![No build step](https://img.shields.io/badge/build-none-lightgrey.svg)

![RoAnime editor](docs/screenshot.png)

</div>

---

## Contents
- [Install with your AI assistant](#install-with-your-ai-assistant)
- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Two motion engines](#two-motion-engines)
- [Setting up RGBMocap](#setting-up-rgbmocap)
- [Editing](#editing)
- [Export to Roblox](#export-to-roblox)
- [Configuration](#configuration)
- [Project layout](#project-layout)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Credits and third-party software](#credits-and-third-party-software)
- [License](#license)

## Install with your AI assistant

Using Claude Code, Cursor, Copilot, Codex or another coding assistant? Paste this:

> Install RoAnime from https://github.com/aprendizrbx-sys/RoAnime and follow its `AGENTS.md`.

The assistant checks your machine, sets RoAnime up, starts it, and asks before installing any optional extras
(such as the multi-gigabyte RGBMocap engine).

## Features

- **Video → R6 in one drop.** MediaPipe Pose runs locally in the browser and a dedicated solver retargets the
  motion onto Roblox's six-part R6 rig.
- **High-quality path with RGBMocap.** Import world-space BVH motion (GVHMR / ExMR, with foot contacts); new
  exports are picked up and converted automatically.
- **Any source.** Video files, GIFs, YouTube / Shorts links (and most video sites), or any `.bvh`
  (RGBMocap, Mixamo, CMU…).
- **Built-in clip cutter.** Trim the part of the video you want before capture.
- **Full keyframe editor.** Rotate and move gizmos on a real R6 model, per-part timeline, retiming, copy/paste
  poses, undo/redo.
- **Clean-up tools.** Smoothing, key reduction, ground fixing, root-motion modes (full / vertical / in place),
  mirroring and trimming, all re-appliable.
- **Gameplay events.** `HitboxActive`, `VFX_Trigger`, `Footstep`, `Sound` or custom markers, exported as
  Roblox `KeyframeMarker`s.
- **Weapon prop.** An optional sword parented to either hand, keyed like any other part.
- **Roblox-ready export.** A `KeyframeSequence` (`.rbxmx`) for the Animation Editor, or a Lua snippet for the
  Command Bar.
- **Private by design.** Everything runs on `127.0.0.1`; your videos never leave your machine.

## Requirements

### Core (required)
| Requirement | Notes |
|---|---|
| **Windows 10 / 11** | The editor itself is cross-platform; the RGBMocap launcher and `.cmd` shortcut are Windows-only. |
| **Python 3.9+** | Standard library only, with no `pip install` for the core app. |
| **A modern browser with WebGL 2** | Chrome or Edge recommended; Firefox works. |
| **Internet on first launch** | three.js and MediaPipe are loaded from public CDNs and then cached by the browser. |
| **Roblox Studio** | To import and publish the animations. |

### Optional
| Extra | Unlocks | How to get it |
|---|---|---|
| **FFmpeg** | Dropping GIFs (converted to MP4) | `winget install Gyan.FFmpeg`. RoAnime also finds the copy bundled with RGBMocap. |
| **yt-dlp** | Pasting video links | `python -m pip install --user "yt-dlp[default]"` |
| **RGBMocap** | The high-quality motion engine | See [Setting up RGBMocap](#setting-up-rgbmocap). Needs an **NVIDIA GPU (CUDA)**, Git and **~30+ GB** of disk. |
| **Node.js 18+** | Running the test suite | `winget install OpenJS.NodeJS.LTS` |

## Quick start

```bash
git clone https://github.com/aprendizrbx-sys/RoAnime.git
cd RoAnime
python server.py
```

Your browser opens **http://127.0.0.1:8765**. On Windows you can simply double-click **`Start RoAnime.cmd`**
next time.

1. Drag a video (or GIF / `.bvh`) onto the page, or paste a link and press **Get**.
2. Cut the part you want and let the built-in AI capture it.
3. Polish the motion in the editor.
4. Click **Export .rbxmx** and bring it into Roblox Studio.

## Two motion engines

> [!NOTE]
> **RGBMocap support is still being worked on.** For now its buttons in the app show a *coming soon* message;
> use the Built-in AI engine. The setup below is kept for when it returns.

| Engine | How it works | Quality |
|---|---|---|
| **Built-in AI** (default) | [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) (Lite / Full / Heavy) runs in the browser, then the R6 retargeter solves each joint. Fully automatic. | Good for most moves. No finger data; root depth is estimated. |
| **RGBMocap** | Switch to *RGBMocap*, drop the video in (RoAnime opens RGBMocap and keeps the video as reference). In RGBMocap: open the video → *Reconstruct 3D* → *File → Export… → BVH* into `mocap/exports`. RoAnime imports the new BVH and converts it automatically. | Much better: world-space motion (GVHMR / ExMR) with foot contacts. |

## Setting up RGBMocap

[RGBMocap](https://github.com/toyxyz/toyxyz_RGBMocap) by **toyxyz** is a free, native Windows motion-capture
app (MIT-licensed code; model files keep their own licences). RoAnime uses it as an optional external engine.
It isn't bundled.

**Requirements** (from RGBMocap's own guide): Windows 10/11, an NVIDIA GPU with CUDA, Git for Windows, and
roughly 30 GB or more of free disk for its runtimes, plus the model weights.

```cmd
git clone https://github.com/toyxyz/toyxyz_RGBMocap.git C:\RGBMoCap
cd /d C:\RGBMoCap
install.cmd
```

1. **Use a short path** such as `C:\RGBMoCap`. Its installer exceeds Windows' 260-character path limit in deep
   folders.
2. Open RGBMocap (`RGBMoCap.cmd`, or the **Open RGBMocap** button in RoAnime) and download a model in
   **Model Manager**. **GVHMR** is a good first choice. Some models require registration and accepting the
   provider's licence.
3. Point RGBMocap's BVH export at RoAnime's `mocap/exports` folder (the path is shown in the app with a
   **copy** button). With *Auto-import* on, every new export opens in the editor.

Installed somewhere else? Set `ROANIME_MOCAP_DIR` (see [Configuration](#configuration)). On Windows 11, if
**Smart App Control** is set to *On* it can block RGBMocap's private Python runtime; see RGBMocap's
troubleshooting guide.

## Editing

| Action | How |
|---|---|
| Select a body part | Click it in the viewport |
| Rotate / move (torso) | `E` rotate gizmo · `W` move gizmo, local or world space |
| Key a part / all parts | `K` / `Shift+K` |
| Retime | Drag keyframe diamonds; drag the *Keyframes* row to move a whole pose |
| Add a key | Double-click a timeline row |
| Copy / paste pose | `Ctrl+C` / `Ctrl+V` |
| Undo / redo | `Ctrl+Z` / `Ctrl+Y` |
| Play / pause | `Space` |
| Events | Add `HitboxActive`, `VFX_Trigger`, `Footstep`, `Sound` or a custom name on the *Events* row |

The **Conversion** panel re-runs smoothing, key reduction, root motion (full / vertical / in place), trim and
mirror on the captured motion. Press **Re-apply** after changing them. **Save project** stores everything as a
`.json` you can drop back in later.

## Export to Roblox

- **`.rbxmx` (KeyframeSequence):** in Studio, right-click your R6 rig → *Insert from File…*, move the sequence
  into the rig's `AnimSaves`, then open the **Animation Editor → Load → Publish**.
- **Lua:** select the rig and paste the snippet into the **Command Bar**.
- **Save to exports/** writes both files into the `exports/` folder.

Event markers become `KeyframeMarker`s, which you can read with
`AnimationTrack:GetMarkerReachedSignal(name)`.

## Configuration

| Setting | Default | Purpose |
|---|---|---|
| `python server.py <port>` | `8765` | Serve on another port |
| `--no-browser` | off | Don't open the browser on start |
| `ROANIME_MOCAP_DIR` | `C:\RGBMoCap` | Where RGBMocap is installed |
| `ROANIME_FFMPEG` | auto | Path to `ffmpeg.exe` (otherwise `PATH`, then RGBMocap's bundled copy) |

## Project layout

```
server.py            local server: static files, save API, RGBMocap inbox, GIF and link import
Start RoAnime.cmd    Windows launcher
web/index.html       the editor
web/js/app.js        editor UI (three.js viewport, gizmos, timeline)
web/js/capture.js    in-browser MediaPipe video capture
web/js/retarget.js   BVH / MediaPipe → R6 solver (pure math)
web/js/roblox.js     KeyframeSequence (.rbxmx) + Lua export (Motor6D C0 math)
web/assets/          the R6 character model and its texture
mocap/exports/       RGBMocap BVH exports land here (watched)
exports/             saved Roblox files
tests/               solver tests
tools/               helper scripts (sample animation generator)
```

## Development

There is no build step: edit the files and refresh the browser.

```bash
node tests/retarget.test.mjs      # solver tests (Node.js 18+)
node tests/trim.test.mjs          # clip interval / trim consistency (A1-A5 + negative cases)
npm test                          # runs both suites
node tests/make_test_bvh.mjs walk_test.bvh 300   # synthetic 10 s walk BVH (default 60 frames / 2 s)
```

Cut intervals are carried end-to-end: `captureVideo` returns `clip: { start, end, duration }`
(source-video seconds; the frames are already resampled to the capture fps over that window),
`captureFromMediaPipe` propagates it, and `captureToR6` builds the output timeline from the clip
length — resampling at the output fps, t from 0, `duration` == the kept interval — so a trimmed
clip is never stretched by the source video fps or total frame count.

## Troubleshooting

| Problem | Fix |
|---|---|
| The page is blank or the model is missing | Check your internet connection on first launch (CDN scripts), then hard-refresh with `Ctrl+F5`. |
| "ffmpeg not found" when dropping a GIF | Install FFmpeg (`winget install Gyan.FFmpeg`) or set `ROANIME_FFMPEG`. |
| "yt-dlp is not installed" | `python -m pip install --user "yt-dlp[default]"` |
| "yt-dlp is not installed" even though it is | The server must run in the same Python, with the same user folders, as the install. Some sandboxed terminals (for example inside AI coding apps) hide `%APPDATA%`, so user-installed packages vanish. Start RoAnime from a normal window (double-click `Start RoAnime.cmd`), or install without `--user`. |
| "RGBMocap not found" | Install it to `C:\RGBMoCap`, or set `ROANIME_MOCAP_DIR`. |
| RGBMocap install fails with `WinError 3` / `206` | The path is too long. Clone it to a short folder like `C:\RGBMoCap`. |
| Port 8765 is in use | `python server.py 9000` |
| The animation looks wrong in Studio | Make sure the target rig is **R6**, and the sequence is in that rig's `AnimSaves`. |

## Credits and third-party software

RoAnime stands on the shoulders of these projects. None of them are bundled unless noted; each keeps its own
licence.

| Project | Used for | Licence |
|---|---|---|
| [RGBMocap](https://github.com/toyxyz/toyxyz_RGBMocap) by toyxyz | Optional high-quality motion capture (BVH export) | MIT (app code); model files have their own terms |
| [three.js](https://threejs.org/) r160 | 3D viewport, gizmos, orbit camera (CDN) | MIT |
| [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe) 0.10.14 + Pose Landmarker models | In-browser pose capture (CDN) | Apache 2.0 |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Optional video-link download | Unlicense |
| [FFmpeg](https://ffmpeg.org/) | Optional GIF → MP4 conversion | LGPL / GPL |

**Use responsibly.** Only capture and download videos you have the right to use. RoAnime is a fan-made tool and
is not affiliated with or endorsed by Roblox Corporation. *Roblox* and *R6* are trademarks of their respective
owner.

## License

RoAnime is released under the [MIT License](LICENSE).
