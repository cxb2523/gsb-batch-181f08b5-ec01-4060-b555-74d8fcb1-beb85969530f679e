---
name: vscode-lyric-studio
description: >-
  Studio-grade AI agent skill for creating 1080x1920 @ 120fps 3D Curved OLED Monitor VS Code
  kinetic coding typography videos synced to any song — featuring idiomatic verbatim left-to-right
  TypeScript lyric syntax, After Effects Graph-Editor 3D camera choreography, Copilot ghost-text,
  3D IntelliSense popups, Live Replace, Error Lens pills, Terminal Dive endings, pure #000000 OLED
  black, deterministic Quality Gate v2.2 linting, and local TikTok HD 60fps delivery. Use whenever
  the user asks to create a VS Code coding typography edit or export crisp 60fps TikTok HD masters.
---

# VS Code Lyric Studio — 3D Curved OLED Kinetic Coding Typography

End-to-end production studio for creating **1080×1920 @ 120fps** 3D Curved OLED Monitor VS Code kinetic coding typography videos + anti-burik **TikTok HD 60fps** masters synced to any song, with zero *AI slop* and zero *jedag-jedug*.

---

## Bundled Kit (White-Label & Portable)

- **Starter Templates**: [`templates/engine.js`](./templates/engine.js), [`templates/choreography.template.js`](./templates/choreography.template.js), [`templates/index.html`](./templates/index.html), [`templates/server.mjs`](./templates/server.mjs)
- **Executable Scripts (Zero extra npm deps for FFmpeg tools)**:
  - [`scripts/fetch_lyrics.mjs`](./scripts/fetch_lyrics.mjs) — Fetches exact official synced & plain lyrics from LRCLIB (free, no API key) so Whisper never mishears or paraphrases words.
  - [`scripts/lint_choreography.mjs`](./scripts/lint_choreography.mjs) — Deterministic 0.1s choreography quality gate **v2.2** (blocks karaoke `l("...")` loops, paraphrased/reordered lyrics, unrealistic `a.b.c.d` dot-chain sentences, missing comma spaces, broken indentation, missing TS control flow, 3-token compression, stretched short tokens, robotic/copy-pasted `CAMERA_SHOTS` & `IMPACT_TIMES`, monotone syntax, missing `hero` bloom, clipped `autocomplete` popups, dummy `liveReplace`, overlaps, dead gaps, flat/wandering cameras, and missing Terminal Dives).
  - [`scripts/extract_audio_beats.mjs`](./scripts/extract_audio_beats.mjs) — Slices song climax, detects exact BPM + beat phase, generates 120Hz `edit_envelopes.json`.
  - [`scripts/transcribe_lyrics.py`](./scripts/transcribe_lyrics.py) — faster-whisper (`medium` default) word-level alignment with `--prompt "<official LRCLIB lyrics>"`, automatic opening-silence clamp, and `--json assets/word_timings.json`.
  - [`scripts/audio_envelopes.py`](./scripts/audio_envelopes.py) — numpy/scipy alternative envelope + BPM + per-0.1s vocal map + onset peaks.
  - [`scripts/render_120fps.mjs`](./scripts/render_120fps.mjs) — Deterministic 1080×1920 @ 120fps Playwright + FFmpeg master renderer.
  - [`scripts/tiktok_prep.mjs`](./scripts/tiktok_prep.mjs) — 100% local TikTok HD 60fps anti-burik converter (`tmix` 2:1 shutter blend, H.264 High L4.2, Rec.709, `aq-mode=3`, FastStart).
- **Deep Technical Manuals** (read before customizing shaders, cameras, or delivery):
  - [Architecture, VS Code IDE Geometry & Shaders](./references/architecture-and-shaders.md)
  - [After Effects Graph-Editor 3D Camera Choreography](./references/camera-choreography.md)
  - [TikTok HD 60fps Anti-Burik Delivery Spec](./references/tiktok-hd-delivery.md)
  - [Anti-AI-Slop & Anti-Jedag-Jedug Pro-Editor Doctrine](./references/anti-slop-doctrine.md)
  - **[Production Lessons from Real Client Jobs](./references/production-lessons.md) — READ FIRST on every new song**

---

## Non-Negotiable Visual Laws

1. **Pure `#000000` OLED Black & Zero Gradients**: Keep empty void strictly `#000000` (VS Code editor body flat `#030406`). Never invent muddy gray fog or neon background gradients.
2. **Expressive Full-Color TypeScript — NEVER Karaoke String Wrappers**: Every lyric line MUST be hand-crafted as real, idiomatic TypeScript using **≥ 5 vivid token classes** (`kw`, `fn`, `obj`, `orange`, `danger`, `teal`, `strGold`, `strGreen`, `brGold`, `brViolet`), varied indentation (`2 → 4` spaces), `1–2` blank stanza dividers (`{ blank: true, tokens: [] }`), and varied `cursorColor` per line. **NEVER** wrap every line in `l("...")` or generate `LINES` with a `phrases.map(...)` loop!
3. **Hero Bloom Luminance (`hero: 1.15–1.55`)**: Mark **8–14 emotional climax words** with `{ hero: 1.20–1.55 }` and pair `ghostText` / `autocomplete` / `liveReplace` accepts with `snapIn: true` so the OLED WebGL shader blooms on every vocal peak.
4. **Zero AI Slop & Zero Jedag-Jedug**: Read [anti-slop-doctrine.md](./references/anti-slop-doctrine.md). Never pump zoom mechanically on every kick drum, never trap lyrics in generic translucent boxes, and never copy-paste `CAMERA_SHOTS` or `IMPACT_TIMES` from another song.
5. **Native IDE Branding Only**: Place branding inside native chrome (Explorer root, second tab `<artist>.ts`, titlebar, breadcrumbs, terminal prompt, status bar `@BRAND`, monitor bottom chin) — **never** fake inline GitLens clutter beside code lines. **For buyer/client videos, `META.author` is the SONG TITLE — never a seller watermark.**
6. **Code Never Enters the Terminal Panel**: Max 19 lines without scroll (12–16 lines is ideal for 35–45s); longer files rely on `scrollKeepRow: 14`. Verify the last line at wide shots and the outro.
7. **Visual Audit Before Every Render**: Always capture a 12-frame `6×2` contact sheet across all acts, IntelliSense, Live Replace, Terminal Dive, and wide outro — inspect it visually before running the full 120fps render.

---

## Production Workflow

### 1. Intake, Auto-Fetch Audio & Project Scaffold (Zero-Stall Rule)
- **Never stop to ask the user for an audio file, lyrics, filename, or branding** when they only mention a song title (or ask you to pick a viral song). Be autonomous and proceed end-to-end.
- **Duration Cap**: Default to a **32–40 second** iconic chorus/bridge climax unless the user explicitly specifies a duration (e.g. "45 detik") or provides a clip (25–65s). **Never** default to 70–90s+ clips!
- **Auto-Fetch Audio from YouTube**: If the user does NOT provide a local `.mp3`/`.mp4` or URL, immediately download the official audio yourself:
  ```bash
  yt-dlp -x --audio-format wav --audio-quality 0 -o "<project>/assets/source.%(ext)s" "ytsearch1:<artist> <song> official audio"
  ```
- **Auto-Infer Defaults**: Choose `author` (SONG TITLE IN CAPS — never a seller watermark), `title` (`<songSlug>.ts`), `brandTab` (`<artistSlug>.ts`), `fileIcon: 'TS'`, `langLabel: 'TypeScript'`, and `fnName` (iconic lyric phrase). One folder per song.
- Copy `templates/engine.js`, `templates/index.html`, `templates/server.mjs`, `templates/assets/CascadiaCode.ttf` (into `<project>/assets/CascadiaCode.ttf`), `scripts/render_120fps.mjs`, and `scripts/tiktok_prep.mjs` into `<project>/`.

### 2. Fetch Official Lyrics (LRCLIB) + Extract Audio, BPM & Precision Word Timings
**ALWAYS fetch the official ground-truth lyrics first**, then pass them into Whisper via `--prompt` with the `medium` model (fallback `small`) and export `assets/word_timings.json` so Whisper aligns the **exact sung words** instead of mishearing under heavy instrumentals:
```bash
node scripts/fetch_lyrics.mjs "<artist> <song>"
node scripts/extract_audio_beats.mjs --input "<project>/assets/source.wav" --start <sec> --duration <sec> --outdir "<project>/assets"
node scripts/fetch_lyrics.mjs "<artist> <song>" --start <sec> --duration <sec> > "<project>/assets/official_lyrics.txt"
python3 scripts/transcribe_lyrics.py "<project>/assets/edit.wav" medium \
  --prompt "$(cat <project>/assets/official_lyrics.txt)" \
  --json "<project>/assets/word_timings.json"
```
Add a smooth `0.15s` intro fade and `0.45s` outro fade on `assets/edit.wav` (`afade=t=in`, `afade=t=out`) and regenerate `assets/edit.mp3` so the clip never clicks.

**NEVER translate, paraphrase, or reorder sung lyrics** — keep the **exact original language, exact sung words, and exact left-to-right vocal order** from LRCLIB (for Indonesian songs, write exact Indonesian words like `sudah.adakah("yang gantikanku")`, NEVER English!).

### 3. Author `<project>/choreography.js` (Backburner-Grade Standard!)
Read [architecture-and-shaders.md](./references/architecture-and-shaders.md) and [camera-choreography.md](./references/camera-choreography.md), then hand-author `<project>/choreography.js` modeled on [`templates/choreography.template.js`](./templates/choreography.template.js):

#### A. Realistic Idiomatic TypeScript + Verbatim Left-to-Right Lyric Mapping (CRITICAL!)
Make the file read like **real, compilable production TypeScript** while keeping **every sung word in its EXACT chronological left-to-right vocal order** — **5 to 8 tokens per line** (1 token per sung word or tight pair, NEVER compressing a 7-word sentence into 3 tokens and NEVER stretching a 1–2 char word like `i` for `> 0.65s`!):
- **Max 1–2 dots per chain** — **NEVER** put dots on every space (`but.i.dont.wanna.feed`, `but.id.like.to.just`). Combine multi-word verbs into idiomatic **`camelCase`** (`dontWanna`, `cantBe`, `waitFor`, `illBe`, `idLike`, `everMind`) — or `snake_case` if using a Python/Rust skin!
- **Use real TS control flow & balanced `{ }` blocks** (`const`, `let`, `if (...) {`, `else`, `while (...) {`, `await`, `return`, `&&`, `||`, `// backing vocal`) — at least **≥ 2–4 real TS constructs** across the file, with indent stepping `+2` ONLY inside `{` / `(` blocks or on leading `.method()` continuations.
- **Prettier-clean spacing**: ALWAYS put a space after commas (`(papers, pens)`, NEVER `,pens`) and around operators (`=`, `&&`, `||`).

```js
// ❌ FORBIDDEN #1 — Karaoke Loop Slop (monotone, no real TS syntax)
export const LINES = phrases.map(([t]) => ({ tokens: [tok('l("', 'fn', ...), tok(t, 'strGold', ...)] }));

// ❌ FORBIDDEN #2 — Paraphrased / Reordered Code (DESTROYS AUDIO SYNC!)
// BAD:  fire.refuse("monstrous fire");   <-- "fire" appears 3.5s EARLY & "refuse" is NEVER sung!
// BAD:  i.decline("tiptoe");             <-- "decline" is NEVER sung & only 3 tokens!

// ❌ FORBIDDEN #3 — Fake Dot-Chain Sentences & Broken Spacing/Indents
// BAD:  but.i.dont.wanna.feed(           <-- 4 dots in a row (not real TS!)
// BAD:  but.id.like.to.just("pretend");  <-- 4 dots in a row!
// BAD:  you.cling.to(your.papers,and.pens); <-- missing space after comma!

// ✅ REQUIRED — Realistic Idiomatic TypeScript + Verbatim Left-to-Right Order!
// async function waitForYourLove() {
//   i.dontWanna("tiptoe");
//   butI.dontWanna("hide");
//   butI.dontWannaFeed(
//     this.monstrousFire);
//   justWanna.let(this.story, "die");
//   andIllBe("alright");
//
//   if (we.cantBe("friends")) {
//     butIdLikeToJust("pretend");
//     you.clingTo(your.papers, and.pens);
//     waitUntil(you.like(me, "again"));
//   }
//   await waitFor(your.love);
//   return love.illWaitFor(your.love);
// }
{
  num: '02', indent: 2, cursorColor: '#fbbf24',
  ghostText: { colStart: 15, text: '"fast learner");', tGhostStart: 1.92, tAccept: 2.34 },
  tokens: [
    tok('i', 'obj', 0.80, 1.15),
    tok('.', 'punct', 1.15, 1.25),
    tok('thought', 'fn', 1.45, 1.84, { hero: 0.85 }),
    tok('(', 'brGold', 1.84, 1.92),
    tok('was', 'orange', 1.92, 2.24),
    tok(', ', 'punct', 2.24, 2.32),
    tok('"fast learner"', 'strGold', 2.34, 3.40, { hero: 1.25, snapIn: true }),
    tok(');', 'brGold', 3.40, 3.54),
  ],
},
{ num: '05', blank: true, indent: 0, tokens: [] }, // Stanza breathing room!
```

#### B. Warm High-Contrast Look & Micro-UI Craft Quotas
- **Warm High-Contrast Look (Default)**: Keep `caretFlare: true`, `statusBarBg: '#d4a017'`, `statusBarDarkText: true`, `darkFx: 0.35`, `darkDesat: 0`, `blurAmount: 1.45`, `camBold: 1.65`, and alternate `cursorColor` per line (`#fbbf24`, `#fb7185`, `#2dd4bf`, `#34d399`, `#ff4d6d`).
- **Mandatory Micro-UI Craft (ZERO Dummy Placeholders!)**:
  - `≥ 8` **`hero` tokens** (`hero: 1.15–1.55`, scaling up on climax) + `≥ 2` **`snapIn: true`** accepts.
  - `≥ 2×` **Copilot `ghostText` + `[Tab]`** completing a meaningful tail phrase (`>= 4` chars, held `>= 0.35s` before `tAccept`).
  - `≥ 4×` **per-token cyan selection highlight blocks** (`selectCol: '#2dd4bf'`, held `0.8–1.8s` so they read cleanly).
  - `≥ 2×` **floating `tooltip`** (hover type / signature help, held `1.2–2.8s`).
  - `≥ 1×` **`autocomplete`** 3D IntelliSense dropdown (`anchorChar <= 24`, `≥ 3` items `{ kind, color, label, sig }`), paired with a **camera pullback shot** (`dist: 345–385`, `panBiasY: -28 to -38`) during `[tOpen - 0.5, tAccept + 0.3]` so the dropdown NEVER clips off-screen!
  - `≥ 1×` **`liveReplace`** swapping a real contrasting word (`oldText.length >= 3`, e.g. `'"fine"'` → `'"alive"'` — NEVER `'…'`) + `≥ 1×` **`squiggle` + `badge`** (Error Lens pill).

#### C. Song-Synced Organic Camera & Dynamic Impacts (NO Robotic Loops!)
- **NEVER copy-paste `CAMERA_SHOTS` or `IMPACT_TIMES` from another song**, and **NEVER generate them in a mechanical loop** with constant `|yaw|` (e.g. `-0.34 / +0.34`), constant `pitch`, constant `panBiasX`, or identical `s: 1.22` impacts!
- **Hand-direct organic angles per phrase**: vary `dist` (`212–268`), `|yaw|` (`0.18–0.46`), `pitch` (`-0.09` to `+0.05`), `roll` (`±0.05–0.11`), and `panBiasX` (`10–26`), and build `IMPACT_TIMES` dynamically (`s: 0.95–1.20` on verse entries → `1.35–1.55` on chorus climax). Mix `1–2` wide breather flyovers (`dist: 540–580`) between stanzas, `whip` on phrase turns, and `zolly` (`fov` up to `49°`) on climax words. Shot density: 1 shot every `1.2–2.0s` (no gap `> 2.5s`, no gap `< 0.30s`).
- **Mandatory Terminal Dive Ending (last 3–4 seconds, timed RIGHT after the final code line)**: `whip` straight into `TERMINAL` (`panBiasY: -215`, `dist: 245–268`, `trackX: 0.15–0.20`, `panBiasX: -28 to -48`) while `TERMINAL_LOGS` types `bun run <title>`, trigger a `0.22s` `ERROR_GLITCH_WINDOWS` hit, clear errors (`clearErrorAt`) and print `✓ done — 0 errors`, then `snapOut` wide (`dist: 690–790`)!
- Keep `LINES` ≤ 19 lines without scroll, each line `<= 41` chars incl. indent, and **NEVER overlap timestamps between consecutive lines** (`line[i].tEnd <= line[i+1].tStart`).

#### D. Mandatory Automated Quality Gate v2.2 (MUST PASS WITH 0 ERRORS!)
```bash
node scripts/lint_choreography.mjs "<project>/choreography.js" --lyrics "<project>/assets/official_lyrics.txt"
```
Fix **every** `❌` error and re-run until it prints `✅ ALL QUALITY GATES PASSED!` before capturing preview frames or rendering.

### 4. Live Preview & Visual QA Gate
Start `<project>/server.mjs` (`PORT=4174`; use a free port per song folder), capture **12 frames** across all acts (intro, ghostText, squiggle+badge, tooltip, autocomplete dropdown, liveReplace before/after, hero climax, Terminal Dive, wide outro) using `?capture=1` and `window.__seek(t)`, tile into a `6×2` contact sheet (`ffmpeg -i seq_%02d.png -vf "scale=270:480,tile=6x2" preview/contact_sheet.jpg`), and inspect it directly:
- Zero JS/WebGL console errors.
- Rich multi-color syntax (5+ hues visible), glowing `hero` bloom, balanced caret flare, crisp native branding.
- Zero Minimap overlap and **zero IntelliSense dropdown clipping**.
- Pure `#000000` OLED void and last code line stays cleanly above the terminal panel at wide shots and outro.

### 5. Deterministic 120fps FHD Render & Clean TikTok HD 60fps Delivery
**Always produce BOTH the 120fps master AND the TikTok HD 60fps delivery MP4:**
```bash
STUDIO_URL="http://127.0.0.1:4174/?capture=1" AUDIO_WAV="<project>/assets/edit.wav" OUTPUT_MP4="<project>/<slug>_vscode_120fps_fhd.mp4" node scripts/render_120fps.mjs
node scripts/tiktok_prep.mjs "<project>/<slug>_vscode_120fps_fhd.mp4" "<project>/<slug>_vscode_TIKTOK_HD_60FPS.mp4"
```
Confirm `ffprobe` reports `1080x1920`, `120/1` (master) and `60/1` CFR + `H.264 High L4.2` + `Rec.709` + `fastStartOk: true` + `< 72 MB` (TikTok HD), then extract 2–3 decoded frames from the final MP4 for visual sign-off.
