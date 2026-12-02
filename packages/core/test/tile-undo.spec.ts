import type { BrushDab, TilePatch } from '../src'
import { describe, expect, it } from 'vitest'
import { TiledSurface, TilePatchRecorder } from '../src'

function dab(overrides: Partial<BrushDab> = {}): BrushDab {
  return {
    x: 8,
    y: 8,
    radius: 3,
    opacity: 1,
    color: { r: 1, g: 0, b: 0, a: 1 },
    ...overrides,
  }
}

function tilePatches(value: unknown): TilePatch[] {
  if (!Array.isArray(value))
    throw new Error('expected TilePatch[]')
  return value
}

describe('tile undo recorder', () => {
  it('round-trips a multi-tile stroke through undo and redo', () => {
    const surface = new TiledSurface({ width: 16, height: 16, tileSize: 8 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })

    const before = surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })
    recorder.beginStroke()
    recorder.paintDab(dab({ x: 8, y: 8, radius: 3 }), 'normal')
    const patch = recorder.endStroke()
    const after = surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })

    expect(after).not.toEqual(before)
    expect(tilePatches(patch.before)).toHaveLength(4)

    recorder.applyPatch(patch, 'undo')
    expect(surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })).toEqual(before)

    recorder.applyPatch(patch, 'redo')
    expect(surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })).toEqual(after)
  })

  it('captures each dirty tile once even when multiple dabs hit it', () => {
    const surface = new TiledSurface({ width: 32, height: 32, tileSize: 8 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })

    recorder.beginStroke()
    recorder.paintDab(dab({ x: 2, y: 2, radius: 2 }), 'normal')
    recorder.paintDab(dab({ x: 3, y: 3, radius: 2 }), 'normal')
    const patch = recorder.endStroke()

    expect(tilePatches(patch.before).map(p => [p.tileX, p.tileY])).toEqual([[0, 0]])
  })

  it('does not include untouched allocated tiles in a patch', () => {
    const surface = new TiledSurface({ width: 32, height: 32, tileSize: 8 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })

    surface.writeRegion({ x: 20, y: 20, width: 1, height: 1 }, new Uint8ClampedArray([1, 0, 0, 1]))
    surface.flushDirty()

    recorder.beginStroke()
    recorder.paintDab(dab({ x: 2, y: 2, radius: 2 }), 'normal')
    const patch = recorder.endStroke()

    expect(tilePatches(patch.before).map(p => [p.tileX, p.tileY])).toEqual([[0, 0]])
  })
})

describe('tile stroke cancellation', () => {
  it('restores every touched tile and clears stroke-only dirty tiles on discard', () => {
    const surface = new TiledSurface({ width: 32, height: 16, tileSize: 8 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })

    // Pre-existing content in tile (3,1) leaves it pending-upload.
    surface.writeRegion({ x: 25, y: 9, width: 1, height: 1 }, new Uint8ClampedArray([9, 8, 7, 255]))
    const before = surface.readRegion({ x: 0, y: 0, width: 32, height: 16 })
    const dirtyBefore = surface.captureDirtyState()

    recorder.beginStroke()
    // Straddle the x=16 tile edge so the stroke touches tiles (1,1) and (2,1).
    recorder.paintDab(dab({ x: 16, y: 9, radius: 4 }), 'normal')
    recorder.paintDab(dab({ x: 24, y: 9, radius: 4 }), 'normal')
    expect(surface.readRegion({ x: 0, y: 0, width: 32, height: 16 })).not.toEqual(before)

    recorder.discardStroke()

    expect(surface.readRegion({ x: 0, y: 0, width: 32, height: 16 })).toEqual(before)
    expect(surface.captureDirtyState()).toEqual(dirtyBefore)
  })

  it('drops tiles the stroke allocated that had no previous pixels', () => {
    const surface = new TiledSurface({ width: 16, height: 16, tileSize: 8 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })
    const before = surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })

    recorder.beginStroke()
    recorder.paintDab(dab({ x: 4, y: 4, radius: 3 }), 'normal')
    expect(surface.allocatedTileCount).toBe(1)

    recorder.discardStroke()

    expect(surface.allocatedTileCount).toBe(0)
    expect(surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })).toEqual(before)
    expect(surface.dirtyTileCount).toBe(0)
  })

  it('leaves the recorder reusable after a discard', () => {
    const surface = new TiledSurface({ width: 16, height: 16, tileSize: 8 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })
    const before = surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })

    recorder.beginStroke()
    recorder.paintDab(dab({ x: 4, y: 4, radius: 3 }), 'normal')
    recorder.discardStroke()

    recorder.beginStroke()
    recorder.paintDab(dab({ x: 12, y: 12, radius: 2 }), 'normal')
    const patch = recorder.endStroke()
    const after = surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })
    expect(after).not.toEqual(before)
    expect(tilePatches(patch.before)).toHaveLength(1)
    expect(tilePatches(patch.before)[0]!.tileX).toBe(1)

    recorder.applyPatch(patch, 'undo')
    expect(surface.readRegion({ x: 0, y: 0, width: 16, height: 16 })).toEqual(before)
  })

  it('covers the full cross-tile footprint of a wide stroke in the undo patch', () => {
    const surface = new TiledSurface({ width: 512, height: 64, tileSize: 256 })
    const recorder = new TilePatchRecorder({ layerId: 'ink', surface })
    const before = surface.readRegion({ x: 0, y: 0, width: 512, height: 64 })

    recorder.beginStroke()
    for (let x = 226; x <= 286; x += 6)
      recorder.paintDab(dab({ x, y: 32, radius: 6 }), 'normal')
    const patch = recorder.endStroke()

    expect(tilePatches(patch.before).map(p => p.tileX).sort()).toEqual([0, 1])
    expect(patch.rect.x).toBeLessThan(256)
    expect(patch.rect.x + patch.rect.width).toBeGreaterThan(256)

    recorder.applyPatch(patch, 'undo')
    expect(surface.readRegion({ x: 0, y: 0, width: 512, height: 64 })).toEqual(before)
  })
})
