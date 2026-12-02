/**
 * Pure palette-remapping helpers used when the active palette changes.
 *
 * The pattern grid stores numeric palette indices, so switching the palette
 * must translate every existing cell to the closest color of the new palette.
 * Doing this with one memoized mapping per source color keeps the operation
 * linear in cell count instead of running CIEDE2000 per cell.
 */

import { findNearestPaletteColor } from '../../packages/core/src/index.js';

/**
 * Builds a `sourceIndex -> targetIndex` mapping for two ordered catalogs.
 * Unmatchable source entries map to -1 so callers can decide how to handle
 * them (the app drops such cells instead of keeping a stale code).
 */
export function buildPaletteRemap(sourceColors, targetColors, { includeTransparent = true } = {}) {
  const targetByIndex = new Map(targetColors.map((color) => [color.index, color]));
  const mapping = new Map();
  sourceColors.forEach((color, position) => {
    const nearest = findNearestPaletteColor(color?.hex, targetColors, { includeTransparent });
    const targetIndex = nearest?.color?.index;
    mapping.set(color?.index ?? position, targetByIndex.has(targetIndex) ? targetIndex : -1);
  });
  return mapping;
}

/**
 * Applies a precomputed mapping to a cell grid.
 * Empty cells stay empty; cells whose index cannot be mapped are cleared so
 * the canvas can never reference a color that the active palette lacks.
 */
export function applyPaletteRemap(cells, mapping, targetColors) {
  const targetByIndex = new Map(targetColors.map((color) => [color.index, color]));
  const out = new Int16Array(cells.length);
  let changed = 0;
  let dropped = 0;
  for (let i = 0; i < cells.length; i += 1) {
    const value = cells[i];
    if (value < 0) {
      out[i] = -1;
      continue;
    }
    const mapped = mapping.get(value);
    if (mapped === undefined || mapped < 0 || !targetByIndex.has(mapped)) {
      out[i] = -1;
      dropped += 1;
      continue;
    }
    out[i] = mapped;
    if (mapped !== value) changed += 1;
  }
  return { cells: out, changed, dropped };
}

/**
 * Convenience wrapper that builds the mapping and applies it in one call.
 */
export function remapGridToPalette(cells, sourceColors, targetColors) {
  const mapping = buildPaletteRemap(sourceColors, targetColors);
  return { mapping, ...applyPaletteRemap(cells, mapping, targetColors) };
}
