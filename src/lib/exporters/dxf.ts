import type {
	ComputedPlan,
	FloorPlan,
	Opening,
	Point2D,
	Wall,
	WallPolygon
} from '#lib/cad/types.js';
import { formatArea, formatLength } from '#lib/cad/units.js';
import { getSymbolById } from '#lib/cad/symbols.js';
import {
	isDoorKind,
	isWindowKind,
	openingWorldGeometry,
	wallLength
} from '#lib/cad/geometry.js';

const INCHES_PER_METER = 39.37007874;
const MM_PER_METER = 1000;

interface DxfLayerDef {
	name: string;
	color: number;
	ltype: string;
}

const AIA_LAYERS: DxfLayerDef[] = [
	{ name: '0', color: 7, ltype: 'CONTINUOUS' },
	{ name: 'A-WALL', color: 7, ltype: 'CONTINUOUS' },
	{ name: 'A-WALL-INTR', color: 8, ltype: 'CONTINUOUS' },
	{ name: 'A-DOOR', color: 30, ltype: 'CONTINUOUS' },
	{ name: 'A-GLAZ', color: 5, ltype: 'CONTINUOUS' },
	{ name: 'A-FURN', color: 9, ltype: 'CONTINUOUS' },
	{ name: 'A-ELEC', color: 2, ltype: 'CONTINUOUS' },
	{ name: 'A-PLMB', color: 4, ltype: 'CONTINUOUS' },
	{ name: 'A-AREA', color: 3, ltype: 'CONTINUOUS' },
	{ name: 'A-ANNO-DIMS', color: 1, ltype: 'CONTINUOUS' },
	{ name: 'A-ANNO-TEXT', color: 7, ltype: 'CONTINUOUS' }
];

function safeNum(n: number): number {
	return Number.isFinite(n) ? n : 0;
}

function fmtNum(n: number): string {
	const v = safeNum(n);
	const rounded = Math.abs(v) < 1e-9 ? 0 : v;
	return Number(rounded.toFixed(6)).toString();
}

function sanitizeDxfText(text: string): string {
	return text.replace(/[\r\n]+/g, ' ').trim();
}

function normDeg(deg: number): number {
	const d = safeNum(deg) % 360;
	return d < 0 ? d + 360 : d;
}

interface WallSpan {
	s0: number;
	s1: number;
}

function computeWallSolidSpans(wall: Wall, openings: Opening[]): WallSpan[] {
	const len = wallLength(wall);
	if (len < 1e-4) return [];
	if (openings.length === 0) return [{ s0: 0, s1: len }];

	const cutouts: WallSpan[] = [];
	for (const op of openings) {
		const geom = openingWorldGeometry(wall, op);
		const halfW = Math.max(0, geom.clampedWidth / 2);
		const centerDist = Math.max(0, Math.min(len, op.t * len));
		const s0 = Math.max(0, centerDist - halfW);
		const s1 = Math.min(len, centerDist + halfW);
		if (s1 - s0 > 1e-4) {
			cutouts.push({ s0, s1 });
		}
	}

	if (cutouts.length === 0) return [{ s0: 0, s1: len }];
	cutouts.sort((a, b) => a.s0 - b.s0);

	// Merge overlapping cutouts
	const merged: WallSpan[] = [cutouts[0]];
	for (let i = 1; i < cutouts.length; i++) {
		const prev = merged[merged.length - 1];
		if (cutouts[i].s0 <= prev.s1 + 1e-4) {
			prev.s1 = Math.max(prev.s1, cutouts[i].s1);
		} else {
			merged.push({ ...cutouts[i] });
		}
	}

	const solids: WallSpan[] = [];
	let cursor = 0;
	for (const cut of merged) {
		if (cut.s0 > cursor + 1e-4) {
			solids.push({ s0: cursor, s1: cut.s0 });
		}
		cursor = Math.max(cursor, cut.s1);
	}
	if (len > cursor + 1e-4) {
		solids.push({ s0: cursor, s1: len });
	}
	return solids;
}

/**
 * Compile a TrueDraft FloorPlan and ComputedPlan into an AutoCAD DXF R12 (AC1009) ASCII string.
 * Coordinates are exported in true-to-scale inches (imperial) or millimeters (metric) with Y-up convention.
 */
export function compilePlanToDxf(plan: FloorPlan, computed: ComputedPlan): string {
	const isImperial = plan.units === 'imperial';
	const scale = isImperial ? INCHES_PER_METER : MM_PER_METER;
	const insunits = isImperial ? 1 : 4;
	const measurement = isImperial ? 0 : 1;

	const lines: string[] = [];
	const push = (code: number, value: string | number) => {
		lines.push(String(code));
		lines.push(typeof value === 'number' ? fmtNum(value) : value);
	};

	const tx = (x: number) => safeNum(x) * scale;
	const ty = (y: number) => -safeNum(y) * scale; // Y-up CAD convention

	const emitLine = (
		layer: string,
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		ltype?: string
	) => {
		push(0, 'LINE');
		push(8, layer);
		if (ltype) push(6, ltype);
		push(10, tx(x1));
		push(20, ty(y1));
		push(30, 0);
		push(11, tx(x2));
		push(21, ty(y2));
		push(31, 0);
	};

	const emitClosedPolyline = (layer: string, pts: Point2D[], ltype?: string) => {
		if (pts.length < 2) return;
		push(0, 'POLYLINE');
		push(8, layer);
		if (ltype) push(6, ltype);
		push(66, 1);
		push(10, 0);
		push(20, 0);
		push(30, 0);
		push(70, 1); // closed
		for (const p of pts) {
			push(0, 'VERTEX');
			push(8, layer);
			push(10, tx(p.x));
			push(20, ty(p.y));
			push(30, 0);
		}
		push(0, 'SEQEND');
		push(8, layer);
	};

	const emitArc = (
		layer: string,
		cx: number,
		cy: number,
		radiusM: number,
		startAngleDeg: number,
		endAngleDeg: number,
		ltype?: string
	) => {
		const r = Math.max(0.001, safeNum(radiusM)) * scale;
		push(0, 'ARC');
		push(8, layer);
		if (ltype) push(6, ltype);
		push(10, tx(cx));
		push(20, ty(cy));
		push(30, 0);
		push(40, r);
		push(50, normDeg(startAngleDeg));
		push(51, normDeg(endAngleDeg));
	};

	const emitText = (
		layer: string,
		x: number,
		y: number,
		heightM: number,
		text: string,
		rotationDegYUp = 0,
		centered = true
	) => {
		const clean = sanitizeDxfText(text);
		if (!clean) return;
		const px = tx(x);
		const py = ty(y);
		const h = Math.max(0.02, safeNum(heightM)) * scale;
		push(0, 'TEXT');
		push(8, layer);
		push(10, px);
		push(20, py);
		push(30, 0);
		push(40, h);
		push(1, clean);
		if (Math.abs(rotationDegYUp) > 1e-4) {
			push(50, normDeg(rotationDegYUp));
		}
		if (centered) {
			push(72, 1); // horizontal center
			push(11, px);
			push(21, py);
			push(31, 0);
			push(73, 2); // vertical middle
		}
	};

	const emitDimension = (
		p1: Point2D,
		p2: Point2D,
		offsetM: number,
		label: string
	) => {
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const len = Math.hypot(dx, dy);
		if (len < 1e-4) return;
		const ux = dx / len;
		const uy = dy / len;
		// Left normal in 2D plan
		const nx = -uy;
		const ny = ux;

		const extGap = 0.08 * Math.sign(offsetM || 1);
		const extOvershoot = 0.12 * Math.sign(offsetM || 1);

		const d1: Point2D = { x: p1.x + nx * offsetM, y: p1.y + ny * offsetM };
		const d2: Point2D = { x: p2.x + nx * offsetM, y: p2.y + ny * offsetM };

		// Extension lines
		emitLine(
			'A-ANNO-DIMS',
			p1.x + nx * extGap,
			p1.y + ny * extGap,
			d1.x + nx * extOvershoot,
			d1.y + ny * extOvershoot
		);
		emitLine(
			'A-ANNO-DIMS',
			p2.x + nx * extGap,
			p2.y + ny * extGap,
			d2.x + nx * extOvershoot,
			d2.y + ny * extOvershoot
		);

		// Dimension line
		emitLine('A-ANNO-DIMS', d1.x, d1.y, d2.x, d2.y);

		// 45-degree architectural ticks at both ends
		const tickHalf = 0.09;
		const txVec = (ux + nx) * Math.SQRT1_2 * tickHalf;
		const tyVec = (uy + ny) * Math.SQRT1_2 * tickHalf;
		emitLine('A-ANNO-DIMS', d1.x - txVec, d1.y - tyVec, d1.x + txVec, d1.y + tyVec);
		emitLine('A-ANNO-DIMS', d2.x - txVec, d2.y - tyVec, d2.x + txVec, d2.y + tyVec);

		// Dimension text (keep upright in Y-up space)
		let textAngleYUp = Math.atan2(-uy, ux) * (180 / Math.PI);
		if (textAngleYUp > 90) textAngleYUp -= 180;
		if (textAngleYUp < -90) textAngleYUp += 180;

		const textOffset = 0.14 * Math.sign(offsetM || 1);
		const midX = (d1.x + d2.x) / 2 + nx * textOffset;
		const midY = (d1.y + d2.y) / 2 + ny * textOffset;
		emitText('A-ANNO-DIMS', midX, midY, 0.14, label, textAngleYUp, true);
	};

	// ==================== HEADER SECTION ====================
	const padM = 1.5;
	const extMinX = tx(computed.bounds.minX - padM);
	const extMaxX = tx(computed.bounds.maxX + padM);
	const extMinY = ty(computed.bounds.maxY + padM); // flipped Y
	const extMaxY = ty(computed.bounds.minY - padM);

	push(0, 'SECTION');
	push(2, 'HEADER');
	push(9, '$ACADVER');
	push(1, 'AC1009');
	push(9, '$INSUNITS');
	push(70, insunits);
	push(9, '$MEASUREMENT');
	push(70, measurement);
	push(9, '$EXTMIN');
	push(10, extMinX);
	push(20, extMinY);
	push(30, 0);
	push(9, '$EXTMAX');
	push(10, extMaxX);
	push(20, extMaxY);
	push(30, 0);
	push(0, 'ENDSEC');

	// ==================== TABLES SECTION ====================
	push(0, 'SECTION');
	push(2, 'TABLES');

	// LTYPE table
	push(0, 'TABLE');
	push(2, 'LTYPE');
	push(70, 2);

	push(0, 'LTYPE');
	push(2, 'CONTINUOUS');
	push(70, 0);
	push(3, 'Solid line');
	push(72, 65);
	push(73, 0);
	push(40, 0);

	push(0, 'LTYPE');
	push(2, 'DASHED');
	push(70, 0);
	push(3, 'Dashed __ __ __');
	push(72, 65);
	push(73, 2);
	push(40, isImperial ? 6 : 150);
	push(49, isImperial ? 4 : 100);
	push(49, isImperial ? -2 : -50);

	push(0, 'ENDTAB');

	// LAYER table
	push(0, 'TABLE');
	push(2, 'LAYER');
	push(70, AIA_LAYERS.length);
	for (const layer of AIA_LAYERS) {
		push(0, 'LAYER');
		push(2, layer.name);
		push(70, 0);
		push(62, layer.color);
		push(6, layer.ltype);
	}
	push(0, 'ENDTAB');

	push(0, 'ENDSEC');

	// ==================== ENTITIES SECTION ====================
	push(0, 'SECTION');
	push(2, 'ENTITIES');

	const wallMap = new Map<string, Wall>();
	for (const w of plan.walls) wallMap.set(w.id, w);

	const wallPolyMap = new Map<string, WallPolygon>();
	for (const wp of computed.wallPolygons) wallPolyMap.set(wp.wallId, wp);

	const openingsByWall = new Map<string, Opening[]>();
	for (const op of plan.openings) {
		const list = openingsByWall.get(op.wallId) ?? [];
		list.push(op);
		openingsByWall.set(op.wallId, list);
	}

	const doorTagMap = new Map<string, string>();
	for (const item of computed.takeoff.doorSchedule) {
		doorTagMap.set(item.openingId, item.tag);
	}
	const windowTagMap = new Map<string, string>();
	for (const item of computed.takeoff.windowSchedule) {
		windowTagMap.set(item.openingId, item.tag);
	}

	// 1. Walls (A-WALL / A-WALL-INTR)
	for (const wall of plan.walls) {
		const layer = wall.exterior ? 'A-WALL' : 'A-WALL-INTR';
		const len = wallLength(wall);
		if (len < 1e-4) continue;

		const wallOpenings = openingsByWall.get(wall.id) ?? [];
		const poly = wallPolyMap.get(wall.id);

		if (wallOpenings.length === 0 && poly && poly.corners.length === 4) {
			emitClosedPolyline(layer, poly.corners);
		} else {
			const ux = (wall.x2 - wall.x1) / len;
			const uy = (wall.y2 - wall.y1) / len;
			const nx = -uy;
			const ny = ux;
			const halfT = wall.thickness / 2;
			const spans = computeWallSolidSpans(wall, wallOpenings);

			for (const span of spans) {
				const atStart = span.s0 < 1e-3 && poly !== undefined;
				const atEnd = Math.abs(span.s1 - len) < 1e-3 && poly !== undefined;

				const p0x = wall.x1 + ux * span.s0;
				const p0y = wall.y1 + uy * span.s0;
				const p1x = wall.x1 + ux * span.s1;
				const p1y = wall.y1 + uy * span.s1;

				const c0: Point2D = atStart
					? poly!.corners[0]
					: { x: p0x + nx * halfT, y: p0y + ny * halfT };
				const c1: Point2D = atEnd
					? poly!.corners[1]
					: { x: p1x + nx * halfT, y: p1y + ny * halfT };
				const c2: Point2D = atEnd
					? poly!.corners[2]
					: { x: p1x - nx * halfT, y: p1y - ny * halfT };
				const c3: Point2D = atStart
					? poly!.corners[3]
					: { x: p0x - nx * halfT, y: p0y - ny * halfT };

				emitClosedPolyline(layer, [c0, c1, c2, c3]);
			}

			// Emit crisp jamb lines at opening edges
			for (const op of wallOpenings) {
				const geom = openingWorldGeometry(wall, op);
				emitLine(
					layer,
					geom.start.x - geom.normal.x * halfT,
					geom.start.y - geom.normal.y * halfT,
					geom.start.x + geom.normal.x * halfT,
					geom.start.y + geom.normal.y * halfT
				);
				emitLine(
					layer,
					geom.end.x - geom.normal.x * halfT,
					geom.end.y - geom.normal.y * halfT,
					geom.end.x + geom.normal.x * halfT,
					geom.end.y + geom.normal.y * halfT
				);
			}
		}
	}

	// 2. Doors (A-DOOR) & Windows (A-GLAZ)
	let doorFallbackIdx = 1;
	let windowFallbackIdx = 1;

	for (const op of plan.openings) {
		const wall = wallMap.get(op.wallId);
		if (!wall) continue;
		const geom = openingWorldGeometry(wall, op);
		const halfT = wall.thickness / 2;

		if (isDoorKind(op.kind)) {
			const tag = op.tag || doorTagMap.get(op.id) || `D${doorFallbackIdx++}`;
			const sx = geom.normal.x * op.swingSide;
			const sy = geom.normal.y * op.swingSide;

			const emitSwingQuarterArc = (
				hinge: Point2D,
				latch: Point2D,
				radius: number
			) => {
				const openTip: Point2D = {
					x: hinge.x + sx * radius,
					y: hinge.y + sy * radius
				};
				emitLine('A-DOOR', hinge.x, hinge.y, openTip.x, openTip.y);

				// Angles in Y-up DXF coordinates
				const aClosed = normDeg(
					Math.atan2(-(latch.y - hinge.y), latch.x - hinge.x) * (180 / Math.PI)
				);
				const aOpen = normDeg(
					Math.atan2(-(openTip.y - hinge.y), openTip.x - hinge.x) * (180 / Math.PI)
				);
				const ccwDiff = (aOpen - aClosed + 360) % 360;
				const startA = ccwDiff <= 180 ? aClosed : aOpen;
				const endA = ccwDiff <= 180 ? aOpen : aClosed;
				emitArc('A-DOOR', hinge.x, hinge.y, radius, startA, endA, 'DASHED');
			};

			if (op.kind === 'door_double') {
				const halfW = geom.clampedWidth / 2;
				emitSwingQuarterArc(geom.start, geom.center, halfW);
				emitSwingQuarterArc(geom.end, geom.center, halfW);
			} else if (op.kind === 'door_sliding') {
				const off = halfT * 0.35;
				const mid: Point2D = geom.center;
				const ux = Math.cos(geom.angleRad);
				const uy = Math.sin(geom.angleRad);
				const overlap = geom.clampedWidth * 0.08;
				emitLine(
					'A-DOOR',
					geom.start.x + geom.normal.x * off,
					geom.start.y + geom.normal.y * off,
					mid.x + ux * overlap + geom.normal.x * off,
					mid.y + uy * overlap + geom.normal.y * off
				);
				emitLine(
					'A-DOOR',
					mid.x - ux * overlap - geom.normal.x * off,
					mid.y - uy * overlap - geom.normal.y * off,
					geom.end.x - geom.normal.x * off,
					geom.end.y - geom.normal.y * off
				);
			} else if (op.kind === 'door_pocket') {
				const ux = Math.cos(geom.angleRad);
				const uy = Math.sin(geom.angleRad);
				const dir = op.swingDir;
				const pocketStart = dir === 1 ? geom.start : geom.end;
				const pocketEnd: Point2D = {
					x: pocketStart.x - ux * dir * geom.clampedWidth * 0.85,
					y: pocketStart.y - uy * dir * geom.clampedWidth * 0.85
				};
				emitLine('A-DOOR', geom.start.x, geom.start.y, geom.end.x, geom.end.y);
				emitLine('A-DOOR', pocketStart.x, pocketStart.y, pocketEnd.x, pocketEnd.y, 'DASHED');
			} else if (op.kind === 'door_bifold') {
				const hinge = op.swingDir === 1 ? geom.start : geom.end;
				const latch = op.swingDir === 1 ? geom.end : geom.start;
				const foldPeak: Point2D = {
					x: (hinge.x + latch.x) / 2 + sx * geom.clampedWidth * 0.35,
					y: (hinge.y + latch.y) / 2 + sy * geom.clampedWidth * 0.35
				};
				emitLine('A-DOOR', hinge.x, hinge.y, foldPeak.x, foldPeak.y);
				emitLine('A-DOOR', foldPeak.x, foldPeak.y, latch.x, latch.y);
			} else if (op.kind === 'opening_arch') {
				emitLine(
					'A-DOOR',
					geom.start.x + geom.normal.x * halfT,
					geom.start.y + geom.normal.y * halfT,
					geom.end.x + geom.normal.x * halfT,
					geom.end.y + geom.normal.y * halfT,
					'DASHED'
				);
				emitLine(
					'A-DOOR',
					geom.start.x - geom.normal.x * halfT,
					geom.start.y - geom.normal.y * halfT,
					geom.end.x - geom.normal.x * halfT,
					geom.end.y - geom.normal.y * halfT,
					'DASHED'
				);
			} else {
				// door_single
				const hinge = op.swingDir === 1 ? geom.start : geom.end;
				const latch = op.swingDir === 1 ? geom.end : geom.start;
				emitSwingQuarterArc(hinge, latch, geom.clampedWidth);
			}

			// Door tag text
			const tagDist = halfT + 0.22;
			emitText(
				'A-DOOR',
				geom.center.x + sx * tagDist,
				geom.center.y + sy * tagDist,
				0.13,
				tag,
				0,
				true
			);
		} else if (isWindowKind(op.kind)) {
			const tag = op.tag || windowTagMap.get(op.id) || `W${windowFallbackIdx++}`;
			// Outer sill / header lines
			emitLine(
				'A-GLAZ',
				geom.start.x + geom.normal.x * halfT,
				geom.start.y + geom.normal.y * halfT,
				geom.end.x + geom.normal.x * halfT,
				geom.end.y + geom.normal.y * halfT
			);
			emitLine(
				'A-GLAZ',
				geom.start.x - geom.normal.x * halfT,
				geom.start.y - geom.normal.y * halfT,
				geom.end.x - geom.normal.x * halfT,
				geom.end.y - geom.normal.y * halfT
			);
			// Double glazing center lines
			const gOff = halfT * 0.28;
			emitLine(
				'A-GLAZ',
				geom.start.x + geom.normal.x * gOff,
				geom.start.y + geom.normal.y * gOff,
				geom.end.x + geom.normal.x * gOff,
				geom.end.y + geom.normal.y * gOff
			);
			emitLine(
				'A-GLAZ',
				geom.start.x - geom.normal.x * gOff,
				geom.start.y - geom.normal.y * gOff,
				geom.end.x - geom.normal.x * gOff,
				geom.end.y - geom.normal.y * gOff
			);
			// Mullion tick for double/casement/bay windows
			if (
				op.kind === 'window_double' ||
				op.kind === 'window_casement' ||
				op.kind === 'window_bay'
			) {
				emitLine(
					'A-GLAZ',
					geom.center.x - geom.normal.x * halfT,
					geom.center.y - geom.normal.y * halfT,
					geom.center.x + geom.normal.x * halfT,
					geom.center.y + geom.normal.y * halfT
				);
			}

			// Window tag text (offset toward exterior/normal)
			const tagDist = halfT + 0.22;
			emitText(
				'A-GLAZ',
				geom.center.x + geom.normal.x * tagDist,
				geom.center.y + geom.normal.y * tagDist,
				0.13,
				tag,
				0,
				true
			);
		}
	}

	// 3. Fixtures (A-FURN / A-ELEC / A-PLMB)
	for (const fix of plan.fixtures) {
		const layer = fix.symbolId.startsWith('elec_')
			? 'A-ELEC'
			: fix.symbolId.startsWith('mep_') || fix.symbolId === 'water_heater'
				? 'A-PLMB'
				: 'A-FURN';
		const rad = (safeNum(fix.rotationDeg) * Math.PI) / 180;
		const cos = Math.cos(rad);
		const sin = Math.sin(rad);
		const hw = safeNum(fix.width) / 2;
		const hd = safeNum(fix.depth) / 2;

		const rot = (lx: number, ly: number): Point2D => ({
			x: fix.x + lx * cos - ly * sin,
			y: fix.y + lx * sin + ly * cos
		});

		const corners = [rot(-hw, -hd), rot(hw, -hd), rot(hw, hd), rot(-hw, hd)];
		emitClosedPolyline(layer, corners);

		const sym = getSymbolById(fix.symbolId);
		const label = fix.label || sym?.name || fix.symbolId;
		emitText(layer, fix.x, fix.y, Math.min(0.12, Math.max(0.06, Math.min(hw, hd) * 0.45)), label, -fix.rotationDeg, true);
	}

	// 4. Detected rooms (A-AREA)
	for (const room of computed.rooms) {
		if (room.polygon.length >= 3) {
			emitClosedPolyline('A-AREA', room.polygon);
		}
		emitText('A-AREA', room.centroid.x, room.centroid.y - 0.14, 0.18, room.name.toUpperCase(), 0, true);
		emitText(
			'A-AREA',
			room.centroid.x,
			room.centroid.y + 0.16,
			0.14,
			formatArea(room.areaSqM, plan.units),
			0,
			true
		);
	}

	// 5. Exterior wall dimensions & custom dimensions (A-ANNO-DIMS)
	const planCx = computed.bounds.centerX;
	const planCy = computed.bounds.centerY;

	for (const wall of plan.walls) {
		if (!wall.exterior) continue;
		const len = wallLength(wall);
		if (len < 0.3) continue;

		const midX = (wall.x1 + wall.x2) / 2;
		const midY = (wall.y1 + wall.y2) / 2;
		const ux = (wall.x2 - wall.x1) / len;
		const uy = (wall.y2 - wall.y1) / len;
		const nx = -uy;
		const ny = ux;
		// Choose outward normal (pointing away from plan center)
		const dot = (midX - planCx) * nx + (midY - planCy) * ny;
		const side = dot >= 0 ? 1 : -1;
		const offset = side * (wall.thickness / 2 + 0.55);

		emitDimension(
			{ x: wall.x1, y: wall.y1 },
			{ x: wall.x2, y: wall.y2 },
			offset,
			formatLength(len, plan.units)
		);
	}

	for (const dim of plan.dimensions) {
		const len = Math.hypot(dim.x2 - dim.x1, dim.y2 - dim.y1);
		if (len < 1e-4) continue;
		emitDimension(
			{ x: dim.x1, y: dim.y1 },
			{ x: dim.x2, y: dim.y2 },
			dim.offset || 0.4,
			dim.label || formatLength(len, plan.units)
		);
	}

	// 6. Text annotations (A-ANNO-TEXT)
	for (const ann of plan.annotations) {
		emitText(
			'A-ANNO-TEXT',
			ann.x,
			ann.y,
			0.16 * Math.max(0.3, safeNum(ann.fontSize || 1)),
			ann.text,
			-safeNum(ann.rotationDeg),
			true
		);
	}

	push(0, 'ENDSEC');
	push(0, 'EOF');

	return lines.join('\n') + '\n';
}
