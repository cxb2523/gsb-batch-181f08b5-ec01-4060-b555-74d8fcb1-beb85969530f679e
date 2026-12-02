import {
	DEFAULT_LAYERS,
	type FloorMaterial,
	type FloorPlan,
	type Point2D,
	type RoomOverride,
	type Wall
} from './types';

export type DxfUnitOverride = 'auto' | 'inches' | 'feet' | 'mm' | 'cm' | 'meters';

export type DetectedDxfUnit = Exclude<DxfUnitOverride, 'auto'>;

export interface DxfImportResult {
	plan: FloorPlan;
	stats: {
		wallCount: number;
		roomCount: number;
		rawSegments: number;
		detectedUnit: DetectedDxfUnit;
		collapsedPairs: number;
		ignoredEntities: number;
	};
}

interface RawLine {
	layer: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

interface RawPolyline {
	layer: string;
	vertices: Point2D[];
	closed: boolean;
}

interface RawText {
	layer: string;
	x: number;
	y: number;
	text: string;
}

interface SegmentM {
	layer: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

interface WallDraft {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	thickness: number;
	exterior: boolean;
}

const UNIT_TO_METERS: Record<DetectedDxfUnit, number> = {
	inches: 0.0254,
	feet: 0.3048,
	mm: 0.001,
	cm: 0.01,
	meters: 1
};

const INSUNITS_MAP: Record<number, DetectedDxfUnit> = {
	1: 'inches',
	2: 'feet',
	4: 'mm',
	5: 'cm',
	6: 'meters'
};

const NON_WALL_LAYER_PREFIXES = [
	'A-ANNO',
	'DIM',
	'DEFPOINTS',
	'A-FURN',
	'FURN',
	'A-DOOR',
	'A-GLAZ',
	'A-ELEC',
	'A-PLMB',
	'A-AREA',
	'TEXT',
	'TITLE',
	'BORDER',
	'HATCH'
];

const EXCLUDED_ROOM_TEXT_PREFIXES = [
	'A-ANNO-DIMS',
	'DIM',
	'DEFPOINTS',
	'A-FURN',
	'FURN',
	'A-DOOR',
	'A-GLAZ',
	'A-ELEC',
	'A-PLMB',
	'TITLE',
	'BORDER',
	'HATCH'
];

const WALL_HEIGHT_M = 2.7432; // 9'-0"
const EXT_THICK_M = 0.1524; // 6"
const INT_THICK_M = 0.1143; // 4.5"
const MIN_SEG_M = 0.08;
const MAX_SEG_M = 200;
const MIN_SHELL_WIDTH_M = 0.06;
const MAX_SHELL_WIDTH_M = 0.36;
const MIN_SHELL_LEN_M = 0.2;
const MIN_UNPAIRED_LEN_M = 0.25;
const SNAP_TOL_M = 0.06;
const MAX_WALLS = 400;

function normLayer(layer: string): string {
	return (layer || '0').trim().toUpperCase();
}

function isNonWallLayer(layer: string): boolean {
	const u = normLayer(layer);
	return NON_WALL_LAYER_PREFIXES.some((p) => u === p || u.startsWith(p));
}

function isExplicitWallLayer(layer: string): boolean {
	const u = normLayer(layer);
	return u.startsWith('A-WALL') || u.startsWith('WALL') || u.startsWith('ARCH-WALL');
}

function isExteriorWallLayer(layer: string): boolean {
	const u = normLayer(layer);
	if (u.includes('INTR') || u.includes('INT')) return false;
	return u === 'A-WALL' || u.startsWith('A-WALL-EXT') || u === 'WALL' || u.startsWith('WALL-EXT');
}

function isRoomTextLayer(layer: string): boolean {
	const u = normLayer(layer);
	if (EXCLUDED_ROOM_TEXT_PREFIXES.some((p) => u === p || u.startsWith(p))) {
		return false;
	}
	return (
		u === '0' ||
		u.startsWith('A-AREA') ||
		u.startsWith('ROOM') ||
		u.startsWith('A-ROOM') ||
		u.startsWith('TEXT') ||
		u.startsWith('A-ANNO-TEXT') ||
		!isExplicitWallLayer(u)
	);
}

function cleanMtext(raw: string): string {
	if (!raw) return '';
	// Split on MTEXT paragraph breaks (\P) and keep non-dimension/non-area segments
	const stripped = raw
		.replace(/\\~/g, ' ')
		.replace(/\\[fFhHcCwWqQtTaA][^;]*;/g, '')
		.replace(/\\[lLoOkK]/g, '')
		.replace(/[{}]/g, '');

	const parts = stripped
		.split(/\\P|\r?\n/)
		.map((s) => s.replace(/\s+/g, ' ').trim())
		.filter((s) => s.length > 0 && !isDimensionOrAreaString(s));

	return parts.join(' ').trim();
}

function isDimensionOrAreaString(text: string): boolean {
	const s = text.trim();
	if (s.length < 2 || s.length > 48) return true;
	if (!/[a-zA-Z]{2,}/.test(s)) return true;
	// Pure area strings like "140 sq ft", "1,176 SF", "12.5 m²", "12.5 m2"
	if (/^[\d.,\s]+(?:sq\.?\s*ft\.?|sf|sq\.?\s*m\.?|sqm|m²|m2|ft²|ft2)$/i.test(s)) {
		return true;
	}
	// Pure dimension strings like "12'-0\"", "14'-6 1/2\"", "3.50 m", "4500 mm"
	if (/^[\d.,\s'"\/\-–+±x×]+(?:ft|in|mm|cm|m)?$/i.test(s)) {
		return true;
	}
	// Single opening tag like D1, W12
	if (/^[DW]\d{1,3}$/i.test(s)) return true;
	return false;
}

function guessFloorMaterial(name: string): FloorMaterial {
	const lower = name.toLowerCase();
	if (/bath|wc|restroom|toilet|powder|shower|kitchen|laundry|utility|mudroom|pantry/.test(lower)) {
		return 'tile';
	}
	if (/bed|bedroom|closet|master|primary|suite|nursery/.test(lower)) {
		return 'carpet';
	}
	if (/garage|shop|patio|porch|deck|mechanical|storage/.test(lower)) {
		return 'concrete';
	}
	return 'hardwood';
}

function distPt(a: Point2D, b: Point2D): number {
	return Math.hypot(b.x - a.x, b.y - a.y);
}

function segLength(s: { x1: number; y1: number; x2: number; y2: number }): number {
	return Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

function dedupePolylineVertices(pts: Point2D[], closed: boolean): Point2D[] {
	const out: Point2D[] = [];
	for (const p of pts) {
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
		if (out.length === 0 || distPt(out[out.length - 1], p) > 1e-4) {
			out.push(p);
		}
	}
	if (closed && out.length > 1 && distPt(out[0], out[out.length - 1]) <= 1e-4) {
		out.pop();
	}
	return out;
}

function angleSinDiff(ax: number, ay: number, bx: number, by: number): number {
	const la = Math.hypot(ax, ay);
	const lb = Math.hypot(bx, by);
	if (la < 1e-9 || lb < 1e-9) return 1;
	return Math.abs((ax * by - ay * bx) / (la * lb));
}

function perpDistToLine(p: Point2D, a: Point2D, b: Point2D): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len = Math.hypot(dx, dy);
	if (len < 1e-9) return distPt(p, a);
	return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

/**
 * Detect whether a closed 4-vertex polyline is a thin rectangular/mitered wall shell
 * (width 0.06m..0.36m, length >= 0.20m) and return its exact centerline WallDraft.
 */
function tryCollapseThinWallShell(poly: Point2D[], layer: string): WallDraft | null {
	if (poly.length !== 4) return null;
	const [p0, p1, p2, p3] = poly;

	const sin5Deg = Math.sin((5 * Math.PI) / 180);

	// Candidate A: long faces are (p0->p1) and (p3->p2)
	const evalPair = (a0: Point2D, a1: Point2D, b0: Point2D, b1: Point2D) => {
		const len1 = distPt(a0, a1);
		const len2 = distPt(b0, b1);
		const avgLen = (len1 + len2) / 2;
		if (avgLen < MIN_SHELL_LEN_M || avgLen > MAX_SEG_M) return null;
		if (angleSinDiff(a1.x - a0.x, a1.y - a0.y, b1.x - b0.x, b1.y - b0.y) > sin5Deg) {
			return null;
		}
		const w1 = perpDistToLine(b0, a0, a1);
		const w2 = perpDistToLine(b1, a0, a1);
		const width = (w1 + w2) / 2;
		if (width < MIN_SHELL_WIDTH_M || width > MAX_SHELL_WIDTH_M) return null;
		if (Math.abs(w1 - w2) > 0.04) return null;
		if (avgLen < width * 1.15) return null;

		const cStart = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
		const cEnd = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
		const centerLen = distPt(cStart, cEnd);
		if (centerLen < MIN_SHELL_LEN_M) return null;
		return { cStart, cEnd, width, centerLen };
	};

	const candA = evalPair(p0, p1, p3, p2);
	const candB = evalPair(p1, p2, p0, p3);

	let best = candA;
	if (candB && (!best || candB.centerLen > best.centerLen)) {
		best = candB;
	}
	if (!best) return null;

	const uLayer = normLayer(layer);
	const exterior = uLayer === 'A-WALL' || isExteriorWallLayer(uLayer) || best.width >= 0.14;
	return {
		x1: best.cStart.x,
		y1: best.cStart.y,
		x2: best.cEnd.x,
		y2: best.cEnd.y,
		thickness: clamp(best.width, MIN_SHELL_WIDTH_M, MAX_SHELL_WIDTH_M),
		exterior
	};
}

/**
 * Pair parallel opposing line segments (0.06m..0.36m apart, >=60% longitudinal overlap)
 * into single centerline walls, preserving unpaired long structural segments (>=0.25m).
 */
function collapseParallelSegments(segments: SegmentM[]): {
	walls: WallDraft[];
	collapsedPairs: number;
} {
	const n = segments.length;
	const sin3Deg = Math.sin((3 * Math.PI) / 180);

	interface PairCandidate {
		i: number;
		j: number;
		perpDist: number;
		overlap: number;
	}

	const candidates: PairCandidate[] = [];

	for (let i = 0; i < n; i++) {
		const a = segments[i];
		const lenA = segLength(a);
		if (lenA < MIN_SEG_M) continue;
		const ux = (a.x2 - a.x1) / lenA;
		const uy = (a.y2 - a.y1) / lenA;
		const nx = -uy;
		const ny = ux;

		for (let j = i + 1; j < n; j++) {
			const b = segments[j];
			const lenB = segLength(b);
			if (lenB < MIN_SEG_M) continue;
			if (angleSinDiff(a.x2 - a.x1, a.y2 - a.y1, b.x2 - b.x1, b.y2 - b.y1) > sin3Deg) {
				continue;
			}

			const bMidX = (b.x1 + b.x2) / 2;
			const bMidY = (b.y1 + b.y2) / 2;
			const perp = Math.abs((bMidX - a.x1) * nx + (bMidY - a.y1) * ny);
			if (perp < MIN_SHELL_WIDTH_M || perp > MAX_SHELL_WIDTH_M) continue;

			const bProj1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy;
			const bProj2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
			const bMin = Math.min(bProj1, bProj2);
			const bMax = Math.max(bProj1, bProj2);

			const overlap = Math.min(lenA, bMax) - Math.max(0, bMin);
			const shorter = Math.min(lenA, lenB);
			if (overlap < shorter * 0.6 || overlap < 0.15) continue;

			candidates.push({ i, j, perpDist: perp, overlap });
		}
	}

	// Prefer pairs with longest overlap, then closest realistic wall thickness
	candidates.sort((c1, c2) => {
		if (Math.abs(c2.overlap - c1.overlap) > 0.05) return c2.overlap - c1.overlap;
		return c1.perpDist - c2.perpDist;
	});

	const used = new Uint8Array(n);
	const walls: WallDraft[] = [];
	const leftovers: SegmentM[] = [];
	let collapsedPairs = 0;

	for (const cand of candidates) {
		if (used[cand.i] || used[cand.j]) continue;
		used[cand.i] = 1;
		used[cand.j] = 1;

		const a = segments[cand.i];
		const b = segments[cand.j];
		const lenA = segLength(a);
		const ux = (a.x2 - a.x1) / lenA;
		const uy = (a.y2 - a.y1) / lenA;
		const nx = -uy;
		const ny = ux;

		const bProj1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy;
		const bProj2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
		const bMin = Math.min(bProj1, bProj2);
		const bMax = Math.max(bProj1, bProj2);

		const bMidX = (b.x1 + b.x2) / 2;
		const bMidY = (b.y1 + b.y2) / 2;
		const signedPerp = (bMidX - a.x1) * nx + (bMidY - a.y1) * ny;
		const halfOff = signedPerp / 2;

		// Average mitered start/end if within ~0.45m; otherwise clip to overlap and keep leftover span
		let sStart: number;
		if (Math.abs(bMin) <= 0.45) {
			sStart = bMin / 2;
		} else {
			sStart = Math.max(0, bMin);
			if (bMin > MIN_UNPAIRED_LEN_M) {
				leftovers.push({
					layer: a.layer,
					x1: a.x1,
					y1: a.y1,
					x2: a.x1 + ux * bMin,
					y2: a.y1 + uy * bMin
				});
			} else if (-bMin > MIN_UNPAIRED_LEN_M) {
				leftovers.push({
					layer: b.layer,
					x1: a.x1 + ux * bMin + nx * signedPerp,
					y1: a.y1 + uy * bMin + ny * signedPerp,
					x2: a.x1 + nx * signedPerp,
					y2: a.y1 + ny * signedPerp
				});
			}
		}

		let sEnd: number;
		if (Math.abs(lenA - bMax) <= 0.45) {
			sEnd = (lenA + bMax) / 2;
		} else {
			sEnd = Math.min(lenA, bMax);
			if (lenA - bMax > MIN_UNPAIRED_LEN_M) {
				leftovers.push({
					layer: a.layer,
					x1: a.x1 + ux * bMax,
					y1: a.y1 + uy * bMax,
					x2: a.x2,
					y2: a.y2
				});
			} else if (bMax - lenA > MIN_UNPAIRED_LEN_M) {
				leftovers.push({
					layer: b.layer,
					x1: a.x1 + ux * lenA + nx * signedPerp,
					y1: a.y1 + uy * lenA + ny * signedPerp,
					x2: a.x1 + ux * bMax + nx * signedPerp,
					y2: a.y1 + uy * bMax + ny * signedPerp
				});
			}
		}

		if (sEnd - sStart >= MIN_SEG_M) {
			const thickness = clamp(cand.perpDist, 0.09, 0.3);
			const exterior =
				isExteriorWallLayer(a.layer) || isExteriorWallLayer(b.layer) || thickness >= 0.14;
			walls.push({
				x1: a.x1 + ux * sStart + nx * halfOff,
				y1: a.y1 + uy * sStart + ny * halfOff,
				x2: a.x1 + ux * sEnd + nx * halfOff,
				y2: a.y1 + uy * sEnd + ny * halfOff,
				thickness,
				exterior
			});
			collapsedPairs++;
		}
	}

	// Keep unpaired long structural segments
	const addUnpaired = (seg: SegmentM) => {
		const len = segLength(seg);
		if (len < MIN_UNPAIRED_LEN_M) return;
		const exterior = isExteriorWallLayer(seg.layer);
		walls.push({
			x1: seg.x1,
			y1: seg.y1,
			x2: seg.x2,
			y2: seg.y2,
			thickness: exterior ? EXT_THICK_M : INT_THICK_M,
			exterior
		});
	};

	for (let i = 0; i < n; i++) {
		if (!used[i]) addUnpaired(segments[i]);
	}
	for (const seg of leftovers) {
		addUnpaired(seg);
	}

	return { walls, collapsedPairs };
}

/** Snap near-coincident wall endpoints within tolM to their cluster centroid. */
function snapWallEndpoints(walls: WallDraft[], tolM: number): WallDraft[] {
	interface Cluster {
		sumX: number;
		sumY: number;
		count: number;
		cx: number;
		cy: number;
	}
	const clusters: Cluster[] = [];

	const assignCluster = (x: number, y: number): number => {
		let bestIdx = -1;
		let bestDist = tolM;
		for (let i = 0; i < clusters.length; i++) {
			const d = Math.hypot(x - clusters[i].cx, y - clusters[i].cy);
			if (d <= bestDist) {
				bestDist = d;
				bestIdx = i;
			}
		}
		if (bestIdx >= 0) {
			const c = clusters[bestIdx];
			c.sumX += x;
			c.sumY += y;
			c.count++;
			c.cx = c.sumX / c.count;
			c.cy = c.sumY / c.count;
			return bestIdx;
		}
		clusters.push({ sumX: x, sumY: y, count: 1, cx: x, cy: y });
		return clusters.length - 1;
	};

	const refs = walls.map((w) => ({
		w,
		c1: assignCluster(w.x1, w.y1),
		c2: assignCluster(w.x2, w.y2)
	}));

	const snapped: WallDraft[] = [];
	for (const r of refs) {
		const p1 = clusters[r.c1];
		const p2 = clusters[r.c2];
		if (Math.hypot(p2.cx - p1.cx, p2.cy - p1.cy) < MIN_SEG_M) continue;
		snapped.push({
			...r.w,
			x1: p1.cx,
			y1: p1.cy,
			x2: p2.cx,
			y2: p2.cy
		});
	}
	return snapped;
}

/** Merge touching or overlapping collinear walls with matching thickness & exterior flag. */
function mergeCollinearWalls(input: WallDraft[]): WallDraft[] {
	const sin2Deg = Math.sin((2 * Math.PI) / 180);
	let walls = [...input];
	let changed = true;

	while (changed) {
		changed = false;
		const next: WallDraft[] = [];
		const consumed = new Uint8Array(walls.length);

		for (let i = 0; i < walls.length; i++) {
			if (consumed[i]) continue;
			let cur = walls[i];
			const lenA = segLength(cur);
			if (lenA < MIN_SEG_M) continue;

			let ux = (cur.x2 - cur.x1) / lenA;
			let uy = (cur.y2 - cur.y1) / lenA;
			let nx = -uy;
			let ny = ux;

			for (let j = i + 1; j < walls.length; j++) {
				if (consumed[j]) continue;
				const other = walls[j];
				if (other.exterior !== cur.exterior) continue;
				if (Math.abs(other.thickness - cur.thickness) > 0.025) continue;

				if (angleSinDiff(cur.x2 - cur.x1, cur.y2 - cur.y1, other.x2 - other.x1, other.y2 - other.y1) > sin2Deg) {
					continue;
				}

				const d1 = Math.abs((other.x1 - cur.x1) * nx + (other.y1 - cur.y1) * ny);
				const d2 = Math.abs((other.x2 - cur.x1) * nx + (other.y2 - cur.y1) * ny);
				if (d1 > 0.04 || d2 > 0.04) continue;

				const curLen = segLength(cur);
				const p1 = (other.x1 - cur.x1) * ux + (other.y1 - cur.y1) * uy;
				const p2 = (other.x2 - cur.x1) * ux + (other.y2 - cur.y1) * uy;
				const oMin = Math.min(p1, p2);
				const oMax = Math.max(p1, p2);

				if (oMin <= curLen + SNAP_TOL_M && oMax >= -SNAP_TOL_M) {
					const sMin = Math.min(0, oMin);
					const sMax = Math.max(curLen, oMax);
					cur = {
						x1: cur.x1 + ux * sMin,
						y1: cur.y1 + uy * sMin,
						x2: cur.x1 + ux * sMax,
						y2: cur.y1 + uy * sMax,
						thickness: (cur.thickness + other.thickness) / 2,
						exterior: cur.exterior
					};
					const newLen = segLength(cur);
					ux = (cur.x2 - cur.x1) / newLen;
					uy = (cur.y2 - cur.y1) / newLen;
					nx = -uy;
					ny = ux;
					consumed[j] = 1;
					changed = true;
				}
			}

			next.push(cur);
		}
		walls = next;
	}

	return walls;
}

/** Deduplicate identical wall segments within 0.05m endpoint tolerance. */
function deduplicateWalls(walls: WallDraft[]): WallDraft[] {
	const kept: WallDraft[] = [];
	const tol = 0.05;
	for (const w of walls) {
		let dupIdx = -1;
		for (let i = 0; i < kept.length; i++) {
			const k = kept[i];
			const sameOrder =
				Math.hypot(w.x1 - k.x1, w.y1 - k.y1) <= tol &&
				Math.hypot(w.x2 - k.x2, w.y2 - k.y2) <= tol;
			const revOrder =
				Math.hypot(w.x1 - k.x2, w.y1 - k.y2) <= tol &&
				Math.hypot(w.x2 - k.x1, w.y2 - k.y1) <= tol;
			if (sameOrder || revOrder) {
				dupIdx = i;
				break;
			}
		}
		if (dupIdx >= 0) {
			if ((w.exterior && !kept[dupIdx].exterior) || w.thickness > kept[dupIdx].thickness) {
				kept[dupIdx] = w;
			}
		} else {
			kept.push(w);
		}
	}
	return kept;
}

const MAX_DXF_TEXT_CHARS = 12 * 1024 * 1024;
const MAX_SOLVER_SEGMENTS = 2500;
const MAX_PRE_CLEANUP_WALLS = 1200;

/**
 * Parse an ASCII AutoCAD .DXF file into a TrueDraft FloorPlan.
 * Supports LINE, LWPOLYLINE, POLYLINE/VERTEX/SEQEND, and TEXT/MTEXT entities,
 * automatic unit detection, AIA layer filtering, and double-line wall centerline collapse.
 */
export function parseDxfToFloorPlan(
	dxfText: string,
	options?: { name?: string; unitOverride?: DxfUnitOverride }
): DxfImportResult {
	if (!dxfText || typeof dxfText !== 'string' || dxfText.trim().length < 10) {
		throw new Error('The DXF file is empty or unreadable.');
	}
	if (dxfText.length > MAX_DXF_TEXT_CHARS) {
		throw new Error('The DXF file exceeds the 12 MB size limit.');
	}
	if (dxfText.startsWith('AutoCAD Binary DXF')) {
		throw new Error(
			'Binary DXF files are not supported yet. Save or export as ASCII DXF (R12–2018) and try again.'
		);
	}

	const rawLines = dxfText.split(/\r?\n/);
	let startLine = 0;
	while (startLine < rawLines.length && rawLines[startLine].trim() === '') {
		startLine++;
	}
	const pairs: Array<{ code: number; value: string }> = [];
	for (let i = startLine; i + 1 < rawLines.length; i += 2) {
		const code = parseInt(rawLines[i].trim(), 10);
		if (Number.isNaN(code)) continue;
		pairs.push({ code, value: rawLines[i + 1].trim() });
	}

	if (pairs.length < 4) {
		throw new Error('This file does not appear to be a valid ASCII .DXF drawing.');
	}

	// ---- Parse HEADER & ENTITIES ----
	let insunits: number | null = null;
	let measurement: number | null = null;

	const dxfLines: RawLine[] = [];
	const dxfPolylines: RawPolyline[] = [];
	const dxfTexts: RawText[] = [];
	let ignoredEntities = 0;

	let section: string | null = null;
	let headerVar = '';

	// Active entity state
	let entityType = '';
	let entityLayer = '0';
	let x1 = 0;
	let y1 = 0;
	let x2 = 0;
	let y2 = 0;
	let hasX1 = false;
	let hasY1 = false;
	let hasX2 = false;
	let hasY2 = false;
	let flags70 = 0;
	let textParts: string[] = [];
	let lwVertices: Point2D[] = [];
	let pendingVx: number | null = null;

	// Active POLYLINE -> VERTEX -> SEQEND state
	let activePoly: RawPolyline | null = null;

	const flushActivePoly = () => {
		if (activePoly && activePoly.vertices.length >= 2) {
			dxfPolylines.push(activePoly);
		}
		activePoly = null;
	};

	const flushEntity = () => {
		if (!entityType) return;

		if (entityType === 'LINE') {
			if (hasX1 && hasY1 && hasX2 && hasY2) {
				dxfLines.push({ layer: entityLayer, x1, y1, x2, y2 });
			}
		} else if (entityType === 'LWPOLYLINE') {
			if (lwVertices.length >= 2) {
				dxfPolylines.push({
					layer: entityLayer,
					vertices: lwVertices,
					closed: (flags70 & 1) !== 0
				});
			}
		} else if (entityType === 'POLYLINE') {
			activePoly = {
				layer: entityLayer,
				vertices: [],
				closed: (flags70 & 1) !== 0
			};
		} else if (entityType === 'VERTEX') {
			if (activePoly && hasX1 && hasY1) {
				activePoly.vertices.push({ x: x1, y: y1 });
			}
		} else if (entityType === 'SEQEND') {
			if (activePoly && activePoly.vertices.length >= 2) {
				dxfPolylines.push(activePoly);
			}
			activePoly = null;
		} else if (entityType === 'TEXT' || entityType === 'MTEXT') {
			const combined = textParts.join('');
			if (hasX1 && hasY1 && combined.trim().length > 0) {
				dxfTexts.push({
					layer: entityLayer,
					x: x1,
					y: y1,
					text: combined
				});
			}
		} else {
			ignoredEntities++;
		}

		entityType = '';
		entityLayer = '0';
		x1 = 0;
		y1 = 0;
		x2 = 0;
		y2 = 0;
		hasX1 = false;
		hasY1 = false;
		hasX2 = false;
		hasY2 = false;
		flags70 = 0;
		textParts = [];
		lwVertices = [];
		pendingVx = null;
	};

	for (let i = 0; i < pairs.length; i++) {
		const { code, value } = pairs[i];

		if (code === 0 && value === 'EOF') {
			flushEntity();
			break;
		}

		if (code === 0 && value === 'SECTION') {
			flushEntity();
			if (i + 1 < pairs.length && pairs[i + 1].code === 2) {
				section = pairs[i + 1].value.toUpperCase();
				i++;
			}
			continue;
		}

		if (code === 0 && value === 'ENDSEC') {
			flushEntity();
			flushActivePoly();
			section = null;
			headerVar = '';
			continue;
		}

		if (section === 'HEADER') {
			if (code === 9) {
				headerVar = value.toUpperCase();
			} else if (code === 70) {
				const num = parseInt(value, 10);
				if (!Number.isNaN(num)) {
					if (headerVar === '$INSUNITS') insunits = num;
					else if (headerVar === '$MEASUREMENT') measurement = num;
				}
			}
			continue;
		}

		if (section === 'ENTITIES') {
			if (code === 0) {
				flushEntity();
				entityType = value.toUpperCase();
				continue;
			}
			if (!entityType) continue;

			if (code === 8) {
				entityLayer = value;
			} else if (code === 70) {
				const num = parseInt(value, 10);
				if (!Number.isNaN(num)) flags70 = num;
			} else if (entityType === 'LWPOLYLINE') {
				if (code === 10) {
					const v = parseFloat(value);
					if (Number.isFinite(v)) pendingVx = v;
				} else if (code === 20) {
					const v = parseFloat(value);
					if (Number.isFinite(v) && pendingVx !== null) {
						lwVertices.push({ x: pendingVx, y: v });
						pendingVx = null;
					}
				}
			} else if (code === 10) {
				const v = parseFloat(value);
				if (Number.isFinite(v)) {
					x1 = v;
					hasX1 = true;
				}
			} else if (code === 20) {
				const v = parseFloat(value);
				if (Number.isFinite(v)) {
					y1 = v;
					hasY1 = true;
				}
			} else if (code === 11) {
				const v = parseFloat(value);
				if (Number.isFinite(v)) {
					x2 = v;
					hasX2 = true;
				}
			} else if (code === 21) {
				const v = parseFloat(value);
				if (Number.isFinite(v)) {
					y2 = v;
					hasY2 = true;
				}
			} else if ((entityType === 'TEXT' || entityType === 'MTEXT') && (code === 1 || code === 3)) {
				textParts.push(value);
			}
		}
	}

	// ---- Layer Filtering ----
	const nonSkippedLines = dxfLines.filter((l) => !isNonWallLayer(l.layer));
	const nonSkippedPolys = dxfPolylines.filter((p) => !isNonWallLayer(p.layer));

	const explicitWallLines = nonSkippedLines.filter((l) => isExplicitWallLayer(l.layer));
	const explicitWallPolys = nonSkippedPolys.filter((p) => isExplicitWallLayer(p.layer));
	const hasExplicitWalls = explicitWallLines.length > 0 || explicitWallPolys.length > 0;

	const keptLines = hasExplicitWalls ? explicitWallLines : nonSkippedLines;
	const keptPolys = hasExplicitWalls ? explicitWallPolys : nonSkippedPolys;

	if (keptLines.length === 0 && keptPolys.length === 0) {
		throw new Error(
			'No wall geometry could be extracted from this DXF file. Ensure it is an ASCII .DXF containing LINE, LWPOLYLINE, or POLYLINE entities.'
		);
	}

	// ---- Determine Units ----
	let rawMinX = Infinity;
	let rawMaxX = -Infinity;
	let rawMinY = Infinity;
	let rawMaxY = -Infinity;
	const trackRawPt = (x: number, y: number) => {
		if (!Number.isFinite(x) || !Number.isFinite(y)) return;
		if (x < rawMinX) rawMinX = x;
		if (x > rawMaxX) rawMaxX = x;
		if (y < rawMinY) rawMinY = y;
		if (y > rawMaxY) rawMaxY = y;
	};
	for (const l of keptLines) {
		trackRawPt(l.x1, l.y1);
		trackRawPt(l.x2, l.y2);
	}
	for (const p of keptPolys) {
		for (const v of p.vertices) trackRawPt(v.x, v.y);
	}

	const maxSpan = Math.max(
		Number.isFinite(rawMaxX - rawMinX) ? rawMaxX - rawMinX : 0,
		Number.isFinite(rawMaxY - rawMinY) ? rawMaxY - rawMinY : 0
	);

	let detectedUnit: DetectedDxfUnit;
	if (options?.unitOverride && options.unitOverride !== 'auto') {
		detectedUnit = options.unitOverride;
	} else if (insunits !== null && INSUNITS_MAP[insunits]) {
		detectedUnit = INSUNITS_MAP[insunits];
	} else if (maxSpan > 1500) {
		detectedUnit = 'mm';
	} else if (maxSpan > 80) {
		detectedUnit = measurement === 1 && maxSpan <= 1500 ? 'cm' : 'inches';
	} else if (maxSpan > 20) {
		detectedUnit = 'feet';
	} else {
		detectedUnit = 'meters';
	}

	const toMeters = UNIT_TO_METERS[detectedUnit];
	const toM = (x: number, y: number): Point2D => ({
		x: x * toMeters,
		y: -y * toMeters // Flip Y: CAD Y-up -> canvas Y-down
	});

	// ---- Convert to Meters & Collapse Thin Wall Shells ----
	let rawSegments = keptLines.length;
	let collapsedPairs = 0;
	const wallDrafts: WallDraft[] = [];
	const generalSegments: SegmentM[] = [];

	for (const l of keptLines) {
		const a = toM(l.x1, l.y1);
		const b = toM(l.x2, l.y2);
		const len = distPt(a, b);
		if (len >= MIN_SEG_M && len <= MAX_SEG_M) {
			generalSegments.push({ layer: l.layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
		}
	}

	for (const p of keptPolys) {
		const ptsM = dedupePolylineVertices(
			p.vertices.map((v) => toM(v.x, v.y)),
			p.closed
		);
		if (ptsM.length < 2) continue;
		rawSegments += p.closed ? ptsM.length : ptsM.length - 1;

		if (p.closed && ptsM.length === 4) {
			const shellWall = tryCollapseThinWallShell(ptsM, p.layer);
			if (shellWall) {
				wallDrafts.push(shellWall);
				collapsedPairs++;
				continue;
			}
		}

		// Otherwise explode polyline edges into general segments
		const edgeCount = p.closed ? ptsM.length : ptsM.length - 1;
		for (let i = 0; i < edgeCount; i++) {
			const a = ptsM[i];
			const b = ptsM[(i + 1) % ptsM.length];
			const len = distPt(a, b);
			if (len >= MIN_SEG_M && len <= MAX_SEG_M) {
				generalSegments.push({ layer: p.layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
			}
		}
	}

	// ---- Bound Segment Count Before Quadratic Wall Collapse ----
	let solverSegments = generalSegments;
	if (solverSegments.length > MAX_SOLVER_SEGMENTS) {
		solverSegments = [...solverSegments]
			.sort((a, b) => segLength(b) - segLength(a))
			.slice(0, MAX_SOLVER_SEGMENTS);
	}

	// ---- Collapse General Double-Line Wall Pairs ----
	const paired = collapseParallelSegments(solverSegments);
	wallDrafts.push(...paired.walls);
	collapsedPairs += paired.collapsedPairs;

	let preCleanupWalls = wallDrafts;
	if (preCleanupWalls.length > MAX_PRE_CLEANUP_WALLS) {
		preCleanupWalls = [...preCleanupWalls]
			.sort((a, b) => segLength(b) - segLength(a))
			.slice(0, MAX_PRE_CLEANUP_WALLS);
	}

	// ---- Geometry Cleanup Pipeline ----
	let cleaned = snapWallEndpoints(preCleanupWalls, SNAP_TOL_M);
	cleaned = mergeCollinearWalls(cleaned);
	cleaned = deduplicateWalls(cleaned);

	if (cleaned.length > MAX_WALLS) {
		cleaned.sort((a, b) => segLength(b) - segLength(a));
		cleaned = cleaned.slice(0, MAX_WALLS);
	}

	if (cleaned.length === 0) {
		throw new Error(
			'No wall geometry could be extracted from this DXF file after filtering degenerate segments.'
		);
	}

	// ---- Translate to Positive Quadrant Starting at (1.0, 1.0) m ----
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const w of cleaned) {
		if (w.x1 < minX) minX = w.x1;
		if (w.x2 < minX) minX = w.x2;
		if (w.y1 < minY) minY = w.y1;
		if (w.y2 < minY) minY = w.y2;
		if (w.x1 > maxX) maxX = w.x1;
		if (w.x2 > maxX) maxX = w.x2;
		if (w.y1 > maxY) maxY = w.y1;
		if (w.y2 > maxY) maxY = w.y2;
	}

	const shiftX = 1.0 - minX;
	const shiftY = 1.0 - minY;

	const walls: Wall[] = cleaned.map((w, idx) => ({
		id: `w_dxf_${idx + 1}`,
		x1: w.x1 + shiftX,
		y1: w.y1 + shiftY,
		x2: w.x2 + shiftX,
		y2: w.y2 + shiftY,
		thickness: Number(w.thickness.toFixed(4)),
		height: WALL_HEIGHT_M,
		exterior: w.exterior,
		material: 'drywall'
	}));

	// ---- Extract Room Labels ----
	const rooms: RoomOverride[] = [];
	const marginM = 1.5;
	for (const t of dxfTexts) {
		if (!isRoomTextLayer(t.layer)) continue;
		const cleanName = cleanMtext(t.text);
		if (!cleanName || isDimensionOrAreaString(cleanName)) continue;

		const ptM = toM(t.x, t.y);
		// Ignore title-block or off-plan text outside the wall bounding box
		if (
			ptM.x < minX - marginM ||
			ptM.x > maxX + marginM ||
			ptM.y < minY - marginM ||
			ptM.y > maxY + marginM
		) {
			continue;
		}

		const anchor: Point2D = { x: ptM.x + shiftX, y: ptM.y + shiftY };
		// Deduplicate labels placed at nearly identical coordinates
		const duplicate = rooms.some((r) => distPt(r.anchor, anchor) < 0.45);
		if (duplicate) continue;

		rooms.push({
			centroidKey: `dxf_room_${rooms.length + 1}`,
			anchor,
			name: cleanName,
			floorMaterial: guessFloorMaterial(cleanName)
		});
	}

	const isImperial = detectedUnit === 'inches' || detectedUnit === 'feet';
	const today = new Date().toISOString().slice(0, 10);

	const plan: FloorPlan = {
		version: 1,
		id: `plan_dxf_${Date.now().toString(36)}`,
		name: options?.name?.trim() || 'Imported DXF Floor Plan',
		units: isImperial ? 'imperial' : 'metric',
		scale: isImperial ? '1/4"=1\'' : '1:50',
		sheetSize: 'tabloid',
		projectMeta: {
			address: '',
			clientName: '',
			drawnBy: 'TrueDraft CAD (DXF Import)',
			firmName: '',
			sheetNumber: 'A1.0',
			revision: 'Rev 0',
			date: today,
			notes: `Imported from AutoCAD .DXF (${detectedUnit}, ${walls.length} walls). Verify field dimensions.`,
			northAngleDeg: 0
		},
		walls,
		openings: [],
		fixtures: [],
		rooms,
		dimensions: [],
		annotations: [],
		underlay: null,
		layers: { ...DEFAULT_LAYERS }
	};

	return {
		plan,
		stats: {
			wallCount: walls.length,
			roomCount: rooms.length,
			rawSegments,
			detectedUnit,
			collapsedPairs,
			ignoredEntities
		}
	};
}
