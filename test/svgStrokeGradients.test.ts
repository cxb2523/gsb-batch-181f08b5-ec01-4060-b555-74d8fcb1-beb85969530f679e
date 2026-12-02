import { describe, expect, it } from 'vitest'
import { useSvgLoader } from '../src/composables/useSvgLoader'

const { createShapesWithColor } = useSvgLoader()
const stops = '<stop stop-color="red"/><stop offset="100%" stop-color="blue"/>'

function load(elements: string, definitions = `<linearGradient id="g">${stops}</linearGradient>`) {
  return createShapesWithColor(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs>${definitions}</defs>${elements}</svg>`)
}

/** Largest x reached by a part's outer path, used to tell the wider stroke ring from the fill. */
function maxX(part: ReturnType<typeof load>[number]) {
  return Math.max(...part.shape.getPoints().map(point => point.x))
}

describe('stroke gradient provenance', () => {
  it('carries the full source gradient (id, type, definitions and stops) onto the expanded stroke part', () => {
    const parts = load('<rect width="10" height="10" fill="green" stroke="url(#g)" stroke-width="2"/>')
    const stroke = parts.reduce((a, b) => (maxX(a) > maxX(b) ? a : b))
    expect(stroke.color.getHexString()).toBe('800080')
    expect(stroke.sourceGradient).toMatchObject({
      id: 'g',
      type: 'linearGradient',
      reference: 'url(#g)',
      stops: [{ offset: 0, color: '#ff0000', opacity: 1 }, { offset: 1, color: '#0000ff', opacity: 1 }],
    })
    expect(stroke.sourceGradient?.definitions[0]).toContain('linearGradient')
  })

  it('keeps the href chain, transforms and original definition on the stroke part', () => {
    const parts = load(
      '<path d="M0 0L10 10" fill="none" stroke="url(#g)" stroke-width="2"/>',
      '<linearGradient id="base"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>'
      + '<linearGradient id="g" href="#base" gradientTransform="rotate(45)"/>',
    )
    const [stroke] = parts
    expect(stroke.sourceGradient?.id).toBe('g')
    expect(stroke.sourceGradient?.definitions).toHaveLength(2)
    // Definitions are stored starting with the referenced element, then each href parent.
    expect(stroke.sourceGradient?.definitions[0]).toContain('gradientTransform="rotate(45)"')
    expect(stroke.sourceGradient?.stops).toHaveLength(2)
  })

  it('gives fill and stroke that share one gradient independent provenance records', () => {
    const parts = load('<rect width="10" height="10" fill="url(#g)" stroke="url(#g)" stroke-width="2"/>')
    expect(parts).toHaveLength(2)
    const [fill, stroke] = parts
    expect(fill.sourceGradient?.id).toBe('g')
    expect(stroke.sourceGradient?.id).toBe('g')
    // Independent editable records: equal content but never the same object.
    expect(fill.sourceGradient).not.toBe(stroke.sourceGradient)
    expect(fill.sourceGradient).toEqual(stroke.sourceGradient)
  })

  it('works for radial gradient strokes and open stroke-only paths', () => {
    const parts = load(
      '<path d="M0 0L10 10" fill="none" stroke="url(#r)" stroke-width="2"/>',
      `<radialGradient id="r">${stops}</radialGradient>`,
    )
    const [stroke] = parts
    expect(stroke.sourceGradient?.type).toBe('radialGradient')
    expect(stroke.sourceGradient?.id).toBe('r')
    expect(stroke.color.getHexString()).toBe('800080')
  })

  it('preserves translucent gradient stroke opacity alongside its provenance', () => {
    const parts = load(
      '<path d="M0 0L10 0" fill="none" stroke="url(#g)" stroke-width="2" stroke-opacity="0.4"/>',
      '<linearGradient id="g"><stop stop-color="red" stop-opacity="0.5"/><stop offset="1" stop-color="blue" stop-opacity="0.5"/></linearGradient>',
    )
    const [stroke] = parts
    // Stroke opacity (0.4) times uniform stop opacity (0.5), applied once: the expanded
    // region already bakes both into its fill-opacity instead of multiplying stop opacity twice.
    expect(stroke.opacity).toBeCloseTo(0.4, 6)
    expect(stroke.sourceGradient?.stops.map(stop => stop.opacity)).toEqual([0.5, 0.5])
  })

  it('keeps expanded gradient stroke opacity consistent with an equivalent gradient fill', () => {
    const gradient = '<linearGradient id="g"><stop stop-color="red" stop-opacity="0.5"/><stop offset="1" stop-color="blue" stop-opacity="0.5"/></linearGradient>'
    const strokeSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs>${gradient}</defs>
      <path d="M0 0L10 0" fill="none" stroke="url(#g)" stroke-width="2" stroke-opacity="0.4"/></svg>`
    const fillSvg = `<svg xmlns="http://www.w3.org/2000/svg"><defs>${gradient}</defs>
      <rect width="10" height="10" fill="url(#g)" fill-opacity="0.4"/></svg>`
    const [stroke] = createShapesWithColor(strokeSvg)
    const [fill] = createShapesWithColor(fillSvg)
    expect(stroke.opacity).toBeCloseTo(fill.opacity, 6)
    expect(stroke.opacity).toBeCloseTo(0.4, 6)
  })

  it('starts every imported gradient part on its automatic average without a sampled position', () => {
    const parts = load('<rect width="10" height="10" fill="url(#g)" stroke="url(#g)" stroke-width="2"/>')
    for (const part of parts) {
      expect(part.gradientPosition).toBeUndefined()
      expect(part.colorOverridden).toBeUndefined()
      expect(part.color.getHexString()).toBe('800080')
    }
  })
})
