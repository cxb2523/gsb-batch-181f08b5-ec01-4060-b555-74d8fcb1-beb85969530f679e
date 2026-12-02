import { describe, expect, it } from 'vitest';
import { computePlan } from './geometry';
import { STARTER_TEMPLATES } from './templates';
import { ARCHITECTURAL_SYMBOLS, SYMBOL_CATEGORIES, getSymbolById } from './symbols';
import { parseDxfToFloorPlan } from './dxfImport';
import { compilePlanToDxf } from '#lib/exporters/dxf.js';

function wallBounds(walls: Array<{ x1: number; y1: number; x2: number; y2: number }>) {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const w of walls) {
		minX = Math.min(minX, w.x1, w.x2);
		minY = Math.min(minY, w.y1, w.y2);
		maxX = Math.max(maxX, w.x1, w.x2);
		maxY = Math.max(maxY, w.y1, w.y2);
	}
	return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

describe('AutoCAD .DXF Floor Plan Importer', () => {
	it('round-trips compilePlanToDxf -> parseDxfToFloorPlan on craftsman-2br imperial template', () => {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === 'craftsman-2br')!;
		const origPlan = tpl.build();
		const origComputed = computePlan(origPlan);
		const origBounds = wallBounds(origPlan.walls);

		const dxf = compilePlanToDxf(origPlan, origComputed);
		const result = parseDxfToFloorPlan(dxf, { name: 'Craftsman Roundtrip' });

		expect(result.stats.detectedUnit).toBe('inches');
		expect(result.plan.units).toBe('imperial');
		expect(result.stats.wallCount).toBeGreaterThanOrEqual(8);
		expect(result.stats.wallCount).toBeLessThanOrEqual(60);
		expect(result.stats.collapsedPairs).toBeGreaterThan(0);

		const impBounds = wallBounds(result.plan.walls);
		// Bounding box starts near (1.0, 1.0)
		expect(impBounds.minX).toBeCloseTo(1.0, 2);
		expect(impBounds.minY).toBeCloseTo(1.0, 2);

		// Width and height within 2% of original
		expect(Math.abs(impBounds.width - origBounds.width) / origBounds.width).toBeLessThan(0.02);
		expect(Math.abs(impBounds.height - origBounds.height) / origBounds.height).toBeLessThan(0.02);

		// Room labels preserved
		expect(result.stats.roomCount).toBeGreaterThanOrEqual(4);
		const roomNames = result.plan.rooms.map((r) => r.name.toLowerCase());
		expect(roomNames.some((n) => n.includes('living'))).toBe(true);
		expect(roomNames.some((n) => n.includes('bedroom'))).toBe(true);
	});

	it('round-trips compilePlanToDxf -> parseDxfToFloorPlan in metric (mm) with dimensions within 2%', () => {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === 'craftsman-2br')!;
		const origPlan = tpl.build();
		origPlan.units = 'metric';
		const origComputed = computePlan(origPlan);
		const origBounds = wallBounds(origPlan.walls);

		const dxf = compilePlanToDxf(origPlan, origComputed);
		const result = parseDxfToFloorPlan(dxf);

		expect(result.stats.detectedUnit).toBe('mm');
		expect(result.plan.units).toBe('metric');

		const impBounds = wallBounds(result.plan.walls);
		expect(Math.abs(impBounds.width - origBounds.width) / origBounds.width).toBeLessThan(0.02);
		expect(Math.abs(impBounds.height - origBounds.height) / origBounds.height).toBeLessThan(0.02);
	});

	it('parses raw AutoCAD LWPOLYLINE + LINE + MTEXT DXF in feet ($INSUNITS=2) and collapses double-line walls', () => {
		// 20' x 16' outer wall shell (0.5' = 6" thick) drawn as concentric LWPOLYLINEs + double-line interior partition LINEs
		const rawDxf = [
			'0', 'SECTION',
			'2', 'HEADER',
			'9', '$INSUNITS',
			'70', '2',
			'9', '$MEASUREMENT',
			'70', '0',
			'0', 'ENDSEC',
			'0', 'SECTION',
			'2', 'ENTITIES',
			// Outer face LWPOLYLINE (0,0 -> 20,0 -> 20,16 -> 0,16)
			'0', 'LWPOLYLINE',
			'8', 'A-WALL',
			'70', '1',
			'10', '0', '20', '0',
			'10', '20', '20', '0',
			'10', '20', '20', '16',
			'10', '0', '20', '16',
			// Inner face LWPOLYLINE (0.5,0.5 -> 19.5,0.5 -> 19.5,15.5 -> 0.5,15.5)
			'0', 'LWPOLYLINE',
			'8', 'A-WALL',
			'70', '1',
			'10', '0.5', '20', '0.5',
			'10', '19.5', '20', '0.5',
			'10', '19.5', '20', '15.5',
			'10', '0.5', '20', '15.5',
			// Double-line interior wall at x = 10 (9.8 and 10.2 => 0.4ft = 0.1219m thick)
			'0', 'LINE',
			'8', 'A-WALL-INTR',
			'10', '9.8', '20', '0.5',
			'11', '9.8', '21', '15.5',
			'0', 'LINE',
			'8', 'A-WALL-INTR',
			'10', '10.2', '20', '0.5',
			'11', '10.2', '21', '15.5',
			// Room MTEXT with formatting + area line
			'0', 'MTEXT',
			'8', 'A-AREA',
			'10', '5', '20', '8',
			'1', '{\\fArial;Living Room}\\P150 sq ft',
			'0', 'MTEXT',
			'8', 'ROOMS',
			'10', '15', '20', '8',
			'1', 'Primary Bedroom',
			// Dimension text that should be ignored as a room label
			'0', 'TEXT',
			'8', 'A-ANNO-DIMS',
			'10', '10', '20', '17',
			'1', "20'-0\"",
			'0', 'ENDSEC',
			'0', 'EOF'
		].join('\r\n');

		const result = parseDxfToFloorPlan(rawDxf, { name: 'Raw AutoCAD Feet Plan' });

		expect(result.stats.detectedUnit).toBe('feet');
		expect(result.plan.units).toBe('imperial');
		expect(result.stats.collapsedPairs).toBe(5);
		expect(result.stats.wallCount).toBe(5);

		// Verify collapsed thicknesses (~0.1524m exterior, ~0.1219m interior)
		const extWalls = result.plan.walls.filter((w) => w.exterior);
		const intWalls = result.plan.walls.filter((w) => !w.exterior);
		expect(extWalls.length).toBe(4);
		expect(intWalls.length).toBe(1);
		expect(extWalls[0].thickness).toBeCloseTo(0.1524, 2);
		expect(intWalls[0].thickness).toBeCloseTo(0.1219, 2);

		// Room labels extracted cleanly without formatting codes or dimension strings
		const names = result.plan.rooms.map((r) => r.name);
		expect(names).toContain('Living Room');
		expect(names).toContain('Primary Bedroom');
		expect(names.some((n) => n.includes("20'-0"))).toBe(false);
	});

	it('throws a clear user-friendly Error on empty, garbage, or binary DXF input and handles leading blank lines', () => {
		expect(() => parseDxfToFloorPlan('')).toThrow(/empty|unreadable/i);
		expect(() => parseDxfToFloorPlan('not a dxf file at all\njust random text')).toThrow(
			/valid ASCII \.DXF|No wall geometry/i
		);
		expect(() => parseDxfToFloorPlan('AutoCAD Binary DXF\r\n\x1a\x00')).toThrow(/Binary DXF/i);

		const withLeadingBlank = [
			'',
			'0',
			'SECTION',
			'2',
			'HEADER',
			'9',
			'$INSUNITS',
			'70',
			'2',
			'0',
			'ENDSEC',
			'0',
			'SECTION',
			'2',
			'ENTITIES',
			'0',
			'LWPOLYLINE',
			'8',
			'A-WALL',
			'90',
			'4',
			'70',
			'1',
			'10',
			'0',
			'20',
			'0',
			'10',
			'20',
			'20',
			'0',
			'10',
			'20',
			'20',
			'15',
			'10',
			'0',
			'20',
			'15',
			'0',
			'ENDSEC',
			'0',
			'EOF'
		].join('\n');
		const parsed = parseDxfToFloorPlan(withLeadingBlank);
		expect(parsed.stats.wallCount).toBe(4);
		expect(computePlan(parsed.plan).rooms.length).toBe(1);
	});
});

describe('v1.2 Electrical & MEP Symbols and New ADU Templates', () => {
	it('registers Electrical & MEP category with all 10 symbols and routes DXF export to A-ELEC / A-PLMB', () => {
		expect(SYMBOL_CATEGORIES).toContain('Electrical & MEP');
		const mepIds = [
			'elec_duplex_outlet',
			'elec_gfci_outlet',
			'elec_switch',
			'elec_recessed_light',
			'elec_ceiling_fan',
			'elec_smoke_detector',
			'elec_panel_200a',
			'mep_water_heater',
			'mep_minisplit',
			'mep_floor_drain'
		];
		for (const id of mepIds) {
			const sym = getSymbolById(id);
			expect(sym, `missing symbol ${id}`).toBeDefined();
			expect(sym!.category).toBe('Electrical & MEP');
			expect(sym!.svgPath.length).toBeGreaterThan(10);
		}
		expect(ARCHITECTURAL_SYMBOLS.filter((s) => s.category === 'Electrical & MEP')).toHaveLength(10);

		// Verify DXF exporter emits A-ELEC and A-PLMB layers for elec_ / mep_ fixtures
		const adu2br = STARTER_TEMPLATES.find((t) => t.id === 'adu-2br-960')!.build();
		const dxf = compilePlanToDxf(adu2br, computePlan(adu2br));
		expect(dxf).toContain('A-ELEC');
		expect(dxf).toContain('A-PLMB');
	});

	it('builds valid garage-conversion-adu and adu-2br-960 templates with detected rooms', () => {
		const garageTpl = STARTER_TEMPLATES.find((t) => t.id === 'garage-conversion-adu');
		const adu2brTpl = STARTER_TEMPLATES.find((t) => t.id === 'adu-2br-960');
		expect(garageTpl).toBeDefined();
		expect(adu2brTpl).toBeDefined();

		const garageComputed = computePlan(garageTpl!.build());
		expect(garageComputed.rooms.length).toBe(2);
		expect(garageComputed.takeoff.totalNetAreaSqM * 10.7639).toBeGreaterThan(400);
		expect(garageComputed.takeoff.totalNetAreaSqM * 10.7639).toBeLessThan(480);

		const adu2brComputed = computePlan(adu2brTpl!.build());
		expect(adu2brComputed.rooms.length).toBe(6);
		expect(adu2brComputed.takeoff.totalNetAreaSqM * 10.7639).toBeGreaterThan(900);
		expect(adu2brComputed.takeoff.totalNetAreaSqM * 10.7639).toBeLessThan(1000);
	});
});
