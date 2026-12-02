# Offline audio-pipeline tests

No network, no npm, no external audio files. The harness generates WAV blobs inside the
browser and drives the real engine through real drag-and-drop and keyboard events.

## What runs

| File | Scope |
| :--- | :--- |
| `harness.js` | In-page instrumentation: wraps `Audio`, `AudioContext`, `AnalyserNode`, `URL`; generates 16-bit WAV `File`s; fires real `DragEvent`/`KeyboardEvent`s; records PASS/FAIL. |
| `nobeats.html` + `nobeats-test.js` | Song **without** a beat table — FFT/AnalyserNode path, two-source teardown/rebuild, pause/resume/seek/R, paused drop, corrupt-file fallback, recovery. |
| `beats.html` + `beats-test.js` | Song **with** a beat table — no analyser is ever created, gate/missing-audio fallback, source switching and clock controls including the `-4.3s` lead-in. |
| `run-tests.ps1` | Launches headless Chrome/Edge with a local CDP endpoint and prints the in-page results. |
| `run-prod.ps1` | Opens the **real** `songs/fallingforyou/index.html`, dismisses its gate, drops two generated audio files in sequence, and exercises Space / arrows / R against the production page. |

## Run

```powershell
# engine-level suites (28 + 18 assertions)
powershell -ExecutionPolicy Bypass -File run-tests.ps1 -Page nobeats
powershell -ExecutionPolicy Bypass -File run-tests.ps1 -Page beats

# real acceptance page (songs/fallingforyou/index.html, 16 assertions)
powershell -ExecutionPolicy Bypass -File run-prod.ps1
```

Or open `nobeats.html` / `beats.html` directly in any browser and read the result panel.
Chrome/Edge headless needs `--remote-debugging-address=127.0.0.1` alongside the port flag,
which the scripts already pass.

## Manual acceptance (as requested)

1. Open `songs/fallingforyou/index.html` in a browser and click through the `$ node …` gate.
2. Drag a local audio file onto the window, let it play, then drag a second one: the keyboard
   glow and camera punches keep following the new source, and the position continues instead
   of restarting at 0.
3. Space (pause/resume), ←/→ (±5 s), R (replay): the lyric typing position stays locked to
   the audio position.
