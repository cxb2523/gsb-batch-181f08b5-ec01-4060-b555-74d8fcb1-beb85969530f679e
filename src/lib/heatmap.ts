/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure heatmap display model shared by the 3D view and the coverage-panel
 * legend. Keeping the value/range/normalization logic here (no WebGL) lets it
 * be exercised by the offline verification script in `scripts/check-heatmap.ts`.
 */

import type { CoverageMetric, RadioMapCell, RadioMapGrid } from '../types';
import { ColormapName, sampleColormap } from './colormaps';

// Cells with no propagation path are serialized by the backend as powerDbm =
// -250 dBm. Anything at/below this floor is "no data", not a real measurement.
export const POWER_UNREACHABLE_MAX_DBM = -200;

export type HeatmapRangeMode = 'auto' | 'manual';

export interface HeatmapRange {
  vmin: number;
  vmax: number;
  mode: HeatmapRangeMode;
}

export interface HeatmapDisplayCell {
  x: number;
  y: number;
  value: number;
  /** Normalized position in [0,1] used to sample the colormap. */
  t: number;
  color: [number, number, number];
}

export interface HeatmapDisplay {
  metric: CoverageMetric;
  range: HeatmapRange | null;
  cells: HeatmapDisplayCell[];
}

export interface HeatmapDisplayOptions {
  metric: CoverageMetric;
  colormap: ColormapName;
  autoRange: boolean;
  vmin: number;
  vmax: number;
}

// Value this cell contributes under the selected metric, or null when the
// cell has no reading for that metric. Null entries MUST be skipped by every
// consumer — never substituted with 0 or a stale value from the previous metric.
export function cellMetricValue(cell: RadioMapCell, metric: CoverageMetric): number | null {
  if (metric === 'sinr') {
    const sinr = cell.sinr;
    return typeof sinr === 'number' && Number.isFinite(sinr) ? sinr : null;
  }
  const power = cell.powerDbm;
  if (!Number.isFinite(power) || power <= POWER_UNREACHABLE_MAX_DBM) return null;
  return power;
}

export function collectMetricValues(cells: readonly RadioMapCell[], metric: CoverageMetric): number[] {
  const values: number[] = [];
  for (const cell of cells) {
    const value = cellMetricValue(cell, metric);
    if (value !== null) values.push(value);
  }
  return values;
}

/**
 * Resolve the effective color scale.
 *
 * - Manual vmin/vmax apply only to the received-power view. They are sorted so
 *   a reversed pair (vmin > vmax) still yields the smaller value as the lower
 *   bound.
 * - The SINR view always normalizes to its own finite data range, and auto
 *   range does the same for power.
 */
export function resolveHeatmapRange(
  cells: readonly RadioMapCell[],
  metric: CoverageMetric,
  autoRange: boolean,
  vmin: number,
  vmax: number,
): HeatmapRange | null {
  if (metric === 'power' && !autoRange && Number.isFinite(vmin) && Number.isFinite(vmax)) {
    return { vmin: Math.min(vmin, vmax), vmax: Math.max(vmin, vmax), mode: 'manual' };
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const cell of cells) {
    const value = cellMetricValue(cell, metric);
    if (value === null) continue;
    if (value < lo) lo = value;
    if (value > hi) hi = value;
  }
  if (!(hi > -Infinity)) return null;
  return { vmin: lo, vmax: hi, mode: 'auto' };
}

// Map a value into the colormap's [0,1] domain. Auto mode applies the same
// contrast stretch + gamma the 3D view has always used; manual power mapping
// is the linear stretch shown by the colorbar legend.
export function normalizeHeatmapValue(value: number, range: HeatmapRange): number {
  const span = range.vmax - range.vmin > 1e-6 ? range.vmax - range.vmin : 1;
  let t = (value - range.vmin) / span;
  if (range.mode === 'auto') {
    const CONTRAST = 1.7;
    t = (t - 0.5) * CONTRAST + 0.5;
    t = Math.min(1, Math.max(0, t));
    t = Math.pow(t, 0.78);
  }
  return Math.min(1, Math.max(0, t));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hueToRgb(p, q, h + 1 / 3), hueToRgb(p, q, h), hueToRgb(p, q, h - 1 / 3)];
}

// Sample the colormap; auto mode brightens the upper range a touch (same look
// as before, but now independent of which metric produced the map).
export function heatmapColor(name: ColormapName, t: number, boostSaturation: boolean): [number, number, number] {
  const [r, g, b] = sampleColormap(name, Math.min(1, Math.max(0, t)));
  if (!boostSaturation) return [r, g, b];
  const [h, s, l] = rgbToHsl(r, g, b);
  return hslToRgb(h, Math.min(1, s * 1.3), l);
}

/**
 * Build the complete display model for a radio map under the *currently
 * selected* metric — not necessarily the metric the map was solved for, since
 * every cell carries both power and SINR. Cells without a finite value for the
 * selected metric are omitted (the mesh is allocated for exactly these).
 */
export function computeHeatmapDisplay(
  map: RadioMapGrid,
  opts: HeatmapDisplayOptions,
): HeatmapDisplay {
  const metric = opts.metric;
  const range = resolveHeatmapRange(map.cells, metric, opts.autoRange, opts.vmin, opts.vmax);
  if (!range) return { metric, range: null, cells: [] };

  const styled = range.mode === 'auto';
  const cells: HeatmapDisplayCell[] = [];
  for (const cell of map.cells) {
    const value = cellMetricValue(cell, metric);
    if (value === null) continue;
    const t = normalizeHeatmapValue(value, range);
    cells.push({ x: cell.x, y: cell.y, value, t, color: heatmapColor(opts.colormap, t, styled) });
  }
  return { metric, range, cells };
}
