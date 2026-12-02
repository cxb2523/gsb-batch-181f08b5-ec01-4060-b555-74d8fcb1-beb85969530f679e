import {
	DEFAULT_LAYERS,
	type ArchitecturalScale,
	type ComputedPlan,
	type CustomDimension,
	type DetectedRoom,
	type FloorPlan,
	type Fixture,
	type LayerId,
	type LicenseStatus,
		type Opening,
		type OpeningKind,
		type ProjectMetadata,
		type RoomOverride,
		type SheetSize,
		type TextAnnotation,
		type UnderlayImage,
		type UnitSystem,
		type Wall
	} from '#lib/cad/types.js';
	import { computePlan, isDoorKind, isWindowKind } from '#lib/cad/geometry.js';
	import {
		addFloorLevel,
		computeAllLevels,
		deleteFloorLevel,
		getActiveLevel,
		getBelowLevel,
		getPlanLevels,
		MAX_FLOOR_LEVELS,
		renameFloorLevel,
		switchFloorLevel,
		syncPlanLevels
	} from '#lib/cad/levels.js';
	import { createBlankPlan, STARTER_TEMPLATES } from '#lib/cad/templates.js';
import { trackEvent } from '#lib/analytics.js';

export type ToolId =
	| 'select'
	| 'wall'
	| 'room'
	| 'door'
	| 'window'
	| 'fixture'
	| 'dimension'
	| 'text'
	| 'calibrate'
	| 'pan';

export type ViewMode = '2d' | 'split' | '3d' | 'blueprint';

export type SelectionKind = 'wall' | 'opening' | 'fixture' | 'room' | 'dimension' | 'annotation';

export interface Selection {
	kind: SelectionKind;
	id: string;
}

export interface SnapSettings {
	grid: boolean;
	endpoint: boolean;
	ortho: boolean;
	gridStepM: number;
}

export type ExportFormat = 'pdf' | 'dxf' | 'obj' | 'png4k' | 'svg' | 'csv';

export interface ToastMessage {
	message: string;
	kind: 'info' | 'success' | 'error';
}

export interface StudioUser {
	id: string;
	email: string;
}

const STORAGE_PLAN_KEY = 'truedraft_active_plan_v1';
const STORAGE_LICENSE_KEY = 'truedraft_license_key';
const SESSION_UTM_KEY = 'truedraft_utm';
const MAX_HISTORY = 80;

const DEFAULT_LICENSE: LicenseStatus = {
	licensed: false,
	tier: 'free',
	licenseKey: null,
	email: null,
	allowedProjectId: null,
	aiTracesLimit: 0,
	aiTracesUsed: 0,
	firmName: ''
};

function uid(prefix: string): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
	}
	return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function clonePlan(plan: FloorPlan): FloorPlan {
	return JSON.parse(JSON.stringify(plan)) as FloorPlan;
}

function isValidFloorPlan(value: unknown): value is FloorPlan {
	if (!value || typeof value !== 'object') return false;
	const p = value as Partial<FloorPlan>;
	return (
		p.version === 1 &&
		typeof p.id === 'string' &&
		typeof p.name === 'string' &&
		Array.isArray(p.walls) &&
		Array.isArray(p.openings) &&
		Array.isArray(p.fixtures) &&
		Array.isArray(p.rooms) &&
		Array.isArray(p.dimensions) &&
		Array.isArray(p.annotations) &&
		typeof p.projectMeta === 'object' &&
		p.projectMeta !== null
	);
}

function normalizePlan(plan: FloorPlan): FloorPlan {
	return syncPlanLevels({
		...plan,
		layers: {
			...DEFAULT_LAYERS,
			...(plan.layers ?? {})
		}
	});
}

function defaultStarterPlan(): FloorPlan {
	const first = STARTER_TEMPLATES[0];
	return normalizePlan(first ? first.build() : createBlankPlan('Untitled Floor Plan'));
}

function loadInitialPlan(): FloorPlan {
	if (typeof window === 'undefined') {
		return defaultStarterPlan();
	}

	try {
		const params = new URLSearchParams(window.location.search);
		const tplParam = params.get('template');
		if (tplParam) {
			if (tplParam === 'blank' || tplParam === 'new') {
				return normalizePlan(createBlankPlan('Untitled Floor Plan'));
			}
			const matched = STARTER_TEMPLATES.find((t) => t.id === tplParam);
			if (matched) {
				return normalizePlan(matched.build());
			}
		}
	} catch {
		// ignore URL parsing errors
	}

	try {
		const raw = window.localStorage.getItem(STORAGE_PLAN_KEY);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			if (isValidFloorPlan(parsed)) {
				return normalizePlan(parsed);
			}
		}
	} catch {
		// ignore corrupt storage
	}

	return defaultStarterPlan();
}

function captureUtmParams(): Record<string, string> {
	if (typeof window === 'undefined') return {};
	try {
		const existing = window.sessionStorage.getItem(SESSION_UTM_KEY);
		if (existing) {
			const parsed = JSON.parse(existing) as Record<string, string>;
			if (parsed && typeof parsed === 'object') return parsed;
		}
		const params = new URLSearchParams(window.location.search);
		const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid'];
		const captured: Record<string, string> = {};
		for (const k of keys) {
			const v = params.get(k);
			if (v) captured[k] = v;
		}
		window.sessionStorage.setItem(SESSION_UTM_KEY, JSON.stringify(captured));
		return captured;
	} catch {
		return {};
	}
}

export class StudioStore {
		plan = $state<FloorPlan>(loadInitialPlan());
		computed = $derived<ComputedPlan>(computePlan(this.plan));

		showGhostBelow = $state<boolean>(true);
		levels = $derived(getPlanLevels(this.plan));
		activeLevel = $derived(getActiveLevel(this.plan));
		belowLevel = $derived(getBelowLevel(this.plan));
		isMultiLevel = $derived(this.levels.length > 1);
		totalBuildingAreaSqM = $derived.by(() => {
			if (!this.isMultiLevel) {
				return this.computed.takeoff.totalNetAreaSqM;
			}
			return computeAllLevels(this.plan).reduce(
				(sum, entry) => sum + entry.computed.takeoff.totalNetAreaSqM,
				0
			);
		});

	tool = $state<ToolId>('select');
	activeOpeningKind = $state<OpeningKind>('door_single');
	activeFixtureSymbolId = $state<string>('sofa_3seat');
	activeWallExterior = $state<boolean>(true);
	selection = $state<Selection | null>(null);

	snap = $state<SnapSettings>({
		grid: true,
		endpoint: true,
		ortho: true,
		gridStepM: 0.1524
	});

	viewMode = $state<ViewMode>('2d');

	license = $state<LicenseStatus>({ ...DEFAULT_LICENSE });
	user = $state<StudioUser | null>(null);
	licenseKey = $state<string | null>(null);

	toast = $state<ToastMessage | null>(null);

	#undoStack = $state<FloorPlan[]>([]);
	#redoStack = $state<FloorPlan[]>([]);
	#toastTimer: ReturnType<typeof setTimeout> | null = null;

	canUndo = $derived(this.#undoStack.length > 0);
	canRedo = $derived(this.#redoStack.length > 0);

	constructor() {
		this.snap.gridStepM = this.plan.units === 'metric' ? 0.25 : 0.1524;
		if (typeof window !== 'undefined') {
			try {
				const storedKey = window.localStorage.getItem(STORAGE_LICENSE_KEY);
				if (storedKey) this.licenseKey = storedKey;
			} catch {
				// ignore
			}
			captureUtmParams();
		}
	}

		#persist(): void {
			if (typeof window === 'undefined') return;
			try {
				window.localStorage.setItem(STORAGE_PLAN_KEY, JSON.stringify(syncPlanLevels(this.plan)));
			} catch {
				// quota exceeded (e.g. huge underlay dataUrl) - ignore silently
			}
		}

	#pruneSelection(): void {
		if (!this.selection) return;
		const { kind, id } = this.selection;
		const exists =
			(kind === 'wall' && this.plan.walls.some((w) => w.id === id)) ||
			(kind === 'opening' && this.plan.openings.some((o) => o.id === id)) ||
			(kind === 'fixture' && this.plan.fixtures.some((f) => f.id === id)) ||
			(kind === 'dimension' && this.plan.dimensions.some((d) => d.id === id)) ||
			(kind === 'annotation' && this.plan.annotations.some((a) => a.id === id)) ||
			(kind === 'room' && this.computed.rooms.some((r) => r.id === id || r.centroidKey === id));
		if (!exists) {
			this.selection = null;
		}
	}

	setTool(next: ToolId): void {
		this.tool = next;
		if (next === 'door' && !isDoorKind(this.activeOpeningKind)) {
			this.activeOpeningKind = 'door_single';
		} else if (next === 'window' && !isWindowKind(this.activeOpeningKind)) {
			this.activeOpeningKind = 'window_double';
		}
	}

	#hasTrackedEdit = false;

			pushHistory(silent = false): void {
				const snapshot = clonePlan(syncPlanLevels(this.plan));
				const next = [...this.#undoStack, snapshot];
				this.#undoStack = next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
				this.#redoStack = [];
				if (!silent && !this.#hasTrackedEdit) {
					this.#hasTrackedEdit = true;
					trackEvent('wall_draw', { meta: { planId: this.plan.id, wallCount: this.plan.walls.length } });
				}
			}

		undo(): boolean {
			if (this.#undoStack.length === 0) return false;
			const prev = this.#undoStack[this.#undoStack.length - 1];
			this.#undoStack = this.#undoStack.slice(0, -1);
			this.#redoStack = [...this.#redoStack, clonePlan(syncPlanLevels(this.plan))];
			this.plan = normalizePlan(prev);
			this.#pruneSelection();
			this.#persist();
			return true;
		}

		redo(): boolean {
			if (this.#redoStack.length === 0) return false;
			const next = this.#redoStack[this.#redoStack.length - 1];
			this.#redoStack = this.#redoStack.slice(0, -1);
			this.#undoStack = [...this.#undoStack, clonePlan(syncPlanLevels(this.plan))];
			this.plan = normalizePlan(next);
			this.#pruneSelection();
			this.#persist();
			return true;
		}

		loadPlan(nextPlan: FloorPlan): void {
			this.pushHistory(true);
			this.plan = normalizePlan(clonePlan(nextPlan));
			this.snap.gridStepM = this.plan.units === 'metric' ? 0.25 : 0.1524;
			this.selection = null;
			this.#persist();
		}

	loadTemplate(templateId: string): void {
		const tpl = STARTER_TEMPLATES.find((t) => t.id === templateId);
		if (!tpl) {
			this.showToast(`Template "${templateId}" not found.`, 'error');
			return;
		}
		this.loadPlan(tpl.build());
		this.showToast(`Loaded "${tpl.name}"`, 'success');
	}

	newBlankPlan(): void {
		this.loadPlan(createBlankPlan('Untitled Floor Plan'));
		this.showToast('Created blank floor plan', 'info');
	}

	addWall(wall: Omit<Wall, 'id'>): Wall {
		this.pushHistory();
		const created: Wall = { ...wall, id: uid('w') };
		this.plan = {
			...this.plan,
			walls: [...this.plan.walls, created]
		};
		this.#persist();
		return created;
	}

	addWallsBatch(
		walls: Wall[],
		openings: Opening[] = [],
		rooms: RoomOverride[] = [],
		replace = false
	): void {
		this.pushHistory();
		const nextWalls = walls.map((w) => ({ ...w, id: w.id || uid('w') }));
		const nextOpenings = openings.map((o) => ({ ...o, id: o.id || uid('op') }));
		if (replace) {
			this.plan = {
				...this.plan,
				walls: nextWalls,
				openings: nextOpenings,
				rooms: rooms.length > 0 ? [...rooms] : [],
				fixtures: [],
				dimensions: [],
				annotations: []
			};
			this.selection = null;
		} else {
			this.plan = {
				...this.plan,
				walls: [...this.plan.walls, ...nextWalls],
				openings: [...this.plan.openings, ...nextOpenings],
				rooms: [...this.plan.rooms, ...rooms]
			};
		}
		this.#persist();
	}

	updateWall(id: string, patch: Partial<Wall>, recordHistory = true): void {
		const idx = this.plan.walls.findIndex((w) => w.id === id);
		if (idx === -1) return;
		if (recordHistory) this.pushHistory();
		const nextWalls = this.plan.walls.slice();
		nextWalls[idx] = { ...nextWalls[idx], ...patch, id };
		this.plan = { ...this.plan, walls: nextWalls };
		this.#persist();
	}

	moveWallEndpoints(
		moves: Array<{ wallId: string; end: 'start' | 'end'; x: number; y: number }>,
		recordHistory = false
	): void {
		if (moves.length === 0) return;
		if (recordHistory) this.pushHistory();
		const map = new Map<string, Wall>();
		for (const w of this.plan.walls) {
			map.set(w.id, { ...w });
		}
		for (const m of moves) {
			const w = map.get(m.wallId);
			if (!w) continue;
			if (m.end === 'start') {
				w.x1 = m.x;
				w.y1 = m.y;
			} else {
				w.x2 = m.x;
				w.y2 = m.y;
			}
		}
		this.plan = {
			...this.plan,
			walls: this.plan.walls.map((w) => map.get(w.id) ?? w)
		};
		this.#persist();
	}

	deleteWall(id: string): void {
		if (!this.plan.walls.some((w) => w.id === id)) return;
		this.pushHistory();
		this.plan = {
			...this.plan,
			walls: this.plan.walls.filter((w) => w.id !== id),
			openings: this.plan.openings.filter((o) => o.wallId !== id)
		};
		if (this.selection?.kind === 'wall' && this.selection.id === id) {
			this.selection = null;
		} else if (
			this.selection?.kind === 'opening' &&
			!this.plan.openings.some((o) => o.id === this.selection?.id)
		) {
			this.selection = null;
		}
		this.#persist();
	}

	#nextOpeningTag(kind: OpeningKind): string {
		const isDoor = isDoorKind(kind);
		const prefix = isDoor ? 'D' : 'W';
		let maxNum = 0;
		for (const o of this.plan.openings) {
			if (isDoorKind(o.kind) !== isDoor) continue;
			const m = o.tag?.match(/^[DW](\d+)$/i);
			if (m) {
				maxNum = Math.max(maxNum, Number(m[1]));
			}
		}
		return `${prefix}${maxNum + 1}`;
	}

	addOpening(opening: Omit<Opening, 'id'>): Opening {
		this.pushHistory();
		const created: Opening = {
			...opening,
			id: uid('op'),
			tag: opening.tag || this.#nextOpeningTag(opening.kind)
		};
		this.plan = {
			...this.plan,
			openings: [...this.plan.openings, created]
		};
		this.#persist();
		return created;
	}

	updateOpening(id: string, patch: Partial<Opening>, recordHistory = true): void {
		const idx = this.plan.openings.findIndex((o) => o.id === id);
		if (idx === -1) return;
		if (recordHistory) this.pushHistory();
		const nextOpenings = this.plan.openings.slice();
		nextOpenings[idx] = { ...nextOpenings[idx], ...patch, id };
		this.plan = { ...this.plan, openings: nextOpenings };
		this.#persist();
	}

	flipOpeningSwing(id: string): void {
		const op = this.plan.openings.find((o) => o.id === id);
		if (!op) return;
		this.pushHistory();
		// Cycle through all 4 swing orientations: (1,1) -> (1,-1) -> (-1,-1) -> (-1,1) -> (1,1)
		let nextSide: 1 | -1 = op.swingSide;
		let nextDir: 1 | -1 = op.swingDir;
		if (op.swingDir === 1 && op.swingSide === 1) {
			nextSide = -1;
		} else if (op.swingDir === 1 && op.swingSide === -1) {
			nextDir = -1;
		} else if (op.swingDir === -1 && op.swingSide === -1) {
			nextSide = 1;
		} else {
			nextDir = 1;
		}
		this.updateOpening(id, { swingSide: nextSide, swingDir: nextDir }, false);
	}

	deleteOpening(id: string): void {
		if (!this.plan.openings.some((o) => o.id === id)) return;
		this.pushHistory();
		this.plan = {
			...this.plan,
			openings: this.plan.openings.filter((o) => o.id !== id)
		};
		if (this.selection?.kind === 'opening' && this.selection.id === id) {
			this.selection = null;
		}
		this.#persist();
	}

	addFixture(fixture: Omit<Fixture, 'id'>): Fixture {
		this.pushHistory();
		const created: Fixture = { ...fixture, id: uid('fx') };
		this.plan = {
			...this.plan,
			fixtures: [...this.plan.fixtures, created]
		};
		this.#persist();
		return created;
	}

	updateFixture(id: string, patch: Partial<Fixture>, recordHistory = true): void {
		const idx = this.plan.fixtures.findIndex((f) => f.id === id);
		if (idx === -1) return;
		if (recordHistory) this.pushHistory();
		const nextFixtures = this.plan.fixtures.slice();
		nextFixtures[idx] = { ...nextFixtures[idx], ...patch, id };
		this.plan = { ...this.plan, fixtures: nextFixtures };
		this.#persist();
	}

	rotateFixture(id: string, deltaDeg: number): void {
		const fx = this.plan.fixtures.find((f) => f.id === id);
		if (!fx) return;
		const nextRot = ((fx.rotationDeg + deltaDeg) % 360 + 360) % 360;
		this.updateFixture(id, { rotationDeg: nextRot }, true);
	}

	deleteFixture(id: string): void {
		if (!this.plan.fixtures.some((f) => f.id === id)) return;
		this.pushHistory();
		this.plan = {
			...this.plan,
			fixtures: this.plan.fixtures.filter((f) => f.id !== id)
		};
		if (this.selection?.kind === 'fixture' && this.selection.id === id) {
			this.selection = null;
		}
		this.#persist();
	}

	updateRoomOverride(
		room: DetectedRoom,
		patch: Partial<Pick<RoomOverride, 'name' | 'floorMaterial' | 'color'>>
	): void {
		this.pushHistory();
		const idx = this.plan.rooms.findIndex((r) => r.centroidKey === room.centroidKey);
		const nextRooms = this.plan.rooms.slice();
		if (idx >= 0) {
			nextRooms[idx] = {
				...nextRooms[idx],
				anchor: { ...room.centroid },
				...patch
			};
		} else {
			nextRooms.push({
				centroidKey: room.centroidKey,
				anchor: { ...room.centroid },
				name: patch.name ?? room.name,
				floorMaterial: patch.floorMaterial ?? room.floorMaterial,
				color: patch.color
			});
		}
		this.plan = { ...this.plan, rooms: nextRooms };
		this.#persist();
	}

	addDimension(dim: Omit<CustomDimension, 'id'>): CustomDimension {
		this.pushHistory();
		const created: CustomDimension = { ...dim, id: uid('dim') };
		this.plan = {
			...this.plan,
			dimensions: [...this.plan.dimensions, created]
		};
		this.#persist();
		return created;
	}

	deleteDimension(id: string): void {
		if (!this.plan.dimensions.some((d) => d.id === id)) return;
		this.pushHistory();
		this.plan = {
			...this.plan,
			dimensions: this.plan.dimensions.filter((d) => d.id !== id)
		};
		if (this.selection?.kind === 'dimension' && this.selection.id === id) {
			this.selection = null;
		}
		this.#persist();
	}

	addAnnotation(ann: Omit<TextAnnotation, 'id'>): TextAnnotation {
		this.pushHistory();
		const created: TextAnnotation = { ...ann, id: uid('txt') };
		this.plan = {
			...this.plan,
			annotations: [...this.plan.annotations, created]
		};
		this.#persist();
		return created;
	}

	updateAnnotation(id: string, patch: Partial<TextAnnotation>, recordHistory = true): void {
		const idx = this.plan.annotations.findIndex((a) => a.id === id);
		if (idx === -1) return;
		if (recordHistory) this.pushHistory();
		const nextAnnotations = this.plan.annotations.slice();
		nextAnnotations[idx] = { ...nextAnnotations[idx], ...patch, id };
		this.plan = { ...this.plan, annotations: nextAnnotations };
		this.#persist();
	}

	deleteAnnotation(id: string): void {
		if (!this.plan.annotations.some((a) => a.id === id)) return;
		this.pushHistory();
		this.plan = {
			...this.plan,
			annotations: this.plan.annotations.filter((a) => a.id !== id)
		};
		if (this.selection?.kind === 'annotation' && this.selection.id === id) {
			this.selection = null;
		}
		this.#persist();
	}

	setUnderlay(underlay: UnderlayImage | null): void {
		this.pushHistory();
		this.plan = {
			...this.plan,
			underlay,
			layers: underlay ? { ...this.plan.layers, underlay: true } : this.plan.layers
		};
		this.#persist();
	}

	updateUnderlay(patch: Partial<UnderlayImage>): void {
		if (!this.plan.underlay) return;
		this.pushHistory();
		this.plan = {
			...this.plan,
			underlay: { ...this.plan.underlay, ...patch }
		};
		this.#persist();
	}

	toggleLayer(layer: LayerId): void {
		this.plan = {
			...this.plan,
			layers: {
				...this.plan.layers,
				[layer]: !this.plan.layers[layer]
			}
		};
		this.#persist();
	}

		updatePlanMeta(patch: Partial<FloorPlan['projectMeta']>): void {
			this.pushHistory();
			this.updateProjectMeta(patch);
		}

		updateProjectMeta(patch: Partial<ProjectMetadata>): void {
			this.plan = {
				...this.plan,
				projectMeta: {
					...this.plan.projectMeta,
					...patch
				}
			};
			this.#persist();
		}

		switchLevel(levelId: string): void {
			if (levelId === this.activeLevel.id) return;
			if (!this.levels.some((l) => l.id === levelId)) return;
			this.pushHistory(true);
			this.plan = switchFloorLevel(this.plan, levelId);
			this.selection = null;
			this.#persist();
		}

		addLevel(opts: { position: 'above' | 'below'; copyExteriorWalls: boolean; name?: string }): void {
			if (this.levels.length >= MAX_FLOOR_LEVELS) {
				this.showToast(`Maximum of ${MAX_FLOOR_LEVELS} floor levels reached.`, 'info');
				return;
			}
			this.pushHistory();
			const next = addFloorLevel(this.plan, opts);
			this.plan = next;
			this.selection = null;
			this.#persist();
			const added = getActiveLevel(next);
			this.showToast(`Added ${added.name}`, 'success');
			this.trackFunnel('multi_level_add', {
				position: opts.position,
				copyExteriorWalls: opts.copyExteriorWalls,
				levelCount: getPlanLevels(next).length
			});
		}

		renameLevel(levelId: string, name: string): void {
			const trimmed = name.trim();
			if (!trimmed) return;
			const current = this.levels.find((l) => l.id === levelId);
			if (!current || current.name === trimmed) return;
			this.pushHistory(true);
			this.plan = renameFloorLevel(this.plan, levelId, trimmed);
			this.#persist();
			this.showToast(`Renamed floor to "${trimmed}"`, 'success');
		}

		deleteLevel(levelId: string): void {
			if (this.levels.length <= 1) {
				this.showToast('Cannot delete the only remaining floor level.', 'info');
				return;
			}
			const target = this.levels.find((l) => l.id === levelId);
			if (!target) return;
			this.pushHistory();
			this.plan = deleteFloorLevel(this.plan, levelId);
			this.selection = null;
			this.#persist();
			this.showToast(`Deleted ${target.name} (Ctrl+Z to undo)`, 'info');
		}

		toggleGhostBelow(): void {
			this.showGhostBelow = !this.showGhostBelow;
		}

	setPlanSettings(
		patch: Partial<Pick<FloorPlan, 'name' | 'units' | 'scale' | 'sheetSize'>>
	): void {
		this.pushHistory();
		this.plan = {
			...this.plan,
			...patch
		};
		if (patch.units) {
			this.snap.gridStepM = patch.units === 'metric' ? 0.25 : 0.1524;
		}
		this.#persist();
	}

	deleteSelection(): void {
		if (!this.selection) return;
		const { kind, id } = this.selection;
		switch (kind) {
			case 'wall':
				this.deleteWall(id);
				break;
			case 'opening':
				this.deleteOpening(id);
				break;
			case 'fixture':
				this.deleteFixture(id);
				break;
			case 'dimension':
				this.deleteDimension(id);
				break;
			case 'annotation':
				this.deleteAnnotation(id);
				break;
			case 'room':
				this.selection = null;
				break;
		}
	}

	async refreshLicense(): Promise<LicenseStatus> {
		if (typeof window === 'undefined') return this.license;
		try {
			const storedKey = this.licenseKey || window.localStorage.getItem(STORAGE_LICENSE_KEY);
			const headers: Record<string, string> = {};
			if (storedKey) headers['x-license-key'] = storedKey;
			const res = await fetch('/api/license', { credentials: 'include', headers });
			if (!res.ok) return this.license;
			const data = (await res.json()) as {
				license?: LicenseStatus;
				user?: StudioUser;
			} & Partial<LicenseStatus>;

			const nextLicense: LicenseStatus = data.license
				? { ...DEFAULT_LICENSE, ...data.license }
				: {
						...DEFAULT_LICENSE,
						licensed: Boolean(data.licensed),
						tier: data.tier ?? 'free',
						licenseKey: data.licenseKey ?? storedKey ?? null,
						email: data.email ?? null,
						allowedProjectId: data.allowedProjectId ?? null,
						aiTracesLimit: data.aiTracesLimit ?? 0,
						aiTracesUsed: data.aiTracesUsed ?? 0,
						firmName: data.firmName ?? ''
					};

			this.license = nextLicense;
			if (nextLicense.licenseKey) {
				this.licenseKey = nextLicense.licenseKey;
				try {
					window.localStorage.setItem(STORAGE_LICENSE_KEY, nextLicense.licenseKey);
				} catch {
					// ignore
				}
			}
			if (data.user !== undefined) {
				this.user = data.user;
			}
			return nextLicense;
		} catch {
			return this.license;
		}
	}

	async activateLicenseKey(key: string): Promise<{ ok: boolean; error?: string }> {
		const trimmed = key.trim();
		if (!trimmed) {
			return { ok: false, error: 'Please enter a license key.' };
		}
		if (typeof window !== 'undefined') {
			try {
				window.localStorage.setItem(STORAGE_LICENSE_KEY, trimmed);
			} catch {
				// ignore
			}
		}
		this.licenseKey = trimmed;

		try {
			const res = await fetch('/api/license', {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ licenseKey: trimmed, projectId: this.plan.id })
			});
			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				license?: LicenseStatus;
			} & Partial<LicenseStatus>;

			if (!res.ok) {
				return { ok: false, error: data.error || 'License key could not be verified.' };
			}

			const nextLicense: LicenseStatus = data.license
				? { ...DEFAULT_LICENSE, ...data.license }
				: {
						...DEFAULT_LICENSE,
						licensed: Boolean(data.licensed ?? true),
						tier: data.tier ?? 'single',
						licenseKey: data.licenseKey ?? trimmed,
						email: data.email ?? null,
						allowedProjectId: data.allowedProjectId ?? null,
						aiTracesLimit: data.aiTracesLimit ?? 0,
						aiTracesUsed: data.aiTracesUsed ?? 0,
						firmName: data.firmName ?? ''
					};

			this.license = nextLicense;
			if (!nextLicense.licensed) {
				return { ok: false, error: data.error || 'License key is inactive.' };
			}
			this.showToast(`Activated ${nextLicense.tier.toUpperCase()} license`, 'success');
			return { ok: true };
		} catch {
			return { ok: false, error: 'Network error while validating license.' };
		}
	}

	persistNow(): void {
		this.#persist();
	}

		isMultiFloorExportUnlocked(): boolean {
			return this.license.licensed && (this.license.tier === 'pro' || this.license.tier === 'studio');
		}

		isProjectUnlocked(_exportType: ExportFormat): boolean {
		if (!this.license.licensed || this.license.tier === 'free') {
			return false;
		}
		if (this.license.tier === 'pro' || this.license.tier === 'studio') {
			return true;
		}
		// 'single' tier: unlocks ALL clean export formats (PDF, DXF, OBJ, 4K PNG, SVG, CSV) for allowedProjectId
		if (
			this.license.allowedProjectId &&
			this.license.allowedProjectId !== this.plan.id
		) {
			return false;
		}
		return true;
	}

	trackFunnel(eventName: string, extra?: Record<string, unknown>): void {
		if (typeof window === 'undefined') return;
		trackEvent(eventName, {
			tier: this.license.tier,
			meta: { planId: this.plan.id, ...(extra ?? {}) }
		});
	}

	showToast(
		message: string,
		kind: 'info' | 'success' | 'error' = 'info',
		durationMs = 3200
	): void {
		if (this.#toastTimer) {
			clearTimeout(this.#toastTimer);
			this.#toastTimer = null;
		}
		this.toast = { message, kind };
		this.#toastTimer = setTimeout(() => {
			this.toast = null;
			this.#toastTimer = null;
		}, durationMs);
	}
}

export function createStudioStore(): StudioStore {
	return new StudioStore();
}

export const studio = createStudioStore();
