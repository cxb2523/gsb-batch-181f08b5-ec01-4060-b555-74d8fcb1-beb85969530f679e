import { describe, expect, it } from 'vitest';
import { computePlan, wallLength } from './geometry';
import { computeAllLevels, computeCombinedBuildingTakeoff, getPlanLevels } from './levels';
import { STARTER_TEMPLATES } from './templates';

describe('STARTER_TEMPLATES catalog integrity', () => {
	it('contains 14 templates with unique ids', () => {
		expect(STARTER_TEMPLATES).toHaveLength(14);
		const ids = STARTER_TEMPLATES.map((t) => t.id);
		expect(new Set(ids).size).toBe(14);
	});

	it('instantiates every template with valid walls, openings, bounds, rooms, and levels', () => {
		for (const tpl of STARTER_TEMPLATES) {
			const plan = tpl.build();
			expect(plan.walls.length, `${tpl.id} walls`).toBeGreaterThanOrEqual(4);

			const levels = getPlanLevels(plan);
			expect(levels.length, `${tpl.id} levels`).toBeGreaterThanOrEqual(1);

			if (plan.activeLevelId) {
				expect(
					levels.some((l) => l.id === plan.activeLevelId),
					`${tpl.id} activeLevelId must exist in levels`
				).toBe(true);
			}

			const entries = computeAllLevels(plan);
			for (const { level, computed } of entries) {
				expect(level.walls.length, `${tpl.id}/${level.id} walls`).toBeGreaterThanOrEqual(4);
				expect(computed.bounds.width, `${tpl.id}/${level.id} width`).toBeGreaterThan(1);
				expect(computed.bounds.height, `${tpl.id}/${level.id} height`).toBeGreaterThan(1);
				expect(computed.rooms.length, `${tpl.id}/${level.id} rooms`).toBeGreaterThanOrEqual(1);
				expect(computed.takeoff.totalNetAreaSqM, `${tpl.id}/${level.id} area`).toBeGreaterThan(5);

				const wallById = new Map(level.walls.map((w) => [w.id, w]));
				for (const op of level.openings) {
					const wall = wallById.get(op.wallId);
					expect(wall, `${tpl.id}/${level.id} opening ${op.id} references valid wall ${op.wallId}`).toBeDefined();
					if (wall) {
						const len = wallLength(wall);
						expect(op.t, `${tpl.id}/${level.id} opening ${op.id} t in (0,1)`).toBeGreaterThan(0);
						expect(op.t, `${tpl.id}/${level.id} opening ${op.id} t in (0,1)`).toBeLessThan(1);
						const half = op.width / 2;
						const center = op.t * len;
						expect(center - half, `${tpl.id}/${level.id} opening ${op.id} stays inside wall start`).toBeGreaterThanOrEqual(-0.01);
						expect(center + half, `${tpl.id}/${level.id} opening ${op.id} stays inside wall end`).toBeLessThanOrEqual(len + 0.01);
					}
				}
			}

			const combined = computeCombinedBuildingTakeoff(entries);
			expect(combined.floorAreaSqM, `${tpl.id} combined area`).toBeGreaterThan(5);
			expect(combined.totalWallLengthM, `${tpl.id} combined wall run`).toBeGreaterThan(10);
		}
	});

	it('configures finished-basement-suite with a negative-elevation Level B1 basement', () => {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === 'finished-basement-suite');
		expect(tpl).toBeDefined();
		const plan = tpl!.build();
		const levels = getPlanLevels(plan);
		expect(levels).toHaveLength(1);
		expect(levels[0].id).toBe('level_b1');
		expect(levels[0].name).toBe('Level B1 · Basement');
		expect(levels[0].elevationM).toBeLessThan(0);
		expect(plan.activeLevelId).toBe('level_b1');

		const computed = computePlan(plan);
		expect(computed.rooms.length).toBeGreaterThanOrEqual(6);
	});
});
