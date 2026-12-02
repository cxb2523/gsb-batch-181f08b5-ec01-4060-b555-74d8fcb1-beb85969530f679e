import type {
	ComputedPlan,
	FloorPlan,
	Opening,
	Point2D,
	Wall
} from '#lib/cad/types.js';
import {
	isDoorKind,
	isWindowKind,
	openingWorldGeometry,
	wallLength
} from '#lib/cad/geometry.js';
import { computeAllLevels, getPlanLevels } from '#lib/cad/levels.js';

export interface ObjExportOptions {
	allLevels?: boolean;
}

function safeNum(n: number): number {
	return Number.isFinite(n) ? n : 0;
}

function fmt(n: number): string {
	const v = safeNum(n);
	const rounded = Math.abs(v) < 1e-9 ? 0 : v;
	return Number(rounded.toFixed(5)).toString();
}

/**
 * Signed 2D area in (x, z) plane.
 * In right-handed Y-up 3D where z = y_plan:
 * negative signed area means counter-clockwise when viewed from +Y (upward +Y normal).
 */
function signedArea2D(pts: Point2D[]): number {
	let area = 0;
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i];
		const b = pts[(i + 1) % pts.length];
		area += a.x * b.y - b.x * a.y;
	}
	return area * 0.5;
}

function cross2D(a: Point2D, b: Point2D, c: Point2D): number {
	return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInTriangle2D(p: Point2D, a: Point2D, b: Point2D, c: Point2D): boolean {
	// Assumes (a, b, c) is CCW when viewed from +Y (cross2D < 0)
	const c1 = cross2D(a, b, p);
	const c2 = cross2D(b, c, p);
	const c3 = cross2D(c, a, p);
	return c1 <= 1e-9 && c2 <= 1e-9 && c3 <= 1e-9;
}

/**
 * Ear-clipping triangulation of a simple 2D polygon (supports concave / L-shaped rooms).
 * Returns index triples into the returned cleaned CCW-from-+Y point array.
 */
function triangulatePolygon(rawPts: Point2D[]): { pts: Point2D[]; tris: [number, number, number][] } {
	// Remove near-duplicate consecutive vertices
	const pts: Point2D[] = [];
	for (const p of rawPts) {
		const prev = pts[pts.length - 1];
		if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-5) {
			pts.push({ x: safeNum(p.x), y: safeNum(p.y) });
		}
	}
	if (pts.length > 2) {
		const first = pts[0];
		const last = pts[pts.length - 1];
		if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-5) {
			pts.pop();
		}
	}
	if (pts.length < 3) return { pts, tris: [] };

	// Ensure CCW when viewed from +Y (negative 2D signed area)
	if (signedArea2D(pts) > 0) {
		pts.reverse();
	}

	const indices = pts.map((_, i) => i);
	const tris: [number, number, number][] = [];
	let guard = indices.length * indices.length + 10;

	while (indices.length > 3 && guard-- > 0) {
		let earFound = false;
		const n = indices.length;

		for (let i = 0; i < n; i++) {
			const iPrev = indices[(i + n - 1) % n];
			const iCurr = indices[i];
			const iNext = indices[(i + 1) % n];
			const a = pts[iPrev];
			const b = pts[iCurr];
			const c = pts[iNext];

			// Convex vertex in CCW-from-+Y order has cross2D < 0
			if (cross2D(a, b, c) >= -1e-9) continue;

			let hasInteriorPoint = false;
			for (let j = 0; j < n; j++) {
				const idx = indices[j];
				if (idx === iPrev || idx === iCurr || idx === iNext) continue;
				if (pointInTriangle2D(pts[idx], a, b, c)) {
					hasInteriorPoint = true;
					break;
				}
			}

			if (!hasInteriorPoint) {
				tris.push([iPrev, iCurr, iNext]);
				indices.splice(i, 1);
				earFound = true;
				break;
			}
		}

		if (!earFound) {
			// Degenerate/collinear fallback: clip the first remaining triangle
			tris.push([indices[0], indices[1], indices[2]]);
			indices.splice(1, 1);
		}
	}

	if (indices.length === 3) {
		tris.push([indices[0], indices[1], indices[2]]);
	}

	return { pts, tris };
}

class ObjBuilder {
	private lines: string[] = [];
	private vertexCount = 0;

	comment(text: string): void {
		this.lines.push(`# ${text}`);
	}

	object(name: string): void {
		this.lines.push(`o ${name}`);
	}

	group(name: string): void {
		this.lines.push(`g ${name}`);
	}

	addVertex(x: number, y: number, z: number): number {
		this.vertexCount += 1;
		this.lines.push(`v ${fmt(x)} ${fmt(y)} ${fmt(z)}`);
		return this.vertexCount;
	}

	addFace(a: number, b: number, c: number): void {
		this.lines.push(`f ${a} ${b} ${c}`);
	}

	/**
	 * Add a watertight 6-face (12-triangle) vertical prism from an arbitrary 4-corner 2D quad.
	 */
	addQuadPrism(rawCorners: [Point2D, Point2D, Point2D, Point2D], yBottom: number, yTop: number): void {
		const y0 = safeNum(yBottom);
		const y1 = safeNum(yTop);
		if (y1 - y0 <= 1e-5) return;

		const corners: Point2D[] = rawCorners.map((p) => ({ x: safeNum(p.x), y: safeNum(p.y) }));
		// Orient CCW when viewed from +Y (negative signed area)
		if (signedArea2D(corners) > 0) {
			corners.reverse();
		}

		const b: number[] = [];
		const t: number[] = [];
		for (const p of corners) {
			b.push(this.addVertex(p.x, y0, p.y));
		}
		for (const p of corners) {
			t.push(this.addVertex(p.x, y1, p.y));
		}

		// Top face (+Y)
		this.addFace(t[0], t[1], t[2]);
		this.addFace(t[0], t[2], t[3]);

		// Bottom face (-Y)
		this.addFace(b[0], b[2], b[1]);
		this.addFace(b[0], b[3], b[2]);

		// 4 Side faces (outward normals)
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4;
			this.addFace(b[i], b[j], t[j]);
			this.addFace(b[i], t[j], t[i]);
		}
	}

	/**
	 * Add a watertight oriented box along 2D segment p1 -> p2 with half-thickness halfT.
	 */
	addSegmentPrism(
		p1: Point2D,
		p2: Point2D,
		halfT: number,
		yBottom: number,
		yTop: number
	): void {
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const len = Math.hypot(dx, dy);
		if (len <= 1e-5 || halfT <= 1e-5) return;
		const nx = -dy / len;
		const ny = dx / len;
		const c0: Point2D = { x: p1.x + nx * halfT, y: p1.y + ny * halfT };
		const c1: Point2D = { x: p2.x + nx * halfT, y: p2.y + ny * halfT };
		const c2: Point2D = { x: p2.x - nx * halfT, y: p2.y - ny * halfT };
		const c3: Point2D = { x: p1.x - nx * halfT, y: p1.y - ny * halfT };
		this.addQuadPrism([c0, c1, c2, c3], yBottom, yTop);
	}

	/**
	 * Add a rotated 3D box centered at (cx, cz) in plan with vertical range [yBottom, yBottom + height].
	 */
	addBox(
		cx: number,
		yBottom: number,
		cz: number,
		width: number,
		height: number,
		depth: number,
		rotationRadCW: number
	): void {
		const w = Math.max(0.005, safeNum(width));
		const h = Math.max(0.005, safeNum(height));
		const d = Math.max(0.005, safeNum(depth));
		const hw = w / 2;
		const hd = d / 2;
		const cos = Math.cos(safeNum(rotationRadCW));
		const sin = Math.sin(safeNum(rotationRadCW));

		const rot = (lx: number, ly: number): Point2D => ({
			x: safeNum(cx) + lx * cos - ly * sin,
			y: safeNum(cz) + lx * sin + ly * cos
		});

		const corners: [Point2D, Point2D, Point2D, Point2D] = [
			rot(-hw, -hd),
			rot(hw, -hd),
			rot(hw, hd),
			rot(-hw, hd)
		];
		this.addQuadPrism(corners, yBottom, yBottom + h);
	}

	toString(): string {
		return this.lines.join('\n') + '\n';
	}
}

interface WallOpeningSlice {
	s0: number;
	s1: number;
	opening: Opening;
}

function emitWallWithCutouts(
	builder: ObjBuilder,
	wall: Wall,
	wallOpenings: Opening[],
	yOffset = 0
): void {
	const len = wallLength(wall);
	if (len <= 1e-4) return;
	const ux = (wall.x2 - wall.x1) / len;
	const uy = (wall.y2 - wall.y1) / len;
	const halfT = Math.max(0.01, safeNum(wall.thickness) / 2);
	const wallH = Math.max(0.1, safeNum(wall.height));
	const y0 = safeNum(yOffset);

	const ptAt = (s: number): Point2D => ({
		x: wall.x1 + ux * s,
		y: wall.y1 + uy * s
	});

	if (wallOpenings.length === 0) {
		builder.addSegmentPrism(ptAt(0), ptAt(len), halfT, y0, y0 + wallH);
		return;
	}

	const slices: WallOpeningSlice[] = [];
	for (const op of wallOpenings) {
		const geom = openingWorldGeometry(wall, op);
		const halfW = Math.max(0, geom.clampedWidth / 2);
		const centerS = Math.max(0, Math.min(len, op.t * len));
		const s0 = Math.max(0, centerS - halfW);
		const s1 = Math.min(len, centerS + halfW);
		if (s1 - s0 > 1e-4) {
			slices.push({ s0, s1, opening: op });
		}
	}

	slices.sort((a, b) => a.s0 - b.s0);

	let cursor = 0;
	for (const slice of slices) {
		const segStart = Math.max(cursor, slice.s0);
		if (segStart > cursor + 1e-4) {
			// Full-height solid wall segment before opening
			builder.addSegmentPrism(ptAt(cursor), ptAt(segStart), halfT, y0, y0 + wallH);
		}

		const segEnd = Math.max(segStart, slice.s1);
		if (segEnd > segStart + 1e-4) {
			const sillH = Math.max(0, Math.min(wallH, safeNum(slice.opening.sillHeight)));
			const headH = Math.max(sillH, Math.min(wallH, sillH + safeNum(slice.opening.height)));

			// Sill segment below windows
			if (sillH > 1e-3) {
				builder.addSegmentPrism(ptAt(segStart), ptAt(segEnd), halfT, y0, y0 + sillH);
			}
			// Header/lintel segment above doors & windows
			if (wallH - headH > 1e-3) {
				builder.addSegmentPrism(ptAt(segStart), ptAt(segEnd), halfT, y0 + headH, y0 + wallH);
			}
		}

		cursor = Math.max(cursor, segEnd);
	}

	// Trailing solid wall segment
	if (len > cursor + 1e-4) {
		builder.addSegmentPrism(ptAt(cursor), ptAt(len), halfT, y0, y0 + wallH);
	}
}

function emitPolygonSlabPlate(
	builder: ObjBuilder,
	rawPts: Point2D[],
	yBottom: number,
	yTop: number
): void {
	const { pts, tris } = triangulatePolygon(rawPts);
	if (tris.length === 0) return;
	const y0 = safeNum(yBottom);
	const y1 = safeNum(yTop);
	if (y1 - y0 <= 1e-5) {
		const vertIds = pts.map((p) => builder.addVertex(p.x, y1, p.y));
		for (const [a, b, c] of tris) {
			builder.addFace(vertIds[a], vertIds[b], vertIds[c]);
		}
		return;
	}

	const botIds = pts.map((p) => builder.addVertex(p.x, y0, p.y));
	const topIds = pts.map((p) => builder.addVertex(p.x, y1, p.y));

	// Top (+Y)
	for (const [a, b, c] of tris) {
		builder.addFace(topIds[a], topIds[b], topIds[c]);
	}
	// Bottom (-Y)
	for (const [a, b, c] of tris) {
		builder.addFace(botIds[a], botIds[c], botIds[b]);
	}
	// Perimeter rim
	const n = pts.length;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		builder.addFace(botIds[i], botIds[j], topIds[j]);
		builder.addFace(botIds[i], topIds[j], topIds[i]);
	}
}

function emitLevelGeometry(
	builder: ObjBuilder,
	plan: FloorPlan,
	computed: ComputedPlan,
	yOffset: number,
	slabThicknessM: number,
	groupPrefix: string | null,
	addUnderSlab = false
): void {
	const y0 = safeNum(yOffset);
	const wallMap = new Map<string, Wall>();
	for (const w of plan.walls) wallMap.set(w.id, w);

	const openingsByWall = new Map<string, Opening[]>();
	for (const op of plan.openings) {
		const list = openingsByWall.get(op.wallId) ?? [];
		list.push(op);
		openingsByWall.set(op.wallId, list);
	}

	// 1. Exterior Walls & 2. Interior Walls
	if (groupPrefix) {
		builder.group(`${groupPrefix}_Walls`);
	}
	builder.object(groupPrefix ? `${groupPrefix}_Exterior_Walls` : 'Exterior_Walls');
	for (const wall of plan.walls) {
		if (!wall.exterior) continue;
		emitWallWithCutouts(builder, wall, openingsByWall.get(wall.id) ?? [], y0);
	}

	builder.object(groupPrefix ? `${groupPrefix}_Interior_Walls` : 'Interior_Walls');
	for (const wall of plan.walls) {
		if (wall.exterior) continue;
		emitWallWithCutouts(builder, wall, openingsByWall.get(wall.id) ?? [], y0);
	}

	// 3. Floor Slabs (inter-story slab plate when yOffset > 0 in multi-level mode)
	if (groupPrefix) {
		builder.group(`${groupPrefix}_Floor_Slabs`);
	}
	builder.object(groupPrefix ? `${groupPrefix}_Floor_Slabs` : 'Floor_Slabs');
	const useThickSlab = groupPrefix !== null && addUnderSlab && slabThicknessM > 1e-4;
	for (const room of computed.rooms) {
		if (room.polygon.length < 3) continue;
		if (useThickSlab) {
			emitPolygonSlabPlate(builder, room.polygon, y0 - slabThicknessM, y0);
		} else {
			const { pts, tris } = triangulatePolygon(room.polygon);
			if (tris.length === 0) continue;
			const vertIds = pts.map((p) => builder.addVertex(p.x, y0, p.y));
			for (const [a, b, c] of tris) {
				builder.addFace(vertIds[a], vertIds[b], vertIds[c]);
			}
		}
	}

	// 4. Doors (door leaf slab rotated 35 deg open inside each door opening)
	if (groupPrefix) {
		builder.group(`${groupPrefix}_Doors`);
	}
	builder.object(groupPrefix ? `${groupPrefix}_Doors` : 'Doors');
	const DOOR_OPEN_ANGLE_RAD = (35 * Math.PI) / 180;
	const DOOR_LEAF_HALF_T = 0.022; // 44mm door slab

	for (const op of plan.openings) {
		if (!isDoorKind(op.kind) || op.kind === 'opening_arch') continue;
		const wall = wallMap.get(op.wallId);
		if (!wall) continue;
		const geom = openingWorldGeometry(wall, op);
		const doorH = Math.max(0.1, Math.min(wall.height, safeNum(op.height)));
		const sillH = Math.max(0, safeNum(op.sillHeight));

		const emitDoorLeaf = (hinge: Point2D, latch: Point2D, leafLen: number) => {
			const dx = latch.x - hinge.x;
			const dy = latch.y - hinge.y;
			const baseLen = Math.hypot(dx, dy);
			if (baseLen < 1e-4) return;
			const ux = dx / baseLen;
			const uy = dy / baseLen;
			const sx = geom.normal.x * op.swingSide;
			const sy = geom.normal.y * op.swingSide;

			// Rotate leaf 35 degrees from closed direction (u) toward swing normal (s)
			const cosA = Math.cos(DOOR_OPEN_ANGLE_RAD);
			const sinA = Math.sin(DOOR_OPEN_ANGLE_RAD);
			const tip: Point2D = {
				x: hinge.x + (ux * cosA + sx * sinA) * leafLen,
				y: hinge.y + (uy * cosA + sy * sinA) * leafLen
			};
			builder.addSegmentPrism(hinge, tip, DOOR_LEAF_HALF_T, y0 + sillH, y0 + sillH + doorH);
		};

		if (op.kind === 'door_double') {
			const halfW = geom.clampedWidth / 2;
			emitDoorLeaf(geom.start, geom.center, halfW);
			emitDoorLeaf(geom.end, geom.center, halfW);
		} else if (op.kind === 'door_sliding' || op.kind === 'door_pocket') {
			const ux = Math.cos(geom.angleRad);
			const uy = Math.sin(geom.angleRad);
			const off = wall.thickness * 0.18;
			const mid = geom.center;
			const p1: Point2D = {
				x: geom.start.x + geom.normal.x * off,
				y: geom.start.y + geom.normal.y * off
			};
			const p2: Point2D = {
				x: mid.x + ux * 0.04 + geom.normal.x * off,
				y: mid.y + uy * 0.04 + geom.normal.y * off
			};
			builder.addSegmentPrism(p1, p2, DOOR_LEAF_HALF_T * 0.8, y0 + sillH, y0 + sillH + doorH);
		} else {
			const hinge = op.swingDir === 1 ? geom.start : geom.end;
			const latch = op.swingDir === 1 ? geom.end : geom.start;
			emitDoorLeaf(hinge, latch, geom.clampedWidth);
		}
	}

	// 5. Windows (thin glass pane centered inside each window opening)
	if (groupPrefix) {
		builder.group(`${groupPrefix}_Windows`);
	}
	builder.object(groupPrefix ? `${groupPrefix}_Windows` : 'Windows');
	const GLASS_HALF_T = 0.01; // 20mm insulated glazing unit

	for (const op of plan.openings) {
		if (!isWindowKind(op.kind)) continue;
		const wall = wallMap.get(op.wallId);
		if (!wall) continue;
		const geom = openingWorldGeometry(wall, op);
		const sillH = Math.max(0, safeNum(op.sillHeight));
		const topH = Math.min(wall.height, sillH + Math.max(0.1, safeNum(op.height)));
		builder.addSegmentPrism(geom.start, geom.end, GLASS_HALF_T, y0 + sillH, y0 + topH);
	}

	// 6. Fixtures (3D oriented boxes matching width, depth, height, elevation)
	if (groupPrefix) {
		builder.group(`${groupPrefix}_Fixtures`);
	}
	builder.object(groupPrefix ? `${groupPrefix}_Fixtures` : 'Fixtures');
	for (const fix of plan.fixtures) {
		const elev = Math.max(0, safeNum(fix.elevation ?? 0));
		const rotRad = (safeNum(fix.rotationDeg) * Math.PI) / 180;
		builder.addBox(fix.x, y0 + elev, fix.y, fix.width, fix.height, fix.depth, rotRad);
	}
}

/**
 * Compile a TrueDraft FloorPlan and ComputedPlan into a watertight triangulated Wavefront 3D .OBJ mesh.
 * Coordinates are in meters, Y-up right-handed: (x, y_up, z_plan).
 */
export function compilePlanToObj(
	plan: FloorPlan,
	computed: ComputedPlan,
	opts?: ObjExportOptions
): string {
	const builder = new ObjBuilder();
	const planLevels = getPlanLevels(plan);
	const isMultiLevel = opts?.allLevels === true && planLevels.length > 1;

	builder.comment('Exported by TrueDraft CAD — www.truedraftcad.com');
	builder.comment(`Project: ${plan.name || 'Untitled Floor Plan'}`);
	builder.comment('Scale: 1.0 unit = 1.0 meter (Y-up right-handed)');

	if (isMultiLevel) {
		const entries = computeAllLevels(plan);
		builder.comment(`Multi-story stacked building: ${entries.length} levels`);
		entries.forEach((entry, idx) => {
			const prefix = `Level_${idx + 1}`;
			builder.comment(
				`${prefix}: ${entry.level.name} (elevation ${fmt(entry.level.elevationM)}m, slab ${fmt(entry.level.slabThicknessM)}m)`
			);
			emitLevelGeometry(
				builder,
				entry.floorPlan,
				entry.computed,
				entry.level.elevationM,
				entry.level.slabThicknessM,
				prefix,
				idx > 0
			);
		});
		return builder.toString();
	}

	builder.comment(
		`Counts: ${plan.walls.length} walls, ${computed.rooms.length} rooms, ${plan.openings.length} openings, ${plan.fixtures.length} fixtures`
	);
	emitLevelGeometry(builder, plan, computed, 0, 0, null);
	return builder.toString();
}
