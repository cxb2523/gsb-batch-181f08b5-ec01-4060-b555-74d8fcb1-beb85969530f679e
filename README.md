# TrueDraft CAD

**Open-source browser-native 2D/3D Floor Plan CAD, AutoCAD `.DXF` Importer, Sketch-to-CAD Trace, Real-Time 3D Walkthrough, and True-to-Scale Architectural Blueprint PDF + AutoCAD DXF R12 + 3D OBJ + 3D-Print Binary STL Studio.**

**[Launch Live Studio →](https://www.truedraftcad.com/studio)** · **[Watch 39s HD Demo →](https://youtu.be/UL8NWvUv5Fg)** · **[Product Hunt Launch Q&A (Dec 1) →](https://www.producthunt.com/posts/truedraft-cad)**

[14 Floor Plan Templates](https://www.truedraftcad.com/templates) · [2-Story House Plan Maker](https://www.truedraftcad.com/two-story-house-plan-maker) · [ADU Floor Plan Maker](https://www.truedraftcad.com/adu-floor-plan-maker) · [Barndominium Plan Maker](https://www.truedraftcad.com/barndominium-floor-plan-maker) · [Finished Basement Maker](https://www.truedraftcad.com/basement-floor-plan-maker) · [Detached Garage Maker](https://www.truedraftcad.com/garage-floor-plan-maker) · [Kitchen Remodel Maker](https://www.truedraftcad.com/kitchen-floor-plan-maker) · [Bathroom Plan Maker](https://www.truedraftcad.com/bathroom-floor-plan-maker) · [Duplex Plan Maker](https://www.truedraftcad.com/duplex-floor-plan-maker) · [Small Office Plan Maker](https://www.truedraftcad.com/office-floor-plan-maker) · [Sketch / Photo / PDF to CAD](https://www.truedraftcad.com/sketch-to-cad) · [AutoCAD .DXF Export & Import](https://www.truedraftcad.com/floor-plan-to-dxf) · [2D Blueprint to 3D .OBJ](https://www.truedraftcad.com/blueprint-to-3d) · [Floor Plan to 3D Print .STL](https://www.truedraftcad.com/floor-plan-to-stl) · [Material Takeoff Calculator](https://www.truedraftcad.com/material-takeoff-calculator)

![TrueDraft CAD v1.3 — Split 2D Floor Plan CAD and Stacked Multi-Story 3D WebGL Cutaway](docs/screenshots/split-2d-3d-2story.png)

| Multi-Story `Ghost Below` Alignment & Live Takeoff | True-to-Scale Vector Blueprint Sheet (`1/4"=1'`) |
| :---: | :---: |
| ![Level 2 Upper Floor with Ghost Below Alignment and Live Material Takeoff](docs/screenshots/level2-ghost-takeoff.png) | ![True-to-Scale Architectural Blueprint Sheet A1.0 on Tabloid 11x17](docs/screenshots/blueprint-sheet-a1.png) |

## Key Engineering Highlights

- **Parametric 2D CAD Drafting Engine (`src/lib/cad/geometry.ts`, `src/lib/studio/Canvas2D.svelte`):** Wall chaining with live orthogonal/endpoint/grid snapping, exact keyboard dimension entry (`14'6"` + Enter), mitered corner joins, 76 scale-accurate US architectural & Electrical/MEP symbols, 14 starter floor plan templates (including a 1,904 sq ft 2-Story Modern House, 60×40 Barndominium with High-Bay Shop, Finished Basement Suite Level B1, Detached 2-Car Garage & Workshop, Kitchen Remodel, Side-by-Side Duplex, and 2 ADUs), and 2-point image underlay calibration.
- **Multi-Story CAD & Onion-Skin Ghost Alignment (`src/lib/cad/levels.ts`):** Unlimited-feel multi-level building support (up to 6 stories + Basement below grade) with exterior-wall copying, 2D dashed reference ghosting of the floor below (walls & stair alignment), stacked 3D multi-story cutaways with structural inter-story slabs, and multi-floor area totals.
- **AutoCAD `.DXF` Floor Plan Importer (`src/lib/cad/dxfImport.ts`):** Pure TypeScript client-side ASCII DXF (R12–R2018) parser with automatic `$INSUNITS` / span unit inference, AIA wall-layer filtering, parallel double-line wall shell collapse, endpoint snapping, collinear wall merging, and `TEXT` / `MTEXT` room label extraction.
- **Planar Half-Edge Room Solver (`src/lib/cad/geometry.ts`):** Splits walls at T-junctions and intersections, extracts bounded minimal interior cycles automatically, computes exact shoelace sq ft / m² & perimeters, and calculates live construction material takeoffs (4×8 drywall sheets, 2-coat paint gallons, baseboard LF, flooring +10% waste, Door & Window schedules).
- **Real-Time Stacked 3D Cutaway & Walkthrough (`src/lib/studio/Viewport3D.svelte`):** Three.js WebGL renderer with true door/window wall cutouts, stacked multi-story building view with inter-story floor slabs (`All Floors` / `Current Floor` scope), procedural floor finishes, 3D furniture & fixtures, doll-house cutaway mode, and eye-level WASD walkthrough.
- **Deterministic Architectural Compilers (`src/lib/exporters/`):**
  - `pdf.ts` — Pure vector `jsPDF` compiler with true physical architectural scale (`1/4"=1'`, `3/16"=1'`, `1/8"=1'`, `1:50`, `1:100`) on Letter, Tabloid 11×17, and Arch D 24×36 sheets, multi-sheet multi-story blueprint packets (`A1.1`, `A1.2`, … + Sheet A2.0 Combined Schedules & Material Takeoff), and custom title block metadata.
  - `dxf.ts` — AutoCAD DXF R12 (`AC1009`) writer with standard AIA layers (`A-WALL`, `A-WALL-INTR`, `A-DOOR`, `A-GLAZ`, `A-ELEC`, `A-PLMB`, `A-FURN`, `A-AREA`, `A-ANNO-DIMS`).
  - `stl.ts` — Watertight binary `.STL` architectural 3D-print exporter (`1:50`–`1:200` Z-up mm, `1.2 mm` FDM wall enforcement, `1.6 mm` bed-aligned baseplates, and Split-by-Floor multi-story exports for Bambu Studio, PrusaSlicer, OrcaSlicer, and Cura).
  - `obj.ts` — Watertight triangulated Wavefront 3D `.OBJ` mesh exporter with real wall openings, ear-clipped floor slabs, and multi-story stacked level groups (`Level_1_*`, `Level_2_*`).
  - `svg.ts` & `csv.ts` — Clean vector architectural SVG sheets and Excel-ready single-floor or combined multi-story takeoff CSVs.
- **AI Sketch-to-CAD Trace (`src/lib/server/trace.ts`):** Vision-assisted floor plan wall extraction paired with deterministic CAD orthogonalization and endpoint clustering (supports photos, screenshots, and multi-page PDF uploads).

## Local Development

```bash
pnpm install
pnpm run db:migrate
pnpm test
pnpm run check
pnpm run dev
```

## Hosted Studio & One-Time Licenses

Try the full 2D/3D multi-story CAD studio free in your browser with zero signup at **[www.truedraftcad.com/studio](https://www.truedraftcad.com/studio)** (including client-side AutoCAD `.DXF` import, stacked 3D cutaway & WASD walkthrough, live material takeoff, and 1 free AI sketch trace), or self-host anytime from this repository.

If you prefer zero local setup, managed AI sketch tracing, cloud project sync, and instant unwatermarked production exports (supporting open-source development), hosted licenses are **one-time with zero subscriptions** and a **14-day easy refund guarantee**:

- **Single Project Pack (`$9` one-time):** Clean Scaled PDF, AutoCAD `.DXF`, 3D `.OBJ` & `.STL`, 4K PNG, SVG & CSV + 5 AI traces
- **Pro Lifetime (`$29` one-time):** Unlimited projects forever, Multi-Story PDF packets, Stacked & Split-by-Floor 3D `.STL` & `.OBJ` + 25 AI traces + commercial use
- **Studio & Contractor (`$79` one-time):** 5 seats, 500 AI traces, custom firm branding

**[Compare Hosted Licenses →](https://www.truedraftcad.com/#pricing)**

## License

GNU Affero General Public License v3.0 (`AGPL-3.0`). See [`LICENSE`](LICENSE).


