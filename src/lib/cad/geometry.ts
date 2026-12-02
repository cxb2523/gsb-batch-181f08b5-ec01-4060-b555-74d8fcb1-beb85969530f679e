import {
	SQ_FEET_PER_SQ_METER,
	type ComputedPlan,
	type DetectedRoom,
	type DoorScheduleItem,
	type FloorMaterial,
	type FloorPlan,
	type MaterialTakeoff,
	type Opening,
	type OpeningKind,
	type PlanBounds,
	type Point2D,
	type RoomOverride,
	type Wall,
	type WallPolygon,
	type WindowScheduleItem
} from './types';

const SNAP_TOL = 0.06; // meters (6 cm) for vertex merging & T-junctions
const MIN_ROOM_AREA_SQM = 0.4; // ignore tiny slivers < 0.4 m²
const DRYWALL_SHEET_SQM = 32 / SQ_FEET_PER_SQ_METER; // 4'x8' = 32 sq ft ≈ 2.9729 m²

const DEFAULT_ROOM_COLORS = [
	'#f8f5ef', // warm parchment
	'#f1f5f9', // cool slate tint
	'#f0fdf4', // soft sage tint
	'#fef9ef', // soft cream
	'#eff6ff', // pale sky
	'#fdf4ff', // pale lavender
	'#f5f5f4', // warm stone
	'#ecfeff' // pale aqua
];

const FLOOR_MATERIAL_COLORS: Record<FloorMaterial, string> = {
	hardwood: '#f7efe3',
	tile: '#eef4f8',
	carpet: '#f5f2eb',
	concrete: '#eceef0',
	stone: '#f0efe9',
	grass: '#ecf7ee'
};

// ======================== BASIC GEOMETRY ========================

export function dist(a: Point2D, b: Point2D): number {
	return Math.hypot(b.x - a.x, b.y - a.y);
}

export function wallLength(w: Wall): number {
	return Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
}

export function wallAngle(w: Wall): number {
	return Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
}

export function wallNormal(w: Wall): Point2D {
	const len = wallLength(w);
	if (len < 1e-9) return { x: 0, y: 1 };
	return {
		x: -(w.y2 - w.y1) / len,
		y: (w.x2 - w.x1) / len
	};
}

export function pointToSegment(
	p: Point2D,
	a: Point2D,
	b: Point2D
): { dist: number; t: number; closest: Point2D } {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const lenSq = dx * dx + dy * dy;
	if (lenSq < 1e-12) {
		return { dist: dist(p, a), t: 0, closest: { x: a.x, y: a.y } };
	}
	const rawT = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
	const t = Math.max(0, Math.min(1, rawT));
	const closest = { x: a.x + dx * t, y: a.y + dy * t };
	return { dist: dist(p, closest), t, closest };
}

export function polygonSignedArea(poly: Point2D[]): number {
	const n = poly.length;
	if (n < 3) return 0;
	let sum = 0;
	for (let i = 0; i < n; i++) {
		const curr = poly[i];
		const next = poly[(i + 1) % n];
		sum += curr.x * next.y - next.x * curr.y;
	}
	return sum * 0.5;
}

export function polygonPerimeter(poly: Point2D[]): number {
	const n = poly.length;
	if (n < 2) return 0;
	let perim = 0;
	for (let i = 0; i < n; i++) {
		perim += dist(poly[i], poly[(i + 1) % n]);
	}
	return perim;
}

export function pointInPolygon(p: Point2D, poly: Point2D[]): boolean {
	const n = poly.length;
	if (n < 3) return false;
	let inside = false;
	for (let i = 0, j = n - 1; i < n; j = i++) {
		const xi = poly[i].x;
		const yi = poly[i].y;
		const xj = poly[j].x;
		const yj = poly[j].y;
		const intersects =
			yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-15) + xi;
		if (intersects) inside = !inside;
	}
	return inside;
}

function minEdgeDist(p: Point2D, poly: Point2D[]): number {
	let best = Infinity;
	for (let i = 0; i < poly.length; i++) {
		const d = pointToSegment(p, poly[i], poly[(i + 1) % poly.length]).dist;
		if (d < best) best = d;
	}
	return best;
}

export function polygonVisualCenter(poly: Point2D[]): Point2D {
	const n = poly.length;
	if (n === 0) return { x: 0, y: 0 };
	if (n < 3) {
		return {
			x: poly.reduce((s, p) => s + p.x, 0) / n,
			y: poly.reduce((s, p) => s + p.y, 0) / n
		};
	}

	// Compute area-weighted centroid
	let area2 = 0;
	let cx = 0;
	let cy = 0;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;

	for (let i = 0; i < n; i++) {
		const p0 = poly[i];
		const p1 = poly[(i + 1) % n];
		const cross = p0.x * p1.y - p1.x * p0.y;
		area2 += cross;
		cx += (p0.x + p1.x) * cross;
		cy += (p0.y + p1.y) * cross;
		if (p0.x < minX) minX = p0.x;
		if (p0.y < minY) minY = p0.y;
		if (p0.x > maxX) maxX = p0.x;
		if (p0.y > maxY) maxY = p0.y;
	}

	const centroid: Point2D =
		Math.abs(area2) > 1e-9
			? { x: cx / (3 * area2), y: cy / (3 * area2) }
			: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };

	const centroidInside = pointInPolygon(centroid, poly);
	const centroidClearance = centroidInside ? minEdgeDist(centroid, poly) : -1;

	// Grid sample inside bounding box to find guaranteed interior pole for concave (L/U) polygons
	const steps = 9;
	let bestPt = centroid;
	let bestDist = centroidClearance;

	for (let gx = 1; gx < steps; gx++) {
		const x = minX + ((maxX - minX) * gx) / steps;
		for (let gy = 1; gy < steps; gy++) {
			const y = minY + ((maxY - minY) * gy) / steps;
			const candidate = { x, y };
			if (!pointInPolygon(candidate, poly)) continue;
			const d = minEdgeDist(candidate, poly);
			if (d > bestDist) {
				bestDist = d;
				bestPt = candidate;
			}
		}
	}

	// Prefer exact geometric centroid when it is inside and nearly as centered as the pole
	if (centroidInside && centroidClearance >= bestDist * 0.85) {
		return centroid;
	}
	return bestPt;
}

// ======================== OPENINGS HELPERS ========================

export function isDoorKind(kind: OpeningKind): boolean {
	return (
		kind === 'door_single' ||
		kind === 'door_double' ||
		kind === 'door_sliding' ||
		kind === 'door_pocket' ||
		kind === 'door_bifold' ||
		kind === 'opening_arch'
	);
}

export function isWindowKind(kind: OpeningKind): boolean {
	return (
		kind === 'window_single' ||
		kind === 'window_double' ||
		kind === 'window_picture' ||
		kind === 'window_bay' ||
		kind === 'window_casement'
	);
}

export function openingLabel(kind: OpeningKind): string {
	switch (kind) {
		case 'door_single':
			return 'Single Swing Door';
		case 'door_double':
			return 'Double French Door';
		case 'door_sliding':
			return 'Sliding Glass Door';
		case 'door_pocket':
			return 'Pocket Door';
		case 'door_bifold':
			return 'Bifold Closet Door';
		case 'opening_arch':
			return 'Cased Arch / Opening';
		case 'window_single':
			return 'Single-Hung Window';
		case 'window_double':
			return 'Double-Hung Window';
		case 'window_picture':
			return 'Picture Window';
		case 'window_bay':
			return 'Bay Window';
		case 'window_casement':
			return 'Casement Window';
	}
}

export function openingWorldGeometry(
	wall: Wall,
	opening: Opening
): {
	start: Point2D;
	end: Point2D;
	center: Point2D;
	angleRad: number;
	normal: Point2D;
	clampedWidth: number;
} {
	const len = wallLength(wall);
	const angleRad = wallAngle(wall);
	const normal = wallNormal(wall);
	if (len < 1e-6) {
		const pt = { x: wall.x1, y: wall.y1 };
		return { start: pt, end: pt, center: pt, angleRad: 0, normal, clampedWidth: 0 };
	}

	const ux = (wall.x2 - wall.x1) / len;
	const uy = (wall.y2 - wall.y1) / len;
	const margin = Math.min(0.08, len * 0.1);
	const clampedWidth = Math.max(0.1, Math.min(opening.width, Math.max(0.1, len - margin * 2)));
	const halfW = clampedWidth / 2;

	const minCenterDist = Math.min(len / 2, halfW + margin * 0.5);
	const maxCenterDist = Math.max(len / 2, len - halfW - margin * 0.5);
	const centerDist = Math.max(minCenterDist, Math.min(maxCenterDist, opening.t * len));

	const center = { x: wall.x1 + ux * centerDist, y: wall.y1 + uy * centerDist };
	const start = { x: center.x - ux * halfW, y: center.y - uy * halfW };
	const end = { x: center.x + ux * halfW, y: center.y + uy * halfW };

	return { start, end, center, angleRad, normal, clampedWidth };
}

// ======================== WALL MITERING ========================

function intersectLines(
	p1: Point2D,
	d1: Point2D,
	p2: Point2D,
	d2: Point2D
): Point2D | null {
	const denom = d1.x * d2.y - d1.y * d2.x;
	if (Math.abs(denom) < 0.08) return null; // nearly parallel
	const dx = p2.x - p1.x;
	const dy = p2.y - p1.y;
	const t = (dx * d2.y - dy * d2.x) / denom;
	return { x: p1.x + d1.x * t, y: p1.y + d1.y * t };
}

function positiveAngle(a: number): number {
	const twoPi = Math.PI * 2;
	return ((a % twoPi) + twoPi) % twoPi;
}

interface OutgoingWallRef {
	wallId: string;
	dir: Point2D; // unit vector pointing AWAY from shared endpoint
	halfThick: number;
	angle: number;
}

export function computeWallPolygons(walls: Wall[]): WallPolygon[] {
	const validWalls = walls.filter((w) => wallLength(w) > 1e-5);
	const polygons: WallPolygon[] = [];

	function findAdjacentAtEndpoint(
		pt: Point2D,
		selfId: string,
		selfDir: Point2D,
		sideNormal: Point2D
	): OutgoingWallRef | null {
		// Determine whether sideNormal is on the CCW (+1) or CW (-1) side of selfDir
		const sideSign = selfDir.x * sideNormal.y - selfDir.y * sideNormal.x >= 0 ? 1 : -1;
		const selfAng = Math.atan2(selfDir.y, selfDir.x);

		let best: OutgoingWallRef | null = null;
		let bestDelta = Infinity;

		for (const other of validWalls) {
			if (other.id === selfId) continue;
			const len = wallLength(other);
			const dStart = Math.hypot(other.x1 - pt.x, other.y1 - pt.y);
			const dEnd = Math.hypot(other.x2 - pt.x, other.y2 - pt.y);
			if (dStart > SNAP_TOL && dEnd > SNAP_TOL) continue;

			let dir: Point2D;
			if (dStart <= dEnd) {
				dir = { x: (other.x2 - other.x1) / len, y: (other.y2 - other.y1) / len };
			} else {
				dir = { x: (other.x1 - other.x2) / len, y: (other.y1 - other.y2) / len };
			}

			const otherAng = Math.atan2(dir.y, dir.x);
			const delta =
				sideSign > 0 ? positiveAngle(otherAng - selfAng) : positiveAngle(selfAng - otherAng);

			if (delta > 1e-4 && delta < bestDelta) {
				bestDelta = delta;
				best = {
					wallId: other.id,
					dir,
					halfThick: Math.max(0.02, other.thickness * 0.5),
					angle: otherAng
				};
			}
		}

		return best;
	}

	function miterCorner(
		endpoint: Point2D,
		selfId: string,
		selfDir: Point2D,
		selfHalfThick: number,
		sideNormal: Point2D
	): Point2D {
		const fallback: Point2D = {
			x: endpoint.x + sideNormal.x * selfHalfThick,
			y: endpoint.y + sideNormal.y * selfHalfThick
		};

		const adj = findAdjacentAtEndpoint(endpoint, selfId, selfDir, sideNormal);
		if (!adj) return fallback;

		const sideSign = selfDir.x * sideNormal.y - selfDir.y * sideNormal.x >= 0 ? 1 : -1;
		// Normal of adj facing the same wedge between selfDir and adj.dir
		const adjNormal: Point2D =
			sideSign > 0 ? { x: adj.dir.y, y: -adj.dir.x } : { x: -adj.dir.y, y: adj.dir.x };

		const pOther: Point2D = {
			x: endpoint.x + adjNormal.x * adj.halfThick,
			y: endpoint.y + adjNormal.y * adj.halfThick
		};

		const hit = intersectLines(fallback, selfDir, pOther, adj.dir);
		if (!hit || !Number.isFinite(hit.x) || !Number.isFinite(hit.y)) {
			return fallback;
		}

		// Clamp extreme acute miters so narrow angles never spike
		const maxMiter = Math.max(selfHalfThick, adj.halfThick) * 2.5;
		if (dist(hit, endpoint) > maxMiter) {
			return fallback;
		}
		return hit;
	}

	for (const w of walls) {
		const len = wallLength(w);
		const angleRad = wallAngle(w);
		const halfT = Math.max(0.02, w.thickness * 0.5);

		if (len <= 1e-5) {
			const pt = { x: w.x1, y: w.y1 };
			polygons.push({
				wallId: w.id,
				exterior: w.exterior,
				corners: [pt, pt, pt, pt],
				lengthM: 0,
				angleRad: 0
			});
			continue;
		}

		const ux = (w.x2 - w.x1) / len;
		const uy = (w.y2 - w.y1) / len;
		const leftN: Point2D = { x: -uy, y: ux };
		const rightN: Point2D = { x: uy, y: -ux };

		const startPt: Point2D = { x: w.x1, y: w.y1 };
		const endPt: Point2D = { x: w.x2, y: w.y2 };
		const startDir: Point2D = { x: ux, y: uy };
		const endDir: Point2D = { x: -ux, y: -uy };

		const c0 = miterCorner(startPt, w.id, startDir, halfT, leftN);
		const c1 = miterCorner(endPt, w.id, endDir, halfT, leftN);
		const c2 = miterCorner(endPt, w.id, endDir, halfT, rightN);
		const c3 = miterCorner(startPt, w.id, startDir, halfT, rightN);

		polygons.push({
			wallId: w.id,
			exterior: w.exterior,
			corners: [c0, c1, c2, c3],
			lengthM: len,
			angleRad
		});
	}

	return polygons;
}

// ======================== PLANAR HALF-EDGE ROOM DETECTOR ========================

function segmentIntersection(
	a: Point2D,
	b: Point2D,
	c: Point2D,
	d: Point2D
): { t: number; u: number; point: Point2D } | null {
	const rX = b.x - a.x;
	const rY = b.y - a.y;
	const sX = d.x - c.x;
	const sY = d.y - c.y;
	const denom = rX * sY - rY * sX;
	if (Math.abs(denom) < 1e-9) return null;

	const qpX = c.x - a.x;
	const qpY = c.y - a.y;
	const t = (qpX * sY - qpY * sX) / denom;
	const u = (qpX * rY - qpY * rX) / denom;

	if (t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4) {
		return { t, u, point: { x: a.x + rX * t, y: a.y + rY * t } };
	}
	return null;
}

export function detectRooms(walls: Wall[], overrides: RoomOverride[]): DetectedRoom[] {
	const validWalls = walls.filter((w) => wallLength(w) > 1e-4);
	if (validWalls.length < 3) return [];

	// 1. Merge/snap endpoints within SNAP_TOL
	const nodes: Point2D[] = [];
	function getOrAddNode(p: Point2D): number {
		for (let i = 0; i < nodes.length; i++) {
			if (Math.hypot(nodes[i].x - p.x, nodes[i].y - p.y) <= SNAP_TOL) {
				return i;
			}
		}
		nodes.push({ x: p.x, y: p.y });
		return nodes.length - 1;
	}

	interface Seg {
		a: number;
		b: number;
		splits: Array<{ t: number; nodeIdx: number }>;
	}

	const segments: Seg[] = [];
	for (const w of validWalls) {
		const a = getOrAddNode({ x: w.x1, y: w.y1 });
		const b = getOrAddNode({ x: w.x2, y: w.y2 });
		if (a !== b) {
			segments.push({ a, b, splits: [] });
		}
	}

	// 2. Planarize: split at T-junctions (existing nodes on segments) and segment-segment crossings
	const initialNodeCount = nodes.length;
	for (const seg of segments) {
		const pa = nodes[seg.a];
		const pb = nodes[seg.b];
		for (let nIdx = 0; nIdx < initialNodeCount; nIdx++) {
			if (nIdx === seg.a || nIdx === seg.b) continue;
			const res = pointToSegment(nodes[nIdx], pa, pb);
			if (res.dist <= SNAP_TOL && res.t > 1e-4 && res.t < 1 - 1e-4) {
				seg.splits.push({ t: res.t, nodeIdx: nIdx });
			}
		}
	}

	for (let i = 0; i < segments.length; i++) {
		for (let j = i + 1; j < segments.length; j++) {
			const s1 = segments[i];
			const s2 = segments[j];
			if (s1.a === s2.a || s1.a === s2.b || s1.b === s2.a || s1.b === s2.b) continue;
			const hit = segmentIntersection(nodes[s1.a], nodes[s1.b], nodes[s2.a], nodes[s2.b]);
			if (hit) {
				const nIdx = getOrAddNode(hit.point);
				s1.splits.push({ t: hit.t, nodeIdx: nIdx });
				s2.splits.push({ t: hit.u, nodeIdx: nIdx });
			}
		}
	}

	// 3. Emit deduplicated undirected edges
	const edgeKeys = new Set<string>();
	const adj = new Map<number, Set<number>>();

	function addEdge(u: number, v: number): void {
		if (u === v) return;
		const key = u < v ? `${u}:${v}` : `${v}:${u}`;
		if (edgeKeys.has(key)) return;
		edgeKeys.add(key);
		if (!adj.has(u)) adj.set(u, new Set());
		if (!adj.has(v)) adj.set(v, new Set());
		adj.get(u)!.add(v);
		adj.get(v)!.add(u);
	}

	for (const seg of segments) {
		seg.splits.sort((x, y) => x.t - y.t);
		let prev = seg.a;
		for (const sp of seg.splits) {
			addEdge(prev, sp.nodeIdx);
			prev = sp.nodeIdx;
		}
		addEdge(prev, seg.b);
	}

	// 4. Recursively prune degree <= 1 dangling walls
	const pruneQueue: number[] = [];
	for (const [v, nbrs] of adj.entries()) {
		if (nbrs.size <= 1) pruneQueue.push(v);
	}
	while (pruneQueue.length > 0) {
		const v = pruneQueue.pop()!;
		const nbrs = adj.get(v);
		if (!nbrs) continue;
		for (const nb of nbrs) {
			const nbSet = adj.get(nb);
			if (nbSet) {
				nbSet.delete(v);
				if (nbSet.size <= 1) pruneQueue.push(nb);
			}
		}
		adj.delete(v);
	}

	// 5. Build directed half-edges sorted by outgoing angle around each vertex
	interface HalfEdge {
		id: number;
		from: number;
		to: number;
		angle: number;
		twin: number;
	}

	const halfEdges: HalfEdge[] = [];
	const outgoing = new Map<number, number[]>();
	const edgeLookup = new Map<string, number>();

	for (const [u, nbrs] of adj.entries()) {
		for (const v of nbrs) {
			if (u >= v) continue;
			const id1 = halfEdges.length;
			const id2 = id1 + 1;
			const pu = nodes[u];
			const pv = nodes[v];
			halfEdges.push({
				id: id1,
				from: u,
				to: v,
				angle: Math.atan2(pv.y - pu.y, pv.x - pu.x),
				twin: id2
			});
			halfEdges.push({
				id: id2,
				from: v,
				to: u,
				angle: Math.atan2(pu.y - pv.y, pu.x - pv.x),
				twin: id1
			});
			edgeLookup.set(`${u}->${v}`, id1);
			edgeLookup.set(`${v}->${u}`, id2);

			if (!outgoing.has(u)) outgoing.set(u, []);
			if (!outgoing.has(v)) outgoing.set(v, []);
			outgoing.get(u)!.push(id1);
			outgoing.get(v)!.push(id2);
		}
	}

	const posInOutgoing = new Int32Array(halfEdges.length);
	for (const list of outgoing.values()) {
		list.sort((a, b) => halfEdges[a].angle - halfEdges[b].angle);
		for (let i = 0; i < list.length; i++) {
			posInOutgoing[list[i]] = i;
		}
	}

	// 6. Walk minimal cycles (turning sharply left -> bounded interior faces have positive signed area)
	const visited = new Uint8Array(halfEdges.length);
	interface RawFace {
		polygon: Point2D[];
		areaSqM: number;
		perimeterM: number;
		centroid: Point2D;
	}
	const rawFaces: RawFace[] = [];

	for (let startId = 0; startId < halfEdges.length; startId++) {
		if (visited[startId]) continue;

		const cycleNodeIds: number[] = [];
		let curr = startId;
		let steps = 0;
		let closed = false;

		while (steps <= halfEdges.length + 1) {
			if (visited[curr]) {
				closed = curr === startId;
				break;
			}
			visited[curr] = 1;
			const he = halfEdges[curr];
			cycleNodeIds.push(he.from);

			const outList = outgoing.get(he.to);
			if (!outList || outList.length === 0) break;
			const twinIdx = posInOutgoing[he.twin];
			const nextIdx = (twinIdx - 1 + outList.length) % outList.length;
			curr = outList[nextIdx];
			steps++;
		}

		if (!closed || cycleNodeIds.length < 3) continue;

		const poly = cycleNodeIds.map((idx) => ({ x: nodes[idx].x, y: nodes[idx].y }));
		const signedArea = polygonSignedArea(poly);

		// Bounded interior faces have positive signed area; unbounded exterior boundary has negative area
		if (signedArea <= MIN_ROOM_AREA_SQM) continue;

		rawFaces.push({
			polygon: poly,
			areaSqM: signedArea,
			perimeterM: polygonPerimeter(poly),
			centroid: polygonVisualCenter(poly)
		});
	}

	// Sort deterministically top-to-bottom, left-to-right
	rawFaces.sort((a, b) => {
		const rowA = Math.round(a.centroid.y * 2);
		const rowB = Math.round(b.centroid.y * 2);
		if (rowA !== rowB) return rowA - rowB;
		return a.centroid.x - b.centroid.x;
	});

	// 7. Match detected rooms against RoomOverride[]
	const claimedOverrides = new Set<number>();
	const matchedOverrideIdx: Array<number | null> = new Array(rawFaces.length).fill(null);

	// Pass 1: anchor inside polygon
	for (let i = 0; i < rawFaces.length; i++) {
		const face = rawFaces[i];
		let bestIdx: number | null = null;
		let bestD = Infinity;
		for (let j = 0; j < overrides.length; j++) {
			if (claimedOverrides.has(j)) continue;
			if (!pointInPolygon(overrides[j].anchor, face.polygon)) continue;
			const d = dist(overrides[j].anchor, face.centroid);
			if (d < bestD) {
				bestD = d;
				bestIdx = j;
			}
		}
		if (bestIdx !== null) {
			claimedOverrides.add(bestIdx);
			matchedOverrideIdx[i] = bestIdx;
		}
	}

	// Pass 2: nearest unclaimed override within 1.5m
	for (let i = 0; i < rawFaces.length; i++) {
		if (matchedOverrideIdx[i] !== null) continue;
		const face = rawFaces[i];
		let bestIdx: number | null = null;
		let bestD = 1.5;
		for (let j = 0; j < overrides.length; j++) {
			if (claimedOverrides.has(j)) continue;
			const d = dist(overrides[j].anchor, face.centroid);
			if (d <= bestD) {
				bestD = d;
				bestIdx = j;
			}
		}
		if (bestIdx !== null) {
			claimedOverrides.add(bestIdx);
			matchedOverrideIdx[i] = bestIdx;
		}
	}

	return rawFaces.map((face, idx) => {
		const ovIdx = matchedOverrideIdx[idx];
		const ov = ovIdx !== null ? overrides[ovIdx] : null;
		const centroidKey =
			ov?.centroidKey ??
			`r_${Math.round(face.centroid.x * 10)}_${Math.round(face.centroid.y * 10)}`;
		const floorMaterial: FloorMaterial = ov?.floorMaterial ?? 'hardwood';
		const fillColor =
			ov?.color ??
			(ov ? FLOOR_MATERIAL_COLORS[floorMaterial] : DEFAULT_ROOM_COLORS[idx % DEFAULT_ROOM_COLORS.length]);

		return {
			id: `room_${idx + 1}`,
			centroidKey,
			name: ov?.name ?? `Room ${idx + 1}`,
			polygon: face.polygon,
			areaSqM: face.areaSqM,
			perimeterM: face.perimeterM,
			centroid: face.centroid,
			floorMaterial,
			fillColor
		};
	});
}

// ======================== TAKEOFF & BOUNDS ========================

export function computeTakeoff(plan: FloorPlan, rooms: DetectedRoom[]): MaterialTakeoff {
	const wallMap = new Map<string, Wall>(plan.walls.map((w) => [w.id, w]));

	let exteriorWallLengthM = 0;
	let interiorWallLengthM = 0;
	let exteriorWallHalfAreaSqM = 0;

	// Track openings per wall for drywall deduction
	const openingsByWall = new Map<string, Opening[]>();
	for (const op of plan.openings) {
		const list = openingsByWall.get(op.wallId) ?? [];
		list.push(op);
		openingsByWall.set(op.wallId, list);
	}

	let rawDrywallSqM = 0;

	for (const w of plan.walls) {
		const len = wallLength(w);
		if (w.exterior) {
			exteriorWallLengthM += len;
			exteriorWallHalfAreaSqM += len * w.thickness * 0.5;
		} else {
			interiorWallLengthM += len;
		}

		// Drywall: both sides of interior walls + inside face of exterior walls minus openings
		const sides = w.exterior ? 1 : 2;
		const grossFaceSqM = len * w.height;
		const wallOpenings = openingsByWall.get(w.id) ?? [];
		const openingSqM = wallOpenings.reduce((s, o) => s + o.width * o.height, 0);
		rawDrywallSqM += Math.max(0, grossFaceSqM - openingSqM) * sides;
	}

	const totalWallLengthM = exteriorWallLengthM + interiorWallLengthM;
	const totalNetAreaSqM = rooms.reduce((s, r) => s + r.areaSqM, 0);
	const totalGrossAreaSqM = totalNetAreaSqM + exteriorWallHalfAreaSqM;

	const drywallAreaSqM = rawDrywallSqM * 1.1; // +10% waste
	const drywallSheets4x8 =
		rawDrywallSqM > 0 ? Math.ceil(drywallAreaSqM / DRYWALL_SHEET_SQM) : 0;

	// 2-coat paint at 350 sq ft / gallon
	const paintSqFtTwoCoats = rawDrywallSqM * SQ_FEET_PER_SQ_METER * 2;
	const paintGallonsTwoCoats = paintSqFtTwoCoats > 0 ? Math.ceil(paintSqFtTwoCoats / 350) : 0;

	// Door & Window schedules
	const doorOpenings = plan.openings
		.filter((o) => isDoorKind(o.kind))
		.slice()
		.sort((a, b) => {
			if (a.tag && b.tag) return a.tag.localeCompare(b.tag, undefined, { numeric: true });
			if (a.wallId !== b.wallId) return a.wallId.localeCompare(b.wallId);
			return a.t - b.t;
		});

	const windowOpenings = plan.openings
		.filter((o) => isWindowKind(o.kind))
		.slice()
		.sort((a, b) => {
			if (a.tag && b.tag) return a.tag.localeCompare(b.tag, undefined, { numeric: true });
			if (a.wallId !== b.wallId) return a.wallId.localeCompare(b.wallId);
			return a.t - b.t;
		});

	const doorSchedule: DoorScheduleItem[] = doorOpenings.map((o, i) => ({
		tag: o.tag && o.tag.trim() ? o.tag : `D${i + 1}`,
		openingId: o.id,
		kind: o.kind,
		typeLabel: openingLabel(o.kind),
		widthM: o.width,
		heightM: o.height,
		wallId: o.wallId
	}));

	const windowSchedule: WindowScheduleItem[] = windowOpenings.map((o, i) => ({
		tag: o.tag && o.tag.trim() ? o.tag : `W${i + 1}`,
		openingId: o.id,
		kind: o.kind,
		typeLabel: openingLabel(o.kind),
		widthM: o.width,
		heightM: o.height,
		sillHeightM: o.sillHeight,
		wallId: o.wallId
	}));

	// Baseboard LF: room perimeters minus door widths (2x for interior doors, 1x for exterior doors)
	const totalRoomPerim = rooms.reduce((s, r) => s + r.perimeterM, 0);
	const doorDeduction = doorOpenings.reduce((s, o) => {
		const w = wallMap.get(o.wallId);
		const mult = w && w.exterior ? 1 : 2;
		return s + o.width * mult;
	}, 0);
	const baseboardLengthM = Math.max(0, totalRoomPerim - doorDeduction);

	const flooringSqMWithWaste = totalNetAreaSqM * 1.1;

	return {
		totalNetAreaSqM,
		totalGrossAreaSqM,
		exteriorWallLengthM,
		interiorWallLengthM,
		totalWallLengthM,
		drywallAreaSqM,
		drywallSheets4x8,
		paintGallonsTwoCoats,
		baseboardLengthM,
		flooringSqMWithWaste,
		roomCount: rooms.length,
		doorCount: doorSchedule.length,
		windowCount: windowSchedule.length,
		fixtureCount: plan.fixtures.length,
		doorSchedule,
		windowSchedule
	};
}

export function computeBounds(plan: FloorPlan): PlanBounds {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;

	function expand(x: number, y: number): void {
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}

	for (const w of plan.walls) {
		const pad = w.thickness * 0.5;
		expand(Math.min(w.x1, w.x2) - pad, Math.min(w.y1, w.y2) - pad);
		expand(Math.max(w.x1, w.x2) + pad, Math.max(w.y1, w.y2) + pad);
	}

	for (const f of plan.fixtures) {
		const r = Math.hypot(f.width, f.depth) * 0.5;
		expand(f.x - r, f.y - r);
		expand(f.x + r, f.y + r);
	}

	if (!Number.isFinite(minX)) {
		return {
			minX: 0,
			minY: 0,
			maxX: 12,
			maxY: 9,
			width: 12,
			height: 9,
			centerX: 6,
			centerY: 4.5
		};
	}

	const width = Math.max(0.5, maxX - minX);
	const height = Math.max(0.5, maxY - minY);
	return {
		minX,
		minY,
		maxX,
		maxY,
		width,
		height,
		centerX: (minX + maxX) * 0.5,
		centerY: (minY + maxY) * 0.5
	};
}

export function computePlan(plan: FloorPlan): ComputedPlan {
	const rooms = detectRooms(plan.walls, plan.rooms);
	const wallPolygons = computeWallPolygons(plan.walls);
	const takeoff = computeTakeoff(plan, rooms);
	const bounds = computeBounds(plan);
	return { rooms, wallPolygons, takeoff, bounds };
}

// ======================== SNAPPING & ROOM BOX GENERATOR ========================

export function snapPoint(
	raw: Point2D,
	walls: Wall[],
	opts: {
		gridSnap: boolean;
		gridStep: number;
		endpointSnap: boolean;
		orthoFrom?: Point2D;
		orthoSnap: boolean;
		snapRadius: number;
	}
): {
	point: Point2D;
	snappedTo: 'endpoint' | 'wall' | 'ortho' | 'grid' | 'none';
	guideLines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
} {
	const guideLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
	const radius = Math.max(0.01, opts.snapRadius);

	// 1. Endpoint snap (highest priority)
	if (opts.endpointSnap && walls.length > 0) {
		let bestEp: Point2D | null = null;
		let bestD = radius;
		for (const w of walls) {
			const p1 = { x: w.x1, y: w.y1 };
			const p2 = { x: w.x2, y: w.y2 };
			const d1 = dist(raw, p1);
			if (d1 <= bestD) {
				bestD = d1;
				bestEp = p1;
			}
			const d2 = dist(raw, p2);
			if (d2 <= bestD) {
				bestD = d2;
				bestEp = p2;
			}
		}
		if (bestEp) {
			return { point: bestEp, snappedTo: 'endpoint', guideLines };
		}

		// 2. Wall segment snap (T-junction)
		let bestWallPt: Point2D | null = null;
		let bestWallD = radius * 0.85;
		for (const w of walls) {
			const res = pointToSegment(raw, { x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 });
			if (res.dist <= bestWallD) {
				bestWallD = res.dist;
				bestWallPt = res.closest;
			}
		}
		if (bestWallPt) {
			return { point: bestWallPt, snappedTo: 'wall', guideLines };
		}
	}

	let candidate: Point2D = { x: raw.x, y: raw.y };
	let snappedTo: 'endpoint' | 'wall' | 'ortho' | 'grid' | 'none' = 'none';

	// 3. Ortho snap (horizontal / vertical alignment from orthoFrom)
	if (opts.orthoSnap && opts.orthoFrom) {
		const dx = Math.abs(candidate.x - opts.orthoFrom.x);
		const dy = Math.abs(candidate.y - opts.orthoFrom.y);
		if (dx <= radius && dx <= dy) {
			candidate = { x: opts.orthoFrom.x, y: candidate.y };
			snappedTo = 'ortho';
			guideLines.push({
				x1: opts.orthoFrom.x,
				y1: opts.orthoFrom.y,
				x2: candidate.x,
				y2: candidate.y
			});
		} else if (dy <= radius && dy < dx) {
			candidate = { x: candidate.x, y: opts.orthoFrom.y };
			snappedTo = 'ortho';
			guideLines.push({
				x1: opts.orthoFrom.x,
				y1: opts.orthoFrom.y,
				x2: candidate.x,
				y2: candidate.y
			});
		}
	}

	// 4. Grid snap (respecting ortho axis if already snapped)
	if (opts.gridSnap && opts.gridStep > 0) {
		const step = opts.gridStep;
		const gx = Math.round(candidate.x / step) * step;
		const gy = Math.round(candidate.y / step) * step;
		if (snappedTo === 'ortho' && opts.orthoFrom) {
			if (candidate.x === opts.orthoFrom.x) {
				candidate = { x: candidate.x, y: gy };
			} else {
				candidate = { x: gx, y: candidate.y };
			}
		} else {
			candidate = { x: gx, y: gy };
			snappedTo = 'grid';
		}
	}

	return { point: candidate, snappedTo, guideLines };
}

export function generateRoomBoxWalls(opts: {
	shape: 'rectangle' | 'l_shape';
	widthM: number;
	depthM: number;
	cutWidthM?: number;
	cutDepthM?: number;
	originX?: number;
	originY?: number;
	exterior?: boolean;
}): Wall[] {
	const ox = opts.originX ?? 0;
	const oy = opts.originY ?? 0;
	const w = Math.max(0.5, opts.widthM);
	const d = Math.max(0.5, opts.depthM);
	const exterior = opts.exterior ?? true;
	const thickness = exterior ? 0.1524 : 0.1143;
	const height = 2.7432;
	const prefix = `w_box_${Date.now().toString(36)}`;

	const pts: Point2D[] =
		opts.shape === 'l_shape'
			? (() => {
					const cw = Math.max(0.3, Math.min(w - 0.3, opts.cutWidthM ?? w * 0.4));
					const cd = Math.max(0.3, Math.min(d - 0.3, opts.cutDepthM ?? d * 0.4));
					return [
						{ x: ox, y: oy },
						{ x: ox + w - cw, y: oy },
						{ x: ox + w - cw, y: oy + cd },
						{ x: ox + w, y: oy + cd },
						{ x: ox + w, y: oy + d },
						{ x: ox, y: oy + d }
					];
				})()
			: [
					{ x: ox, y: oy },
					{ x: ox + w, y: oy },
					{ x: ox + w, y: oy + d },
					{ x: ox, y: oy + d }
				];

	return pts.map((p, i) => {
		const next = pts[(i + 1) % pts.length];
		return {
			id: `${prefix}_${i + 1}`,
			x1: p.x,
			y1: p.y,
			x2: next.x,
			y2: next.y,
			thickness,
			height,
			exterior,
			material: 'drywall'
		};
	});
}
