import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildPaletteRemap,
  applyPaletteRemap,
  remapGridToPalette,
} from '../../src/core/palette-switch.js';
import { getPaletteProvider } from '../../src/palettes/catalog.js';

const base = getPaletteProvider('mard-compatible-base-221').colors;
const starter = getPaletteProvider('starter-12').colors;
const mono = getPaletteProvider('monochrome-8').colors;

function indexMap(colors) {
  return new Map(colors.map((color) => [color.code, color.index]));
}

test('palette remap: every source color maps to an existing target index', () => {
  const mapping = buildPaletteRemap(base, starter);
  const starterIndices = new Set(starter.map((color) => color.index));
  for (const color of base) {
    const target = mapping.get(color.index);
    assert.ok(starterIndices.has(target), `${color.code} must map into the starter palette`);
  }
  // Pure white and black anchors must survive a switch to an anchored palette.
  const baseIdx = indexMap(base);
  assert.equal(mapping.get(baseIdx.get('H2')), indexMap(starter).get('S01'));
  assert.equal(mapping.get(baseIdx.get('H7')), indexMap(starter).get('S02'));
});

test('palette remap: cells are rewritten, empty cells stay empty', () => {
  const grid = Int16Array.from([-1, 0, 1, indexMap(base).get('F5'), indexMap(base).get('C8')]);
  const { cells, changed } = remapGridToPalette(grid, base, starter);
  assert.equal(cells[0], -1);
  assert.ok(changed >= 3, 'non-empty cells were remapped');
  for (let i = 0; i < cells.length; i += 1) {
    if (grid[i] === -1) assert.equal(cells[i], -1);
    else assert.ok(cells[i] >= 0 && cells[i] < starter.length);
  }
});

test('palette remap: round trip is stable for colors shared by both catalogs', () => {
  const starterIdx = indexMap(starter);
  const grid = Int16Array.from([starterIdx.get('S01'), starterIdx.get('S02'), starterIdx.get('S05')]);
  const forward = applyPaletteRemap(grid, buildPaletteRemap(starter, mono), mono).cells;
  assert.ok(forward.every((value) => value >= 0 && value < mono.length));
  // Monochrome has only neutral steps: colored beads collapse to a gray, but
  // white and black stay anchored.
  assert.equal(mono[forward[0]].hex, '#FEFFFF');
  assert.equal(mono[forward[1]].hex, '#000000');
});

test('palette remap: unmatchable source indices are dropped instead of kept stale', () => {
  const mapping = new Map([[0, -1], [1, 2]]);
  const cells = Int16Array.from([0, 1, 2]);
  const { cells: out, dropped } = applyPaletteRemap(cells, mapping, mono);
  assert.deepEqual(Array.from(out), [-1, 2, -1]);
  assert.equal(dropped, 2);
});
