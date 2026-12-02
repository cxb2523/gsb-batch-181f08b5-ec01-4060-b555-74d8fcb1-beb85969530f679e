import { describe, expect, it } from 'vitest';
import {
	addFloorLevel,
	computeAllLevels,
	computeCombinedBuildingTakeoff,
	DEFAULT_CEILING_HEIGHT_M,
	DEFAULT_SLAB_THICKNESS_M,
	deleteFloorLevel,
	getActiveLevel,
	getBelowLevel,
	getPlanLevels,
	MAX_FLOOR_LEVELS,
	renameFloorLevel,
	switchFloorLevel,
	syncPlanLevels
} from './levels.js';
import { createBlankPlan, STARTER_TEMPLATES } from './templates.js';
import type { FloorPlan } from './types.js';
import { sqMetersToSqFeet } from './units.js';

function makeSimpleLegacyPlan(): FloorPlan {
	const plan = createBlankPlan('Legacy Single Story');
	plan.walls = [
		{ id: 'w1', x1: 0, y1: 0, x2: 8, y2: 0, thickness: 0.1524, height: 2.7432, exterior: true, material: 'drywall' },
		{ id: 'w2', x1: 8, y1: 0, x2: 8, y2: 6, thickness: 0.1524, height: 2.7432, exterior: true, material: 'drywall' },
		{ id: 'w3', x1: 8, y1: 6, x2: 0, y2: 6, thickness: 0.1524, height: 2.7432, exterior: true, material: 'drywall' },
		{ id: 'w4', x1: 0, y1: 6, x2: 0, y2: 0, thickness: 0.1524, height: 2.7432, exterior: true, material: 'drywall' },
		{ id: 'w5', x1: 4, y1: 0, x2: 4, y2: 6, thickness: 0.1143, height: 2.7432, exterior: false, material: 'drywall' }
	];
	plan.fixtures = [
		{
			id: 'fx_stair_1',
			symbolId: 'stairs_straight',
			x: 2,
			y: 3,
			rotationDeg: 0,
			width: 1.0,
			depth: 3.0,
			height: 2.74
		},
		{
			id: 'fx_sofa_1',
			symbolId: 'sofa_3seat',
			x: 6,
			y: 3,
			rotationDeg: 0,
			width: 2.2,
			depth: 0.95,
			height: 0.85
		}
	];
	return plan;
}

describe('Multi-Story Floor Level Engine', () => {
	it('normalizes legacy single-floor plans without levels array', () => {
		const legacy = makeSimpleLegacyPlan();
		expect(legacy.levels).toBeUndefined();
		expect(legacy.activeLevelId).toBeUndefined();

		const levels = getPlanLevels(legacy);
		expect(levels).toHaveLength(1);
		expect(levels[0].id).toBe('level_1');
		expect(levels[0].name).toBe('Level 1 · Ground');
		expect(levels[0].elevationM).toBe(0);
		expect(levels[0].ceilingHeightM).toBeCloseTo(DEFAULT_CEILING_HEIGHT_M, 4);
		expect(levels[0].slabThicknessM).toBeCloseTo(DEFAULT_SLAB_THICKNESS_M, 4);
		expect(levels[0].walls).toHaveLength(5);

		expect(getActiveLevel(legacy).id).toBe('level_1');
		expect(getBelowLevel(legacy)).toBeNull();

		const synced = syncPlanLevels(legacy);
		expect(synced.levels).toHaveLength(1);
		expect(synced.activeLevelId).toBe('level_1');
	});

	it('adds levels above and below with and without copyExteriorWalls and enforces max 6 levels', () => {
		const base = makeSimpleLegacyPlan();

		// Add Level 2 above WITH exterior walls & stairs copied
		const withL2 = addFloorLevel(base, { position: 'above', copyExteriorWalls: true });
		expect(withL2.levels).toHaveLength(2);
		expect(withL2.activeLevelId).toBe('level_2');
		const l2 = getActiveLevel(withL2);
		expect(l2.name).toBe('Level 2 · Upper');
		expect(l2.elevationM).toBeCloseTo(DEFAULT_CEILING_HEIGHT_M + DEFAULT_SLAB_THICKNESS_M, 4);
		// Only 4 exterior walls copied (not the 1 interior wall)
		expect(withL2.walls).toHaveLength(4);
		expect(withL2.walls.every((w) => w.exterior)).toBe(true);
		const l1WallIds = new Set(base.walls.map((w) => w.id));
		expect(withL2.walls.every((w) => !l1WallIds.has(w.id))).toBe(true);
		// Only stair fixture copied (not sofa)
		expect(withL2.fixtures).toHaveLength(1);
		expect(withL2.fixtures[0].symbolId).toBe('stairs_straight');
		expect(withL2.fixtures[0].id).not.toBe('fx_stair_1');

		// getBelowLevel from Level 2 returns Level 1
		const belowL2 = getBelowLevel(withL2);
		expect(belowL2).not.toBeNull();
		expect(belowL2!.id).toBe('level_1');

		// Add Basement below WITHOUT copying walls
		const withBasement = addFloorLevel(withL2, { position: 'below', copyExteriorWalls: false });
		expect(withBasement.levels).toHaveLength(3);
		const basement = getActiveLevel(withBasement);
		expect(basement.name).toBe('Basement');
		expect(basement.elevationM).toBeCloseTo(-(DEFAULT_CEILING_HEIGHT_M + DEFAULT_SLAB_THICKNESS_M), 4);
		expect(withBasement.walls).toHaveLength(0);
		expect(withBasement.fixtures).toHaveLength(0);
		expect(getBelowLevel(withBasement)).toBeNull();

		// Levels stay sorted ascending by elevationM
		const elevs = getPlanLevels(withBasement).map((l) => l.elevationM);
		expect(elevs[0]).toBeLessThan(elevs[1]);
		expect(elevs[1]).toBeLessThan(elevs[2]);

		// Max 6 levels cap
		let stacked = withBasement;
		for (let i = 0; i < 10; i++) {
			stacked = addFloorLevel(stacked, { position: 'above', copyExteriorWalls: false });
		}
		expect(getPlanLevels(stacked)).toHaveLength(MAX_FLOOR_LEVELS);
	});

	it('preserves live edits across floors when switching levels', () => {
		const base = makeSimpleLegacyPlan();
		let plan = addFloorLevel(base, { position: 'above', copyExteriorWalls: true });

		// Edit Level 2 directly on top-level plan.walls (simulating canvas editing)
		plan = {
			...plan,
			walls: [
				...plan.walls,
				{
					id: 'w_l2_custom',
					x1: 3,
					y1: 0,
					x2: 3,
					y2: 6,
					thickness: 0.1143,
					height: 2.7432,
					exterior: false,
					material: 'drywall'
				}
			]
		};
		expect(getPlanLevels(plan).find((l) => l.id === 'level_2')!.walls).toHaveLength(5);

		// Switch back to Level 1 and add an annotation
		plan = switchFloorLevel(plan, 'level_1');
		expect(plan.activeLevelId).toBe('level_1');
		expect(plan.walls).toHaveLength(5);
		expect(plan.walls.some((w) => w.id === 'w5')).toBe(true);
		plan = {
			...plan,
			annotations: [{ id: 'a1', x: 1, y: 1, text: 'GROUND NOTE', fontSize: 1, rotationDeg: 0 }]
		};

		// Switch back to Level 2 — Level 2's custom wall is preserved and Level 1's annotation is isolated
		plan = switchFloorLevel(plan, 'level_2');
		expect(plan.activeLevelId).toBe('level_2');
		expect(plan.walls.some((w) => w.id === 'w_l2_custom')).toBe(true);
		expect(plan.annotations).toHaveLength(0);

		// Level 1 still has its annotation
		const l1Saved = getPlanLevels(plan).find((l) => l.id === 'level_1')!;
		expect(l1Saved.annotations).toHaveLength(1);
		expect(l1Saved.annotations[0].text).toBe('GROUND NOTE');
	});

	it('renames and deletes levels safely, refusing to delete the last remaining level', () => {
		const base = makeSimpleLegacyPlan();
		// Refuses deleting sole level
		const afterRefuse = deleteFloorLevel(base, 'level_1');
		expect(getPlanLevels(afterRefuse)).toHaveLength(1);

		let plan = addFloorLevel(base, { position: 'above', copyExteriorWalls: false });
		plan = renameFloorLevel(plan, 'level_2', '   Penthouse Mezzanine with Extra Long Title Exceeding 40 Chars   ');
		const renamed = getActiveLevel(plan);
		expect(renamed.name.length).toBeLessThanOrEqual(40);
		expect(renamed.name.startsWith('Penthouse Mezzanine')).toBe(true);

		// Delete active level_2 -> switches back to level_1
		const afterDelete = deleteFloorLevel(plan, 'level_2');
		expect(getPlanLevels(afterDelete)).toHaveLength(1);
		expect(afterDelete.activeLevelId).toBe('level_1');
		expect(afterDelete.walls).toHaveLength(5);
	});

	it('verifies two-story-house-1840 starter template detects rooms on BOTH floors and computes combined takeoff', () => {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === 'two-story-house-1840');
		expect(tpl).toBeDefined();

		const plan = tpl!.build();
		const levels = getPlanLevels(plan);
		expect(levels).toHaveLength(2);
		expect(levels[0].elevationM).toBe(0);
		expect(levels[1].elevationM).toBeCloseTo(2.9972, 4);

		// Verify stair alignment across Level 1 and Level 2
		const l1Stair = levels[0].fixtures.find((f) => f.symbolId.includes('stair'));
		const l2Stair = levels[1].fixtures.find((f) => f.symbolId.includes('stair'));
		expect(l1Stair).toBeDefined();
		expect(l2Stair).toBeDefined();
		expect(l1Stair!.x).toBeCloseTo(l2Stair!.x, 4);
		expect(l1Stair!.y).toBeCloseTo(l2Stair!.y, 4);

		const entries = computeAllLevels(plan);
		expect(entries).toHaveLength(2);

		// Both Level 1 and Level 2 detect >= 3 enclosed rooms with positive sq ft
		for (const entry of entries) {
			expect(entry.computed.rooms.length).toBeGreaterThanOrEqual(3);
			for (const room of entry.computed.rooms) {
				expect(room.areaSqM).toBeGreaterThan(2);
				expect(sqMetersToSqFeet(room.areaSqM)).toBeGreaterThan(25);
			}
		}

		// Combined building takeoff aggregates both levels
		const combined = computeCombinedBuildingTakeoff(entries);
		expect(combined.levels).toHaveLength(2);
		expect(combined.floorAreaSqM).toBeCloseTo(
			entries[0].computed.takeoff.totalNetAreaSqM + entries[1].computed.takeoff.totalNetAreaSqM,
			4
		);
		const totalSqFt = sqMetersToSqFeet(combined.floorAreaSqM);
		expect(totalSqFt).toBeGreaterThan(1500);
		expect(totalSqFt).toBeLessThan(2200);
		expect(combined.doorCount).toBe(
			entries[0].computed.takeoff.doorCount + entries[1].computed.takeoff.doorCount
		);
		expect(combined.windowCount).toBe(
			entries[0].computed.takeoff.windowCount + entries[1].computed.takeoff.windowCount
		);
		expect(combined.drywallSheets4x8).toBeGreaterThan(50);
		expect(combined.paintGallons2Coats).toBeGreaterThan(5);
		expect(combined.baseboardLinearM).toBeGreaterThan(30);
		expect(combined.flooringSqMWith10PctWaste).toBeGreaterThan(combined.floorAreaSqM);
	});
});
