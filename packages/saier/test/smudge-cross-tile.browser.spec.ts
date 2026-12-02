import type { FederatedPointerEvent } from 'pixi.js'
import type { Painter } from '../src'
import { PixiTileTextureBackend } from '@saier/pixi'
import { Point } from 'pixi.js'
import { afterEach, describe, expect, it } from 'vitest'
import { createPainter, PainterBrush } from '../src'

/**
 * Smudge across a real 256px tile boundary, driven through the actual painter
 * input path (the same `sampleRegion → prepareDab → paintDab` loop the brush
 * uses). Verifies continuity, undo/redo, and mid-stroke cancellation on the
 * pixel-true CPU tiles and their dirty-tile bookkeeping.
 */

const W = 512
const H = 256
const BOUNDARY = 256
const Y = 128
const painters: Painter[] = []

afterEach(() => {
  for (const painter of painters.splice(0))
    painter.destroy()
  PainterBrush.enabled = true
  PainterBrush.color = 0x000000
  PainterBrush.size = 10
  PainterBrush.presetId = 'pen'
  PainterBrush.enablePressure = true
  PainterBrush.stabilizerStrength = 1
})

async function fixture(): Promise<Painter> {
  const canvas = document.createElement('canvas')
  const painter = createPainter({
    backend: 'tiled',
    view: canvas,
    size: { width: W, height: H },
    boardSize: { width: W, height: H },
    pixiOptions: { backgroundAlpha: 0 },
  })
  await painter.init()
  painters.push(painter)
  return painter
}

function eventAt(painter: Painter, docX: number, docY: number, timeStamp: number): FederatedPointerEvent {
  const board = painter.board.container
  const global = new Point(
    board.position.x + (docX - W / 2) * board.scale.x,
    board.position.y + (docY - H / 2) * board.scale.y,
  )
  return { global, pressure: 1, timeStamp, pointerId: 1, pointerType: 'pen' } as unknown as FederatedPointerEvent
}

function tileBackend(painter: Painter): PixiTileTextureBackend {
  if (!(painter.surface instanceof PixiTileTextureBackend))
    throw new Error('expected the tiled backend')
  return painter.surface
}

function activeLayer(painter: Painter): string {
  const id = painter.document.activeLayerId
  if (!id)
    throw new Error('no active layer')
  return id
}

function surface(painter: Painter) {
  return tileBackend(painter).getSurface(activeLayer(painter))
}

function fillPattern(painter: Painter): void {
  const px = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4
      px[o] = Math.round(128 + 100 * Math.sin(x / 23) * Math.cos(y / 31))
      px[o + 1] = Math.round(128 + 100 * Math.sin((x + y) / 37))
      px[o + 2] = Math.round(128 + 100 * Math.cos(x / 41))
      px[o + 3] = 255
    }
  }
  surface(painter).writeRegion({ x: 0, y: 0, width: W, height: H }, px)
  surface(painter).flushDirty()
  painter.flushSurfaceUploads()
}

function readAll(painter: Painter): Uint8ClampedArray {
  return new Uint8ClampedArray(surface(painter).readRegion({ x: 0, y: 0, width: W, height: H }))
}

function smudgeStroke(painter: Painter, xs: number[], y = Y): void {
  painter.useTool('brush')
  painter.brush.setPreset('smudge')
  painter.brush.setOpacity(1)
  painter.brush.setSize(16)
  painter.brush.setColorAmount(0)
  painter.brush.setDensity(0.8)
  painter.brush.setDilution(0.15)
  painter.brush.setPersistence(0.86)
  painter.brush.setHardness(0.7)
  painter.brush.pointerDown(eventAt(painter, xs[0]!, y, 0))
  for (let i = 1; i < xs.length; i++)
    painter.brush.pointerMove(eventAt(painter, xs[i]!, y, i))
  painter.brush.pointerUp(eventAt(painter, xs[xs.length - 1]!, y, xs.length))
  painter.flushSurfaceUploads()
}

const STROKE_XS = [196, 206, 216, 226, 236, 246, 256, 266, 276, 286, 296, 306]

describe('smudge across a 256px tile boundary', () => {
  it('keeps the transition smooth across the boundary (no step at x=256)', async () => {
    const painter = await fixture()
    fillPattern(painter)
    smudgeStroke(painter, STROKE_XS)

    const row = surface(painter).readRegion({ x: 190, y: Y, width: 140, height: 1 })
    const deltaAt = (i: number) => {
      let d = 0
      for (let c = 0; c < 4; c++)
        d = Math.max(d, Math.abs(row[i * 4 + c]! - row[(i - 1) * 4 + c]!))
      return d
    }
    const boundaryDelta = deltaAt(BOUNDARY - 190)
    let interiorMax = 0
    for (let i = 1; i < 140; i++) {
      if (Math.abs(i - (BOUNDARY - 190)) <= 2)
        continue
      interiorMax = Math.max(interiorMax, deltaAt(i))
    }
    expect(boundaryDelta).toBeLessThanOrEqual(interiorMax)
  })

  it('undo restores the pre-smudge pixels and redo restores the smudge result', async () => {
    const painter = await fixture()
    fillPattern(painter)
    const before = readAll(painter)

    smudgeStroke(painter, STROKE_XS)
    const after = readAll(painter)
    expect(after).not.toEqual(before)

    painter.history.undo()
    painter.flushSurfaceUploads()
    expect(readAll(painter)).toEqual(before)

    painter.history.redo()
    painter.flushSurfaceUploads()
    expect(readAll(painter)).toEqual(after)
  })

  it('cancelling mid-stroke restores pixels and leaves no stray dirty tiles', async () => {
    const painter = await fixture()
    fillPattern(painter)
    surface(painter).flushDirty()
    const pixelsBefore = readAll(painter)

    // No stabilizer so each pointer event paints immediately (we want the
    // stroke to have touched tiles *before* we cancel it).
    PainterBrush.stabilizerStrength = 0
    painter.useTool('brush')
    painter.brush.setPreset('smudge')
    painter.brush.setOpacity(1)
    painter.brush.setSize(16)
    painter.brush.setColorAmount(0)
    painter.brush.setPersistence(0.86)
    painter.brush.setHardness(0.7)
    painter.brush.pointerDown(eventAt(painter, 196, Y, 0))
    painter.brush.pointerMove(eventAt(painter, 246, Y, 1))
    painter.brush.pointerMove(eventAt(painter, 296, Y, 2))
    // The stroke actually wrote to tiles before the cancel.
    expect(readAll(painter)).not.toEqual(pixelsBefore)

    painter.brush.cancelStroke()
    painter.flushSurfaceUploads()

    // Pixels are back to the pre-stroke snapshot, and no stroke tile is left
    // flagged dirty.
    expect(readAll(painter)).toEqual(pixelsBefore)
    expect(surface(painter).dirtyTileCount).toBe(0)
  })

  it('replays the same stroke deterministically', async () => {
    const first = await fixture()
    const second = await fixture()
    fillPattern(first)
    fillPattern(second)
    smudgeStroke(first, STROKE_XS)
    smudgeStroke(second, STROKE_XS)
    expect(readAll(first)).toEqual(readAll(second))
  })
})
