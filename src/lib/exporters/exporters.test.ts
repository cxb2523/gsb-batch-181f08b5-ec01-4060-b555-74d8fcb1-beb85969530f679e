import { describe, expect, it } from 'vitest';
import { computePlan } from '#lib/cad/geometry.js';
import { STARTER_TEMPLATES } from '#lib/cad/templates.js';
import type { ComputedPlan, FloorPlan, WallPolygon } from '#lib/cad/types.js';
import { compilePlanToDxf } from './dxf.js';
import { compilePlanToObj } from './obj.js';
import { compilePlanToSvg } from './svg.js';
import { compilePlanToPdf } from './pdf.js';
import { compileTakeoffToCsv } from './csv.js';

function buildFixturePlan(): { plan: FloorPlan; computed: ComputedPlan } {
	// Realistic 10m x 7m (~33' x 23') 2-room + L-shaped living/kitchen floor plan
	const plan: FloorPlan = {
		version: 1,
		id: 'test-plan-craftsman',
		name: 'Craftsman Cottage, "Phase 1"',
		units: 'imperial',
		scale: '1/4"=1\'',
		sheetSize: 'arch_d',
		projectMeta: {
			address: '742 Evergreen Terrace, Portland, OR',
			clientName: 'Jane & John Doe',
			drawnBy: 'A. Architect',
			firmName: 'TrueDraft Studio',
			sheetNumber: 'A1.0',
			revision: 'A',
			date: '2026-11-25',
			notes: 'Verify all dimensions on site.',
			northAngleDeg: 15
		},
		walls: [
			// Exterior perimeter (10m x 7m)
			{ id: 'w1', x1: 0, y1: 0, x2: 10, y2: 0, thickness: 0.1524, height: 2.7432, exterior: true, material: 'wood' },
			{ id: 'w2', x1: 10, y1: 0, x2: 10, y2: 7, thickness: 0.1524, height: 2.7432, exterior: true, material: 'wood' },
			{ id: 'w3', x1: 10, y1: 7, x2: 0, y2: 7, thickness: 0.1524, height: 2.7432, exterior: true, material: 'wood' },
			{ id: 'w4', x1: 0, y1: 7, x2: 0, y2: 0, thickness: 0.1524, height: 2.7432, exterior: true, material: 'wood' },
			// Interior partitions creating Bedroom (6..10, 0..4) + Bath (6..10, 4..7) + L-shaped Great Room
			{ id: 'w5', x1: 6, y1: 0, x2: 6, y2: 7, thickness: 0.1143, height: 2.7432, exterior: false, material: 'drywall' },
			{ id: 'w6', x1: 6, y1: 4, x2: 10, y2: 4, thickness: 0.1143, height: 2.7432, exterior: false, material: 'drywall' }
		],
		openings: [
			{
				id: 'op_d1',
				wallId: 'w3',
				kind: 'door_single',
				t: 0.72,
				width: 0.9144,
				height: 2.032,
				sillHeight: 0,
				swingDir: 1,
				swingSide: -1,
				tag: 'D1'
			},
			{
				id: 'op_d2',
				wallId: 'w5',
				kind: 'door_single',
				t: 0.3,
				width: 0.8128,
				height: 2.032,
				sillHeight: 0,
				swingDir: 1,
				swingSide: 1,
				tag: 'D2'
			},
			{
				id: 'op_d3',
				wallId: 'w5',
				kind: 'door_sliding',
				t: 0.78,
				width: 1.2192,
				height: 2.032,
				sillHeight: 0,
				swingDir: 1,
				swingSide: 1,
				tag: 'D3'
			},
			{
				id: 'op_w1',
				wallId: 'w1',
				kind: 'window_double',
				t: 0.3,
				width: 1.524,
				height: 1.2192,
				sillHeight: 0.9144,
				swingDir: 1,
				swingSide: 1,
				tag: 'W1'
			},
			{
				id: 'op_w2',
				wallId: 'w2',
				kind: 'window_picture',
				t: 0.28,
				width: 1.8288,
				height: 1.3716,
				sillHeight: 0.762,
				swingDir: 1,
				swingSide: 1,
				tag: 'W2'
			}
		],
		fixtures: [
			{
				id: 'fix1',
				symbolId: 'bed_queen',
				x: 8.0,
				y: 1.8,
				rotationDeg: 90,
				width: 1.6,
				depth: 2.1,
				height: 0.65,
				label: 'Queen Bed'
			},
			{
				id: 'fix2',
				symbolId: 'sofa_3seat',
				x: 2.4,
				y: 2.2,
				rotationDeg: 0,
				width: 2.2,
				depth: 0.95,
				height: 0.85,
				label: 'Sofa'
			},
			{
				id: 'fix3',
				symbolId: 'toilet',
				x: 9.1,
				y: 5.5,
				rotationDeg: 180,
				width: 0.45,
				depth: 0.72,
				height: 0.78,
				elevation: 0,
				label: 'WC'
			}
		],
		rooms: [],
		dimensions: [
			{ id: 'dim1', x1: 0, y1: 0, x2: 6, y2: 0, offset: -0.9, label: 'LIVING SPAN' }
		],
		annotations: [
			{ id: 'ann1', x: 3.0, y: 5.8, text: 'MAIN ENTRY', fontSize: 1, rotationDeg: 0 }
		],
		underlay: null,
		layers: {
			walls: true,
			openings: true,
			fixtures: true,
			dimensions: true,
			rooms: true,
			annotations: true,
			grid: true,
			underlay: false
		}
	};

	// Build simple rectangular WallPolygons for each wall
	const wallPolygons: WallPolygon[] = plan.walls.map((w) => {
		const dx = w.x2 - w.x1;
		const dy = w.y2 - w.y1;
		const len = Math.hypot(dx, dy);
		const nx = -dy / len;
		const ny = dx / len;
		const ht = w.thickness / 2;
		return {
			wallId: w.id,
			exterior: w.exterior,
			corners: [
				{ x: w.x1 + nx * ht, y: w.y1 + ny * ht },
				{ x: w.x2 + nx * ht, y: w.y2 + ny * ht },
				{ x: w.x2 - nx * ht, y: w.y2 - ny * ht },
				{ x: w.x1 - nx * ht, y: w.y1 - ny * ht }
			],
			lengthM: len,
			angleRad: Math.atan2(dy, dx)
		};
	});

	const computed: ComputedPlan = {
		rooms: [
			{
				// L-shaped concave polygon to exercise ear-clipping triangulation
				id: 'r1',
				centroidKey: '3.0,3.5',
				name: 'Living & Kitchen',
				polygon: [
					{ x: 0, y: 0 },
					{ x: 6, y: 0 },
					{ x: 6, y: 5 },
					{ x: 4, y: 5 },
					{ x: 4, y: 7 },
					{ x: 0, y: 7 }
				],
				areaSqM: 38,
				perimeterM: 26,
				centroid: { x: 2.7, y: 3.1 },
				floorMaterial: 'hardwood',
				fillColor: '#E5E7EB'
			},
			{
				id: 'r2',
				centroidKey: '8.0,2.0',
				name: 'Primary Bedroom',
				polygon: [
					{ x: 6, y: 0 },
					{ x: 10, y: 0 },
					{ x: 10, y: 4 },
					{ x: 6, y: 4 }
				],
				areaSqM: 16,
				perimeterM: 16,
				centroid: { x: 8, y: 2 },
				floorMaterial: 'carpet',
				fillColor: '#DBEAFE'
			},
			{
				id: 'r3',
				centroidKey: '8.0,5.5',
				name: 'Bath',
				polygon: [
					{ x: 6, y: 4 },
					{ x: 10, y: 4 },
					{ x: 10, y: 7 },
					{ x: 6, y: 7 }
				],
				areaSqM: 12,
				perimeterM: 14,
				centroid: { x: 8, y: 5.5 },
				floorMaterial: 'tile',
				fillColor: '#D1FAE5'
			}
		],
		wallPolygons,
		takeoff: {
			totalNetAreaSqM: 66,
			totalGrossAreaSqM: 70,
			exteriorWallLengthM: 34,
			interiorWallLengthM: 11,
			totalWallLengthM: 45,
			drywallAreaSqM: 148,
			drywallSheets4x8: 55,
			paintGallonsTwoCoats: 10,
			baseboardLengthM: 53.1,
			flooringSqMWithWaste: 72.6,
			roomCount: 3,
			doorCount: 3,
			windowCount: 2,
			fixtureCount: 3,
			doorSchedule: [
				{ tag: 'D1', openingId: 'op_d1', kind: 'door_single', typeLabel: 'Single Swing Door', widthM: 0.9144, heightM: 2.032, wallId: 'w3' },
				{ tag: 'D2', openingId: 'op_d2', kind: 'door_single', typeLabel: 'Single Swing Door', widthM: 0.8128, heightM: 2.032, wallId: 'w5' },
				{ tag: 'D3', openingId: 'op_d3', kind: 'door_sliding', typeLabel: 'Sliding Door', widthM: 1.2192, heightM: 2.032, wallId: 'w5' }
			],
			windowSchedule: [
				{ tag: 'W1', openingId: 'op_w1', kind: 'window_double', typeLabel: 'Double Hung Window', widthM: 1.524, heightM: 1.2192, sillHeightM: 0.9144, wallId: 'w1' },
				{ tag: 'W2', openingId: 'op_w2', kind: 'window_picture', typeLabel: 'Picture Window', widthM: 1.8288, heightM: 1.3716, sillHeightM: 0.762, wallId: 'w2' }
			]
		},
		bounds: {
			minX: 0,
			minY: 0,
			maxX: 10,
			maxY: 7,
			width: 10,
			height: 7,
			centerX: 5,
			centerY: 3.5
		}
	};

	return { plan, computed };
}

describe('TrueDraft CAD Exporters', () => {
	it('compiles a valid AutoCAD DXF R12 (AC1009) ASCII file with AIA layers and zero NaN', () => {
		const { plan, computed } = buildFixturePlan();
		const dxf = compilePlanToDxf(plan, computed);

		expect(dxf.startsWith('0\nSECTION\n')).toBe(true);
		expect(dxf).toContain('HEADER');
		expect(dxf).toContain('AC1009');
		expect(dxf).toContain('$INSUNITS\n70\n1'); // imperial = inches
		expect(dxf).toContain('TABLES');
		expect(dxf).toContain('A-WALL');
		expect(dxf).toContain('A-WALL-INTR');
		expect(dxf).toContain('A-DOOR');
		expect(dxf).toContain('A-GLAZ');
		expect(dxf).toContain('A-FURN');
		expect(dxf).toContain('A-AREA');
		expect(dxf).toContain('A-ANNO-DIMS');
		expect(dxf).toContain('ENTITIES');
		expect(dxf.trimEnd().endsWith('0\nEOF')).toBe(true);
		expect(dxf).not.toContain('NaN');
		expect(dxf).not.toContain('Infinity');
		expect(dxf).not.toContain('undefined');

		// Metric mode sets $INSUNITS = 4 (mm)
		const metricDxf = compilePlanToDxf({ ...plan, units: 'metric' }, computed);
		expect(metricDxf).toContain('$INSUNITS\n70\n4');
	});

	it('compiles a watertight triangulated Wavefront 3D .OBJ with valid 1-indexed faces', () => {
		const { plan, computed } = buildFixturePlan();
		const obj = compilePlanToObj(plan, computed);

		expect(obj).toContain('# Exported by TrueDraft CAD');
		expect(obj).toContain('o Exterior_Walls');
		expect(obj).toContain('o Interior_Walls');
		expect(obj).toContain('o Floor_Slabs');
		expect(obj).toContain('o Doors');
		expect(obj).toContain('o Windows');
		expect(obj).toContain('o Fixtures');
		expect(obj).not.toContain('NaN');
		expect(obj).not.toContain('Infinity');

		const lines = obj.split('\n');
		const vertices = lines.filter((l) => l.startsWith('v '));
		const faces = lines.filter((l) => l.startsWith('f '));

		expect(vertices.length).toBeGreaterThan(50);
		expect(faces.length).toBeGreaterThan(50);

		for (const fLine of faces) {
			const parts = fLine.trim().split(/\s+/).slice(1);
			expect(parts.length).toBe(3);
			for (const p of parts) {
				const idx = Number(p);
				expect(Number.isInteger(idx)).toBe(true);
				expect(idx).toBeGreaterThanOrEqual(1);
				expect(idx).toBeLessThanOrEqual(vertices.length);
			}
		}
	});

	it('compiles a publication-grade Blueprint SVG with title block, room areas, and watermark toggle', () => {
		const { plan, computed } = buildFixturePlan();

		const cleanSvg = compilePlanToSvg(plan, computed, { watermarked: false, includeTitleBlock: true });
		expect(cleanSvg.startsWith('<svg ')).toBe(true);
		expect(cleanSvg.trimEnd().endsWith('</svg>')).toBe(true);
		expect(cleanSvg).toContain('id="title-block"');
		expect(cleanSvg).toContain('LIVING &amp; KITCHEN');
		expect(cleanSvg).toContain('PRIMARY BEDROOM');
		expect(cleanSvg).toContain('A1.0');
		expect(cleanSvg).not.toContain('TRUEDRAFT PREVIEW');
		expect(cleanSvg).not.toContain('NaN');

		const wmSvg = compilePlanToSvg(plan, computed, { watermarked: true });
		expect(wmSvg).toContain('TRUEDRAFT PREVIEW');
	});

	it('compiles a pure-vector multi-sheet PDF with exact physical architectural scale math', () => {
		const { plan, computed } = buildFixturePlan();

		// 10m x 7m plan at 1/4"=1' on Arch D (36x24 in) MUST fit at exact scale
		const resArchD = compilePlanToPdf(plan, computed, {
			sheetSize: 'arch_d',
			scale: '1/4"=1\'',
			fitToSheet: false,
			includeScheduleSheet: true
		});

		expect(resArchD.scaleFitted).toBe(false);
		expect(resArchD.actualScaleLabel).toBe('1/4" = 1\'-0"');
		expect(resArchD.pdf.getNumberOfPages()).toBe(2);

		const buf = resArchD.pdf.output('arraybuffer');
		const header = new TextDecoder().decode(new Uint8Array(buf.slice(0, 8)));
		expect(header.startsWith('%PDF-1.')).toBe(true);

		// Same 10m x 7m plan at 1/4"=1' on Letter (11x8.5 in) exceeds viewport (8.2" > ~7.0") and auto-steps down
		const resLetter = compilePlanToPdf(plan, computed, {
			sheetSize: 'letter',
			scale: '1/4"=1\'',
			fitToSheet: false,
			includeScheduleSheet: false,
			watermarked: true
		});

		expect(resLetter.scaleFitted).toBe(true);
		expect(resLetter.actualScaleLabel).toContain('Auto-fitted to Letter');
		expect(resLetter.pdf.getNumberOfPages()).toBe(1);
	});

	it('compiles a properly escaped Excel-friendly CSV schedule & material takeoff', () => {
		const { plan, computed } = buildFixturePlan();
		const csv = compileTakeoffToCsv(plan, computed);

		expect(csv).toContain('PROJECT SUMMARY');
		expect(csv).toContain('"Craftsman Cottage, ""Phase 1"""');
		expect(csv).toContain('ROOM SCHEDULE');
		expect(csv).toContain('Living & Kitchen');
		expect(csv).toContain('Primary Bedroom');
		expect(csv).toContain('DOOR SCHEDULE');
		expect(csv).toContain('D1,Single Swing Door');
		expect(csv).toContain('WINDOW SCHEDULE');
		expect(csv).toContain('W1,Double Hung Window');
		expect(csv).toContain('MATERIAL TAKEOFF ESTIMATE');
		expect(csv).toContain('4x8 Drywall Sheets,55,sheets');
	});

	it('exports the living-room starter template cleanly across SVG, DXF, OBJ, and PDF', () => {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === 'living-room');
		expect(tpl).toBeDefined();
		const plan = tpl!.build();
		const computed = computePlan(plan);

		expect(computed.rooms).toHaveLength(1);
		expect(computed.rooms[0].name).toBe('Living & Dining Room');

		const svg = compilePlanToSvg(plan, computed);
		expect(svg).toContain('<svg');
		expect(svg).toContain('Living &amp; Dining Room');
		expect(svg).not.toContain('NaN');

		const dxf = compilePlanToDxf(plan, computed);
		expect(dxf).toContain('A-WALL');
		expect(dxf).toContain('A-FURN');
		expect(dxf).toContain('EOF');
		expect(dxf).not.toContain('NaN');

		const obj = compilePlanToObj(plan, computed);
		expect(obj).toContain('v ');
		expect(obj).toContain('f ');
		expect(obj).not.toContain('NaN');

		const pdfRes = compilePlanToPdf(plan, computed, {
			sheetSize: 'tabloid',
			scale: '1/4"=1\'',
			fitToSheet: false,
			includeScheduleSheet: true
		});
		expect(pdfRes.pdf.getNumberOfPages()).toBe(2);
		const buf = pdfRes.pdf.output('arraybuffer');
		const header = new TextDecoder().decode(new Uint8Array(buf.slice(0, 8)));
		expect(header.startsWith('%PDF-1.')).toBe(true);
	});

	it('exports multi-story PDF packet (N floors + 1 schedule sheet), stacked 3D OBJ, and combined CSV', () => {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === 'two-story-house-1840');
		expect(tpl).toBeDefined();
		const plan = tpl!.build();
		const computed = computePlan(plan);

		// 1. Multi-level PDF packet: 2 floor sheets (A1.1, A1.2) + 1 schedule sheet (A2.0) = 3 pages
		const pdfWithSchedule = compilePlanToPdf(plan, computed, {
			sheetSize: 'tabloid',
			scale: '1/8"=1\'',
			includeScheduleSheet: true,
			allLevels: true
		});
		expect(pdfWithSchedule.pdf.getNumberOfPages()).toBe(3);
		const buf = pdfWithSchedule.pdf.output('arraybuffer');
		const header = new TextDecoder().decode(new Uint8Array(buf.slice(0, 8)));
		expect(header.startsWith('%PDF-1.')).toBe(true);

		const pdfFloorsOnly = compilePlanToPdf(plan, computed, {
			sheetSize: 'tabloid',
			scale: '1/8"=1\'',
			includeScheduleSheet: false,
			allLevels: true
		});
		expect(pdfFloorsOnly.pdf.getNumberOfPages()).toBe(2);

		// 2. Multi-level stacked 3D OBJ: group names per level, valid 1-indexed faces, Y > 3.0m on Level 2
		const obj = compilePlanToObj(plan, computed, { allLevels: true });
		expect(obj).toContain('g Level_1_Walls');
		expect(obj).toContain('g Level_2_Walls');
		expect(obj).toContain('g Level_2_Floor_Slabs');
		expect(obj).not.toContain('NaN');
		expect(obj).not.toContain('Infinity');

		const lines = obj.split('\n');
		const vertexLines = lines.filter((l) => l.startsWith('v '));
		const faceLines = lines.filter((l) => l.startsWith('f '));
		expect(vertexLines.length).toBeGreaterThan(200);
		expect(faceLines.length).toBeGreaterThan(200);

		let maxY = -Infinity;
		for (const vLine of vertexLines) {
			const parts = vLine.trim().split(/\s+/);
			const y = Number(parts[2]);
			expect(Number.isFinite(y)).toBe(true);
			if (y > maxY) maxY = y;
		}
		// Level 2 sits at elevation ~2.9972m with 2.7432m walls -> maxY ~5.74m (> 3.0m)
		expect(maxY).toBeGreaterThan(5.0);

		for (const fLine of faceLines) {
			const parts = fLine.trim().split(/\s+/).slice(1);
			expect(parts.length).toBe(3);
			for (const p of parts) {
				const idx = Number(p);
				expect(Number.isInteger(idx)).toBe(true);
				expect(idx).toBeGreaterThanOrEqual(1);
				expect(idx).toBeLessThanOrEqual(vertexLines.length);
			}
		}

		// 3. Multi-level CSV: per-level summary, both floors' rooms, and combined takeoff totals
		const csv = compileTakeoffToCsv(plan, computed, { allLevels: true });
		expect(csv).toContain('Stories / Levels,2');
		expect(csv).toContain('LEVEL SUMMARY');
		expect(csv).toContain('Level 1 · Ground');
		expect(csv).toContain('Level 2 · Upper');
		expect(csv).toContain('Living Room');
		expect(csv).toContain('Primary Bedroom');
		expect(csv).toContain('MATERIAL TAKEOFF ESTIMATE');
		expect(csv).toContain('Combined includes 10% cutting waste');
	});
});
