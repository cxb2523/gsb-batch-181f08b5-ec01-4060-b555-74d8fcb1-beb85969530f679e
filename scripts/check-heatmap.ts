/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline verification for the radio-map heatmap display. Runs without a
 * browser or GPU: the pure display model in src/lib/heatmap.ts and the
 * three.js resource-release helpers in src/lib/dispose.ts are both
 * importable in Node.
 *
 * Covers:
 *   1. Metric switching re-colors every cell (power → SINR → power).
 *   2. Colormap changes re-sample the selected map immediately.
 *   3. Manual grid range applies to power only, reversed bounds are sorted.
 *   4. SINR always normalizes to its own data range (manual range ignored).
 *   5. Cells with no value for the selected metric are skipped, never filled.
 *   6. Repeated redraws dispose the previous geometry/material/instance
 *      buffers (no unbounded GPU objects).
 *   7. Scene teardown disposes the heatmap group as well.
 */

import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { RadioMapCell, RadioMapGrid } from '../src/types.ts';
import {
  computeHeatmapDisplay,
  collectMetricValues,
  resolveHeatmapRange,
  POWER_UNREACHABLE_MAX_DBM,
} from '../src/lib/heatmap.ts';
import { clearGroup } from '../src/lib/dispose.ts';
import { COLORMAP_NAMES } from '../src/lib/colormaps.ts';

// ── Fixture ───────────────────────────────────────────────────────────────────

// Power in dBm, SINR in dB (null = no SINR reading for that cell), with two
// unreachable cells serialized as the backend's -250 dBm sentinel.
const rawCells: RadioMapCell[] = [
  { x: 0, y: 0, z: 1.5, powerDbm: -60, isLos: true, sinr: 18 },
  { x: 8, y: 0, z: 1.5, powerDbm: -80, isLos: false, sinr: 4 },
  { x: 0, y: 8, z: 1.5, powerDbm: -95, isLos: false, sinr: null },
  { x: 8, y: 8, z: 1.5, powerDbm: -250, isLos: false, sinr: null },
  { x: 16, y: 0, z: 1.5, powerDbm: -250, isLos: false, sinr: -6 },
  { x: 16, y: 8, z: 1.5, powerDbm: -110, isLos: false, sinr: NaN as unknown as number },
  { x: 24, y: 0, z: 1.5, powerDbm: -70, isLos: true, sinr: 12 },
  { x: 24, y: 8, z: 1.5, powerDbm: -85, isLos: false, sinr: undefined },
];

const map: RadioMapGrid = {
  cells: rawCells,
  minX: 0, maxX: 24, minY: 0, maxY: 8,
  gridSize: 8, heightOffset: 1.5,
  metric: 'power', unit: 'dBm', stats: null,
};

// The heatmap cell positions are the same for every metric, so a skipped cell
// is a coordinate that never appears in the output.
const xy = (c: { x: number; y: number }) => `${c.x},${c.y}`;

// ── 1. Metric switching ──────────────────────────────────────────────────────

const powerAuto = computeHeatmapDisplay(map, {
  metric: 'power', colormap: 'viridis', autoRange: true, vmin: -120, vmax: -50,
});
const sinrAuto = computeHeatmapDisplay(map, {
  metric: 'sinr', colormap: 'viridis', autoRange: true, vmin: -120, vmax: -50,
});
const powerAgain = computeHeatmapDisplay(map, {
  metric: 'power', colormap: 'viridis', autoRange: true, vmin: -120, vmax: -50,
});

// Power: 6 cells reachable (two -250 dBm sentinels excluded).
assert.equal(powerAuto.cells.length, 6, 'power view colors reachable cells only');
assert.deepEqual(powerAuto.range, {
  vmin: Math.min(-60, -80, -95, -110, -70, -85),
  vmax: -60, mode: 'auto',
});
// SINR: cells with null / NaN / undefined SINR are skipped, -6 dB is included.
assert.equal(sinrAuto.cells.length, 4, 'SINR view skips cells with no SINR reading');
assert.deepEqual(sinrAuto.range, { vmin: -6, vmax: 18, mode: 'auto' });

// Each metric's range is computed from *its own* finite values.
assert.notDeepEqual(powerAuto.range, sinrAuto.range);
assert.deepEqual(powerAuto.cells.map(xy).sort(), [
  '0,0', '0,8', '16,8', '24,0', '24,8', '8,0',
]);
assert.deepEqual(sinrAuto.cells.map(xy).sort(), ['0,0', '16,0', '24,0', '8,0']);
assert.deepEqual(powerAgain.cells, powerAuto.cells, 'switching back restores power colors');

// A cell that lost its SINR reading must not inherit its power color.
const skipped = rawCells.find((c) => c.x === 0 && c.y === 8)!;
assert.equal(skipped.sinr, null);
assert.ok(!sinrAuto.cells.some((c) => c.x === 0 && c.y === 8));

// ── 2. Colormap changes ──────────────────────────────────────────────────────

for (const name of COLORMAP_NAMES) {
  const display = computeHeatmapDisplay(map, {
    metric: 'power', colormap: name, autoRange: true, vmin: -120, vmax: -50,
  });
  assert.equal(display.cells.length, 6, `${name}: cell set unchanged`);
}
const plasma = computeHeatmapDisplay(map, {
  metric: 'power', colormap: 'plasma', autoRange: true, vmin: -120, vmax: -50,
});
const turbo = computeHeatmapDisplay(map, {
  metric: 'power', colormap: 'turbo', autoRange: true, vmin: -120, vmax: -50,
});
for (let i = 0; i < plasma.cells.length; i++) {
  assert.notDeepEqual(
    plasma.cells[i].color, turbo.cells[i].color,
    'different colormaps produce different colors for the same value',
  );
}
assert.deepEqual(plasma.cells.map((c) => c.t), powerAuto.cells.map((c) => c.t),
  'colormap only changes color, not normalization');

// ── 3. Manual power range, including reversed bounds ─────────────────────────

const reversed = computeHeatmapDisplay(map, {
  metric: 'power', colormap: 'viridis', autoRange: false, vmin: -50, vmax: -120,
});
assert.deepEqual(reversed.range, { vmin: -120, vmax: -50, mode: 'manual' },
  'reversed manual bounds are sorted: smaller value becomes the lower bound');

// The same reversed pair, spelled the normal way, must color identically.
const ordered = computeHeatmapDisplay(map, {
  metric: 'power', colormap: 'viridis', autoRange: false, vmin: -120, vmax: -50,
});
assert.deepEqual(reversed.cells, ordered.cells, 'reversed bounds color like sorted bounds');

// Manual mapping is linear (no auto contrast stretch).
const weakest = ordered.cells.find((c) => c.value === -110)!;
assert.ok(Math.abs(weakest.t - (-110 - -120) / 70) < 1e-9, 'manual range maps linearly');

// ── 4. SINR ignores manual power limits ──────────────────────────────────────

const sinrManual = computeHeatmapDisplay(map, {
  metric: 'sinr', colormap: 'viridis', autoRange: false, vmin: -120, vmax: -50,
});
assert.deepEqual(sinrManual.range, { vmin: -6, vmax: 18, mode: 'auto' },
  'SINR always normalizes to its own data range, manual dBm limits ignored');
assert.deepEqual(sinrManual.cells, sinrAuto.cells);
assert.deepEqual(
  resolveHeatmapRange(map.cells, 'sinr', false, -120, -50),
  { vmin: -6, vmax: 18, mode: 'auto' },
);

// Auto range for power also ignores the (now stale) manual limits.
assert.deepEqual(powerAuto.range, resolveHeatmapRange(map.cells, 'power', true, -50, -120));

// ── 5. Missing values are skipped, not substituted ───────────────────────────

// Only the cells that carry a finite value for the metric are collected.
assert.equal(collectMetricValues(rawCells, 'power').length, 6);
assert.equal(collectMetricValues(rawCells, 'sinr').length, 4);
assert.ok(!collectMetricValues(rawCells, 'sinr').includes(0), 'no zero-filled SINR cells');
assert.ok(rawCells.filter((c) => c.powerDbm <= POWER_UNREACHABLE_MAX_DBM)
  .every((c) => !powerAuto.cells.some((d) => d.x === c.x && d.y === c.y)),
  'backend -250 dBm sentinel cells are skipped');
// A grid with no SINR at all yields no cells rather than an empty-colored grid.
const noSinrMap: RadioMapGrid = {
  ...map,
  cells: rawCells.map((c) => ({ ...c, sinr: null })),
};
const emptySinr = computeHeatmapDisplay(noSinrMap, {
  metric: 'sinr', colormap: 'viridis', autoRange: true, vmin: -120, vmax: -50,
});
assert.deepEqual(emptySinr.cells, []);
assert.equal(emptySinr.range, null);

// ── 6. Repeated redraw disposes the previous batch ─────────────────────────────

// Mirrors ThreeStudio.drawRadioMap3D: rebuild the InstancedMesh for every
// display change, releasing the prior batch first. Counts every GPU-holding
// object and every dispose() event so a leak is visible.
let created = { geometry: 0, material: 0, matrix: 0, color: 0, mesh: 0 };
let disposed = { geometry: 0, material: 0, matrix: 0, color: 0, mesh: 0 };

const heatmapGroup = new THREE.Group();

function drawOnce(opts: Parameters<typeof computeHeatmapDisplay>[1]) {
  clearGroup(heatmapGroup);

  const display = computeHeatmapDisplay(map, opts);
  if (display.cells.length === 0) return display;

  const geom = new THREE.PlaneGeometry(map.gridSize * 1.02, map.gridSize * 1.02);
  geom.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geom, mat, display.cells.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  display.cells.forEach((cell, idx) => {
    dummy.position.set(cell.x, 0.2, -cell.y);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
    color.setRGB(cell.color[0], cell.color[1], cell.color[2]);
    mesh.setColorAt(idx, color);
  });

  created.geometry += 1;
  created.material += 1;
  created.matrix += 1;
  created.color += 1;
  created.mesh += 1;
  geom.addEventListener('dispose', () => disposed.geometry++);
  mat.addEventListener('dispose', () => disposed.material++);
  mesh.instanceMatrix.addEventListener('dispose', () => disposed.matrix++);
  mesh.instanceColor!.addEventListener('dispose', () => disposed.color++);
  mesh.addEventListener('dispose', () => disposed.mesh++);

  heatmapGroup.add(mesh);
  return display;
}

const sequences: Parameters<typeof computeHeatmapDisplay>[1][] = [
  { metric: 'power', colormap: 'viridis', autoRange: true, vmin: -120, vmax: -50 },
  { metric: 'sinr', colormap: 'viridis', autoRange: false, vmin: -50, vmax: -120 },
  { metric: 'power', colormap: 'plasma', autoRange: false, vmin: -120, vmax: -50 },
  { metric: 'sinr', colormap: 'turbo', autoRange: true, vmin: -120, vmax: -50 },
  { metric: 'power', colormap: 'inferno', autoRange: true, vmin: -50, vmax: -120 },
];
for (let round = 0; round < 20; round++) {
  for (const opts of sequences) drawOnce(opts);
}

// The live group only ever holds the current batch (one mesh).
assert.equal(heatmapGroup.children.length, 1, 'only the latest batch remains attached');
assert.equal((heatmapGroup.children[0] as THREE.InstancedMesh).isInstancedMesh, true);

// Every batch released, including the last one, once the scene tears down.
clearGroup(heatmapGroup);

assert.equal(disposed.geometry, created.geometry, 'all heatmap geometries disposed');
assert.equal(disposed.material, created.material, 'all heatmap materials disposed');
assert.equal(disposed.matrix, created.matrix, 'all instance matrix buffers disposed');
assert.equal(disposed.color, created.color, 'all instance color buffers disposed');
assert.equal(disposed.mesh, created.mesh, 'InstancedMesh dispose events fired');
assert.equal(heatmapGroup.children.length, 0, 'group emptied on teardown');

// ── 7. Scene teardown covers the heatmap group ───────────────────────────────

// A root group owning the heatmap + other layers, as ThreeStudio's cleanup
// array does, must dispose the nested heatmap meshes too.
const root = new THREE.Group();
const heat = new THREE.Group();
const g2 = new THREE.PlaneGeometry(4, 4);
const m2 = new THREE.MeshBasicMaterial();
const mesh2 = new THREE.InstancedMesh(g2, m2, 3);
mesh2.setColorAt(0, new THREE.Color(1, 0, 0));
let nestedDisposed = 0;
g2.addEventListener('dispose', () => nestedDisposed++);
m2.addEventListener('dispose', () => nestedDisposed++);
mesh2.instanceMatrix.addEventListener('dispose', () => nestedDisposed++);
mesh2.instanceColor!.addEventListener('dispose', () => nestedDisposed++);
heat.add(mesh2);
root.add(heat);
clearGroup(root);
assert.equal(nestedDisposed, 4, 'scene teardown disposes heatmap geometry/material/instance buffers');
assert.equal(root.children.length, 0, 'the owning group is emptied on teardown');
// clearGroup disposes the whole subtree even though it only detaches the
// object it owns; the discarded heatmap group itself is unreachable afterwards.

process.stdout.write('Heatmap display + resource release fixtures: PASS\n');
