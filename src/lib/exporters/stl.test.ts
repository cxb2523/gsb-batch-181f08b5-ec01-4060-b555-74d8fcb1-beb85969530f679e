import { describe, expect, it } from 'vitest';
import { computePlan } from '#lib/cad/geometry.js';
import { STARTER_TEMPLATES } from '#lib/cad/templates.js';
import type { ComputedPlan, FloorPlan } from '#lib/cad/types.js';
import {
	compilePlanLevelsToStl,
	compilePlanToStl,
	estimateStlFootprintMm
} from './stl.js';

interface ParsedStlStats {
	header: string;
	triCount: number;
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	minZ: number;
	maxZ: number;
	allNormalsUnit: boolean;
	allCoordsFinite: boolean;
}

function parseBinaryStl(bytes: Uint8Array): ParsedStlStats {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let header = '';
	for (let i = 0; i < 80; i++) {
		header += String.fromCharCode(bytes[i]);
	}
	const triCount = view.getUint32(80, true);
	expect(bytes.byteLength).toBe(84 + 50 * triCount);

	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;
	let allNormalsUnit = true;
	let allCoordsFinite = true;

	let offset = 84;
	for (let i = 0; i < triCount; i++) {
		const nx = view.getFloat32(offset, true);
		const ny = view.getFloat32(offset + 4, true);
		const nz = view.getFloat32(offset + 8, true);
		const nLen = Math.hypot(nx, ny, nz);
		if (!Number.isFinite(nLen) || Math.abs(nLen - 1) > 1e-3) {
			allNormalsUnit = false;
		}
		offset += 12;

		for (let v = 0; v < 3; v++) {
			const x = view.getFloat32(offset, true);
			const y = view.getFloat32(offset + 4, true);
			const z = view.getFloat32(offset + 8, true);
			offset += 12;
			if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
				allCoordsFinite = false;
			}
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
			if (z < minZ) minZ = z;
			if (z > maxZ) maxZ = z;
		}

		// Attribute byte count must be 0
		expect(view.getUint16(offset, true)).toBe(0);
		offset += 2;
	}

	return {
		header: header.trim(),
		triCount,
		minX,
		maxX,
		minY,
		maxY,
		minZ,
		maxZ,
		allNormalsUnit,
		allCoordsFinite
	};
}

function buildBoxPlan(): { plan: FloorPlan; computed: ComputedPlan } {
	// Clean 10m x 7m floor plan with 0.20m walls (2.8m tall) and one door + one window
	const plan: FloorPlan = {
		version: 1,
		id: 'stl-test-box',
		name: 'STL Test Box',
		units: 'metric',
		scale: '1:100',
		sheetSize: 'tabloid',
		projectMeta: {
			address: '',
			clientName: '',
			drawnBy: '',
			firmName: '',
			sheetNumber: 'A1.0',
			revision: 'A',
			date: '2026-12-01',
			notes: '',
			northAngleDeg: 0
		},
		walls: [
			{ id: 'w1', x1: 0, y1: 0, x2: 10, y2: 0, thickness: 0.2, height: 2.8, exterior: true, material: 'wood' },
			{ id: 'w2', x1: 10, y1: 0, x2: 10, y2: 7, thickness: 0.2, height: 2.8, exterior: true, material: 'wood' },
			{ id: 'w3', x1: 10, y1: 7, x2: 0, y2: 7, thickness: 0.2, height: 2.8, exterior: true, material: 'wood' },
			{ id: 'w4', x1: 0, y1: 7, x2: 0, y2: 0, thickness: 0.2, height: 2.8, exterior: true, material: 'wood' },
			{ id: 'w5', x1: 6, y1: 0, x2: 6, y2: 7, thickness: 0.1, height: 2.8, exterior: false, material: 'drywall' }
		],
		openings: [
			{
				id: 'd1',
				wallId: 'w3',
				kind: 'door_single',
				t: 0.5,
				width: 0.9,
				height: 2.1,
				sillHeight: 0,
				swingDir: 1,
				swingSide: 1,
				tag: 'D1'
			},
			{
				id: 'win1',
				wallId: 'w1',
				kind: 'window_double',
				t: 0.3,
				width: 1.5,
				height: 1.2,
				sillHeight: 0.9,
				swingDir: 1,
				swingSide: 1,
				tag: 'W1'
			}
		],
		fixtures: [],
		rooms: [],
		dimensions: [],
		annotations: [],
		underlay: null,
		layers: {
			walls: true,
			openings: true,
			fixtures: true,
			dimensions: true,
			rooms: true,
			annotations: true,
			grid: true,
			underlay: true
		}
	};
	return { plan, computed: computePlan(plan) };
}

describe('Binary .STL architectural 3D-print exporter', () => {
	it('emits valid binary STL with finite unit normals and z >= 0 bed alignment', () => {
		const { plan, computed } = buildBoxPlan();
		const stl = compilePlanToStl(plan, computed, { scaleDenominator: 100 });
		const stats = parseBinaryStl(stl);

		expect(stats.header.startsWith('solid ')).toBe(false);
		expect(stats.triCount).toBeGreaterThan(40);
		expect(stats.allNormalsUnit).toBe(true);
		expect(stats.allCoordsFinite).toBe(true);
		expect(stats.minZ).toBeCloseTo(0, 4);
		expect(stats.minX).toBeCloseTo(0, 4);
		expect(stats.minY).toBeCloseTo(0, 4);
	});

	it('produces accurate physical millimeter bounding boxes at 1:100 and 1:200 scales', () => {
		const { plan, computed } = buildBoxPlan();

		// 1:100 (10 mm/m): 10m + 0.2m wall thickness = 10.2m -> 102 mm wide, 7.2m -> 72 mm deep
		// height = 1.6mm baseplate + 2.8m * 10 = 29.6 mm
		const stl100 = compilePlanToStl(plan, computed, {
			scaleDenominator: 100,
			minWallThicknessMm: 1.2,
			baseplateMm: 1.6
		});
		const stats100 = parseBinaryStl(stl100);
		const est100 = estimateStlFootprintMm(plan, {
			scaleDenominator: 100,
			minWallThicknessMm: 1.2,
			baseplateMm: 1.6
		});

		expect(stats100.maxX - stats100.minX).toBeCloseTo(102, 1);
		expect(stats100.maxY - stats100.minY).toBeCloseTo(72, 1);
		expect(stats100.maxZ).toBeCloseTo(29.6, 1);
		expect(est100.widthMm).toBeCloseTo(102, 1);
		expect(est100.depthMm).toBeCloseTo(72, 1);
		expect(est100.heightMm).toBeCloseTo(29.6, 1);

		// 1:200 (5 mm/m): raw 0.2m wall is 1.0mm -> clamped to 1.2mm (0.24m world)
		// width = (10 + 0.24) * 5 = 51.2 mm, depth = (7 + 0.24) * 5 = 36.2 mm
		// height = 1.6mm + 2.8 * 5 = 15.6 mm
		const stl200 = compilePlanToStl(plan, computed, {
			scaleDenominator: 200,
			minWallThicknessMm: 1.2,
			baseplateMm: 1.6
		});
		const stats200 = parseBinaryStl(stl200);
		const est200 = estimateStlFootprintMm(plan, {
			scaleDenominator: 200,
			minWallThicknessMm: 1.2,
			baseplateMm: 1.6
		});

		expect(stats200.maxX - stats200.minX).toBeCloseTo(51.2, 1);
		expect(stats200.maxY - stats200.minY).toBeCloseTo(36.2, 1);
		expect(stats200.maxZ).toBeCloseTo(15.6, 1);
		expect(est200.widthMm).toBeCloseTo(51.2, 1);
		expect(est200.depthMm).toBeCloseTo(36.2, 1);
		expect(est200.heightMm).toBeCloseTo(15.6, 1);
	});

	it('enforces minimum 1.2 mm printable wall thickness at 1:200 scale', () => {
		const { plan } = buildBoxPlan();
		// Single thin interior partition wall: 0.10m thick (would be 0.5mm at 1:200 without enforcement)
		const singleWallPlan: FloorPlan = {
			...plan,
			walls: [
				{
					id: 'thin-1',
					x1: 0,
					y1: 0,
					x2: 4,
					y2: 0,
					thickness: 0.1,
					height: 2.5,
					exterior: false,
					material: 'drywall'
				}
			],
			openings: [],
			fixtures: []
		};
		const computed = computePlan(singleWallPlan);
		const stl = compilePlanToStl(singleWallPlan, computed, {
			scaleDenominator: 200,
			minWallThicknessMm: 1.2
		});
		const stats = parseBinaryStl(stl);

		// Wall runs along X (4m * 5 = 20mm), thickness is along Y (must be >= 1.2mm)
		expect(stats.maxY - stats.minY).toBeGreaterThanOrEqual(1.199);
		expect(stats.maxY - stats.minY).toBeCloseTo(1.2, 2);
		expect(stats.minZ).toBeCloseTo(0, 4);
	});

	it('splits multi-story two-story template into 2 bed-aligned STL files with distinct names', () => {
		const twoStoryMeta = STARTER_TEMPLATES.find((t) => t.id === 'two-story-house-1840');
		expect(twoStoryMeta).toBeDefined();
		const plan = twoStoryMeta!.build();

		const exports = compilePlanLevelsToStl(plan, { scaleDenominator: 100 });
		expect(exports).toHaveLength(2);
		expect(exports[0].levelName).not.toBe(exports[1].levelName);
		expect(exports[0].slug).not.toBe(exports[1].slug);

		for (const floorExport of exports) {
			const stats = parseBinaryStl(floorExport.stl);
			expect(stats.triCount).toBeGreaterThan(50);
			expect(stats.allNormalsUnit).toBe(true);
			expect(stats.allCoordsFinite).toBe(true);
			expect(stats.minZ).toBeCloseTo(0, 4);
			expect(stats.maxZ).toBeGreaterThan(20);
		}

		// Stacked multi-story export should be taller than a single floor
		const computed = computePlan(plan);
		const stacked = compilePlanToStl(plan, computed, {
			scaleDenominator: 100,
			allLevels: true
		});
		const stackedStats = parseBinaryStl(stacked);
		const firstFloorStats = parseBinaryStl(exports[0].stl);
		expect(stackedStats.minZ).toBeCloseTo(0, 4);
		expect(stackedStats.maxZ).toBeGreaterThan(firstFloorStats.maxZ * 1.6);
	});
});
