import type {
	FloorMaterial,
	Opening,
	OpeningKind,
	RoomOverride,
	Wall
} from '#lib/cad/types.js';

export interface RawTracedWall {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	exterior?: boolean;
}

export interface RawTracedOpening {
	x: number;
	y: number;
	kind?: string;
	widthNorm?: number;
}

export interface RawTracedRoom {
	name: string;
	x: number;
	y: number;
}

export interface TracedPlanInput {
	walls?: RawTracedWall[];
	openings?: RawTracedOpening[];
	rooms?: RawTracedRoom[];
}

interface SegWork {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	exterior: boolean;
	axis: 'h' | 'v' | 'd';
}

const ANGLE_SNAP_DEG = 12;
const ENDPOINT_CLUSTER_M = 0.25;
const MIN_WALL_LENGTH_M = 0.3;
const DUPLICATE_TOL_M = 0.15;

const DEFAULT_EXTERIOR_THICKNESS_M = 0.1524; // 6"
const DEFAULT_INTERIOR_THICKNESS_M = 0.1143; // 4.5"
const DEFAULT_WALL_HEIGHT_M = 2.7432; // 9'-0"

function clamp(v: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, v));
}

function round4(v: number): number {
	return Math.round(v * 10000) / 10000;
}

function isFiniteNum(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v);
}

function normalizeOpeningKind(rawKind?: string): OpeningKind {
	const k = (rawKind || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
	switch (k) {
		case 'door_single':
		case 'door':
		case 'entry_door':
		case 'interior_door':
			return 'door_single';
		case 'door_double':
		case 'double_door':
		case 'french_door':
			return 'door_double';
		case 'door_sliding':
		case 'sliding_door':
		case 'sliding':
		case 'patio_door':
			return 'door_sliding';
		case 'door_pocket':
		case 'pocket_door':
			return 'door_pocket';
		case 'door_bifold':
		case 'bifold_door':
		case 'closet_door':
			return 'door_bifold';
		case 'opening_arch':
		case 'arch':
		case 'archway':
		case 'opening':
		case 'cased_opening':
			return 'opening_arch';
		case 'window_double':
		case 'double_window':
			return 'window_double';
		case 'window_picture':
		case 'picture_window':
			return 'window_picture';
		case 'window_bay':
		case 'bay_window':
			return 'window_bay';
		case 'window_casement':
		case 'casement_window':
			return 'window_casement';
		case 'window_single':
		case 'window':
			return 'window_single';
		default:
			if (k.includes('window')) return 'window_single';
			if (k.includes('arch')) return 'opening_arch';
			if (k.includes('slide') || k.includes('sliding')) return 'door_sliding';
			if (k.includes('double')) return 'door_double';
			return 'door_single';
	}
}

function isWindowKind(kind: OpeningKind): boolean {
	return kind.startsWith('window_');
}

function inferFloorMaterial(roomName: string): FloorMaterial {
	const n = roomName.toLowerCase();
	if (
		n.includes('bath') ||
		n.includes('powder') ||
		n.includes('toilet') ||
		n.includes('wc') ||
		n.includes('kitchen') ||
		n.includes('laundry') ||
		n.includes('mud') ||
		n.includes('utility')
	) {
		return 'tile';
	}
	if (n.includes('garage') || n.includes('patio') || n.includes('porch') || n.includes('basement')) {
		return 'concrete';
	}
	if (n.includes('bed') || n.includes('master') || n.includes('primary') || n.includes('closet')) {
		return 'carpet';
	}
	if (n.includes('yard') || n.includes('lawn') || n.includes('garden')) {
		return 'grass';
	}
	return 'hardwood';
}

function projectPointToSegment(
	px: number,
	py: number,
	x1: number,
	y1: number,
	x2: number,
	y2: number
): { t: number; dist: number } {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const lenSq = dx * dx + dy * dy;
	if (lenSq < 1e-9) {
		return { t: 0.5, dist: Math.hypot(px - x1, py - y1) };
	}
	const rawT = ((px - x1) * dx + (py - y1) * dy) / lenSq;
	const clampedT = clamp(rawT, 0, 1);
	const projX = x1 + clampedT * dx;
	const projY = y1 + clampedT * dy;
	return { t: rawT, dist: Math.hypot(px - projX, py - projY) };
}

export function orthogonalizeTracedPlan(
	raw: TracedPlanInput,
	targetWidthM: number,
	targetHeightM?: number
): { walls: Wall[]; openings: Opening[]; rooms: RoomOverride[] } {
	const widthM = isFiniteNum(targetWidthM) && targetWidthM > 0 ? clamp(targetWidthM, 2, 100) : 12;
	const heightM =
		isFiniteNum(targetHeightM) && targetHeightM > 0
			? clamp(targetHeightM, 2, 100)
			: widthM * 0.75;

	// 1. Scale raw walls to meters and snap near-orthogonal angles (within 12 deg)
	const segments: SegWork[] = [];
	for (const rw of raw.walls ?? []) {
		if (
			!rw ||
			!isFiniteNum(rw.x1) ||
			!isFiniteNum(rw.y1) ||
			!isFiniteNum(rw.x2) ||
			!isFiniteNum(rw.y2)
		) {
			continue;
		}
		let x1 = rw.x1 * widthM;
		let y1 = rw.y1 * heightM;
		let x2 = rw.x2 * widthM;
		let y2 = rw.y2 * heightM;

		const dx = x2 - x1;
		const dy = y2 - y1;
		const len = Math.hypot(dx, dy);
		if (len < 0.05) continue;

		const absAngleDeg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
		let axis: 'h' | 'v' | 'd' = 'd';
		if (absAngleDeg <= ANGLE_SNAP_DEG) {
			const midY = (y1 + y2) / 2;
			y1 = midY;
			y2 = midY;
			axis = 'h';
		} else if (absAngleDeg >= 90 - ANGLE_SNAP_DEG) {
			const midX = (x1 + x2) / 2;
			x1 = midX;
			x2 = midX;
			axis = 'v';
		}

		segments.push({
			x1,
			y1,
			x2,
			y2,
			exterior: Boolean(rw.exterior),
			axis
		});
	}

	// 2. Cluster endpoints within 0.25m using union-find
	interface EndpointRef {
		segIdx: number;
		end: 1 | 2;
		x: number;
		y: number;
		axis: 'h' | 'v' | 'd';
	}
	const endpoints: EndpointRef[] = [];
	for (let i = 0; i < segments.length; i++) {
		const s = segments[i];
		endpoints.push({ segIdx: i, end: 1, x: s.x1, y: s.y1, axis: s.axis });
		endpoints.push({ segIdx: i, end: 2, x: s.x2, y: s.y2, axis: s.axis });
	}

	const parent = endpoints.map((_, i) => i);
	function find(i: number): number {
		let r = i;
		while (parent[r] !== r) r = parent[r];
		while (parent[i] !== r) {
			const next = parent[i];
			parent[i] = r;
			i = next;
		}
		return r;
	}
	function union(a: number, b: number): void {
		const ra = find(a);
		const rb = find(b);
		if (ra !== rb) parent[rb] = ra;
	}

	for (let i = 0; i < endpoints.length; i++) {
		for (let j = i + 1; j < endpoints.length; j++) {
			const dist = Math.hypot(endpoints[i].x - endpoints[j].x, endpoints[i].y - endpoints[j].y);
			if (dist <= ENDPOINT_CLUSTER_M) {
				union(i, j);
			}
		}
	}

	const clusters = new Map<number, EndpointRef[]>();
	for (let i = 0; i < endpoints.length; i++) {
		const root = find(i);
		const list = clusters.get(root);
		if (list) list.push(endpoints[i]);
		else clusters.set(root, [endpoints[i]]);
	}

	for (const members of clusters.values()) {
		let sumX = 0;
		let sumY = 0;
		let hSumY = 0;
		let hCount = 0;
		let vSumX = 0;
		let vCount = 0;

		for (const ep of members) {
			sumX += ep.x;
			sumY += ep.y;
			if (ep.axis === 'h') {
				hSumY += ep.y;
				hCount++;
			} else if (ep.axis === 'v') {
				vSumX += ep.x;
				vCount++;
			}
		}

		let cx = sumX / members.length;
		let cy = sumY / members.length;

		// When horizontal and vertical walls meet at a corner, snap to their exact
		// orthogonal intersection if it stays within the cluster tolerance.
		if (hCount > 0 && vCount > 0) {
			const ix = vSumX / vCount;
			const iy = hSumY / hCount;
			if (Math.hypot(ix - cx, iy - cy) <= ENDPOINT_CLUSTER_M) {
				cx = ix;
				cy = iy;
			}
		}

		for (const ep of members) {
			const seg = segments[ep.segIdx];
			if (ep.end === 1) {
				seg.x1 = cx;
				seg.y1 = cy;
			} else {
				seg.x2 = cx;
				seg.y2 = cy;
			}
		}
	}

	// 3. Filter micro-segments (< 0.3m) and deduplicate overlapping segments
	const filtered: SegWork[] = [];
	for (const seg of segments) {
		const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
		if (len < MIN_WALL_LENGTH_M) continue;

		const dupIdx = filtered.findIndex((existing) => {
			const sameDir =
				Math.hypot(existing.x1 - seg.x1, existing.y1 - seg.y1) <= DUPLICATE_TOL_M &&
				Math.hypot(existing.x2 - seg.x2, existing.y2 - seg.y2) <= DUPLICATE_TOL_M;
			const revDir =
				Math.hypot(existing.x1 - seg.x2, existing.y1 - seg.y2) <= DUPLICATE_TOL_M &&
				Math.hypot(existing.x2 - seg.x1, existing.y2 - seg.y1) <= DUPLICATE_TOL_M;
			return sameDir || revDir;
		});

		if (dupIdx >= 0) {
			// Preserve exterior flag if either duplicate is exterior
			if (seg.exterior) filtered[dupIdx].exterior = true;
			continue;
		}
		filtered.push(seg);
	}

	// 4. Build clean Wall[] objects
	const walls: Wall[] = filtered.map((seg, idx) => ({
		id: `wall_trace_${idx + 1}`,
		x1: round4(seg.x1),
		y1: round4(seg.y1),
		x2: round4(seg.x2),
		y2: round4(seg.y2),
		thickness: seg.exterior ? DEFAULT_EXTERIOR_THICKNESS_M : DEFAULT_INTERIOR_THICKNESS_M,
		height: DEFAULT_WALL_HEIGHT_M,
		exterior: seg.exterior,
		material: 'drywall'
	}));

	// 5. Attach openings onto nearest valid wall with t in [0.1, 0.9]
	const openings: Opening[] = [];
	const maxSnapDist = Math.max(0.6, widthM * 0.08);
	let doorSeq = 1;
	let windowSeq = 1;

	if (walls.length > 0) {
		for (let i = 0; i < (raw.openings ?? []).length; i++) {
			const ro = raw.openings![i];
			if (!ro || !isFiniteNum(ro.x) || !isFiniteNum(ro.y)) continue;

			const ox = ro.x * widthM;
			const oy = ro.y * heightM;

			let bestWall: Wall | null = null;
			let bestDist = Infinity;
			let bestT = 0.5;

			for (const w of walls) {
				const { t, dist } = projectPointToSegment(ox, oy, w.x1, w.y1, w.x2, w.y2);
				if (dist < bestDist) {
					bestDist = dist;
					bestWall = w;
					bestT = t;
				}
			}

			if (!bestWall || bestDist > maxSnapDist) continue;

			const wallLen = Math.hypot(bestWall.x2 - bestWall.x1, bestWall.y2 - bestWall.y1);
			const kind = normalizeOpeningKind(ro.kind);
			const isWin = isWindowKind(kind);

			const defaultWidth = isWin ? 1.2192 : kind === 'door_double' || kind === 'door_sliding' ? 1.524 : 0.9144;
			const rawWidth =
				isFiniteNum(ro.widthNorm) && ro.widthNorm > 0 ? ro.widthNorm * widthM : defaultWidth;
			const width = round4(clamp(rawWidth, 0.5, Math.max(0.5, Math.min(3.0, wallLen * 0.7))));

			const tag = isWin ? `W${windowSeq++}` : `D${doorSeq++}`;
			openings.push({
				id: `opening_trace_${openings.length + 1}`,
				wallId: bestWall.id,
				kind,
				t: round4(clamp(bestT, 0.1, 0.9)),
				width,
				height: isWin ? 1.2192 : 2.032,
				sillHeight: isWin ? 0.9144 : 0,
				swingDir: 1,
				swingSide: 1,
				tag
			});
		}
	}

	// 6. Map rooms to clean RoomOverride[] anchors
	const rooms: RoomOverride[] = [];
	const seenKeys = new Set<string>();
	for (const rr of raw.rooms ?? []) {
		if (!rr || typeof rr.name !== 'string' || !isFiniteNum(rr.x) || !isFiniteNum(rr.y)) continue;
		const name = rr.name.trim().slice(0, 60);
		if (!name) continue;
		const ax = round4(rr.x * widthM);
		const ay = round4(rr.y * heightM);
		const baseKey = `${Math.round(ax * 2)}_${Math.round(ay * 2)}`;
		const centroidKey = seenKeys.has(baseKey) ? `${baseKey}_${rooms.length + 1}` : baseKey;
		seenKeys.add(centroidKey);

		rooms.push({
			centroidKey,
			anchor: { x: ax, y: ay },
			name,
			floorMaterial: inferFloorMaterial(name)
		});
	}

	return { walls, openings, rooms };
}

const TRACE_SYSTEM_PROMPT = `You are an architectural CAD drafting extraction engine.
Given a floor plan sketch, blueprint, or photo, extract all structural walls, doors/windows, and room labels into strict JSON.
Return ONLY valid JSON with this exact schema (no prose, no explanations):
{
  "walls": [{ "x1": 0.1, "y1": 0.1, "x2": 0.9, "y2": 0.1, "exterior": true }],
  "openings": [{ "x": 0.5, "y": 0.1, "kind": "door_single", "widthNorm": 0.08 }],
  "rooms": [{ "name": "Living Room", "x": 0.35, "y": 0.4 }]
}
Rules:
- All coordinates x, y, x1, y1, x2, y2 are normalized in [0.0, 1.0] where (0,0) is top-left and (1,1) is bottom-right of the image.
- Trace wall centerlines cleanly so exterior perimeter walls form a closed loop and interior partition walls connect to perimeter or other interior walls.
- Mark exterior perimeter walls with "exterior": true and interior partitions with "exterior": false.
- Allowed opening kinds: "door_single", "door_double", "door_sliding", "door_pocket", "door_bifold", "opening_arch", "window_single", "window_double", "window_picture", "window_bay", "window_casement".
- Place each opening at its center (x, y) directly on its host wall.
- Place each room label (x, y) near the center of that room.`;

const TRACE_USER_PROMPT =
	'Extract the architectural floor plan walls, openings (doors and windows), and room labels from this image as strict JSON in [0..1] normalized coordinates.';

export function extractJsonFromModelText(text: string): TracedPlanInput {
	const trimmed = text.trim();
	// 1. Direct parse
	try {
		return JSON.parse(trimmed) as TracedPlanInput;
	} catch {
		// continue
	}

	// 2. Markdown code fence
	const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	if (fenceMatch && fenceMatch[1]) {
		try {
			return JSON.parse(fenceMatch[1].trim()) as TracedPlanInput;
		} catch {
			// continue
		}
	}

	// 3. First '{' to last '}'
	const firstBrace = trimmed.indexOf('{');
	const lastBrace = trimmed.lastIndexOf('}');
	if (firstBrace >= 0 && lastBrace > firstBrace) {
		return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as TracedPlanInput;
	}

	throw new Error('Could not parse JSON from model response');
}

const TRACE_MODELS = [process.env.VISION_MODEL || 'vision-floorplan-default'] as const;

export async function runAiFloorPlanTrace(
	imageBase64: string,
	hintWidthM: number,
	aspectRatio: number
): Promise<{
	walls: Wall[];
	openings: Opening[];
	rooms: RoomOverride[];
	modelUsed: string;
	imageWidthMeters: number;
}> {
	// Strip any data URL prefix defensively so data_base64 is strictly raw base64
	const rawBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').replace(/\s+/g, '');

	let lastError: Error | null = null;
	let fallbackEmpty: {
		walls: Wall[];
		openings: Opening[];
		rooms: RoomOverride[];
		modelUsed: string;
		imageWidthMeters: number;
	} | null = null;

	const safeWidthM = isFiniteNum(hintWidthM) && hintWidthM > 0 ? clamp(hintWidthM, 3, 60) : 12;
	const safeAspect =
		isFiniteNum(aspectRatio) && aspectRatio > 0 ? clamp(aspectRatio, 0.3, 3.5) : 4 / 3;

	for (const model of TRACE_MODELS) {
		try {
			const visionUrl = process.env.VISION_API_URL || '';
			if (!visionUrl) throw new Error('Set VISION_API_URL to enable AI sketch tracing.');
			const res = await fetch(visionUrl, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					model,
					messages: [
						{ role: 'system', text: TRACE_SYSTEM_PROMPT },
						{
							role: 'user',
							text: TRACE_USER_PROMPT,
							images: [{ data_base64: rawBase64 }]
						}
					]
				})
			});

			if (!res.ok) {
				lastError = new Error(`Model ${model} returned HTTP ${res.status}`);
				continue;
			}

			const payload = (await res.json()) as { text?: unknown; model?: unknown };
			if (typeof payload.text !== 'string' || !payload.text.trim()) {
				lastError = new Error(`Model ${model} returned empty text`);
				continue;
			}

			const parsed = extractJsonFromModelText(payload.text);
			const modelUsed = typeof payload.model === 'string' && payload.model ? payload.model : model;

			// Scale so the actual traced wall bounding box matches the user's entered plan width (ignoring paper margins)
			let rawMinX = Infinity;
			let rawMaxX = -Infinity;
			for (const rw of parsed.walls ?? []) {
				if (rw && isFiniteNum(rw.x1) && isFiniteNum(rw.x2)) {
					rawMinX = Math.min(rawMinX, rw.x1, rw.x2);
					rawMaxX = Math.max(rawMaxX, rw.x1, rw.x2);
				}
			}
			const rawSpanX = rawMaxX > rawMinX ? rawMaxX - rawMinX : 1;
			const effectiveSpanX = rawSpanX >= 0.25 && rawSpanX <= 1.0 ? rawSpanX : 1;
			const imageWidthMeters = clamp(safeWidthM / effectiveSpanX, 3, 100);
			const targetHeightM = imageWidthMeters / safeAspect;

			const { walls, openings, rooms } = orthogonalizeTracedPlan(
				parsed,
				imageWidthMeters,
				targetHeightM
			);

			const result = { walls, openings, rooms, modelUsed, imageWidthMeters };
			if (walls.length >= 2) {
				return result;
			}
			// Fewer than 2 walls detected — keep as fallback and try secondary vision model
			fallbackEmpty = result;
			lastError = new Error(`Model ${model} detected ${walls.length} walls`);
		} catch (err) {
			lastError = err instanceof Error ? err : new Error(String(err));
		}
	}

	if (fallbackEmpty) {
		return fallbackEmpty;
	}

	throw lastError ?? new Error('All AI trace models failed');
}
