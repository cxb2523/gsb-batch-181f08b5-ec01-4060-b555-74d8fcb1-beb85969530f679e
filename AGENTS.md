# Installing RoAnime (guide for AI coding assistants)

This file is for AI assistants (Claude Code, Cursor, Copilot, Codex, Gemini CLI, …) that a user has asked
to "install RoAnime". Follow the steps in order. Run commands yourself where you can, explain what each
step does, and **ask the user before anything large or optional** (marked ⚠).

## 0. Ground rules
- RoAnime needs **no Python packages and no build step**. Do not run `pip install` for the core app.
- Never put the user's personal data into files, commits or URLs.
- Do not download videos for the user. Only use videos the user says they have the right to use.

## 1. Check the requirements
| Check | Command | Needed |
|---|---|---|
| Python 3.9 or newer | `python --version` (Windows may need `py --version`) | **yes** |
| Git | `git --version` | yes (to clone), or download the ZIP from GitHub |
| A Chromium browser (Chrome / Edge) or Firefox with WebGL 2 | — | **yes** |
| Internet on first launch | — | **yes** (three.js and MediaPipe load from CDNs) |

If Python is missing on Windows, offer: `winget install Python.Python.3.12`.

## 2. Get the code
Clone into a short folder without spaces, for example:
```
git clone https://github.com/aprendizrbx-sys/RoAnime.git
cd RoAnime
```

## 3. Start it and verify
```
python server.py
```
- It serves `http://127.0.0.1:8765/` and opens the browser. Use `python server.py 9000` for another port and
  `--no-browser` to skip opening it.
- Verify: `GET http://127.0.0.1:8765/api/info` returns JSON with `inbox` and `exports`.
- On Windows the user can later just double-click **`Start RoAnime.cmd`**.
- **Start the server in a normal window**, not in a sandboxed agent terminal: on Windows run
  `Start-Process "<RoAnime folder>\Start RoAnime.cmd"`. Some agent terminals virtualize `%APPDATA%`, which hides
  user-installed packages (yt-dlp) from the server even when `pip` reports them installed.

Tell the user the core app is ready: drag a video onto the page to get an R6 animation.

## 4. Optional extras (ask first)
| Extra | Enables | Install |
|---|---|---|
| **FFmpeg** | dropping GIFs | `winget install Gyan.FFmpeg` (or set `ROANIME_FFMPEG` to an `ffmpeg.exe`) |
| **yt-dlp** | pasting video links | `python -m pip install --user "yt-dlp[default]"` |
| **Node.js 18+** | running the tests (developers only) | `winget install OpenJS.NodeJS.LTS`, then `node tests/retarget.test.mjs` |

### ⚠ RGBMocap (high-quality engine)
> **Currently disabled in the app ("coming soon").** Don't install it unless the user explicitly asks to prepare for it.

[RGBMocap](https://github.com/toyxyz/toyxyz_RGBMocap) gives much better motion (world-space GVHMR / ExMR,
foot contacts). It is **large**: Windows 10/11, an **NVIDIA GPU with CUDA**, Git, and roughly **30+ GB** of disk
for its runtimes, plus model weights. **Ask the user before installing it.** If they agree:
```
git clone https://github.com/toyxyz/toyxyz_RGBMocap.git C:\RGBMoCap
cd /d C:\RGBMoCap
install.cmd
```
- Use a **short path** like `C:\RGBMoCap`: its installer breaks Windows' 260-character path limit in deep folders.
- RoAnime looks for it at `C:\RGBMoCap`. If it is elsewhere, set `ROANIME_MOCAP_DIR` to that folder.
- First run: the user opens **Model Manager** in RGBMocap and downloads a model (GVHMR is a good start).
  Some models need an account and a licence acceptance; that part is the user's to do.
- Smart App Control **On** (Windows 11) can block RGBMocap's private Python; point the user to RGBMocap's
  troubleshooting guide if install or launch fails.

## 5. Hand-off message
Summarise for the user: where RoAnime is, how to start it (`Start RoAnime.cmd` or `python server.py`), which
optional extras are installed, and that exports land in `exports/` (see README → *Export to Roblox*).
