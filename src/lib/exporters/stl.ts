import type {
	ComputedPlan,
	FloorPlan,
	Opening,
	Point2D,
	Wall
} from '#lib/cad/types.js';
import {
	openingWorldGeometry,
	wallLength
} from '#lib/cad/geometry.js';
import { computeAllLevels, getPlanLevels } from '#lib/cad/levels.js';

export type StlScaleDenominator = 50 | 100 | 150 | 200;

export interface StlScaleOption {
	scale: StlScaleDenominator;
	label: string;
	mmPerMeter: number;
}

export const STL_SCALE_OPTIONS: StlScaleOption[] = [
	{ scale: 50, label: '1:50', mmPerMeter: 20 },
	{ scale: 100, label: '1:100', mmPerMeter: 10 },
	{ scale: 150, label: '1:150', mmPerMeter: 1000 / 150 },
	{ scale: 200, label: '1:200', mmPerMeter: 5 }
];

export interface StlExportOptions {
	scaleDenominator?: StlScaleDenominator;
	minWallThicknessMm?: number;
	baseplateMm?: number;
	allLevels?: boolean;
	includeFixtures?: boolean;
}

export interface StlFootprintMm {
	widthMm: number;
	depthMm: number;
	heightMm: number;
	scaleDenominator: StlScaleDenominator;
	mmPerMeter: number;
	effectiveMinWallMm: number;
	baseplateMm: number;
	levelCount: number;
}

export interface StlLevelExport {
	levelId: string;
	levelName: string;
	slug: string;
	floorIndex: number;
	stl: Uint8Array;
	triangleCount: number;
	footprintMm: StlFootprintMm;
}

interface Vec3 {
	x: number;
	y: number;
	z: number;
}

interface Bounds2D {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

interface ResolvedStlConfig {
	scaleDenominator: StlScaleDenominator;
	mmPerMeter: number;
	minWallThicknessMm: number;
	baseplateMm: number;
	allLevels: boolean;
	includeFixtures: boolean;
}

function safeNum(n: number): number {
	return Number.isFinite(n) ? n : 0;
}

function resolveConfig(opts?: StlExportOptions): ResolvedStlConfig {
	const rawScale = opts?.scaleDenominator ?? 100;
	const scaleDenominator: StlScaleDenominator =
		rawScale === 50 || rawScale === 100 || rawScale === 150 || rawScale === 200
			? rawScale
			: 100;
	const mmPerMeter = 1000 / scaleDenominator;
	const minWallThicknessMm = Math.max(0.4, safeNum(opts?.minWallThicknessMm ?? 1.2));
	const baseplateMm = Math.max(0.4, safeNum(opts?.baseplateMm ?? 1.6));
	return {
		scaleDenominator,
		mmPerMeter,
		minWallThicknessMm,
		baseplateMm,
		allLevels: opts?.allLevels === true,
		includeFixtures: opts?.includeFixtures !== false
	};
}

function effectiveWallHalfThicknessM(wall: Wall, cfg: ResolvedStlConfig): number {
	const minHalfM = (cfg.minWallThicknessMm * 0.5) / cfg.mmPerMeter;
	return Math.max(0.01, safeNum(wall.thickness) * 0.5, minHalfM);
}

/**
 * Signed 2D area in plan coordinates (x right, y down).
 * Because y_mm = (maxY - y_plan) * mmPerMeter flips Y,
 * negative signed area in plan coordinates corresponds to
 * counter-clockwise orientation when viewed from +Z in build-plate coordinates.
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
	const c1 = cross2D(a, b, p);
	const c2 = cross2D(b, c, p);
	const c3 = cross2D(c, a, p);
	return c1 <= 1e-9 && c2 <= 1e-9 && c3 <= 1e-9;
}

function triangulatePolygon(rawPts: Point2D[]): { pts: Point2D[]; tris: [number, number, number][] } {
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

	// Ensure CCW when viewed from +Z in build-plate mm (negative 2D signed area in plan coords)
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
			tris.push([indices[0], indices[1], indices[2]]);
			indices.splice(1, 1);
		}
	}

	if (indices.length === 3) {
		tris.push([indices[0], indices[1], indices[2]]);
	}

	return { pts, tris };
}

class BinaryStlBuilder {
	private coords: number[] = [];
	private triCount = 0;

	constructor(
		private readonly minX: number,
		private readonly maxY: number,
		private readonly mmPerMeter: number
	) {}

	private toMm(p: Point2D, zMm: number): Vec3 {
		return {
			x: (safeNum(p.x) - this.minX) * this.mmPerMeter,
			y: (this.maxY - safeNum(p.y)) * this.mmPerMeter,
			z: safeNum(zMm)
		};
	}

	addTriangleMm(v1: Vec3, v2: Vec3, v3: Vec3): void {
		const e1x = v2.x - v1.x;
		const e1y = v2.y - v1.y;
		const e1z = v2.z - v1.z;
		const e2x = v3.x - v1.x;
		const e2y = v3.y - v1.y;
		const e2z = v3.z - v1.z;

		const nx = e1y * e2z - e1z * e2y;
		const ny = e1z * e2x - e1x * e2z;
		const nz = e1x * e2y - e1y * e2x;
		const len = Math.hypot(nx, ny, nz);
		if (!Number.isFinite(len) || len <= 1e-10) return;

		const inv = 1 / len;
		const unx = nx * inv;
		const uny = ny * inv;
		const unz = nz * inv;

		if (
			!Number.isFinite(unx) ||
			!Number.isFinite(uny) ||
			!Number.isFinite(unz) ||
			!Number.isFinite(v1.x) ||
			!Number.isFinite(v1.y) ||
			!Number.isFinite(v1.z) ||
			!Number.isFinite(v2.x) ||
			!Number.isFinite(v2.y) ||
			!Number.isFinite(v2.z) ||
			!Number.isFinite(v3.x) ||
			!Number.isFinite(v3.y) ||
			!Number.isFinite(v3.z)
		) {
			return;
		}

		this.coords.push(
			unx,
			uny,
			unz,
			v1.x,
			v1.y,
			v1.z,
			v2.x,
			v2.y,
			v2.z,
			v3.x,
			v3.y,
			v3.z
		);
		this.triCount += 1;
	}

	addQuadPrism(rawCorners: [Point2D, Point2D, Point2D, Point2D], zBottomMm: number, zTopMm: number): void {
		const z0 = safeNum(zBottomMm);
		const z1 = safeNum(zTopMm);
		if (z1 - z0 <= 1e-4) return;

		const corners: Point2D[] = rawCorners.map((p) => ({ x: safeNum(p.x), y: safeNum(p.y) }));
		// Orient CCW from +Z in build-plate coordinates (negative signed area in plan coords)
		if (signedArea2D(corners) > 0) {
			corners.reverse();
		}

		const b = corners.map((p) => this.toMm(p, z0));
		const t = corners.map((p) => this.toMm(p, z1));

		// Top face (+Z)
		this.addTriangleMm(t[0], t[1], t[2]);
		this.addTriangleMm(t[0], t[2], t[3]);

		// Bottom face (-Z)
		this.addTriangleMm(b[0], b[2], b[1]);
		this.addTriangleMm(b[0], b[3], b[2]);

		// 4 Side faces (outward normals)
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4;
			this.addTriangleMm(b[i], b[j], t[j]);
			this.addTriangleMm(b[i], t[j], t[i]);
		}
	}

	addSegmentPrism(
		p1: Point2D,
		p2: Point2D,
		halfTM: number,
		zBottomMm: number,
		zTopMm: number
	): void {
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const len = Math.hypot(dx, dy);
		if (len <= 1e-5 || halfTM <= 1e-5) return;
		const nx = -dy / len;
		const ny = dx / len;
		const c0: Point2D = { x: p1.x + nx * halfTM, y: p1.y + ny * halfTM };
		const c1: Point2D = { x: p2.x + nx * halfTM, y: p2.y + ny * halfTM };
		const c2: Point2D = { x: p2.x - nx * halfTM, y: p2.y - ny * halfTM };
		const c3: Point2D = { x: p1.x - nx * halfTM, y: p1.y - ny * halfTM };
		this.addQuadPrism([c0, c1, c2, c3], zBottomMm, zTopMm);
	}

	addPolygonPrism(rawPts: Point2D[], zBottomMm: number, zTopMm: number): void {
		const z0 = safeNum(zBottomMm);
		const z1 = safeNum(zTopMm);
		if (z1 - z0 <= 1e-4) return;
		const { pts, tris } = triangulatePolygon(rawPts);
		if (tris.length === 0) return;

		const bot = pts.map((p) => this.toMm(p, z0));
		const top = pts.map((p) => this.toMm(p, z1));

		// Top (+Z)
		for (const [a, b, c] of tris) {
			this.addTriangleMm(top[a], top[b], top[c]);
		}
		// Bottom (-Z)
		for (const [a, b, c] of tris) {
			this.addTriangleMm(bot[a], bot[c], bot[b]);
		}
		// Perimeter rim (outward normals)
		const n = pts.length;
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n;
			this.addTriangleMm(bot[i], bot[j], top[j]);
			this.addTriangleMm(bot[i], top[j], top[i]);
		}
	}

	addBox(
		cx: number,
		cy: number,
		widthM: number,
		depthM: number,
		rotationRadCW: number,
		zBottomMm: number,
		zTopMm: number
	): void {
		const hw = Math.max(0.005, safeNum(widthM)) * 0.5;
		const hd = Math.max(0.005, safeNum(depthM)) * 0.5;
		const cos = Math.cos(safeNum(rotationRadCW));
		const sin = Math.sin(safeNum(rotationRadCW));

		const rot = (lx: number, ly: number): Point2D => ({
			x: safeNum(cx) + lx * cos - ly * sin,
			y: safeNum(cy) + lx * sin + ly * cos
		});

		this.addQuadPrism(
			[rot(-hw, -hd), rot(hw, -hd), rot(hw, hd), rot(-hw, hd)],
			zBottomMm,
			zTopMm
		);
	}

	getTriangleCount(): number {
		return this.triCount;
	}

	toBinaryStl(headerText: string): Uint8Array {
		const byteLength = 84 + this.triCount * 50;
		const buffer = new ArrayBuffer(byteLength);
		const bytes = new Uint8Array(buffer);
		const view = new DataView(buffer);

		// 80-byte ASCII header (never starting with "solid ")
		const safeHeader = headerText.startsWith('solid ')
			? `TrueDraft ${headerText.slice(6)}`
			: headerText;
		for (let i = 0; i < 80; i++) {
			const ch = i < safeHeader.length ? safeHeader.charCodeAt(i) : 0x20;
			bytes[i] = ch >= 32 && ch <= 126 ? ch : 0x20;
		}

		view.setUint32(80, this.triCount, true);

		let offset = 84;
		for (let i = 0; i < this.triCount; i++) {
			const base = i * 12;
			for (let k = 0; k < 12; k++) {
				view.setFloat32(offset, this.coords[base + k], true);
				offset += 4;
			}
			view.setUint16(offset, 0, true);
			offset += 2;
		}

		return bytes;
	}
}

interface WallOpeningSlice {
	s0: number;
	s1: number;
	opening: Opening;
}

function emitWallWithCutouts(
	builder: BinaryStlBuilder,
	wall: Wall,
	wallOpenings: Opening[],
	floorTopZMm: number,
	wallBaseZMm: number,
	cfg: ResolvedStlConfig
): void {
	const len = wallLength(wall);
	if (len <= 1e-4) return;
	const ux = (wall.x2 - wall.x1) / len;
	const uy = (wall.y2 - wall.y1) / len;
	const halfTM = effectiveWallHalfThicknessM(wall, cfg);
	const wallH = Math.max(0.1, safeNum(wall.height));
	const wallTopZMm = floorTopZMm + wallH * cfg.mmPerMeter;

	const ptAt = (s: number): Point2D => ({
		x: wall.x1 + ux * s,
		y: wall.y1 + uy * s
	});

	if (wallOpenings.length === 0) {
		builder.addSegmentPrism(ptAt(0), ptAt(len), halfTM, wallBaseZMm, wallTopZMm);
		return;
	}

	const slices: WallOpeningSlice[] = [];
	for (const op of wallOpenings) {
		const geom = openingWorldGeometry(wall, op);
		const halfW = Math.max(0, geom.clampedWidth * 0.5);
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
			builder.addSegmentPrism(ptAt(cursor), ptAt(segStart), halfTM, wallBaseZMm, wallTopZMm);
		}

		const segEnd = Math.max(segStart, slice.s1);
		if (segEnd > segStart + 1e-4) {
			const sillH = Math.max(0, Math.min(wallH, safeNum(slice.opening.sillHeight)));
			const headH = Math.max(sillH, Math.min(wallH, sillH + safeNum(slice.opening.height)));

			// Baseplate support under doorway openings so walls never float
			if (sillH <= 1e-3 && floorTopZMm > wallBaseZMm + 1e-4) {
				builder.addSegmentPrism(ptAt(segStart), ptAt(segEnd), halfTM, wallBaseZMm, floorTopZMm);
			}

			// Sill segment below windows
			if (sillH > 1e-3) {
				const sillTopZMm = floorTopZMm + sillH * cfg.mmPerMeter;
				builder.addSegmentPrism(ptAt(segStart), ptAt(segEnd), halfTM, wallBaseZMm, sillTopZMm);
			}

			// Header/lintel segment above doors & windows
			if (wallH - headH > 1e-3) {
				const headBotZMm = floorTopZMm + headH * cfg.mmPerMeter;
				builder.addSegmentPrism(ptAt(segStart), ptAt(segEnd), halfTM, headBotZMm, wallTopZMm);
			}
		}

		cursor = Math.max(cursor, segEnd);
	}

	if (len > cursor + 1e-4) {
		builder.addSegmentPrism(ptAt(cursor), ptAt(len), halfTM, wallBaseZMm, wallTopZMm);
	}
}

/**
 * Emit solid corner posts where two or more walls meet so 90-degree corners
 * have no outer notch when printed on an FDM build plate.
 */
function emitWallCornerPosts(
	builder: BinaryStlBuilder,
	walls: Wall[],
	floorTopZMm: number,
	wallBaseZMm: number,
	cfg: ResolvedStlConfig
): void {
	interface CornerAccum {
		x: number;
		y: number;
		count: number;
		maxHalfT: number;
		maxHeightM: number;
	}

	const corners = new Map<string, CornerAccum>();
	const snapKey = (x: number, y: number): string =>
		`${Math.round(safeNum(x) * 100)},${Math.round(safeNum(y) * 100)}`;

	for (const w of walls) {
		const halfT = effectiveWallHalfThicknessM(w, cfg);
		const h = Math.max(0.1, safeNum(w.height));
		for (const pt of [
			{ x: w.x1, y: w.y1 },
			{ x: w.x2, y: w.y2 }
		]) {
			const key = snapKey(pt.x, pt.y);
			const existing = corners.get(key);
			if (existing) {
				existing.count += 1;
				existing.maxHalfT = Math.max(existing.maxHalfT, halfT);
				existing.maxHeightM = Math.max(existing.maxHeightM, h);
			} else {
				corners.set(key, {
					x: safeNum(pt.x),
					y: safeNum(pt.y),
					count: 1,
					maxHalfT: halfT,
					maxHeightM: h
				});
			}
		}
	}

	for (const c of corners.values()) {
		if (c.count < 2) continue;
		const size = c.maxHalfT * 2;
		const topZ = floorTopZMm + c.maxHeightM * cfg.mmPerMeter;
		builder.addBox(c.x, c.y, size, size, 0, wallBaseZMm, topZ);
	}
}

function computePlanBounds2D(
	plans: Array<{ floorPlan: FloorPlan; computed: ComputedPlan }>,
	cfg: ResolvedStlConfig
): Bounds2D {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;

	const includePoint = (x: number, y: number, pad = 0) => {
		const sx = safeNum(x);
		const sy = safeNum(y);
		if (sx - pad < minX) minX = sx - pad;
		if (sx + pad > maxX) maxX = sx + pad;
		if (sy - pad < minY) minY = sy - pad;
		if (sy + pad > maxY) maxY = sy + pad;
	};

	for (const { floorPlan: plan, computed } of plans) {
		for (const wall of plan.walls) {
			const halfT = effectiveWallHalfThicknessM(wall, cfg);
			includePoint(wall.x1, wall.y1, halfT);
			includePoint(wall.x2, wall.y2, halfT);
		}
		for (const room of computed.rooms) {
			for (const p of room.polygon) {
				includePoint(p.x, p.y, 0);
			}
		}
		if (cfg.includeFixtures) {
			for (const fix of plan.fixtures) {
				const rad = Math.hypot(safeNum(fix.width) * 0.5, safeNum(fix.depth) * 0.5);
				includePoint(fix.x, fix.y, rad);
			}
		}
	}

	if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
		return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
	}

	return { minX, minY, maxX, maxY };
}

function emitLevelToStl(
	builder: BinaryStlBuilder,
	plan: FloorPlan,
	computed: ComputedPlan,
	slabBottomZMm: number,
	floorTopZMm: number,
	cfg: ResolvedStlConfig,
	levelFallbackBounds: Bounds2D
): void {
	const openingsByWall = new Map<string, Opening[]>();
	for (const op of plan.openings) {
		const list = openingsByWall.get(op.wallId) ?? [];
		list.push(op);
		openingsByWall.set(op.wallId, list);
	}

	// 1. Solid baseplate / inter-story slab covering room polygons (or bounding footprint fallback)
	let emittedRoomSlab = false;
	for (const room of computed.rooms) {
		if (room.polygon.length < 3) continue;
		builder.addPolygonPrism(room.polygon, slabBottomZMm, floorTopZMm);
		emittedRoomSlab = true;
	}

	if (!emittedRoomSlab && plan.walls.length > 0) {
		const rect: [Point2D, Point2D, Point2D, Point2D] = [
			{ x: levelFallbackBounds.minX, y: levelFallbackBounds.minY },
			{ x: levelFallbackBounds.maxX, y: levelFallbackBounds.minY },
			{ x: levelFallbackBounds.maxX, y: levelFallbackBounds.maxY },
			{ x: levelFallbackBounds.minX, y: levelFallbackBounds.maxY }
		];
		builder.addQuadPrism(rect, slabBottomZMm, floorTopZMm);
	}

	// 2. Walls with doorway & window cutouts (omitting fragile glass panes and swinging door leaves)
	for (const wall of plan.walls) {
		emitWallWithCutouts(
			builder,
			wall,
			openingsByWall.get(wall.id) ?? [],
			floorTopZMm,
			slabBottomZMm,
			cfg
		);
	}

	// 3. Solid corner posts at multi-wall junctions
	emitWallCornerPosts(builder, plan.walls, floorTopZMm, slabBottomZMm, cfg);

	// 4. Optional architectural fixtures (enforcing minimum printable thickness)
	if (cfg.includeFixtures) {
		const minFixtureM = cfg.minWallThicknessMm / cfg.mmPerMeter;
		for (const fix of plan.fixtures) {
			const elevMm = Math.max(0, safeNum(fix.elevation ?? 0)) * cfg.mmPerMeter;
			const heightMm = Math.max(cfg.minWallThicknessMm, safeNum(fix.height) * cfg.mmPerMeter);
			const widthM = Math.max(minFixtureM, safeNum(fix.width));
			const depthM = Math.max(minFixtureM, safeNum(fix.depth));
			const rotRad = (safeNum(fix.rotationDeg) * Math.PI) / 180;
			builder.addBox(
				fix.x,
				fix.y,
				widthM,
				depthM,
				rotRad,
				floorTopZMm + elevMm,
				floorTopZMm + elevMm + heightMm
			);
		}
	}
}

function maxLevelHeightM(plan: FloorPlan): number {
	let maxH = 0;
	for (const w of plan.walls) {
		const h = safeNum(w.height);
		if (h > maxH) maxH = h;
	}
	if (maxH <= 0) {
		for (const f of plan.fixtures) {
			const h = Math.max(0, safeNum(f.elevation ?? 0)) + safeNum(f.height);
			if (h > maxH) maxH = h;
		}
	}
	return maxH;
}

function slugifyLevelName(name: string, index: number): string {
	const clean = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
	return clean || `floor-${index + 1}`;
}

/**
 * Estimate physical build-plate dimensions in millimeters for a floor plan
 * at the selected architectural scale, before generating the binary STL mesh.
 */
export function estimateStlFootprintMm(
	plan: FloorPlan,
	opts?: StlExportOptions
): StlFootprintMm {
	const cfg = resolveConfig(opts);
	const planLevels = getPlanLevels(plan);
	const isMultiLevel = cfg.allLevels && planLevels.length > 1;

	if (isMultiLevel) {
		const entries = computeAllLevels(plan);
		const bounds = computePlanBounds2D(entries, cfg);
		const baseElevationM = entries[0]?.level.elevationM ?? 0;
		let maxTopM = 0;
		for (const entry of entries) {
			const topM = (entry.level.elevationM - baseElevationM) + maxLevelHeightM(entry.floorPlan);
			if (topM > maxTopM) maxTopM = topM;
		}
		return {
			widthMm: Math.max(0, (bounds.maxX - bounds.minX) * cfg.mmPerMeter),
			depthMm: Math.max(0, (bounds.maxY - bounds.minY) * cfg.mmPerMeter),
			heightMm: cfg.baseplateMm + maxTopM * cfg.mmPerMeter,
			scaleDenominator: cfg.scaleDenominator,
			mmPerMeter: cfg.mmPerMeter,
			effectiveMinWallMm: cfg.minWallThicknessMm,
			baseplateMm: cfg.baseplateMm,
			levelCount: entries.length
		};
	}

	const entries = computeAllLevels(plan);
	const activeEntry =
		entries.find((e) => e.level.id === plan.activeLevelId) ?? entries[0];
	const activePair = activeEntry ? [activeEntry] : [];
	const bounds = computePlanBounds2D(activePair, cfg);
	const wallMaxM = activeEntry ? maxLevelHeightM(activeEntry.floorPlan) : maxLevelHeightM(plan);

	return {
		widthMm: Math.max(0, (bounds.maxX - bounds.minX) * cfg.mmPerMeter),
		depthMm: Math.max(0, (bounds.maxY - bounds.minY) * cfg.mmPerMeter),
		heightMm: cfg.baseplateMm + wallMaxM * cfg.mmPerMeter,
		scaleDenominator: cfg.scaleDenominator,
		mmPerMeter: cfg.mmPerMeter,
		effectiveMinWallMm: cfg.minWallThicknessMm,
		baseplateMm: cfg.baseplateMm,
		levelCount: 1
	};
}

/**
 * Compile a TrueDraft FloorPlan and ComputedPlan into a watertight Little-Endian Binary .STL mesh.
 * Coordinates are right-handed Z-up millimeters aligned flat on z >= 0 with a solid baseplate.
 */
export function compilePlanToStl(
	plan: FloorPlan,
	computed: ComputedPlan,
	opts?: StlExportOptions
): Uint8Array {
	const cfg = resolveConfig(opts);
	const planLevels = getPlanLevels(plan);
	const isMultiLevel = cfg.allLevels && planLevels.length > 1;

	if (isMultiLevel) {
		const entries = computeAllLevels(plan);
		const bounds = computePlanBounds2D(entries, cfg);
		const builder = new BinaryStlBuilder(bounds.minX, bounds.maxY, cfg.mmPerMeter);
		const baseElevationM = entries[0]?.level.elevationM ?? 0;

		entries.forEach((entry, idx) => {
			const levelBounds = computePlanBounds2D([entry], cfg);
			if (idx === 0) {
				emitLevelToStl(
					builder,
					entry.floorPlan,
					entry.computed,
					0,
					cfg.baseplateMm,
					cfg,
					levelBounds
				);
			} else {
				const floorTopZMm =
					cfg.baseplateMm + (entry.level.elevationM - baseElevationM) * cfg.mmPerMeter;
				const slabThicknessMm = Math.max(
					cfg.baseplateMm,
					safeNum(entry.level.slabThicknessM) * cfg.mmPerMeter
				);
				const slabBottomZMm = Math.max(0, floorTopZMm - slabThicknessMm);
				emitLevelToStl(
					builder,
					entry.floorPlan,
					entry.computed,
					slabBottomZMm,
					floorTopZMm,
					cfg,
					levelBounds
				);
			}
		});

		return builder.toBinaryStl(
			`TrueDraft CAD Binary STL | 1:${cfg.scaleDenominator} | ${entries.length} Floors | mm`
		);
	}

	const bounds = computePlanBounds2D([{ floorPlan: plan, computed }], cfg);
	const builder = new BinaryStlBuilder(bounds.minX, bounds.maxY, cfg.mmPerMeter);
	emitLevelToStl(builder, plan, computed, 0, cfg.baseplateMm, cfg, bounds);

	return builder.toBinaryStl(
		`TrueDraft CAD Binary STL | 1:${cfg.scaleDenominator} | Units: mm | truedraftcad.com`
	);
}

/**
 * Compile each floor of a multi-story plan into an independent bed-aligned (z >= 0) Binary .STL.
 * All floors share a consistent horizontal origin (minX, maxY) so printed stories stack cleanly.
 */
export function compilePlanLevelsToStl(
	plan: FloorPlan,
	opts?: StlExportOptions
): StlLevelExport[] {
	const cfg = resolveConfig({ ...opts, allLevels: false });
	const entries = computeAllLevels(plan);
	const sharedBounds = computePlanBounds2D(entries, cfg);

	return entries.map((entry, idx) => {
		const levelBounds = computePlanBounds2D([entry], cfg);
		const builder = new BinaryStlBuilder(sharedBounds.minX, sharedBounds.maxY, cfg.mmPerMeter);
		emitLevelToStl(
			builder,
			entry.floorPlan,
			entry.computed,
			0,
			cfg.baseplateMm,
			cfg,
			levelBounds
		);

		const stl = builder.toBinaryStl(
			`TrueDraft CAD Binary STL | 1:${cfg.scaleDenominator} | ${entry.level.name} | mm`
		);
		const wallMaxM = maxLevelHeightM(entry.floorPlan);

		return {
			levelId: entry.level.id,
			levelName: entry.level.name,
			slug: slugifyLevelName(entry.level.name, idx),
			floorIndex: idx + 1,
			stl,
			triangleCount: builder.getTriangleCount(),
			footprintMm: {
				widthMm: Math.max(0, (levelBounds.maxX - levelBounds.minX) * cfg.mmPerMeter),
				depthMm: Math.max(0, (levelBounds.maxY - levelBounds.minY) * cfg.mmPerMeter),
				heightMm: cfg.baseplateMm + wallMaxM * cfg.mmPerMeter,
				scaleDenominator: cfg.scaleDenominator,
				mmPerMeter: cfg.mmPerMeter,
				effectiveMinWallMm: cfg.minWallThicknessMm,
				baseplateMm: cfg.baseplateMm,
				levelCount: 1
			}
		};
	});
}
