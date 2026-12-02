# Contributing to VS Code Lyric Studio

Thank you for your interest in improving **VS Code Lyric Studio**!

## Ways to Contribute

- **New Syntax Palettes & Themes** — High-contrast, full-color OLED palettes (remember: no washed-out gray/monochrome text).
- **Camera Grammar Presets** — Smooth spring-damped Graph-Editor sequences (`whip`, `snapOut`, `zolly`, `float`).
- **Micro-UI Components** — Authentic VS Code chrome elements (Git diff gutters, inline blame, command palette, debug watches) that never clutter code lines.
- **Script & Shader Improvements** — Faster Playwright capture, improved audio beat detection, or cleaner FFmpeg delivery profiles.

## Non-Negotiable Visual Rules

Before submitting a PR, please review [`references/anti-slop-doctrine.md`](references/anti-slop-doctrine.md) and [`references/production-lessons.md`](references/production-lessons.md):

1. Keep the OLED void strictly `#000000` (zero muddy gradients).
2. Keep every syntax token class vivid and full-color (`darkDesat: 0`).
3. Keep all scripts zero-dependency where possible (Node.js built-ins + FFmpeg).
4. Run `node scripts/lint_choreography.mjs templates/choreography.template.js` to verify zero errors before committing template changes.

## Pull Request Process

1. Fork the repository and create your branch from `main`.
2. Make focused, well-documented changes.
3. Include a before/after screenshot or contact sheet when modifying shaders, layout, or camera motion.
4. Open a Pull Request using the repository template.
