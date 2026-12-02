import { computePlan } from './geometry.js';
import type { ComputedPlan, Fixture, FloorLevel, FloorPlan, Wall } from './types.js';

export const DEFAULT_CEILING_HEIGHT_M = 2.7432; // 9'-0"
export const DEFAULT_SLAB_THICKNESS_M = 0.254; // 10"
export const MAX_FLOOR_LEVELS = 6;

export interface ComputedLevelEntry {
	level: FloorLevel;
	floorPlan: FloorPlan;
	computed: ComputedPlan;
}

export interface LevelSummaryRow {
	levelId: string;
	levelName: string;
	elevationM: number;
	roomCount: number;
	areaSqM: number;
	grossAreaSqM: number;
	doorCount: number;
	windowCount: number;
}

export interface CombinedBuildingTakeoff {
	floorAreaSqM: number;
	grossAreaSqM: number;
	totalWallLengthM: number;
	exteriorWallLengthM: number;
	interiorWallLengthM: number;
	drywallAreaSqM: number;
	drywallSheets4x8: number;
	paintGallons2Coats: number;
	baseboardLinearM: number;
	flooringSqMWith10PctWaste: number;
	roomCount: number;
	doorCount: number;
	windowCount: number;
	fixtureCount: number;
	levels: LevelSummaryRow[];
}

function roundElev(m: number): number {
	return Math.round(m * 1e6) / 1e6;
}

function inferCeilingHeight(walls: Wall[]): number {
	for (const w of walls) {
		if (Number.isFinite(w.height) && w.height > 0.5) {
			return w.height;
		}
	}
	return DEFAULT_CEILING_HEIGHT_M;
}

function resolveActiveLevelId(plan: FloorPlan, levels: FloorLevel[]): string {
	if (plan.activeLevelId && levels.some((l) => l.id === plan.activeLevelId)) {
		return plan.activeLevelId;
	}
	const ground = levels.find((l) => Math.abs(l.elevationM) < 1e-4);
	return ground ? ground.id : levels[0].id;
}

function makeUniqueLevelId(existing: FloorLevel[]): string {
	const used = new Set(existing.map((l) => l.id));
	let idx = existing.length + 1;
	while (used.has(`level_${idx}`)) {
		idx += 1;
	}
	return `level_${idx}`;
}

function makeUniqueItemId(baseId: string, suffix: string, used: Set<string>): string {
	let candidate = `${baseId}_${suffix}`;
	let n = 2;
	while (used.has(candidate)) {
		candidate = `${baseId}_${suffix}_${n++}`;
	}
	used.add(candidate);
	return candidate;
}

function defaultLevelName(
	existing: FloorLevel[],
	position: 'above' | 'below'
): string {
	if (position === 'below') {
		const hasBasement = existing.some((l) => /basement/i.test(l.name));
		if (!hasBasement) return 'Basement';
		const belowCount = existing.filter((l) => l.elevationM < -1e-4).length + 1;
		return `Lower Level ${belowCount}`;
	}
	const aboveCount = existing.filter((l) => l.elevationM >= -1e-4).length + 1;
	return `Level ${aboveCount} · Upper`;
}

/**
 * Returns all levels sorted ascending by elevationM, ensuring the active level
 * reflects the live top-level geometry arrays on `plan`.
 */
export function getPlanLevels(plan: FloorPlan): FloorLevel[] {
	if (!plan.levels || plan.levels.length === 0) {
		return [
			{
				id: plan.activeLevelId || 'level_1',
				name: 'Level 1 · Ground',
				elevationM: 0,
				slabThicknessM: DEFAULT_SLAB_THICKNESS_M,
				ceilingHeightM: inferCeilingHeight(plan.walls),
				walls: plan.walls,
				openings: plan.openings,
				fixtures: plan.fixtures,
				rooms: plan.rooms,
				dimensions: plan.dimensions,
				annotations: plan.annotations,
				underlay: plan.underlay
			}
		];
	}

	const sorted = [...plan.levels].sort((a, b) => a.elevationM - b.elevationM);
	const activeId = resolveActiveLevelId(plan, sorted);

	return sorted.map((lvl) => {
		if (lvl.id !== activeId) return lvl;
		return {
			...lvl,
			walls: plan.walls,
			openings: plan.openings,
			fixtures: plan.fixtures,
			rooms: plan.rooms,
			dimensions: plan.dimensions,
			annotations: plan.annotations,
			underlay: plan.underlay
		};
	});
}

export function getActiveLevel(plan: FloorPlan): FloorLevel {
	const levels = getPlanLevels(plan);
	const activeId = resolveActiveLevelId(plan, levels);
	return levels.find((l) => l.id === activeId) ?? levels[0];
}

/**
 * Returns the level immediately below the active level by elevationM, or null if active is lowest.
 */
export function getBelowLevel(plan: FloorPlan): FloorLevel | null {
	const levels = getPlanLevels(plan);
	const active = getActiveLevel(plan);
	const idx = levels.findIndex((l) => l.id === active.id);
	if (idx <= 0) return null;
	return levels[idx - 1];
}

/**
 * Writes the live top-level geometry into the active level inside `plan.levels`,
 * guaranteeing `plan.levels` and `plan.activeLevelId` are populated and sorted ascending by elevationM.
 */
export function syncPlanLevels(plan: FloorPlan): FloorPlan {
	const levels = getPlanLevels(plan);
	const activeId = resolveActiveLevelId(plan, levels);
	return {
		...plan,
		levels,
		activeLevelId: activeId
	};
}

/**
 * Builds a standalone FloorPlan view for a specific FloorLevel, preserving
 * project metadata, units, scale, sheetSize, and layer visibility.
 */
export function levelToFloorPlan(plan: FloorPlan, level: FloorLevel): FloorPlan {
	return {
		...plan,
		walls: level.walls,
		openings: level.openings,
		fixtures: level.fixtures,
		rooms: level.rooms,
		dimensions: level.dimensions,
		annotations: level.annotations,
		underlay: level.underlay,
		activeLevelId: level.id
	};
}

export function addFloorLevel(
	plan: FloorPlan,
	opts: { position: 'above' | 'below'; copyExteriorWalls: boolean; name?: string }
): FloorPlan {
	const synced = syncPlanLevels(plan);
	const existing = synced.levels ?? [];
	if (existing.length >= MAX_FLOOR_LEVELS) {
		return plan;
	}

	const refLevel = opts.position === 'above' ? existing[existing.length - 1] : existing[0];
	const elevationM =
		opts.position === 'above'
			? roundElev(refLevel.elevationM + refLevel.ceilingHeightM + refLevel.slabThicknessM)
			: roundElev(refLevel.elevationM - (DEFAULT_CEILING_HEIGHT_M + DEFAULT_SLAB_THICKNESS_M));

	const newId = makeUniqueLevelId(existing);
	const trimmedName = opts.name?.trim().slice(0, 40);
	const name = trimmedName && trimmedName.length > 0 ? trimmedName : defaultLevelName(existing, opts.position);

	const walls: Wall[] = [];
	const fixtures: Fixture[] = [];

	if (opts.copyExteriorWalls) {
		const usedWallIds = new Set(existing.flatMap((l) => l.walls.map((w) => w.id)));
		for (const w of refLevel.walls) {
			if (!w.exterior) continue;
			walls.push({
				...w,
				id: makeUniqueItemId(w.id, newId, usedWallIds)
			});
		}

		const usedFixIds = new Set(existing.flatMap((l) => l.fixtures.map((f) => f.id)));
		for (const f of refLevel.fixtures) {
			if (!f.symbolId.toLowerCase().includes('stair')) continue;
			fixtures.push({
				...f,
				id: makeUniqueItemId(f.id, newId, usedFixIds)
			});
		}
	}

	const newLevel: FloorLevel = {
		id: newId,
		name,
		elevationM,
		slabThicknessM: DEFAULT_SLAB_THICKNESS_M,
		ceilingHeightM: DEFAULT_CEILING_HEIGHT_M,
		walls,
		openings: [],
		fixtures,
		rooms: [],
		dimensions: [],
		annotations: [],
		underlay: null
	};

	const nextLevels = [...existing, newLevel].sort((a, b) => a.elevationM - b.elevationM);

	return {
		...synced,
		levels: nextLevels,
		activeLevelId: newLevel.id,
		walls: newLevel.walls,
		openings: newLevel.openings,
		fixtures: newLevel.fixtures,
		rooms: newLevel.rooms,
		dimensions: newLevel.dimensions,
		annotations: newLevel.annotations,
		underlay: newLevel.underlay
	};
}

export function switchFloorLevel(plan: FloorPlan, levelId: string): FloorPlan {
	const synced = syncPlanLevels(plan);
	const levels = synced.levels ?? [];
	const target = levels.find((l) => l.id === levelId);
	if (!target) return synced;

	return {
		...synced,
		activeLevelId: target.id,
		walls: target.walls,
		openings: target.openings,
		fixtures: target.fixtures,
		rooms: target.rooms,
		dimensions: target.dimensions,
		annotations: target.annotations,
		underlay: target.underlay
	};
}

export function renameFloorLevel(plan: FloorPlan, levelId: string, name: string): FloorPlan {
	const trimmed = name.trim().slice(0, 40);
	if (!trimmed) return plan;

	const synced = syncPlanLevels(plan);
	const levels = synced.levels ?? [];
	if (!levels.some((l) => l.id === levelId)) return synced;

	return {
		...synced,
		levels: levels.map((l) => (l.id === levelId ? { ...l, name: trimmed } : l))
	};
}

export function deleteFloorLevel(plan: FloorPlan, levelId: string): FloorPlan {
	const synced = syncPlanLevels(plan);
	const levels = synced.levels ?? [];
	if (levels.length <= 1) return synced;

	const target = levels.find((l) => l.id === levelId);
	if (!target) return synced;

	const remaining = levels.filter((l) => l.id !== levelId);

	if (synced.activeLevelId !== levelId) {
		return {
			...synced,
			levels: remaining
		};
	}

	// Pick nearest remaining level by elevationM
	let nearest = remaining[0];
	let bestDist = Math.abs(nearest.elevationM - target.elevationM);
	for (let i = 1; i < remaining.length; i++) {
		const dist = Math.abs(remaining[i].elevationM - target.elevationM);
		if (dist < bestDist) {
			bestDist = dist;
			nearest = remaining[i];
		}
	}

	return {
		...synced,
		levels: remaining,
		activeLevelId: nearest.id,
		walls: nearest.walls,
		openings: nearest.openings,
		fixtures: nearest.fixtures,
		rooms: nearest.rooms,
		dimensions: nearest.dimensions,
		annotations: nearest.annotations,
		underlay: nearest.underlay
	};
}

export function computeAllLevels(plan: FloorPlan): ComputedLevelEntry[] {
	const levels = getPlanLevels(plan);
	return levels.map((level) => {
		const floorPlan = levelToFloorPlan(plan, level);
		const computed = computePlan(floorPlan);
		return { level, floorPlan, computed };
	});
}

export function computeCombinedBuildingTakeoff(
	entries: ComputedLevelEntry[]
): CombinedBuildingTakeoff {
	let floorAreaSqM = 0;
	let grossAreaSqM = 0;
	let totalWallLengthM = 0;
	let exteriorWallLengthM = 0;
	let interiorWallLengthM = 0;
	let drywallAreaSqM = 0;
	let drywallSheets4x8 = 0;
	let paintGallons2Coats = 0;
	let baseboardLinearM = 0;
	let flooringSqMWith10PctWaste = 0;
	let roomCount = 0;
	let doorCount = 0;
	let windowCount = 0;
	let fixtureCount = 0;

	const levels: LevelSummaryRow[] = [];

	for (const { level, computed } of entries) {
		const tk = computed.takeoff;
		floorAreaSqM += tk.totalNetAreaSqM;
		grossAreaSqM += tk.totalGrossAreaSqM;
		totalWallLengthM += tk.totalWallLengthM;
		exteriorWallLengthM += tk.exteriorWallLengthM;
		interiorWallLengthM += tk.interiorWallLengthM;
		drywallAreaSqM += tk.drywallAreaSqM;
		drywallSheets4x8 += tk.drywallSheets4x8;
		paintGallons2Coats += tk.paintGallonsTwoCoats;
		baseboardLinearM += tk.baseboardLengthM;
		flooringSqMWith10PctWaste += tk.flooringSqMWithWaste;
		roomCount += tk.roomCount;
		doorCount += tk.doorCount;
		windowCount += tk.windowCount;
		fixtureCount += tk.fixtureCount;

		levels.push({
			levelId: level.id,
			levelName: level.name,
			elevationM: level.elevationM,
			roomCount: tk.roomCount,
			areaSqM: tk.totalNetAreaSqM,
			grossAreaSqM: tk.totalGrossAreaSqM,
			doorCount: tk.doorCount,
			windowCount: tk.windowCount
		});
	}

	return {
		floorAreaSqM,
		grossAreaSqM,
		totalWallLengthM,
		exteriorWallLengthM,
		interiorWallLengthM,
		drywallAreaSqM,
		drywallSheets4x8,
		paintGallons2Coats,
		baseboardLinearM,
		flooringSqMWith10PctWaste,
		roomCount,
		doorCount,
		windowCount,
		fixtureCount,
		levels
	};
}
