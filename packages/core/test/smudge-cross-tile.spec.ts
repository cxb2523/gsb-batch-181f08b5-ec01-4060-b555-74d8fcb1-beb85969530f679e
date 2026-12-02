import type { BrushDab, RGBA } from '../src'
import { describe, expect, it } from 'vitest'
import {
  dabSampleRect,
  fromCircle,
  SmudgeEngine,
  TiledSurface,
  TilePatchRecorder,
} from '../src'

/**
 * End-to-end smudge over a real `TiledSurface`.
 *
 * These tests exercise exactly what the integration layer does per dab:
 * `sampleRegion(dabSampleRect(dab)) → prepareDab → paintDab`, serialized so
 * each dab samples the pixels the previous dab just deposited.
 */

const W = 512
const H = 128
const TILE = 256
const Y = 64

interface Harness {
  surface: TiledSurface
  recorder: TilePatchRecorder
}

function makeHarness(): Harness {
  const surface = new TiledSurface({ width: W, height: H, tileSize: TILE })
  const recorder = new TilePatchRecorder({ layerId: 'ink', surface })
  return { surface, recorder }
}

function makeEngine(size = 16): SmudgeEngine {
  return new SmudgeEngine({
    colorAmount: 0,
    persistence: 0.86,
    smudge: 1,
    density: 0.8,
    dilution: 0.15,
    baseSize: size,
    minSizeRatio: 0.85,
    maxSizeRatio: 1,
    hardness: 0.7,
    tipId: 'round-soft',
  })
}

/**
 * Fill with a genuinely asymmetric pattern (translated copy tests).
 */
function fillPattern(surface: TiledSurface, shift = 0): void {
  const px = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ox = x - shift
      const o = (y * W + x) * 4
      px[o] = Math.round(128 + 100 * Math.sin(ox / 23) * Math.cos(y / 31))
      px[o + 1] = Math.round(128 + 100 * Math.sin((ox + y) / 37))
      px[o + 2] = Math.round(128 + 100 * Math.cos(ox / 41))
      px[o + 3] = 255
    }
  }
  surface.writeRegion({ x: 0, y: 0, width: W, height: H }, px)
  surface.flushDirty()
}

/** Run a horizontal smudge stroke through the engine, mimicking saier's per-dab loop. */
function runSmudge(
  h: Harness,
  xs: number[],
  y: number,
  engine: SmudgeEngine = makeEngine(),
): BrushDab[] {
  engine.beginStroke({ color: { r: 0, g: 0, b: 0, a: 1 }, baseSize: 16 })
  h.recorder.beginStroke()

  const dabs: BrushDab[] = []
  xs.forEach((x, i) => {
    const emitted = engine.addPoint({ x, y, pressure: 1, hasPressure: true, time: i * 16 })
    for (const raw of emitted) {
      const sample = h.surface.sampleRegion(dabSampleRect(raw), { dab: raw })
      const dab = engine.prepareDab(raw, sample)
      h.recorder.paintDab(dab, 'normal')
      dabs.push(dab)
    }
  })

  for (const raw of engine.endStroke()) {
    const sample = h.surface.sampleRegion(dabSampleRect(raw), { dab: raw })
    const dab = engine.prepareDab(raw, sample)
    h.recorder.paintDab(dab, 'normal')
    dabs.push(dab)
  }
  return dabs
}

describe('smudge cross-tile sampling', () => {
  it('samples the dab footprint, not a single center pixel', () => {
    const h = makeHarness()
    // Left half red, right half blue — the pickup must average both sides.
    const px = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4
        if (x < TILE) {
          px[o] = 255
          px[o + 3] = 255
        }
        else {
          px[o + 2] = 255
          px[o + 3] = 255
        }
      }
    }
    h.surface.writeRegion({ x: 0, y: 0, width: W, height: H }, px)
    h.surface.flushDirty()

    const dab = { x: TILE, y: Y, radius: 10 }
    const sample: RGBA = h.surface.sampleRegion(dabSampleRect(dab), { dab })
    // Straddling the boundary, the average must contain both colors.
    expect(sample.r).toBeGreaterThan(0.2)
    expect(sample.r).toBeLessThan(0.8)
    expect(sample.b).toBeGreaterThan(0.2)
    expect(sample.b).toBeLessThan(0.8)
    expect(sample.r + sample.b).toBeCloseTo(1, 2)

    // The plain footprint rect must equal the dab's circle bounds.
    expect(dabSampleRect(dab)).toEqual(fromCircle(dab.x, dab.y, dab.radius))
  })

  it('has no step at the tile boundary (transition is as smooth there as elsewhere)', () => {
    const h = makeHarness()
    fillPattern(h.surface, 0)
    // Stroke passes straight through the x=256 boundary.
    runSmudge(h, [196, 206, 216, 226, 236, 246, 256, 266, 276, 286, 296, 306], Y)

    const pixels = h.surface.readRegion({ x: 190, y: Y, width: 140, height: 1 })
    const channel = (i: number, c: number) => pixels[i * 4 + c]!

    // Adjacent-column delta at the boundary vs. the smoothest interior region.
    const deltaAt = (i: number) => {
      let d = 0
      for (let c = 0; c < 4; c++)
        d = Math.max(d, Math.abs(channel(i, c) - channel(i - 1, c)))
      return d
    }

    // x=256 lives at buffer index 66 (190 + 66 = 256).
    const boundaryDelta = deltaAt(66)
    let interiorMax = 0
    for (let i = 1; i < 140; i++) {
      if (Math.abs(i - 66) <= 2)
        continue
      interiorMax = Math.max(interiorMax, deltaAt(i))
    }

    // Crossing the tile edge must look like any other pixel step, never a jump.
    expect(boundaryDelta).toBeLessThanOrEqual(interiorMax)
  })

  it('keeps the same transition inside a single tile and across the boundary', () => {
    // Same pattern, one stroke centered on the boundary, another centered
    // inside tile 0. The maximum adjacent-pixel step should be identical
    // wherever the stroke is — i.e. tile edges are transparent to the smudge.
    const strokeXs = (center: number) =>
      [-60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50].map(d => center + d)

    const maxDelta = (h: Harness, x0: number, x1: number) => {
      const px = h.surface.readRegion({ x: x0, y: Y - 1, width: x1 - x0 + 1, height: 3 })
      const w = x1 - x0 + 1
      const at = (x: number, y: number, c: number) => px[((y) * w + x) * 4 + c]!
      let max = 0
      for (let y = 0; y < 3; y++) {
        for (let x = 1; x < w; x++) {
          for (let c = 0; c < 4; c++)
            max = Math.max(max, Math.abs(at(x, y, c) - at(x - 1, y, c)))
        }
      }
      return max
    }

    const boundary = makeHarness()
    fillPattern(boundary.surface, 0)
    runSmudge(boundary, strokeXs(TILE), Y)
    const boundaryStep = maxDelta(boundary, 186, 326)

    const inside = makeHarness()
    fillPattern(inside.surface, 0)
    runSmudge(inside, strokeXs(128), Y)
    const insideStep = maxDelta(inside, 58, 198)

    // Cross-boundary smudge must be no less smooth than the same stroke drawn
    // wholly inside one tile (allow one byte of 8-bit rounding).
    expect(boundaryStep).toBeLessThanOrEqual(insideStep + 1)
  })

  it('matches the identical stroke drawn inside one tile after translation', () => {
    const boundary = makeHarness()
    fillPattern(boundary.surface, 0)
    runSmudge(boundary, [226, 236, 246, 256, 266, 276, 286], Y)

    // A whole-document translation: the second surface's content and stroke are
    // shifted left by 180 so the same stroke runs entirely inside tile 0.
    const inside = makeHarness()
    fillPattern(inside.surface, -180)
    runSmudge(inside, [46, 56, 66, 76, 86, 96, 106], Y)

    const a = boundary.surface.readRegion({ x: 210, y: Y - 8, width: 92, height: 16 })
    const b = inside.surface.readRegion({ x: 30, y: Y - 8, width: 92, height: 16 })
    expect(new Uint8ClampedArray(b)).toEqual(new Uint8ClampedArray(a))
  })

  it('is deterministic: replaying the same input twice yields identical pixels', () => {
    const one = makeHarness()
    fillPattern(one.surface, 0)
    runSmudge(one, [226, 236, 246, 256, 266, 276, 286, 296], Y)

    const two = makeHarness()
    fillPattern(two.surface, 0)
    runSmudge(two, [226, 236, 246, 256, 266, 276, 286, 296], Y)

    expect(two.surface.readRegion({ x: 0, y: 0, width: W, height: H }))
      .toEqual(one.surface.readRegion({ x: 0, y: 0, width: W, height: H }))
  })
})

describe('smudge stroke undo / redo / cancel', () => {
  it('undo restores pre-smudge pixels and redo restores the smudged result', () => {
    const h = makeHarness()
    fillPattern(h.surface, 0)
    const before = new Uint8ClampedArray(h.surface.readRegion({ x: 0, y: 0, width: W, height: H }))

    runSmudge(h, [226, 236, 246, 256, 266, 276, 286, 296], Y)
    const patch = h.recorder.endStroke()
    const after = new Uint8ClampedArray(h.surface.readRegion({ x: 0, y: 0, width: W, height: H }))
    expect(after).not.toEqual(before)

    // The patch must cover both tiles the stroke crossed.
    const tileXs = (patch.before as { tileX: number }[]).map(p => p.tileX).sort()
    expect(tileXs).toEqual([0, 1])

    h.recorder.applyPatch(patch, 'undo')
    expect(new Uint8ClampedArray(h.surface.readRegion({ x: 0, y: 0, width: W, height: H }))).toEqual(before)

    h.recorder.applyPatch(patch, 'redo')
    expect(new Uint8ClampedArray(h.surface.readRegion({ x: 0, y: 0, width: W, height: H }))).toEqual(after)
  })

  it('discarding mid-stroke restores pixels and dirty-tile state', () => {
    const h = makeHarness()
    fillPattern(h.surface, 0)
    h.surface.flushDirty()
    // A pre-existing dirty tile that the stroke does not touch must survive.
    h.surface.markDirty({ x: 0, y: 0, width: 8, height: 8 })
    const pixelsBefore = new Uint8ClampedArray(h.surface.readRegion({ x: 0, y: 0, width: W, height: H }))
    const dirtyBefore = h.surface.captureDirtyState()

    // Paint a few dabs but never commit.
    const engine = makeEngine()
    engine.beginStroke({ color: { r: 0, g: 0, b: 0, a: 1 }, baseSize: 16 })
    h.recorder.beginStroke()
    for (const [i, x] of [226, 246, 266, 286].entries()) {
      for (const raw of engine.addPoint({ x, y: Y, pressure: 1, hasPressure: true, time: i * 16 })) {
        const sample = h.surface.sampleRegion(dabSampleRect(raw), { dab: raw })
        h.recorder.paintDab(engine.prepareDab(raw, sample), 'normal')
      }
    }
    expect(h.surface.dirtyTileCount).toBeGreaterThan(dirtyBefore.tiles.length)

    h.recorder.discardStroke()

    expect(new Uint8ClampedArray(h.surface.readRegion({ x: 0, y: 0, width: W, height: H }))).toEqual(pixelsBefore)
    expect(h.surface.captureDirtyState()).toEqual(dirtyBefore)
    expect(h.surface.dirtyTileCount).toBe(dirtyBefore.tiles.length)
  })
})
