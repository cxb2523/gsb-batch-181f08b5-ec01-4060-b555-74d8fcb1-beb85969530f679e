import { describe, expect, it } from 'vitest';
import {
	computePlan,
	computeWallPolygons,
	detectRooms,
	generateRoomBoxWalls,
	pointInPolygon,
	snapPoint
} from './geometry';
import { computeAllLevels } from './levels';
import { ARCHITECTURAL_SYMBOLS, SYMBOL_CATEGORIES, getSymbolById } from './symbols';
import { STARTER_TEMPLATES, createBlankPlan } from './templates';
import type { Wall } from './types';
import {
	feetToMeters,
	formatArea,
	formatLength,
	metersToFeet,
	parseLength,
	sqMetersToSqFeet
} from './units';

function wall(id: string, x1: number, y1: number, x2: number, y2: number, exterior = true): Wall {
	return {
		id,
		x1,
		y1,
		x2,
		y2,
		thickness: exterior ? 0.1524 : 0.1143,
		height: 2.7432,
		exterior,
		material: 'drywall'
	};
}

describe('units', () => {
	it('formats and parses imperial lengths with round-trip accuracy', () => {
		const m1 = parseLength("14'-6\"", 'imperial');
		expect(m1).not.toBeNull();
		expect(metersToFeet(m1!)).toBeCloseTo(14.5, 4);
		expect(formatLength(m1!, 'imperial')).toBe("14'-6\"");

		const m2 = parseLength('8\'-4 1/2"', 'imperial');
		expect(m2).not.toBeNull();
		expect(formatLength(m2!, 'imperial')).toBe("8'-4 1/2\"");

		const m3 = parseLength("12'-0\"", 'imperial');
		expect(m3).not.toBeNull();
		expect(formatLength(m3!, 'imperial')).toBe("12'-0\"");

		const m4 = parseLength('14ft 6in', 'imperial');
		expect(m4).toBeCloseTo(m1!, 5);

		const m5 = parseLength("14'6\"", 'imperial');
		expect(m5).toBeCloseTo(m1!, 5);

		const m6 = parseLength('36"', 'imperial');
		expect(metersToFeet(m6!)).toBeCloseTo(3, 4);

		// Sub-foot formats as inches only
		expect(formatLength(feetToMeters(0.5), 'imperial')).toBe('6"');
		// Negative values
		expect(formatLength(-feetToMeters(10.5), 'imperial')).toBe("-10'-6\"");
	});

	it('formats and parses metric lengths with round-trip accuracy', () => {
		const m1 = parseLength('4.25 m', 'metric');
		expect(m1).toBeCloseTo(4.25, 5);
		expect(formatLength(m1!, 'metric')).toBe('4.25 m');

		const m2 = parseLength('150cm', 'metric');
		expect(m2).toBeCloseTo(1.5, 5);

		const m3 = parseLength('450mm', 'metric');
		expect(m3).toBeCloseTo(0.45, 5);
		expect(formatLength(m3!, 'metric')).toBe('450 mm');

		// Bare numbers respect defaultUnits
		expect(parseLength('10', 'metric')).toBeCloseTo(10, 5);
		expect(parseLength('10', 'imperial')).toBeCloseTo(feetToMeters(10), 5);
		expect(parseLength('not-a-length', 'imperial')).toBeNull();
	});

	it('formats imperial and metric areas cleanly', () => {
		expect(formatArea(116, 'metric')).toBe('116.0 m²');
		expect(formatArea(115.943, 'imperial')).toBe('1,248 sq ft');
		expect(formatArea(4, 'imperial')).toBe('43.1 sq ft');
	});
});

describe('symbols', () => {
	it('provides at least 60 architectural symbols across all 7 categories', () => {
		expect(ARCHITECTURAL_SYMBOLS.length).toBeGreaterThanOrEqual(60);
		for (const cat of SYMBOL_CATEGORIES) {
			const count = ARCHITECTURAL_SYMBOLS.filter((s) => s.category === cat).length;
			expect(count).toBeGreaterThanOrEqual(7);
		}
		for (const sym of ARCHITECTURAL_SYMBOLS) {
			expect(getSymbolById(sym.id)).toBe(sym);
			expect(sym.defaultWidth).toBeGreaterThan(0);
			expect(sym.defaultDepth).toBeGreaterThan(0);
			expect(sym.defaultHeight).toBeGreaterThan(0);
			expect(sym.svgPath.length).toBeGreaterThan(10);
			expect(typeof sym.draw2d).toBe('function');
		}
	});
});

describe('detectRooms', () => {
	it('detects a single rectangular room', () => {
		const walls = generateRoomBoxWalls({ shape: 'rectangle', widthM: 5, depthM: 4 });
		const rooms = detectRooms(walls, []);
		expect(rooms).toHaveLength(1);
		expect(rooms[0].areaSqM).toBeCloseTo(20, 3);
		expect(rooms[0].perimeterM).toBeCloseTo(18, 3);
		expect(pointInPolygon(rooms[0].centroid, rooms[0].polygon)).toBe(true);
	});

	it('detects 2 adjacent rooms sharing an interior wall', () => {
		const walls = [
			wall('w1', 0, 0, 4, 0),
			wall('w2', 4, 0, 8, 0),
			wall('w3', 8, 0, 8, 4),
			wall('w4', 8, 4, 4, 4),
			wall('w5', 4, 4, 0, 4),
			wall('w6', 0, 4, 0, 0),
			wall('w_mid', 4, 0, 4, 4, false)
		];
		const rooms = detectRooms(walls, []);
		expect(rooms).toHaveLength(2);
		const total = rooms.reduce((s, r) => s + r.areaSqM, 0);
		expect(total).toBeCloseTo(32, 3);
	});

	it('detects 2 rooms when an interior wall forms a T-junction at exterior wall midpoints', () => {
		const walls = [
			wall('top', 0, 0, 10, 0),
			wall('right', 10, 0, 10, 5),
			wall('bottom', 10, 5, 0, 5),
			wall('left', 0, 5, 0, 0),
			wall('divider', 5, 0, 5, 5, false)
		];
		const rooms = detectRooms(walls, []);
		expect(rooms).toHaveLength(2);
		expect(rooms[0].areaSqM).toBeCloseTo(25, 3);
		expect(rooms[1].areaSqM).toBeCloseTo(25, 3);
	});

	it('detects an L-shaped room with visual center strictly inside the polygon', () => {
		const walls = generateRoomBoxWalls({
			shape: 'l_shape',
			widthM: 8,
			depthM: 6,
			cutWidthM: 4,
			cutDepthM: 3
		});
		const rooms = detectRooms(walls, []);
		expect(rooms).toHaveLength(1);
		// 8*6 - 4*3 = 36 m²
		expect(rooms[0].areaSqM).toBeCloseTo(36, 3);
		expect(pointInPolygon(rooms[0].centroid, rooms[0].polygon)).toBe(true);
	});

	it('ignores dangling stub walls while preserving closed rooms', () => {
		const walls = [
			...generateRoomBoxWalls({ shape: 'rectangle', widthM: 6, depthM: 4 }),
			wall('stub_1', 3, 0, 3, 2, false),
			wall('stub_2', 3, 2, 4.5, 2, false)
		];
		const rooms = detectRooms(walls, []);
		expect(rooms).toHaveLength(1);
		expect(rooms[0].areaSqM).toBeCloseTo(24, 3);
	});
});

describe('computeWallPolygons & snapPoint', () => {
	it('produces finite mitered polygons and clamps acute angles without NaN', () => {
		const walls = [
			wall('a', 0, 0, 5, 0),
			wall('b', 5, 0, 0.2, 0.3), // very acute corner
			wall('c', 0.2, 0.3, 0, 0)
		];
		const polys = computeWallPolygons(walls);
		expect(polys).toHaveLength(3);
		for (const p of polys) {
			for (const c of p.corners) {
				expect(Number.isFinite(c.x)).toBe(true);
				expect(Number.isFinite(c.y)).toBe(true);
			}
		}
	});

	it('snaps to endpoints, wall segments, ortho lines, and grid', () => {
		const walls = [wall('w1', 0, 0, 10, 0)];

		const ep = snapPoint({ x: 0.05, y: 0.05 }, walls, {
			gridSnap: true,
			gridStep: 0.5,
			endpointSnap: true,
			orthoSnap: true,
			snapRadius: 0.25
		});
		expect(ep.snappedTo).toBe('endpoint');
		expect(ep.point).toEqual({ x: 0, y: 0 });

		const onWall = snapPoint({ x: 5, y: 0.1 }, walls, {
			gridSnap: true,
			gridStep: 0.5,
			endpointSnap: true,
			orthoSnap: false,
			snapRadius: 0.25
		});
		expect(onWall.snappedTo).toBe('wall');
		expect(onWall.point.y).toBeCloseTo(0, 5);

		const ortho = snapPoint({ x: 3.05, y: 4.1 }, [], {
			gridSnap: false,
			gridStep: 0.5,
			endpointSnap: false,
			orthoFrom: { x: 3, y: 0 },
			orthoSnap: true,
			snapRadius: 0.25
		});
		expect(ortho.snappedTo).toBe('ortho');
		expect(ortho.point.x).toBe(3);
		expect(ortho.guideLines).toHaveLength(1);
	});
});

describe('STARTER_TEMPLATES end-to-end verification', () => {
	const expectedRoomCounts: Record<string, number> = {
		'craftsman-2br': 8,
		'kitchen-remodel': 4,
		'primary-bath': 4,
		'backyard-adu': 4,
		'garage-conversion-adu': 2,
		'adu-2br-960': 6,
		'ranch-3br': 9,
		'studio-office': 5,
		'living-room': 1,
		'two-story-house-1840': 4,
		'finished-basement-suite': 7,
		'detached-garage-workshop': 3,
		'barndominium-3br': 8,
		'duplex-two-unit': 8
	};

	it('creates a clean blank plan', () => {
		const blank = createBlankPlan('My Plan');
		expect(blank.name).toBe('My Plan');
		const computed = computePlan(blank);
		expect(computed.rooms).toHaveLength(0);
		expect(computed.takeoff.drywallSheets4x8).toBe(0);
	});

	it.each(STARTER_TEMPLATES)('computes template "$id" with watertight rooms and valid takeoff', (tpl) => {
		const plan = tpl.build();
		const computed = computePlan(plan);

		expect(computed.rooms.length).toBe(expectedRoomCounts[tpl.id]);
		expect(computed.takeoff.totalNetAreaSqM).toBeGreaterThan(10);

		// Area matches advertised approxSqFt within 5% (sum across levels for multi-story templates)
		const totalNetSqM =
			plan.levels && plan.levels.length > 1
				? computeAllLevels(plan).reduce((sum, e) => sum + e.computed.takeoff.totalNetAreaSqM, 0)
				: computed.takeoff.totalNetAreaSqM;
		const actualSqFt = sqMetersToSqFeet(totalNetSqM);
		expect(Math.abs(actualSqFt - tpl.approxSqFt) / tpl.approxSqFt).toBeLessThan(0.05);

		// Every room override name was matched cleanly (no generic fallback "Room N")
		for (const r of computed.rooms) {
			expect(r.name).not.toMatch(/^Room \d+$/);
			expect(r.areaSqM).toBeGreaterThan(1);
			expect(pointInPolygon(r.centroid, r.polygon)).toBe(true);
		}

		// Valid material takeoff and schedules
		expect(computed.takeoff.drywallSheets4x8).toBeGreaterThan(0);
		expect(computed.takeoff.paintGallonsTwoCoats).toBeGreaterThan(0);
		expect(computed.takeoff.baseboardLengthM).toBeGreaterThan(0);
		expect(computed.takeoff.flooringSqMWithWaste).toBeGreaterThan(computed.takeoff.totalNetAreaSqM);
		expect(computed.takeoff.doorSchedule.length).toBeGreaterThan(0);
		expect(computed.takeoff.windowSchedule.length).toBeGreaterThan(0);

		// Every wall polygon is finite with zero NaN values
		expect(computed.wallPolygons.length).toBe(plan.walls.length);
		for (const wp of computed.wallPolygons) {
			expect(Number.isFinite(wp.lengthM)).toBe(true);
			expect(Number.isFinite(wp.angleRad)).toBe(true);
			for (const pt of wp.corners) {
				expect(Number.isFinite(pt.x)).toBe(true);
				expect(Number.isFinite(pt.y)).toBe(true);
			}
		}

		// Every fixture references a real architectural symbol
		for (const fx of plan.fixtures) {
			expect(getSymbolById(fx.symbolId)).toBeDefined();
		}
	});
});
