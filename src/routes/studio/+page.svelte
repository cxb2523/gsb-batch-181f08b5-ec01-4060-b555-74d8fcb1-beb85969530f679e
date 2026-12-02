<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type {
		ArchitecturalScale,
		FloorMaterial,
		FloorPlan,
		LayerId,
		OpeningKind,
		Point2D,
		SheetSize,
		SymbolCategory,
		WallMaterial
	} from '#lib/cad/types.js';
	import {
		formatArea,
		formatLength,
		metersToFeet,
		parseLength,
		sqMetersToSqFeet
	} from '#lib/cad/units.js';
	import {
		isDoorKind,
		isWindowKind,
		openingLabel,
		wallAngle,
		wallLength
	} from '#lib/cad/geometry.js';
	import {
		ARCHITECTURAL_SYMBOLS,
		SYMBOL_CATEGORIES,
		getSymbolById
	} from '#lib/cad/symbols.js';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';
	import { syncPlanLevels } from '#lib/cad/levels.js';
	import { downloadBlob } from '#lib/exporters/pdf.js';
	import { trackEvent, trackPurchaseConversion } from '#lib/analytics.js';
	import { studio, type ToolId, type ViewMode } from '#lib/studio/store.svelte.js';
	import Canvas2D from '#lib/studio/Canvas2D.svelte';
	import Viewport3D from '#lib/studio/Viewport3D.svelte';
	import BlueprintPreview from '#lib/studio/BlueprintPreview.svelte';
	import ExportModal from '#lib/studio/ExportModal.svelte';
	import TraceModal from '#lib/studio/TraceModal.svelte';
	import QuickRoomModal from '#lib/studio/QuickRoomModal.svelte';
	import DxfImportModal from '#lib/studio/DxfImportModal.svelte';

	const store = studio;

	type InspectorTab = 'inspect' | 'library' | 'takeoff' | 'layers';

	let inspectorTab = $state<InspectorTab>('inspect');
	let mounted = $state(false);
	let inspectorOpenMobile = $state(false);
		let exportModalOpen = $state(false);
		let traceModalOpen = $state(false);
		let quickRoomModalOpen = $state(false);
		let dxfImportModalOpen = $state(false);
		let plansMenuOpen = $state(false);
		let addFloorMenuOpen = $state(false);
		let renamingLevelId = $state<string | null>(null);
		let renameLevelDraft = $state('');
		let savingCloud = $state(false);

	// Component refs
	let canvas2dRef = $state<Canvas2D | null>(null);
	let viewport3dRef = $state<Viewport3D | null>(null);
	let jsonImportInput = $state<HTMLInputElement | null>(null);
	let renameLevelInputEl = $state<HTMLInputElement | null>(null);

	// Post-checkout banner
	let unlockedBanner = $state<{ licenseKey: string; tier: string; email?: string } | null>(null);
	let copiedKey = $state(false);
	let tracedReadyBanner = $state<{ wallCount: number; openingCount: number } | null>(null);

	// Scale calibration inline bar
	let pendingCalibrate = $state<{ pixelDist: number; p1: Point2D; p2: Point2D } | null>(null);
	let calibrateLengthInput = $state("14'-6\"");

	// Library filter state
	let symbolSearch = $state('');
	let activeCategory = $state<'All' | SymbolCategory>('All');

	// Inspector editable length draft strings
	let wallLenDraft = $state('');
	let wallThickDraft = $state('');
	let wallHeightDraft = $state('');
	let opWidthDraft = $state('');
	let opHeightDraft = $state('');
	let opSillDraft = $state('');
	let fxWidthDraft = $state('');
	let fxDepthDraft = $state('');
	let fxHeightDraft = $state('');

	const DOOR_KINDS: OpeningKind[] = [
		'door_single',
		'door_double',
		'door_sliding',
		'door_pocket',
		'door_bifold',
		'opening_arch'
	];

	const WINDOW_KINDS: OpeningKind[] = [
		'window_single',
		'window_double',
		'window_picture',
		'window_casement',
		'window_bay'
	];

	const FLOOR_MATERIALS: Array<{ value: FloorMaterial; label: string }> = [
		{ value: 'hardwood', label: 'Hardwood' },
		{ value: 'tile', label: 'Tile' },
		{ value: 'carpet', label: 'Carpet' },
		{ value: 'concrete', label: 'Concrete' },
		{ value: 'stone', label: 'Stone' },
		{ value: 'grass', label: 'Outdoor / Grass' }
	];

	const WALL_MATERIALS: Array<{ value: WallMaterial; label: string }> = [
		{ value: 'drywall', label: 'Drywall' },
		{ value: 'brick', label: 'Brick' },
		{ value: 'concrete', label: 'Concrete' },
		{ value: 'wood', label: 'Wood' }
	];

	const LAYER_LIST: Array<{ id: LayerId; label: string; code: string }> = [
		{ id: 'walls', label: 'Walls', code: 'A-WALL' },
		{ id: 'openings', label: 'Doors & Windows', code: 'A-DOOR' },
		{ id: 'fixtures', label: 'Fixtures & Furniture', code: 'A-FURN' },
		{ id: 'dimensions', label: 'Dimensions', code: 'A-DIMS' },
		{ id: 'rooms', label: 'Room Labels & Areas', code: 'A-AREA' },
		{ id: 'annotations', label: 'Text Annotations', code: 'A-ANNO' },
		{ id: 'grid', label: 'Drafting Grid', code: 'GRID' },
		{ id: 'underlay', label: 'Trace Underlay', code: 'XREF' }
	];

	const SCALE_OPTIONS: ArchitecturalScale[] = [
		'1/4"=1\'',
		'3/16"=1\'',
		'1/8"=1\'',
		'1:50',
		'1:100'
	];

	const SHEET_OPTIONS: Array<{ value: SheetSize; label: string }> = [
		{ value: 'letter', label: 'Letter 8.5×11' },
		{ value: 'tabloid', label: 'Tabloid 11×17' },
		{ value: 'arch_d', label: 'Arch D 24×36' }
	];

	// Derived selections
	let selectedWall = $derived(
		store.selection?.kind === 'wall'
			? store.plan.walls.find((w) => w.id === store.selection?.id) ?? null
			: null
	);
	let selectedOpening = $derived(
		store.selection?.kind === 'opening'
			? store.plan.openings.find((o) => o.id === store.selection?.id) ?? null
			: null
	);
	let selectedFixture = $derived(
		store.selection?.kind === 'fixture'
			? store.plan.fixtures.find((f) => f.id === store.selection?.id) ?? null
			: null
	);
	let selectedRoom = $derived(
		store.selection?.kind === 'room'
			? store.computed.rooms.find(
					(r) => r.id === store.selection?.id || r.centroidKey === store.selection?.id
				) ?? null
			: null
	);
	let selectedAnnotation = $derived(
		store.selection?.kind === 'annotation'
			? store.plan.annotations.find((a) => a.id === store.selection?.id) ?? null
			: null
	);
	let selectedDimension = $derived(
		store.selection?.kind === 'dimension'
			? store.plan.dimensions.find((d) => d.id === store.selection?.id) ?? null
			: null
	);

	// Sync inspector draft strings when selection or units change
	$effect(() => {
		const u = store.plan.units;
		if (selectedWall) {
			wallLenDraft = formatLength(wallLength(selectedWall), u);
			wallThickDraft = formatLength(selectedWall.thickness, u);
			wallHeightDraft = formatLength(selectedWall.height, u);
		}
	});

	$effect(() => {
		const u = store.plan.units;
		if (selectedOpening) {
			opWidthDraft = formatLength(selectedOpening.width, u);
			opHeightDraft = formatLength(selectedOpening.height, u);
			opSillDraft = formatLength(selectedOpening.sillHeight, u);
		}
	});

	$effect(() => {
		const u = store.plan.units;
		if (selectedFixture) {
			fxWidthDraft = formatLength(selectedFixture.width, u);
			fxDepthDraft = formatLength(selectedFixture.depth, u);
			fxHeightDraft = formatLength(selectedFixture.height, u);
		}
	});

	// Auto-switch to Inspect tab when user selects an entity on canvas
	$effect(() => {
		if (store.selection) {
			inspectorTab = 'inspect';
		}
	});

	let filteredSymbols = $derived.by(() => {
		const q = symbolSearch.trim().toLowerCase();
		return ARCHITECTURAL_SYMBOLS.filter((sym) => {
			if (activeCategory !== 'All' && sym.category !== activeCategory) return false;
			if (!q) return true;
			return sym.name.toLowerCase().includes(q) || sym.category.toLowerCase().includes(q);
		});
	});

	let toolHint = $derived.by(() => {
		switch (store.tool) {
			case 'select':
				return 'Click to select walls, openings, fixtures or rooms · Drag endpoints to resize · Del to remove';
			case 'wall':
				return 'Click start & end points · Type exact length (e.g. 14\'6") + Enter · Esc to finish chain';
			case 'room':
				return 'Click and drag diagonally to draw a closed 4-wall room box';
			case 'door':
				return `Click any wall to place ${openingLabel(store.activeOpeningKind)} · Pick door style in Library`;
			case 'window':
				return `Click any wall to place ${openingLabel(store.activeOpeningKind)} · Pick window style in Library`;
			case 'fixture': {
				const sym = getSymbolById(store.activeFixtureSymbolId);
				return `Click canvas to place ${sym?.name ?? 'fixture'} · Press R to rotate 90°`;
			}
			case 'dimension':
				return 'Click two reference points, then click offset distance to place a custom dimension line';
			case 'text':
				return 'Click anywhere on the plan to add an architectural callout note';
			case 'calibrate':
				return 'Click two endpoints of any known wall on your underlay image to calibrate real-world scale';
			case 'pan':
				return 'Drag to pan canvas · Scroll wheel to zoom · Hold Space anytime to pan';
		}
	});

	$effect(() => {
		if (typeof document === 'undefined') return;
		const prevHtml = document.documentElement.style.overscrollBehavior;
		const prevBody = document.body.style.overscrollBehavior;
		document.documentElement.style.overscrollBehavior = 'none';
		document.body.style.overscrollBehavior = 'none';
		return () => {
			document.documentElement.style.overscrollBehavior = prevHtml;
			document.body.style.overscrollBehavior = prevBody;
		};
	});

	onMount(async () => {
		mounted = true;
		trackEvent('studio_open');
		await store.refreshLicense();

		const url = new URL(window.location.href);
		const params = url.searchParams;

		// Handle ?template=
		const tpl = params.get('template');
		if (tpl) {
			if (tpl === 'blank' || tpl === 'new') {
				store.newBlankPlan();
			} else if (STARTER_TEMPLATES.some((t) => t.id === tpl)) {
				store.loadTemplate(tpl);
			}
		}

			// Handle ?project= (requires verified sign-in at /account)
			const projectId = params.get('project');
			if (projectId) {
				try {
					const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
						credentials: 'include'
					});
					if (res.ok) {
						const data = (await res.json()) as { plan?: FloorPlan };
						if (data.plan && data.plan.version === 1) {
							store.loadPlan(data.plan);
							store.showToast(`Loaded cloud project "${data.plan.name}"`, 'success');
							await tick();
							canvas2dRef?.fitToPlan();
						}
					} else {
						store.showToast('Sign in at Account to load cloud-saved projects.', 'error');
					}
				} catch {
					store.showToast('Network error loading cloud project.', 'error');
				}
			}

		// Handle ?modal=trace, ?modal=quickroom, or ?modal=dxf
		const modalParam = params.get('modal');
		if (modalParam === 'trace') {
			traceModalOpen = true;
		} else if (modalParam === 'quickroom') {
			quickRoomModalOpen = true;
		} else if (modalParam === 'dxf') {
			dxfImportModalOpen = true;
		}

		// Handle ?view=2d|3d|split|blueprint
		const viewParam = params.get('view');
		if (
			viewParam === '2d' ||
			viewParam === '3d' ||
			viewParam === 'split' ||
			viewParam === 'blueprint'
		) {
			store.viewMode = viewParam;
		}

		// Handle ?checkout=success or canceled
		const checkoutState = params.get('checkout');
		if (checkoutState === 'success') {
			const sessionId = params.get('session_id') || '';
			const ref = params.get('ref') || '';
			if (sessionId && ref) {
				try {
					const res = await fetch(
						`/api/checkout/verify?session_id=${encodeURIComponent(sessionId)}&ref=${encodeURIComponent(ref)}`,
						{ credentials: 'include' }
					);
					const data = (await res.json().catch(() => ({}))) as {
						ok?: boolean;
						licenseKey?: string;
						tier?: string;
						email?: string;
						amountUsd?: number;
						transactionId?: string;
						error?: string;
					};
					if (res.ok && data.ok && data.licenseKey) {
						try {
							window.localStorage.setItem('truedraft_license_key', data.licenseKey);
						} catch {
							// ignore
						}
						store.licenseKey = data.licenseKey;
						if (data.transactionId && typeof data.amountUsd === 'number' && data.tier) {
							trackPurchaseConversion(data.transactionId, data.amountUsd, data.tier);
						}
						await store.refreshLicense();
						unlockedBanner = {
							licenseKey: data.licenseKey,
							tier: data.tier || store.license.tier,
							email: data.email
						};
						exportModalOpen = true;
						store.showToast('License unlocked! Your clean Blueprint PDF & CAD exports are ready.', 'success', 5000);
					} else {
						store.showToast(data.error || 'Could not verify checkout session.', 'error', 5000);
					}
				} catch {
					store.showToast('Network error verifying checkout.', 'error', 5000);
				}
			}
			params.delete('checkout');
			params.delete('session_id');
			params.delete('ref');
			const nextUrl = `${url.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
			window.history.replaceState({}, '', nextUrl);
		} else if (checkoutState === 'canceled') {
			store.showToast('Checkout canceled — your floor plan is still saved right here.', 'info', 4500);
			params.delete('checkout');
			params.delete('ref');
			const nextUrl = `${url.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
			window.history.replaceState({}, '', nextUrl);
		}
	});

	function selectTool(t: ToolId): void {
		if (t === 'calibrate' && !store.plan.underlay) {
			traceModalOpen = true;
			return;
		}
		store.setTool(t);
		if (t === 'fixture' || t === 'door' || t === 'window') {
			inspectorTab = 'library';
		}
		if (store.viewMode === '3d' || store.viewMode === 'blueprint') {
			store.viewMode = '2d';
		}
	}

	function handleRequestCalibrate(pixelDist: number, p1: Point2D, p2: Point2D): void {
		pendingCalibrate = { pixelDist, p1, p2 };
		calibrateLengthInput = store.plan.units === 'metric' ? '4.5m' : "14'-6\"";
	}

	function applyCalibration(e: SubmitEvent): void {
		e.preventDefault();
		if (!pendingCalibrate || !store.plan.underlay) return;
		const realMeters = parseLength(calibrateLengthInput, store.plan.units);
		if (!realMeters || realMeters <= 0.05 || realMeters > 500) {
			store.showToast('Enter a valid real-world length (e.g. 14\'-6" or 4.5m).', 'error');
			return;
		}
		const newMpp = realMeters / pendingCalibrate.pixelDist;
		store.updateUnderlay({ metersPerPixel: newMpp });
		pendingCalibrate = null;
		store.setTool('wall');
		store.showToast(
			`Underlay calibrated to ${formatLength(realMeters, store.plan.units)}. Ready to trace walls!`,
			'success',
			4000
		);
	}

	function commitWallLength(): void {
		if (!selectedWall) return;
		const len = parseLength(wallLenDraft, store.plan.units);
		if (!len || len < 0.15 || len > 200) {
			wallLenDraft = formatLength(wallLength(selectedWall), store.plan.units);
			return;
		}
		const ang = wallAngle(selectedWall);
		const nx2 = Number((selectedWall.x1 + Math.cos(ang) * len).toFixed(4));
		const ny2 = Number((selectedWall.y1 + Math.sin(ang) * len).toFixed(4));
		store.updateWall(selectedWall.id, { x2: nx2, y2: ny2 }, true);
	}

	function commitWallThickness(): void {
		if (!selectedWall) return;
		const val = parseLength(wallThickDraft, store.plan.units);
		if (!val || val < 0.05 || val > 1.2) {
			wallThickDraft = formatLength(selectedWall.thickness, store.plan.units);
			return;
		}
		store.updateWall(selectedWall.id, { thickness: val }, true);
	}

	function commitWallHeight(): void {
		if (!selectedWall) return;
		const val = parseLength(wallHeightDraft, store.plan.units);
		if (!val || val < 1.2 || val > 12) {
			wallHeightDraft = formatLength(selectedWall.height, store.plan.units);
			return;
		}
		store.updateWall(selectedWall.id, { height: val }, true);
	}

	function commitOpeningDim(field: 'width' | 'height' | 'sillHeight', raw: string): void {
		if (!selectedOpening) return;
		const val = parseLength(raw, store.plan.units);
		const minVal = field === 'sillHeight' ? 0 : 0.25;
		if (val === null || val < minVal || val > 10) {
			opWidthDraft = formatLength(selectedOpening.width, store.plan.units);
			opHeightDraft = formatLength(selectedOpening.height, store.plan.units);
			opSillDraft = formatLength(selectedOpening.sillHeight, store.plan.units);
			return;
		}
		store.updateOpening(selectedOpening.id, { [field]: val }, true);
	}

	function commitFixtureDim(field: 'width' | 'depth' | 'height', raw: string): void {
		if (!selectedFixture) return;
		const val = parseLength(raw, store.plan.units);
		if (!val || val < 0.1 || val > 25) {
			fxWidthDraft = formatLength(selectedFixture.width, store.plan.units);
			fxDepthDraft = formatLength(selectedFixture.depth, store.plan.units);
			fxHeightDraft = formatLength(selectedFixture.height, store.plan.units);
			return;
		}
		store.updateFixture(selectedFixture.id, { [field]: val }, true);
	}

	async function handleSaveProject(): Promise<void> {
		// Local persistence already runs on every edit; cloud sync requires verified sign-in at /account
		if (store.user) {
			if (savingCloud) return;
			savingCloud = true;
			try {
				let payloadPlan: FloorPlan = syncPlanLevels(store.plan);
				if (JSON.stringify(payloadPlan).length > 460_000) {
					payloadPlan = {
						...payloadPlan,
						underlay: null,
						levels: payloadPlan.levels?.map((lvl) => ({ ...lvl, underlay: null }))
					};
				}
				const res = await fetch('/api/projects', {
					method: 'POST',
					credentials: 'include',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						id: store.plan.id,
						name: store.plan.name || 'Untitled Floor Plan',
						plan: payloadPlan
					})
				});
				if (res.ok) {
					store.showToast('Saved locally & synced to cloud.', 'success');
				} else {
					const err = (await res.json().catch(() => ({}))) as { error?: string };
					store.showToast(err.error || 'Saved locally (cloud sync failed).', 'info');
				}
			} catch {
				store.showToast('Saved locally (offline).', 'info');
			} finally {
				savingCloud = false;
			}
				} else {
					store.persistNow();
					store.showToast(
						'Saved in browser · Unlock Clean Blueprint, AutoCAD .DXF & 3D .OBJ ($9) below.',
						'success',
						4500
					);
					exportModalOpen = true;
				}
		}

	function handleGlobalKeyDown(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			if (addFloorMenuOpen) addFloorMenuOpen = false;
			if (plansMenuOpen) plansMenuOpen = false;
			if (renamingLevelId) renamingLevelId = null;
			return;
		}
		if (!(e.metaKey || e.ctrlKey)) return;
		const k = e.key.toLowerCase();
		if (k === 'p') {
			e.preventDefault();
			exportModalOpen = true;
		} else if (k === 's') {
			e.preventDefault();
			void handleSaveProject();
		}
	}

	function handleWindowClick(): void {
		if (addFloorMenuOpen) addFloorMenuOpen = false;
	}

	async function startRenameActiveLevel(): Promise<void> {
		addFloorMenuOpen = false;
		renamingLevelId = store.activeLevel.id;
		renameLevelDraft = store.activeLevel.name;
		await tick();
		renameLevelInputEl?.focus();
		renameLevelInputEl?.select();
	}

	function commitRenameLevel(): void {
		if (!renamingLevelId) return;
		const id = renamingLevelId;
		const nextName = renameLevelDraft.trim();
		renamingLevelId = null;
		if (nextName) {
			store.renameLevel(id, nextName);
		}
	}

	async function handleAddFloor(opts: { position: 'above' | 'below'; copyExteriorWalls: boolean }): Promise<void> {
		addFloorMenuOpen = false;
		renamingLevelId = null;
		store.addLevel(opts);
		await tick();
		canvas2dRef?.fitToPlan();
	}

	function handleExportJsonFile(): void {
		const slug = (store.plan.name || 'truedraft-plan')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'truedraft-plan';
		downloadBlob(
			JSON.stringify(syncPlanLevels(store.plan), null, 2),
			`${slug}.truedraft.json`,
			'application/json;charset=utf-8'
		);
		store.showToast('Downloaded .truedraft.json project file.', 'success');
	}

	async function handleImportJsonFile(e: Event): Promise<void> {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		try {
			const text = await file.text();
			const parsed = JSON.parse(text) as Partial<FloorPlan>;
			if (parsed.version !== 1 || !Array.isArray(parsed.walls) || !parsed.projectMeta) {
				store.showToast('Invalid TrueDraft project file.', 'error');
				return;
			}
			store.loadPlan(parsed as FloorPlan);
			store.showToast(`Imported "${parsed.name || file.name}"`, 'success');
			await tick();
			canvas2dRef?.fitToPlan();
		} catch {
			store.showToast('Could not read JSON file.', 'error');
		}
	}

	async function handleExport2dPng(watermarked: boolean): Promise<void> {
		if (!canvas2dRef) {
			store.viewMode = '2d';
			await tick();
		}
		if (!canvas2dRef) {
			store.showToast('Switch to 2D Plan view to export 2D PNG.', 'error');
			return;
		}
		const dataUrl = canvas2dRef.renderHighResPng(3840, 2160, watermarked);
		if (!dataUrl) {
			store.showToast('Could not render 2D PNG.', 'error');
			return;
		}
		const a = document.createElement('a');
		const slug = (store.plan.name || 'truedraft-plan').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'plan';
		a.href = dataUrl;
		a.download = `${slug}-2d-4k${watermarked ? '-preview' : ''}.png`;
		a.click();
		store.trackFunnel('export_png_2d', { watermarked });
		store.showToast(
			watermarked ? 'Downloaded 4K 2D preview PNG.' : 'Downloaded clean 4K 2D Plan PNG.',
			watermarked ? 'info' : 'success'
		);
	}

	async function handleExport3dPng(watermarked: boolean): Promise<void> {
		if (!viewport3dRef) {
			store.viewMode = 'split';
			await tick();
			await new Promise((r) => setTimeout(r, 250));
		}
		if (!viewport3dRef) {
			store.showToast('Switch to 3D or Split view to export 3D PNG.', 'error');
			return;
		}
		const dataUrl = viewport3dRef.captureSnapshot(3840, 2160, watermarked);
		if (!dataUrl) {
			store.showToast('3D viewport is still initializing. Try again in a moment.', 'error');
			return;
		}
		const a = document.createElement('a');
		const slug = (store.plan.name || 'truedraft-plan').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'plan';
		a.href = dataUrl;
		a.download = `${slug}-3d-4k${watermarked ? '-preview' : ''}.png`;
		a.click();
		store.trackFunnel('export_png_3d', { watermarked });
		store.showToast(
			watermarked ? 'Downloaded 4K 3D preview PNG.' : 'Downloaded clean 4K 3D Perspective PNG.',
			watermarked ? 'info' : 'success'
		);
	}

	async function copyLicenseKey(): Promise<void> {
		if (!unlockedBanner) return;
		try {
			await navigator.clipboard.writeText(unlockedBanner.licenseKey);
			copiedKey = true;
			setTimeout(() => (copiedKey = false), 2000);
		} catch {
			store.showToast('Copy failed — select and copy your key manually.', 'info');
		}
	}

	let prevTraceOpen = false;
	let prevQuickRoomOpen = false;
	$effect(() => {
		if (traceModalOpen && !prevTraceOpen) {
			trackEvent('ai_trace_open');
		}
		prevTraceOpen = traceModalOpen;
	});
	$effect(() => {
		if (quickRoomModalOpen && !prevQuickRoomOpen) {
			trackEvent('quick_room_open');
		}
		prevQuickRoomOpen = quickRoomModalOpen;
	});

		function setViewMode(mode: ViewMode): void {
			if (mode !== store.viewMode) {
				if (mode === '3d' || mode === 'split') {
					trackEvent('view_3d_toggle', { meta: { mode } });
				} else if (mode === 'blueprint') {
					trackEvent('view_blueprint_toggle');
				}
			}
			store.viewMode = mode;
		}

		async function switchTemplate(templateId: string): Promise<void> {
			plansMenuOpen = false;
			store.loadTemplate(templateId);
			trackEvent('template_load', { meta: { templateId } });
			await tick();
			canvas2dRef?.fitToPlan();
		}

		async function startBlankPlan(): Promise<void> {
			plansMenuOpen = false;
			store.newBlankPlan();
			store.setTool('wall');
			trackEvent('template_load', { meta: { templateId: 'blank' } });
			await tick();
			canvas2dRef?.fitToPlan();
		}
	</script>

<svelte:window onkeydown={handleGlobalKeyDown} onclick={handleWindowClick} />

<svelte:head>
	<title>{store.plan.name || 'Studio'} — TrueDraft CAD</title>
	<link rel="canonical" href="https://www.truedraftcad.com/studio" />
</svelte:head>

<div class="studio-shell">
	<!-- Top Drafting Bar (44px) -->
	<header class="topbar">
		<div class="topbar-left">
			<a href="/" class="brand-mark" title="Back to TrueDraft CAD Home">
				<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
					<rect x="2.5" y="2.5" width="19" height="19" stroke="#111418" stroke-width="1.8" />
					<path d="M2.5 14.5H13.5V21.5" stroke="#1D4ED8" stroke-width="1.8" />
					<path d="M13.5 2.5V8.5H21.5" stroke="#111418" stroke-width="1.8" />
				</svg>
				<span class="brand-text">TrueDraft</span>
			</a>

					<div class="divider topbar-divider hide-xs"></div>

					<div class="plans-menu-wrap">
							<button
								type="button"
								class="tb-btn plans-trigger hide-xs"
								aria-haspopup="menu"
								aria-expanded={plansMenuOpen}
								onclick={() => (plansMenuOpen = !plansMenuOpen)}
							>
								<span>Templates</span>
								<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
								<path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
							</svg>
						</button>

						{#if plansMenuOpen}
							<div
								class="plans-backdrop"
								role="presentation"
								onclick={() => (plansMenuOpen = false)}
							></div>
							<div class="plans-popover" role="menu" aria-label="New plan and templates">
								<div class="plans-group-label">Start Your Own Plan</div>
								<button type="button" class="plans-item strong" role="menuitem" onclick={startBlankPlan}>
									<span>+ Blank Canvas</span>
									<span class="plans-meta mono">Draw walls</span>
								</button>
								<button
									type="button"
									class="plans-item"
									role="menuitem"
									onclick={() => {
										plansMenuOpen = false;
										quickRoomModalOpen = true;
									}}
								>
									<span>Quick Room Wizard</span>
									<span class="plans-meta mono">Enter W × L</span>
								</button>
								<button
									type="button"
									class="plans-item"
									role="menuitem"
									onclick={() => {
										plansMenuOpen = false;
										traceModalOpen = true;
									}}
								>
									<span>Trace Sketch or Photo</span>
									<span class="plans-meta mono">AI CAD</span>
								</button>
								<button
									type="button"
									class="plans-item"
									role="menuitem"
									onclick={() => {
										plansMenuOpen = false;
										dxfImportModalOpen = true;
									}}
								>
									<span>Import AutoCAD .DXF</span>
									<span class="plans-meta mono">R12–2018</span>
								</button>

								<div class="plans-sep"></div>
								<div class="plans-group-label">Starter Templates</div>
								{#each STARTER_TEMPLATES as tpl}
									<button
										type="button"
										class="plans-item"
										role="menuitem"
										onclick={() => switchTemplate(tpl.id)}
									>
										<span>{tpl.name}</span>
										<span class="plans-meta mono">{tpl.approxSqFt} sq ft</span>
									</button>
								{/each}
							</div>
						{/if}
					</div>

					<input
						type="text"
						class="plan-name-input hide-xs"
						aria-label="Project Name"
						value={store.plan.name}
						onchange={(e) => store.setPlanSettings({ name: e.currentTarget.value.trim() || 'Untitled Floor Plan' })}
					/>
			</div>

			<div class="topbar-center">
				<div class="view-seg" role="tablist" aria-label="Viewport Mode">
					<button
						type="button"
						role="tab"
						aria-selected={store.viewMode === '2d'}
						class:active={store.viewMode === '2d'}
						onclick={() => setViewMode('2d')}
					>
						<span class="hide-xs">2D Plan</span>
						<span class="show-xs">2D</span>
					</button>
					<button
						type="button"
						role="tab"
						class="hide-xs"
						aria-selected={store.viewMode === 'split'}
						class:active={store.viewMode === 'split'}
						onclick={() => setViewMode('split')}
					>
						Split 2D+3D
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={store.viewMode === '3d'}
						class:active={store.viewMode === '3d'}
						onclick={() => setViewMode('3d')}
					>
						<span class="hide-xs">3D View</span>
						<span class="show-xs">3D</span>
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={store.viewMode === 'blueprint'}
						class:active={store.viewMode === 'blueprint'}
						onclick={() => setViewMode('blueprint')}
					>
						<span class="hide-xs">Blueprint</span>
						<span class="show-xs">Sheet</span>
					</button>
				</div>
			</div>

		<div class="topbar-right">
				<div class="unit-seg hide-xs" title="Measurement Units">
				<button
					type="button"
					class:active={store.plan.units === 'imperial'}
					onclick={() => store.setPlanSettings({ units: 'imperial' })}
				>
					ft-in
				</button>
				<button
					type="button"
					class:active={store.plan.units === 'metric'}
					onclick={() => store.setPlanSettings({ units: 'metric' })}
				>
					m
				</button>
			</div>

				<div class="icon-group hide-xs">
				<button
					type="button"
					class="tb-icon-btn"
					title="Undo (Ctrl+Z)"
					disabled={!store.canUndo}
					onclick={() => store.undo()}
				>
					<svg width="15" height="15" viewBox="0 0 16 16" fill="none">
						<path d="M5.5 4.5L2.5 7.5L5.5 10.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
						<path d="M3 7.5H10C12 7.5 13.5 9 13.5 11C13.5 12 13 12.8 12.2 13.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
				</button>
				<button
					type="button"
					class="tb-icon-btn"
					title="Redo (Ctrl+Shift+Z)"
					disabled={!store.canRedo}
					onclick={() => store.redo()}
				>
					<svg width="15" height="15" viewBox="0 0 16 16" fill="none">
						<path d="M10.5 4.5L13.5 7.5L10.5 10.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
						<path d="M13 7.5H6C4 7.5 2.5 9 2.5 11C2.5 12 3 12.8 3.8 13.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
				</button>
				<button
					type="button"
					class="tb-icon-btn"
					title="Fit Plan to View"
					onclick={() => canvas2dRef?.fitToPlan()}
				>
					<svg width="15" height="15" viewBox="0 0 16 16" fill="none">
						<path d="M2.5 6V2.5H6M10 2.5H13.5V6M13.5 10V13.5H10M6 13.5H2.5V10" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
				</button>
			</div>

			<div class="divider hide-md"></div>

			<button type="button" class="tb-btn hide-sm" onclick={() => (traceModalOpen = true)}>
				Trace Sketch
			</button>
			<button type="button" class="tb-btn hide-md" onclick={() => (quickRoomModalOpen = true)}>
				Quick Room
			</button>
			<button
				type="button"
				class="tb-btn hide-md"
				disabled={savingCloud}
				onclick={handleSaveProject}
			>
				{savingCloud ? 'Saving…' : 'Save'}
			</button>

				<button
					type="button"
					class="tb-btn tb-primary"
					onclick={() => (exportModalOpen = true)}
				>
					<span class="hide-xs">{store.license.licensed ? 'Download Files' : 'Download Blueprint'}</span>
					<span class="show-xs">Download</span>
				</button>

			<button
				type="button"
				class="tb-icon-btn mobile-inspector-btn"
				title="Toggle Inspector"
				onclick={() => (inspectorOpenMobile = !inspectorOpenMobile)}
			>
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
					<rect x="2" y="2.5" width="12" height="11" stroke="currentColor" stroke-width="1.4" />
					<path d="M10 2.5V13.5" stroke="currentColor" stroke-width="1.4" />
				</svg>
			</button>
		</div>
	</header>

		<!-- Slim Mobile Quick-Action Bar (<=640px only) -->
		<div class="mobile-action-bar" aria-label="Quick Mobile Actions">
			<button
				type="button"
				class="mob-act-btn"
				onclick={() => (plansMenuOpen = !plansMenuOpen)}
			>
				Templates
			</button>
			<button
				type="button"
				class="mob-act-btn"
				disabled={!store.canUndo}
				onclick={() => store.undo()}
			>
				Undo
			</button>
		<button
			type="button"
			class="mob-act-btn"
			onclick={() => (traceModalOpen = true)}
		>
			Trace Sketch
		</button>
		<button
			type="button"
			class="mob-act-btn"
			onclick={() => (quickRoomModalOpen = true)}
		>
			Quick Room
		</button>
		<button
			type="button"
			class="mob-act-btn"
			onclick={() => canvas2dRef?.fitToPlan()}
		>
			Fit
		</button>
	</div>

	<!-- Post-Checkout License Unlocked Banner -->
	{#if unlockedBanner}
		<div class="unlock-success-banner">
			<div class="unlock-banner-left">
				<span class="unlock-tag">LICENSE UNLOCKED · {unlockedBanner.tier.toUpperCase()}</span>
				<span class="unlock-msg">Your permanent license key:</span>
				<code class="unlock-key mono">{unlockedBanner.licenseKey}</code>
				<button type="button" class="copy-key-btn" onclick={copyLicenseKey}>
					{copiedKey ? 'Copied' : 'Copy Key'}
				</button>
				<a href="/account" class="account-link">Manage in Account</a>
			</div>
			<button
				type="button"
				class="banner-close"
				aria-label="Dismiss banner"
				onclick={() => (unlockedBanner = null)}
			>
				×
			</button>
		</div>
	{/if}

	<!-- Main Workspace -->
	<div class="workspace">
		<!-- Left CAD Tool Rail (54px) -->
		<aside class="tool-rail" aria-label="CAD Drafting Tools">
			<div class="tool-list">
				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'select'}
					title="Select / Move (V)"
					onclick={() => selectTool('select')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path d="M4 2.5L13.5 9.2L9.2 10.2L11.2 14.8L9.2 15.6L7.2 11L4 13.8V2.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
					</svg>
					<span>Select</span>
					<kbd class="mono">V</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'wall'}
					title="Draw Wall (W)"
					onclick={() => selectTool('wall')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path d="M3 13.5L15 4.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" />
						<circle cx="3" cy="13.5" r="1.8" fill="currentColor" />
						<circle cx="15" cy="4.5" r="1.8" fill="currentColor" />
					</svg>
					<span>Wall</span>
					<kbd class="mono">W</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'room'}
					title="Draw Room Box (B)"
					onclick={() => selectTool('room')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<rect x="3" y="4" width="12" height="10" stroke="currentColor" stroke-width="1.8" />
						<path d="M3 9H7" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 1.5" />
					</svg>
					<span>Room</span>
					<kbd class="mono">B</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'door'}
					title="Place Door (D)"
					onclick={() => selectTool('door')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path d="M4 14V4H5.5V14" stroke="currentColor" stroke-width="1.5" />
						<path d="M4.5 14H14.5" stroke="currentColor" stroke-width="1.3" />
						<path d="M5.5 4C10.5 4 14 7.8 14 14" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 1.5" />
					</svg>
					<span>Door</span>
					<kbd class="mono">D</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'window'}
					title="Place Window (N)"
					onclick={() => selectTool('window')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<rect x="2.5" y="6" width="13" height="6" stroke="currentColor" stroke-width="1.5" />
						<path d="M2.5 9H15.5M9 6V12" stroke="currentColor" stroke-width="1.3" />
					</svg>
					<span>Window</span>
					<kbd class="mono">N</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'fixture'}
					title="Architectural Fixtures & Furniture"
					onclick={() => selectTool('fixture')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<rect x="3" y="4.5" width="12" height="9" rx="1" stroke="currentColor" stroke-width="1.4" />
						<path d="M3 8.5H15M6 4.5V8.5M12 4.5V8.5" stroke="currentColor" stroke-width="1.2" />
					</svg>
					<span>Fixtures</span>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'dimension'}
					title="Custom Dimension Line (M)"
					onclick={() => selectTool('dimension')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path d="M3 12V6M15 12V6M3 9H15" stroke="currentColor" stroke-width="1.4" />
						<path d="M5.2 7L3 9L5.2 11M12.8 7L15 9L12.8 11" stroke="currentColor" stroke-width="1.3" />
					</svg>
					<span>Dim</span>
					<kbd class="mono">M</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'text'}
					title="Text Callout (T)"
					onclick={() => selectTool('text')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path d="M4 4.5H14M9 4.5V14M6.5 14H11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
					<span>Text</span>
					<kbd class="mono">T</kbd>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'calibrate'}
					title="Calibrate Underlay Scale"
					onclick={() => selectTool('calibrate')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<rect x="2.5" y="6.5" width="13" height="5" stroke="currentColor" stroke-width="1.4" />
						<path d="M5.5 6.5V9M8.5 6.5V10M11.5 6.5V9" stroke="currentColor" stroke-width="1.3" />
					</svg>
					<span>Scale</span>
				</button>

				<button
					type="button"
					class="tool-btn"
					class:active={store.tool === 'pan'}
					title="Pan Canvas (H / Space)"
					onclick={() => selectTool('pan')}
				>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path d="M9 2.5V15.5M2.5 9H15.5M9 2.5L7 4.5M9 2.5L11 4.5M9 15.5L7 13.5M9 15.5L11 13.5M2.5 9L4.5 7M2.5 9L4.5 11M15.5 9L13.5 7M15.5 9L13.5 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="square" />
					</svg>
					<span>Pan</span>
					<kbd class="mono">H</kbd>
				</button>
			</div>

			<div class="snap-stack">
				<button
					type="button"
					class="snap-pill"
					class:active={store.snap.grid}
					title="Snap to Grid"
					onclick={() => (store.snap.grid = !store.snap.grid)}
				>
					Grid
				</button>
				<button
					type="button"
					class="snap-pill"
					class:active={store.snap.ortho}
					title="Orthogonal 90° Lock"
					onclick={() => (store.snap.ortho = !store.snap.ortho)}
				>
					Ortho
				</button>
				<button
					type="button"
					class="snap-pill"
					class:active={store.snap.endpoint}
					title="Snap to Wall Endpoints"
					onclick={() => (store.snap.endpoint = !store.snap.endpoint)}
				>
					Snap
				</button>
			</div>
		</aside>

		<!-- Center Viewport -->
		<main class="center-stage">
			<!-- Multi-Story Architectural Level Strip (34px) -->
			<div class="level-strip" role="region" aria-label="Floor levels">
				<div class="level-tabs" role="tablist" aria-label="Building stories">
					{#each store.levels as lvl (lvl.id)}
						{@const isActive = lvl.id === store.activeLevel.id}
						{#if renamingLevelId === lvl.id}
							<form
								class="level-rename-form"
								onsubmit={(e) => {
									e.preventDefault();
									commitRenameLevel();
								}}
							>
								<input
									bind:this={renameLevelInputEl}
									type="text"
									class="level-rename-input"
									aria-label="Floor level name"
									maxlength="40"
									bind:value={renameLevelDraft}
									onblur={commitRenameLevel}
									onkeydown={(e) => {
										if (e.key === 'Escape') {
											e.stopPropagation();
											renamingLevelId = null;
										}
									}}
								/>
							</form>
						{:else}
							<button
								type="button"
								role="tab"
								aria-selected={isActive}
								class="level-tab"
								class:active={isActive}
								onclick={() => {
									renamingLevelId = null;
									store.switchLevel(lvl.id);
								}}
								ondblclick={() => {
									if (isActive && store.isMultiLevel) startRenameActiveLevel();
								}}
							>
								{lvl.name}
							</button>
						{/if}
					{/each}
				</div>

				<div class="level-add-wrap" role="presentation" onclick={(e) => e.stopPropagation()}>
					<button
						type="button"
						class="level-add-btn"
						aria-haspopup="menu"
						aria-expanded={addFloorMenuOpen}
						onclick={() => (addFloorMenuOpen = !addFloorMenuOpen)}
					>
						+ Floor
					</button>

					{#if addFloorMenuOpen}
						<div class="level-add-menu" role="menu" aria-label="Add floor level">
							<button
								type="button"
								role="menuitem"
								class="level-menu-item"
								onclick={() => handleAddFloor({ position: 'above', copyExteriorWalls: true })}
							>
								<span>Add Floor Above</span>
								<span class="level-menu-meta mono">Copy exterior walls</span>
							</button>
							<button
								type="button"
								role="menuitem"
								class="level-menu-item"
								onclick={() => handleAddFloor({ position: 'above', copyExteriorWalls: false })}
							>
								<span>Add Blank Floor Above</span>
								<span class="level-menu-meta mono">Empty</span>
							</button>
							<button
								type="button"
								role="menuitem"
								class="level-menu-item"
								onclick={() => handleAddFloor({ position: 'below', copyExteriorWalls: true })}
							>
								<span>Add Basement Below</span>
								<span class="level-menu-meta mono">Copy exterior walls</span>
							</button>
						</div>
					{/if}
				</div>

				<div class="level-controls">
					{#if store.belowLevel}
						<button
							type="button"
							class="level-ghost-btn"
							class:active={store.showGhostBelow}
							aria-pressed={store.showGhostBelow}
							onclick={() => store.toggleGhostBelow()}
							title={`Show dashed alignment reference of ${store.belowLevel.name}`}
						>
							Ghost Below
						</button>
					{/if}

					{#if store.isMultiLevel}
						<span class="level-total-badge mono hide-xs">
							{store.levels.length} Floors · {formatArea(store.totalBuildingAreaSqM, store.plan.units)} total
						</span>
						<button
							type="button"
							class="level-action-btn"
							onclick={startRenameActiveLevel}
							title="Rename active floor"
						>
							Rename
						</button>
						<button
							type="button"
							class="level-action-btn danger"
							onclick={() => store.deleteLevel(store.activeLevel.id)}
							title="Delete active floor"
						>
							Delete
						</button>
					{/if}
				</div>
			</div>

			{#if pendingCalibrate}
				<form class="calibrate-bar" onsubmit={applyCalibration}>
					<span class="cal-label">
						Enter real length between your 2 points (e.g. 14'-6" or 4.5m):
					</span>
					<input
						type="text"
						class="mono cal-input"
						bind:value={calibrateLengthInput}
					/>
					<button type="submit" class="btn btn-primary btn-sm">Apply Scale</button>
					<button
						type="button"
						class="btn btn-sm"
						onclick={() => (pendingCalibrate = null)}
					>
						Cancel
					</button>
				</form>
			{/if}

			{#if tracedReadyBanner}
				<div class="trace-ready-bar" role="status">
					<span class="trace-ready-copy">
						<strong>AI Trace Ready:</strong> {tracedReadyBanner.wallCount} walls &amp; {tracedReadyBanner.openingCount} openings traced to CAD.
					</span>
					<div class="trace-ready-actions">
						<button
							type="button"
							class="btn btn-sm"
							onclick={() => {
								store.viewMode = '3d';
								trackEvent('view_3d_toggle', { meta: { mode: '3d', source: 'trace_bar' } });
							}}
						>
							View 3D
						</button>
						<button
							type="button"
							class="btn btn-sm"
							onclick={() => {
								store.viewMode = 'blueprint';
								trackEvent('view_blueprint_toggle', { meta: { source: 'trace_bar' } });
							}}
						>
							Preview Blueprint
						</button>
						<button
							type="button"
							class="btn btn-primary btn-sm"
							onclick={() => (exportModalOpen = true)}
						>
							{store.license.licensed ? 'Download PDF / DXF' : 'Export PDF & DXF ($9)'}
						</button>
						<button
							type="button"
							class="trace-ready-close"
							aria-label="Dismiss"
							onclick={() => (tracedReadyBanner = null)}
						>
							×
						</button>
					</div>
				</div>
			{/if}

			<div class="viewport-area">
				{#if store.viewMode === '2d'}
					<div class="pane-full">
						{#if mounted}
							<Canvas2D
								bind:this={canvas2dRef}
								{store}
								onRequestCalibrate={handleRequestCalibrate}
							/>
						{/if}
					</div>
				{:else if store.viewMode === '3d'}
					<div class="pane-full">
						{#if mounted}
							<Viewport3D
								bind:this={viewport3dRef}
								{store}
								onOpenExportModal={() => (exportModalOpen = true)}
							/>
						{/if}
					</div>
				{:else if store.viewMode === 'split'}
					<div class="split-grid">
						<div class="split-pane">
							{#if mounted}
								<Canvas2D
									bind:this={canvas2dRef}
									{store}
									onRequestCalibrate={handleRequestCalibrate}
								/>
							{/if}
						</div>
						<div class="split-pane split-right">
							{#if mounted}
								<Viewport3D
									bind:this={viewport3dRef}
									{store}
									onOpenExportModal={() => (exportModalOpen = true)}
								/>
							{/if}
						</div>
					</div>
				{:else}
					<div class="pane-full">
						<BlueprintPreview
							{store}
							onOpenExportModal={() => (exportModalOpen = true)}
						/>
					</div>
				{/if}

				{#if store.toast}
					<div
						class="toast-pill"
						class:success={store.toast.kind === 'success'}
						class:error={store.toast.kind === 'error'}
						role="status"
					>
						{store.toast.message}
					</div>
				{/if}
			</div>

			<!-- Bottom Status Bar (28px) -->
			<footer class="statusbar">
				<div class="status-stats mono">
					<span>Net Area: <strong>{formatArea(store.computed.takeoff.totalNetAreaSqM, store.plan.units)}</strong></span>
					<span>Rooms: <strong>{store.computed.rooms.length}</strong></span>
					<span>Walls: <strong>{store.plan.walls.length}</strong></span>
					<span>Doors/Win: <strong>{store.computed.takeoff.doorCount}/{store.computed.takeoff.windowCount}</strong></span>
				</div>

					<div class="status-hint hide-md">{toolHint}</div>

					<div class="status-right">
						{#if !store.license.licensed}
							<button
								type="button"
								class="status-export-btn hide-sm"
								onclick={() => (exportModalOpen = true)}
							>
								Export Clean Blueprint ($9) →
							</button>
						{/if}
						<div class="status-zoom">
							<button type="button" onclick={() => canvas2dRef?.zoomBy(0.82)} title="Zoom Out">−</button>
							<button type="button" onclick={() => canvas2dRef?.fitToPlan()} title="Fit Plan">Fit</button>
							<button type="button" onclick={() => canvas2dRef?.zoomBy(1.22)} title="Zoom In">+</button>
						</div>
					</div>
				</footer>
		</main>

		<!-- Right Inspector Panel (292px) -->
		<aside class="inspector" class:mobile-open={inspectorOpenMobile}>
			<div class="inspector-tabs" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={inspectorTab === 'inspect'}
					class:active={inspectorTab === 'inspect'}
					onclick={() => (inspectorTab = 'inspect')}
				>
					Inspect
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={inspectorTab === 'library'}
					class:active={inspectorTab === 'library'}
					onclick={() => (inspectorTab = 'library')}
				>
					Library
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={inspectorTab === 'takeoff'}
					class:active={inspectorTab === 'takeoff'}
					onclick={() => (inspectorTab = 'takeoff')}
				>
					Takeoff
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={inspectorTab === 'layers'}
					class:active={inspectorTab === 'layers'}
					onclick={() => (inspectorTab = 'layers')}
				>
					Layers
				</button>
			</div>

			<div class="inspector-body">
				<!-- TAB 1: INSPECT -->
				{#if inspectorTab === 'inspect'}
					{#if selectedWall}
						<div class="insp-section">
							<div class="insp-head">
								<h3>Wall Properties</h3>
								<span class="mono id-chip">{selectedWall.exterior ? 'A-WALL' : 'A-WALL-INTR'}</span>
							</div>

							<label class="insp-field">
								<span>Exact Length</span>
								<div class="inline-commit">
									<input
										type="text"
										class="mono"
										bind:value={wallLenDraft}
										onblur={commitWallLength}
										onkeydown={(e) => e.key === 'Enter' && commitWallLength()}
									/>
									<button type="button" class="mini-btn" onclick={commitWallLength}>Set</button>
								</div>
							</label>

							<div class="insp-field">
								<span>Wall Classification</span>
								<div class="seg-2">
									<button
										type="button"
										class:active={selectedWall.exterior}
										onclick={() =>
											store.updateWall(selectedWall.id, {
												exterior: true,
												thickness: 0.1524
											})}
									>
										Exterior (6")
									</button>
									<button
										type="button"
										class:active={!selectedWall.exterior}
										onclick={() =>
											store.updateWall(selectedWall.id, {
												exterior: false,
												thickness: 0.1143
											})}
									>
										Interior (4.5")
									</button>
								</div>
							</div>

							<div class="insp-row-2">
								<label class="insp-field">
									<span>Thickness</span>
									<input
										type="text"
										class="mono"
										bind:value={wallThickDraft}
										onblur={commitWallThickness}
										onkeydown={(e) => e.key === 'Enter' && commitWallThickness()}
									/>
								</label>
								<label class="insp-field">
									<span>Height</span>
									<input
										type="text"
										class="mono"
										bind:value={wallHeightDraft}
										onblur={commitWallHeight}
										onkeydown={(e) => e.key === 'Enter' && commitWallHeight()}
									/>
								</label>
							</div>

							<label class="insp-field">
								<span>Material</span>
								<select
									value={selectedWall.material}
									onchange={(e) =>
										store.updateWall(selectedWall.id, {
											material: e.currentTarget.value as WallMaterial
										})}
								>
									{#each WALL_MATERIALS as m}
										<option value={m.value}>{m.label}</option>
									{/each}
								</select>
							</label>

							<button
								type="button"
								class="danger-btn"
								onclick={() => store.deleteWall(selectedWall.id)}
							>
								Delete Wall
							</button>
						</div>
					{:else if selectedOpening}
						<div class="insp-section">
							<div class="insp-head">
								<h3>{isDoorKind(selectedOpening.kind) ? 'Door' : 'Window'} Properties</h3>
								<span class="mono id-chip">{selectedOpening.tag || 'OP'}</span>
							</div>

							<label class="insp-field">
								<span>Type</span>
								<select
									value={selectedOpening.kind}
									onchange={(e) =>
										store.updateOpening(selectedOpening.id, {
											kind: e.currentTarget.value as OpeningKind
										})}
								>
									{#each isDoorKind(selectedOpening.kind) ? DOOR_KINDS : WINDOW_KINDS as k}
										<option value={k}>{openingLabel(k)}</option>
									{/each}
								</select>
							</label>

							<div class="insp-row-2">
								<label class="insp-field">
									<span>Width</span>
									<input
										type="text"
										class="mono"
										bind:value={opWidthDraft}
										onblur={() => commitOpeningDim('width', opWidthDraft)}
										onkeydown={(e) => e.key === 'Enter' && commitOpeningDim('width', opWidthDraft)}
									/>
								</label>
								<label class="insp-field">
									<span>Height</span>
									<input
										type="text"
										class="mono"
										bind:value={opHeightDraft}
										onblur={() => commitOpeningDim('height', opHeightDraft)}
										onkeydown={(e) => e.key === 'Enter' && commitOpeningDim('height', opHeightDraft)}
									/>
								</label>
							</div>

							<div class="insp-row-2">
								{#if isWindowKind(selectedOpening.kind)}
									<label class="insp-field">
										<span>Sill Height</span>
										<input
											type="text"
											class="mono"
											bind:value={opSillDraft}
											onblur={() => commitOpeningDim('sillHeight', opSillDraft)}
											onkeydown={(e) =>
												e.key === 'Enter' && commitOpeningDim('sillHeight', opSillDraft)}
										/>
									</label>
								{/if}
								<label class="insp-field">
									<span>Schedule Tag</span>
									<input
										type="text"
										class="mono"
										value={selectedOpening.tag ?? ''}
										onchange={(e) =>
											store.updateOpening(selectedOpening.id, { tag: e.currentTarget.value.trim() })}
									/>
								</label>
							</div>

							{#if isDoorKind(selectedOpening.kind)}
								<button
									type="button"
									class="btn btn-sm full-w"
									onclick={() => store.flipOpeningSwing(selectedOpening.id)}
								>
									Flip Door Swing / Hinge
								</button>
							{/if}

							<button
								type="button"
								class="danger-btn"
								onclick={() => store.deleteOpening(selectedOpening.id)}
							>
								Delete {isDoorKind(selectedOpening.kind) ? 'Door' : 'Window'}
							</button>
						</div>
					{:else if selectedFixture}
						{@const symInfo = getSymbolById(selectedFixture.symbolId)}
						<div class="insp-section">
							<div class="insp-head">
								<h3>Fixture Properties</h3>
								<span class="mono id-chip">A-FURN</span>
							</div>

							<div class="insp-sub">{symInfo?.name ?? selectedFixture.symbolId}</div>

							<label class="insp-field">
								<span>Label</span>
								<input
									type="text"
									value={selectedFixture.label ?? ''}
									placeholder={symInfo?.name ?? 'Optional label'}
									onchange={(e) =>
										store.updateFixture(selectedFixture.id, { label: e.currentTarget.value })}
								/>
							</label>

							<div class="insp-row-3">
								<label class="insp-field">
									<span>Width</span>
									<input
										type="text"
										class="mono"
										bind:value={fxWidthDraft}
										onblur={() => commitFixtureDim('width', fxWidthDraft)}
										onkeydown={(e) => e.key === 'Enter' && commitFixtureDim('width', fxWidthDraft)}
									/>
								</label>
								<label class="insp-field">
									<span>Depth</span>
									<input
										type="text"
										class="mono"
										bind:value={fxDepthDraft}
										onblur={() => commitFixtureDim('depth', fxDepthDraft)}
										onkeydown={(e) => e.key === 'Enter' && commitFixtureDim('depth', fxDepthDraft)}
									/>
								</label>
								<label class="insp-field">
									<span>Height</span>
									<input
										type="text"
										class="mono"
										bind:value={fxHeightDraft}
										onblur={() => commitFixtureDim('height', fxHeightDraft)}
										onkeydown={(e) => e.key === 'Enter' && commitFixtureDim('height', fxHeightDraft)}
									/>
								</label>
							</div>

							<div class="insp-field">
								<span>Rotation ({Math.round(selectedFixture.rotationDeg)}°)</span>
								<div class="rot-row">
									<button
										type="button"
										class="mini-btn"
										onclick={() => store.rotateFixture(selectedFixture.id, -90)}
									>
										−90°
									</button>
									<input
										type="number"
										class="mono"
										value={Math.round(selectedFixture.rotationDeg)}
										onchange={(e) =>
											store.updateFixture(selectedFixture.id, {
												rotationDeg: Number(e.currentTarget.value) || 0
											})}
									/>
									<button
										type="button"
										class="mini-btn"
										onclick={() => store.rotateFixture(selectedFixture.id, 90)}
									>
										+90°
									</button>
								</div>
							</div>

							<button
								type="button"
								class="danger-btn"
								onclick={() => store.deleteFixture(selectedFixture.id)}
							>
								Delete Fixture
							</button>
						</div>
					{:else if selectedRoom}
						<div class="insp-section">
							<div class="insp-head">
								<h3>Room Properties</h3>
								<span class="mono id-chip">A-AREA</span>
							</div>

							<div class="kv-grid">
								<div>
									<span class="kv-k">Net Area</span>
									<strong class="mono">{formatArea(selectedRoom.areaSqM, store.plan.units)}</strong>
								</div>
								<div>
									<span class="kv-k">Perimeter</span>
									<strong class="mono">{formatLength(selectedRoom.perimeterM, store.plan.units)}</strong>
								</div>
							</div>

							<label class="insp-field">
								<span>Room Name</span>
								<input
									type="text"
									value={selectedRoom.name}
									onchange={(e) =>
										store.updateRoomOverride(selectedRoom, {
											name: e.currentTarget.value.trim() || 'Room'
										})}
								/>
							</label>

							<label class="insp-field">
								<span>Floor Finish</span>
								<select
									value={selectedRoom.floorMaterial}
									onchange={(e) =>
										store.updateRoomOverride(selectedRoom, {
											floorMaterial: e.currentTarget.value as FloorMaterial
										})}
								>
									{#each FLOOR_MATERIALS as fm}
										<option value={fm.value}>{fm.label}</option>
									{/each}
								</select>
							</label>
						</div>
					{:else if selectedAnnotation}
						<div class="insp-section">
							<div class="insp-head">
								<h3>Text Annotation</h3>
								<span class="mono id-chip">A-ANNO</span>
							</div>

							<label class="insp-field">
								<span>Callout Text</span>
								<input
									type="text"
									value={selectedAnnotation.text}
									onchange={(e) =>
										store.updateAnnotation(selectedAnnotation.id, { text: e.currentTarget.value })}
								/>
							</label>

							<div class="insp-row-2">
								<label class="insp-field">
									<span>Font Scale</span>
									<input
										type="number"
										step="0.1"
										min="0.5"
										max="3"
										class="mono"
										value={selectedAnnotation.fontSize}
										onchange={(e) =>
											store.updateAnnotation(selectedAnnotation.id, {
												fontSize: Math.max(0.5, Number(e.currentTarget.value) || 1)
											})}
									/>
								</label>
								<label class="insp-field">
									<span>Rotation (°)</span>
									<input
										type="number"
										class="mono"
										value={selectedAnnotation.rotationDeg}
										onchange={(e) =>
											store.updateAnnotation(selectedAnnotation.id, {
												rotationDeg: Number(e.currentTarget.value) || 0
											})}
									/>
								</label>
							</div>

							<button
								type="button"
								class="danger-btn"
								onclick={() => store.deleteAnnotation(selectedAnnotation.id)}
							>
								Delete Annotation
							</button>
						</div>
					{:else if selectedDimension}
						{@const dLen = Math.hypot(
							selectedDimension.x2 - selectedDimension.x1,
							selectedDimension.y2 - selectedDimension.y1
						)}
						<div class="insp-section">
							<div class="insp-head">
								<h3>Custom Dimension</h3>
								<span class="mono id-chip">A-DIMS</span>
							</div>

							<div class="kv-grid">
								<div>
									<span class="kv-k">Measured</span>
									<strong class="mono">{formatLength(dLen, store.plan.units)}</strong>
								</div>
								<div>
									<span class="kv-k">Offset</span>
									<strong class="mono">{formatLength(Math.abs(selectedDimension.offset), store.plan.units)}</strong>
								</div>
							</div>

							<button
								type="button"
								class="danger-btn"
								onclick={() => store.deleteDimension(selectedDimension.id)}
							>
								Delete Dimension
							</button>
						</div>
						{:else}
							<!-- Quick Start Strip for First-Time Visitors -->
							<div class="insp-section quickstart-section">
								<div class="insp-head">
									<h3>Your Plan</h3>
									<span class="mono id-chip">FREE DRAFT</span>
								</div>
									<div class="quickstart-grid">
										<button type="button" class="qs-btn" onclick={startBlankPlan}>
											Blank Canvas
										</button>
										<button type="button" class="qs-btn" onclick={() => (quickRoomModalOpen = true)}>
											Quick Room
										</button>
										<button type="button" class="qs-btn" onclick={() => (inspectorTab = 'library')}>
											Add Furniture
										</button>
										<button type="button" class="qs-btn" onclick={() => (traceModalOpen = true)}>
											Trace Sketch
										</button>
									</div>
									<button
										type="button"
										class="btn btn-primary btn-sm full-w qs-download-btn"
										onclick={() => (exportModalOpen = true)}
									>
										{store.license.licensed ? 'Download Blueprint & CAD Files' : 'Download Clean Blueprint (from $9)'}
									</button>
								</div>

							<!-- Project Title Block & Underlay Controls -->
							<div class="insp-section">
							<div class="insp-head">
								<h3>Title Block &amp; Sheet</h3>
								<span class="mono id-chip">{store.plan.projectMeta.sheetNumber || 'A1.0'}</span>
							</div>

							<label class="insp-field">
								<span>Project Address</span>
								<input
									type="text"
									value={store.plan.projectMeta.address}
									placeholder="1240 Cedar Ridge Ln"
									onchange={(e) => store.updatePlanMeta({ address: e.currentTarget.value })}
								/>
							</label>

							<div class="insp-row-2">
								<label class="insp-field">
									<span>Client Name</span>
									<input
										type="text"
										value={store.plan.projectMeta.clientName}
										placeholder="Client"
										onchange={(e) => store.updatePlanMeta({ clientName: e.currentTarget.value })}
									/>
								</label>
								<label class="insp-field">
									<span>Drawn By</span>
									<input
										type="text"
										value={store.plan.projectMeta.drawnBy}
										placeholder="Designer"
										onchange={(e) => store.updatePlanMeta({ drawnBy: e.currentTarget.value })}
									/>
								</label>
							</div>

							<label class="insp-field">
								<span>Firm / Studio</span>
								<input
									type="text"
									value={store.plan.projectMeta.firmName}
									placeholder="Firm Name"
									onchange={(e) => store.updatePlanMeta({ firmName: e.currentTarget.value })}
								/>
							</label>

							<div class="insp-row-2">
								<label class="insp-field">
									<span>Scale</span>
									<select
										value={store.plan.scale}
										onchange={(e) =>
											store.setPlanSettings({ scale: e.currentTarget.value as ArchitecturalScale })}
									>
										{#each SCALE_OPTIONS as sc}
											<option value={sc}>{sc}</option>
										{/each}
									</select>
								</label>
								<label class="insp-field">
									<span>Sheet Size</span>
									<select
										value={store.plan.sheetSize}
										onchange={(e) =>
											store.setPlanSettings({ sheetSize: e.currentTarget.value as SheetSize })}
									>
										{#each SHEET_OPTIONS as sh}
											<option value={sh.value}>{sh.label}</option>
										{/each}
									</select>
								</label>
							</div>

							<label class="insp-field">
								<span>North Arrow ({store.plan.projectMeta.northAngleDeg}°)</span>
								<input
									type="range"
									min="0"
									max="355"
									step="5"
									value={store.plan.projectMeta.northAngleDeg}
									oninput={(e) =>
										store.updatePlanMeta({ northAngleDeg: Number(e.currentTarget.value) })}
								/>
							</label>
						</div>

						<div class="insp-section">
							<div class="insp-head">
								<h3>Underlay Image</h3>
								<span class="mono id-chip">XREF</span>
							</div>

							{#if store.plan.underlay}
								<div class="underlay-name mono">{store.plan.underlay.name}</div>
								<label class="insp-field">
									<span>Opacity ({Math.round(store.plan.underlay.opacity * 100)}%)</span>
									<input
										type="range"
										min="0.05"
										max="1"
										step="0.05"
										value={store.plan.underlay.opacity}
										oninput={(e) =>
											store.updateUnderlay({ opacity: Number(e.currentTarget.value) })}
									/>
								</label>

								<div class="insp-row-2">
									<button
										type="button"
										class="btn btn-sm"
										onclick={() =>
											store.updateUnderlay({ visible: !store.plan.underlay?.visible })}
									>
										{store.plan.underlay.visible ? 'Hide' : 'Show'}
									</button>
									<button
										type="button"
										class="btn btn-sm"
										onclick={() => selectTool('calibrate')}
									>
										Calibrate Scale
									</button>
								</div>

								<button
									type="button"
									class="danger-btn"
									onclick={() => store.setUnderlay(null)}
								>
									Remove Underlay
								</button>
							{:else}
								<p class="insp-muted">
									Import a sketch, blueprint photo, or listing floor plan to trace directly to scale.
								</p>
								<button
									type="button"
									class="btn btn-sm full-w"
									onclick={() => (traceModalOpen = true)}
								>
									Upload / Trace Sketch
								</button>
							{/if}
						</div>
					{/if}

				<!-- TAB 2: LIBRARY -->
				{:else if inspectorTab === 'library'}
					{#if store.tool === 'door' || store.tool === 'window'}
						<div class="insp-section">
							<div class="insp-head">
								<h3>{store.tool === 'door' ? 'Door Types' : 'Window Types'}</h3>
								<span class="mono id-chip">{store.tool === 'door' ? 'A-DOOR' : 'A-GLAZ'}</span>
							</div>
							<div class="opening-pills">
								{#each store.tool === 'door' ? DOOR_KINDS : WINDOW_KINDS as kind}
									<button
										type="button"
										class="op-pill"
										class:active={store.activeOpeningKind === kind}
										onclick={() => (store.activeOpeningKind = kind)}
									>
										{openingLabel(kind)}
									</button>
								{/each}
							</div>
						</div>
					{/if}

					<div class="insp-section">
						<div class="insp-head">
							<h3>Architectural Symbols</h3>
							<span class="mono id-chip">{filteredSymbols.length}</span>
						</div>

						<input
							type="search"
							class="lib-search"
							placeholder={`Search ${ARCHITECTURAL_SYMBOLS.length} fixtures & symbols…`}
							bind:value={symbolSearch}
						/>

						<div class="cat-pills">
							<button
								type="button"
								class="cat-pill"
								class:active={activeCategory === 'All'}
								onclick={() => (activeCategory = 'All')}
							>
								All
							</button>
							{#each SYMBOL_CATEGORIES as cat}
								<button
									type="button"
									class="cat-pill"
									class:active={activeCategory === cat}
									onclick={() => (activeCategory = cat)}
								>
									{cat}
								</button>
							{/each}
						</div>

						<div class="symbol-grid">
							{#each filteredSymbols as sym}
								<button
									type="button"
									class="sym-card"
									class:active={store.tool === 'fixture' && store.activeFixtureSymbolId === sym.id}
									onclick={() => {
										store.activeFixtureSymbolId = sym.id;
										store.setTool('fixture');
										if (store.viewMode === '3d' || store.viewMode === 'blueprint') {
											store.viewMode = '2d';
										}
									}}
								>
									<div class="sym-preview">
										<svg viewBox="0 0 100 100" width="44" height="44" aria-hidden="true">
											{@html sym.svgPath}
										</svg>
									</div>
									<div class="sym-name">{sym.name}</div>
									<div class="sym-dim mono">
										{formatLength(sym.defaultWidth, store.plan.units)} × {formatLength(sym.defaultDepth, store.plan.units)}
									</div>
								</button>
							{/each}
						</div>
					</div>

				<!-- TAB 3: TAKEOFF -->
				{:else if inspectorTab === 'takeoff'}
					{@const tk = store.computed.takeoff}
					{@const isImp = store.plan.units === 'imperial'}
					<div class="insp-section">
						<div class="insp-head">
							<h3>Room Area Schedule</h3>
							<span class="mono id-chip">{store.computed.rooms.length} rooms</span>
						</div>

						{#if store.computed.rooms.length === 0}
							<p class="insp-muted">
								Close any wall loop to auto-detect room areas and perimeters in real time.
							</p>
						{:else}
							<table class="takeoff-table">
								<thead>
									<tr>
										<th>Room</th>
										<th class="num">Area</th>
										<th class="num">Perim.</th>
									</tr>
								</thead>
								<tbody>
									{#each store.computed.rooms as rm}
										<tr
											class:selected={store.selection?.kind === 'room' &&
												(store.selection.id === rm.id || store.selection.id === rm.centroidKey)}
											onclick={() => (store.selection = { kind: 'room', id: rm.centroidKey })}
										>
											<td>{rm.name}</td>
											<td class="num mono">{formatArea(rm.areaSqM, store.plan.units)}</td>
											<td class="num mono">{formatLength(rm.perimeterM, store.plan.units)}</td>
										</tr>
									{/each}
								</tbody>
								<tfoot>
									<tr>
										<td><strong>Total Net</strong></td>
										<td class="num mono"><strong>{formatArea(tk.totalNetAreaSqM, store.plan.units)}</strong></td>
										<td></td>
									</tr>
								</tfoot>
							</table>
						{/if}
					</div>

					<div class="insp-section">
						<div class="insp-head">
							<h3>Material Takeoff</h3>
							<span class="mono id-chip">EST</span>
						</div>

						<div class="mat-list">
							<div class="mat-row">
								<span>Exterior Walls</span>
								<strong class="mono">
									{isImp ? `${metersToFeet(tk.exteriorWallLengthM).toFixed(1)} LF` : `${tk.exteriorWallLengthM.toFixed(1)} m`}
								</strong>
							</div>
							<div class="mat-row">
								<span>Interior Walls</span>
								<strong class="mono">
									{isImp ? `${metersToFeet(tk.interiorWallLengthM).toFixed(1)} LF` : `${tk.interiorWallLengthM.toFixed(1)} m`}
								</strong>
							</div>
							<div class="mat-row">
								<span>4×8 Drywall Sheets</span>
								<strong class="mono">{tk.drywallSheets4x8} sheets</strong>
							</div>
							<div class="mat-row">
								<span>2-Coat Interior Paint</span>
								<strong class="mono">{tk.paintGallonsTwoCoats} gal</strong>
							</div>
							<div class="mat-row">
								<span>Baseboard Trim</span>
								<strong class="mono">
									{isImp ? `${metersToFeet(tk.baseboardLengthM).toFixed(1)} LF` : `${tk.baseboardLengthM.toFixed(1)} m`}
								</strong>
							</div>
							<div class="mat-row">
								<span>Flooring (+10% waste)</span>
								<strong class="mono">
									{isImp
										? `${Math.round(sqMetersToSqFeet(tk.flooringSqMWithWaste)).toLocaleString()} sq ft`
										: `${tk.flooringSqMWithWaste.toFixed(1)} m²`}
								</strong>
							</div>
							<div class="mat-row">
								<span>Doors / Windows</span>
								<strong class="mono">{tk.doorCount} doors · {tk.windowCount} windows</strong>
							</div>
						</div>

							<button
								type="button"
								class="btn btn-primary btn-sm full-w"
								onclick={() => (exportModalOpen = true)}
							>
								{store.license.licensed ? 'Download Blueprint & Takeoff' : 'Download Clean Blueprint (from $9)'}
							</button>
					</div>

				<!-- TAB 4: LAYERS -->
				{:else}
					<div class="insp-section">
						<div class="insp-head">
							<h3>CAD Layers</h3>
							<span class="mono id-chip">8</span>
						</div>

						<div class="layer-list">
							{#each LAYER_LIST as lyr}
								<label class="layer-row">
									<input
										type="checkbox"
										checked={store.plan.layers[lyr.id]}
										onchange={() => store.toggleLayer(lyr.id)}
									/>
									<span class="layer-name">{lyr.label}</span>
									<span class="layer-code mono">{lyr.code}</span>
								</label>
							{/each}
						</div>
					</div>

					<div class="insp-section">
						<div class="insp-head">
							<h3>Starter Templates</h3>
						</div>

						<div class="tpl-list">
							<button
								type="button"
								class="tpl-btn"
								onclick={async () => {
									store.newBlankPlan();
									await tick();
									canvas2dRef?.fitToPlan();
								}}
							>
								<span class="tpl-name">Blank Floor Plan</span>
								<span class="tpl-meta mono">Start fresh</span>
							</button>
							{#each STARTER_TEMPLATES as tpl}
								<button
									type="button"
									class="tpl-btn"
									onclick={async () => {
										store.loadTemplate(tpl.id);
										await tick();
										canvas2dRef?.fitToPlan();
									}}
								>
									<span class="tpl-name">{tpl.name}</span>
									<span class="tpl-meta mono">{tpl.category} · ~{tpl.approxSqFt} sf</span>
								</button>
							{/each}
						</div>
					</div>

					<div class="insp-section">
						<div class="insp-head">
							<h3>Project File &amp; Account</h3>
						</div>

						<input
							bind:this={jsonImportInput}
							type="file"
							accept=".json,.truedraft.json,application/json"
							class="sr-input"
							onchange={handleImportJsonFile}
						/>

						<div class="insp-row-2">
							<button type="button" class="btn btn-sm" onclick={() => jsonImportInput?.click()}>
								Import JSON
							</button>
							<button type="button" class="btn btn-sm" onclick={handleExportJsonFile}>
								Export JSON
							</button>
						</div>

						<button
							type="button"
							class="btn btn-sm"
							style="width: 100%;"
							onclick={() => (dxfImportModalOpen = true)}
						>
							Import AutoCAD .DXF
						</button>

						<a href="/account" class="account-card">
							<div>
								<div class="acc-title">
									{store.license.licensed
										? `${store.license.tier.toUpperCase()} License Active`
										: 'Free Preview Mode'}
								</div>
								<div class="acc-sub">
									{store.user?.email || store.license.email || 'Sign in or manage license keys →'}
								</div>
							</div>
						</a>
					</div>
				{/if}
			</div>
		</aside>
	</div>
</div>

<!-- Studio Modals -->
<ExportModal
	{store}
	open={exportModalOpen}
	onClose={() => (exportModalOpen = false)}
	onExport2dPng={handleExport2dPng}
	onExport3dPng={handleExport3dPng}
/>

<TraceModal
	{store}
	open={traceModalOpen}
	onClose={() => (traceModalOpen = false)}
	onOpenExportModal={() => (exportModalOpen = true)}
	onTraced={async (info) => {
		store.viewMode = '2d';
		if (info) tracedReadyBanner = info;
		await tick();
		canvas2dRef?.fitToPlan();
	}}
/>

<QuickRoomModal
	{store}
	open={quickRoomModalOpen}
	onClose={() => (quickRoomModalOpen = false)}
	onGenerated={async () => {
		if (store.viewMode === 'blueprint') store.viewMode = '2d';
		await tick();
		canvas2dRef?.fitToPlan();
	}}
/>

<DxfImportModal
	{store}
	open={dxfImportModalOpen}
	onClose={() => (dxfImportModalOpen = false)}
	onImported={async () => {
		store.viewMode = '2d';
		await tick();
		canvas2dRef?.fitToPlan();
	}}
/>

<style>
	.studio-shell {
		display: flex;
		flex-direction: column;
		height: 100dvh;
		width: 100vw;
		overflow: hidden;
		overscroll-behavior: none;
		background: var(--td-bg);
		color: var(--td-ink);
	}

	.trace-ready-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 7px 14px;
		background: #eff6ff;
		border-bottom: 1px solid #bfdbfe;
		font-size: 12.5px;
		color: var(--td-ink);
		flex-wrap: wrap;
	}

	.trace-ready-copy {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.trace-ready-actions {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.trace-ready-close {
		border: none;
		background: transparent;
		color: var(--td-ink-secondary);
		font-size: 17px;
		line-height: 1;
		padding: 2px 6px;
		cursor: pointer;
	}

	.trace-ready-close:hover {
		color: var(--td-ink);
	}

	/* Top Bar */
	.topbar {
		height: 44px;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 0 10px;
		background: var(--td-surface);
		border-bottom: 1px solid var(--td-line);
		z-index: 20;
	}

	.topbar-left,
	.topbar-center,
	.topbar-right {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.brand-mark {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		flex-shrink: 0;
	}

	.brand-text {
		font-family: var(--font-display);
		font-size: 14.5px;
		font-weight: 700;
		letter-spacing: -0.025em;
	}

	.divider {
		width: 1px;
		height: 20px;
		background: var(--td-line);
		flex-shrink: 0;
	}

		.plan-name-input {
			width: 128px;
			max-width: 15vw;
			padding: 4px 6px;
			font-size: 13px;
			font-weight: 600;
			border: 1px solid transparent;
			border-radius: var(--radius-sm);
			background: transparent;
			color: var(--td-ink);
		}

	.plan-name-input:hover {
		border-color: var(--td-line);
		background: var(--td-bg);
	}

	.plan-name-input:focus {
		outline: none;
		border-color: var(--td-accent);
		background: var(--td-surface);
	}

		.view-seg,
		.unit-seg {
			display: inline-flex;
			flex-shrink: 0;
			border: 1px solid var(--td-line-strong);
			border-radius: var(--radius-sm);
			overflow: hidden;
			background: var(--td-bg);
		}

		.view-seg button,
		.unit-seg button {
			padding: 4px 8px;
			font-size: 12px;
			font-weight: 600;
			border: none;
			background: transparent;
			color: var(--td-ink-secondary);
			cursor: pointer;
			white-space: nowrap;
		}

	.view-seg button + button,
	.unit-seg button + button {
		border-left: 1px solid var(--td-line);
	}

	.view-seg button.active,
	.unit-seg button.active {
		background: var(--td-ink);
		color: #ffffff;
	}

	.icon-group {
		display: inline-flex;
		gap: 3px;
	}

	.tb-icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
		cursor: pointer;
	}

	.tb-icon-btn:hover:not(:disabled) {
		background: var(--td-bg);
		border-color: var(--td-ink);
	}

	.tb-icon-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.tb-btn {
		padding: 5px 10px;
		font-size: 12.5px;
		font-weight: 600;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
		cursor: pointer;
		white-space: nowrap;
	}

	.tb-btn:hover:not(:disabled) {
		background: var(--td-bg);
		border-color: var(--td-ink);
	}

	.tb-primary {
		background: var(--td-accent);
		border-color: var(--td-accent);
		color: #ffffff;
	}

	.tb-primary:hover:not(:disabled) {
		background: var(--td-accent-hover);
		border-color: var(--td-accent-hover);
		color: #ffffff;
	}

	.mobile-inspector-btn {
		display: none;
	}

	/* Post-Checkout Banner */
	.unlock-success-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 7px 14px;
		background: var(--td-success-soft);
		border-bottom: 1px solid #bbf7d0;
		color: #14532d;
		font-size: 12.5px;
		flex-shrink: 0;
	}

	.unlock-banner-left {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}

	.unlock-tag {
		font-weight: 700;
		font-size: 11px;
		padding: 2px 7px;
		background: var(--td-success);
		color: #ffffff;
		border-radius: var(--radius-sm);
	}

	.unlock-key {
		padding: 2px 7px;
		background: #ffffff;
		border: 1px solid #86efac;
		border-radius: var(--radius-sm);
		font-weight: 700;
	}

	.copy-key-btn {
		padding: 2px 8px;
		font-size: 11.5px;
		font-weight: 600;
		border: 1px solid #15803d;
		border-radius: var(--radius-sm);
		background: #ffffff;
		color: #15803d;
		cursor: pointer;
	}

	.account-link {
		font-weight: 600;
		text-decoration: underline;
	}

	.banner-close {
		border: none;
		background: none;
		font-size: 18px;
		line-height: 1;
		color: #14532d;
		cursor: pointer;
	}

	/* Workspace */
	.workspace {
		flex: 1;
		min-height: 0;
		display: flex;
		position: relative;
	}

	/* Left Tool Rail (54px) */
	.tool-rail {
		width: 54px;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 6px 4px;
		background: var(--td-surface);
		border-right: 1px solid var(--td-line);
		overflow-y: auto;
	}

	.tool-list {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.tool-btn {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		width: 45px;
		height: 44px;
		padding: 3px 2px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.tool-btn:hover {
		background: var(--td-bg);
		color: var(--td-ink);
	}

	.tool-btn.active {
		background: var(--td-accent-soft);
		border-color: var(--td-accent-border);
		color: var(--td-accent);
	}

	.tool-btn span {
		font-size: 9.5px;
		font-weight: 600;
		line-height: 1;
	}

	.tool-btn kbd {
		position: absolute;
		top: 2px;
		right: 3px;
		font-size: 8px;
		opacity: 0.65;
	}

	.snap-stack {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding-top: 8px;
		border-top: 1px solid var(--td-line);
	}

	.snap-pill {
		width: 45px;
		padding: 4px 2px;
		font-size: 9.5px;
		font-weight: 700;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink-muted);
		cursor: pointer;
	}

	.snap-pill.active {
		border-color: var(--td-ink);
		background: var(--td-ink);
		color: #ffffff;
	}

	/* Center Stage */
	.center-stage {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		position: relative;
	}

	.level-strip {
		height: 34px;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 10px;
		background: #ffffff;
		border-bottom: 1px solid #dadde2;
		position: relative;
		z-index: 20;
	}

	.level-tabs {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.level-tabs::-webkit-scrollbar {
		display: none;
	}

	.level-tab {
		appearance: none;
		border: 1px solid transparent;
		background: transparent;
		color: #525b66;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11.5px;
		font-weight: 500;
		line-height: 1;
		padding: 5px 9px;
		border-radius: 3px;
		white-space: nowrap;
		cursor: pointer;
		transition: background 110ms ease, color 110ms ease, border-color 110ms ease;
	}

	.level-tab:hover {
		background: #f7f7f5;
		color: #111418;
	}

	.level-tab.active {
		background: #111418;
		border-color: #111418;
		color: #ffffff;
		font-weight: 600;
	}

	.level-rename-form {
		display: inline-flex;
		align-items: center;
	}

	.level-rename-input {
		width: 150px;
		height: 24px;
		padding: 2px 7px;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11.5px;
		font-weight: 500;
		color: #111418;
		background: #ffffff;
		border: 1px solid #1d4ed8;
		border-radius: 3px;
		outline: none;
	}

	.level-add-wrap {
		position: relative;
		flex-shrink: 0;
	}

	.level-add-btn {
		appearance: none;
		border: 1px solid #dadde2;
		background: #f7f7f5;
		color: #111418;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11.5px;
		font-weight: 600;
		line-height: 1;
		padding: 5px 8px;
		border-radius: 3px;
		white-space: nowrap;
		cursor: pointer;
	}

	.level-add-btn:hover {
		border-color: #1d4ed8;
		color: #1d4ed8;
		background: #f0f4ff;
	}

	.level-add-menu {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		min-width: 248px;
		padding: 4px;
		background: #ffffff;
		border: 1px solid #dadde2;
		border-radius: 4px;
		box-shadow: 0 10px 28px rgba(17, 20, 24, 0.14);
		display: flex;
		flex-direction: column;
		gap: 2px;
		z-index: 40;
	}

	.level-menu-item {
		appearance: none;
		border: none;
		background: transparent;
		color: #111418;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 12px;
		font-weight: 500;
		padding: 7px 9px;
		border-radius: 3px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		text-align: left;
		cursor: pointer;
	}

	.level-menu-item:hover {
		background: #f0f4ff;
		color: #1d4ed8;
	}

	.level-menu-meta {
		font-size: 10px;
		color: #525b66;
		white-space: nowrap;
	}

	.level-controls {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}

	.level-ghost-btn {
		appearance: none;
		border: 1px solid #dadde2;
		background: #ffffff;
		color: #525b66;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11px;
		font-weight: 600;
		line-height: 1;
		padding: 5px 8px;
		border-radius: 3px;
		white-space: nowrap;
		cursor: pointer;
	}

	.level-ghost-btn:hover {
		border-color: #1d4ed8;
		color: #1d4ed8;
	}

	.level-ghost-btn.active {
		border-color: #1d4ed8;
		background: #eff6ff;
		color: #1d4ed8;
	}

	.level-total-badge {
		font-size: 11px;
		font-weight: 500;
		color: #525b66;
		padding: 3px 7px;
		background: #f7f7f5;
		border: 1px solid #dadde2;
		border-radius: 3px;
		white-space: nowrap;
	}

	.level-action-btn {
		appearance: none;
		border: 1px solid transparent;
		background: transparent;
		color: #525b66;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11px;
		font-weight: 500;
		line-height: 1;
		padding: 4px 6px;
		border-radius: 3px;
		white-space: nowrap;
		cursor: pointer;
	}

	.level-action-btn:hover {
		background: #f7f7f5;
		color: #111418;
		border-color: #dadde2;
	}

	.level-action-btn.danger:hover {
		color: #b91c1c;
		background: #fef2f2;
		border-color: #fecaca;
	}

	@media (max-width: 640px) {
		.level-strip {
			height: auto;
			min-height: 34px;
			flex-wrap: wrap;
			padding: 4px 8px;
			gap: 4px 6px;
		}

		.level-tabs {
			flex: 1 1 100%;
			max-width: 100%;
		}

		.level-total-badge {
			display: none;
		}

		.level-add-menu {
			left: 0;
			right: auto;
			min-width: 224px;
			max-width: calc(100vw - 72px);
		}
	}

	.calibrate-bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		padding: 8px 12px;
		background: var(--td-accent-soft);
		border-bottom: 1px solid var(--td-accent-border);
		font-size: 12.5px;
		z-index: 15;
	}

	.cal-label {
		font-weight: 600;
		color: var(--td-ink);
	}

	.cal-input {
		width: 120px;
		padding: 5px 8px;
		font-size: 13px;
		border: 1px solid var(--td-accent);
		border-radius: var(--radius-sm);
		background: #ffffff;
	}

	.viewport-area {
		flex: 1;
		min-height: 0;
		position: relative;
		overflow: hidden;
	}

	.pane-full {
		width: 100%;
		height: 100%;
	}

	.split-grid {
		width: 100%;
		height: 100%;
		display: grid;
		grid-template-columns: 1fr 1fr;
	}

	.split-pane {
		min-width: 0;
		min-height: 0;
		height: 100%;
	}

	.split-right {
		border-left: 1px solid var(--td-line);
	}

	.toast-pill {
		position: absolute;
		bottom: 14px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 30;
		padding: 8px 14px;
		font-size: 12.5px;
		font-weight: 600;
		background: var(--td-ink);
		color: #ffffff;
		border-radius: var(--radius-sm);
		box-shadow: 0 8px 24px rgba(17, 20, 24, 0.2);
		max-width: 90%;
		text-align: center;
	}

	.toast-pill.success {
		background: var(--td-success);
	}

	.toast-pill.error {
		background: var(--td-danger);
	}

	/* Bottom Status Bar (28px) */
	.statusbar {
		height: 28px;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 0 10px;
		background: var(--td-surface);
		border-top: 1px solid var(--td-line);
		font-size: 11px;
		color: var(--td-ink-secondary);
	}

	.status-stats {
		display: flex;
		align-items: center;
		gap: 12px;
		white-space: nowrap;
	}

	.status-stats strong {
		color: var(--td-ink);
	}

	.status-hint {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--td-ink-muted);
	}

		.status-right {
			display: inline-flex;
			align-items: center;
			gap: 8px;
			flex-shrink: 0;
		}

		.status-export-btn {
			padding: 2px 8px;
			border-radius: var(--radius-sm);
			border: 1px solid var(--td-accent-border);
			background: var(--td-accent-soft);
			color: var(--td-accent);
			font-size: 11px;
			font-weight: 600;
			cursor: pointer;
			white-space: nowrap;
		}

		.status-export-btn:hover {
			background: var(--td-accent);
			border-color: var(--td-accent);
			color: #fff;
		}

		.status-zoom {
		display: inline-flex;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		overflow: hidden;
		flex-shrink: 0;
	}

	.status-zoom button {
		padding: 1px 8px;
		font-size: 11px;
		font-weight: 600;
		border: none;
		background: var(--td-surface);
		color: var(--td-ink);
		cursor: pointer;
	}

	.status-zoom button + button {
		border-left: 1px solid var(--td-line);
	}

	.status-zoom button:hover {
		background: var(--td-bg);
	}

	/* Right Inspector Panel (292px) */
	.inspector {
		width: 292px;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		background: var(--td-surface);
		border-left: 1px solid var(--td-line);
		min-height: 0;
	}

	.inspector-tabs {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		border-bottom: 1px solid var(--td-line);
		flex-shrink: 0;
	}

	.inspector-tabs button {
		padding: 9px 4px;
		font-size: 12px;
		font-weight: 600;
		border: none;
		border-bottom: 2px solid transparent;
		background: transparent;
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.inspector-tabs button.active {
		color: var(--td-accent);
		border-bottom-color: var(--td-accent);
	}

	.inspector-body {
		flex: 1;
		overflow-y: auto;
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.insp-section {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-bottom: 14px;
		border-bottom: 1px solid var(--td-line);
	}

	.insp-section:last-child {
		border-bottom: none;
		padding-bottom: 0;
	}

	.insp-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.insp-head h3 {
		font-size: 13px;
		font-weight: 700;
	}

	.id-chip {
		font-size: 10px;
		padding: 1px 6px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
	}

	.insp-sub {
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink-secondary);
	}

	.insp-muted {
		margin: 0;
		font-size: 12px;
		line-height: 1.45;
		color: var(--td-ink-muted);
	}

	.insp-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-ink-secondary);
	}

	.insp-field input[type='text'],
	.insp-field input[type='number'],
	.insp-field select {
		width: 100%;
		padding: 6px 8px;
		font-size: 12.5px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
	}

	.insp-field input:focus,
	.insp-field select:focus {
		outline: none;
		border-color: var(--td-accent);
	}

	.inline-commit,
	.rot-row {
		display: flex;
		gap: 5px;
	}

	.inline-commit input,
	.rot-row input {
		flex: 1;
		min-width: 0;
	}

	.mini-btn {
		padding: 5px 9px;
		font-size: 11.5px;
		font-weight: 600;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink);
		cursor: pointer;
	}

	.mini-btn:hover {
		border-color: var(--td-ink);
	}

	.insp-row-2 {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}

	.insp-row-3 {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
	}

	.seg-2 {
		display: grid;
		grid-template-columns: 1fr 1fr;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}

	.seg-2 button {
		padding: 6px 4px;
		font-size: 11.5px;
		font-weight: 600;
		border: none;
		background: var(--td-surface);
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.seg-2 button + button {
		border-left: 1px solid var(--td-line-strong);
	}

	.seg-2 button.active {
		background: var(--td-ink);
		color: #ffffff;
	}

	.kv-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
		padding: 8px 10px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
	}

	.kv-k {
		display: block;
		font-size: 10.5px;
		color: var(--td-ink-muted);
	}

	.kv-grid strong {
		font-size: 12.5px;
	}

	.underlay-name {
		font-size: 11.5px;
		color: var(--td-ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.full-w {
		width: 100%;
	}

	.danger-btn {
		width: 100%;
		padding: 7px 10px;
		font-size: 12px;
		font-weight: 600;
		border: 1px solid #fecaca;
		border-radius: var(--radius-sm);
		background: var(--td-danger-soft);
		color: var(--td-danger);
		cursor: pointer;
	}

	.danger-btn:hover {
		border-color: var(--td-danger);
	}

	/* Library */
	.opening-pills {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 5px;
	}

	.op-pill {
		padding: 6px 7px;
		font-size: 11.5px;
		font-weight: 600;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
		cursor: pointer;
		text-align: left;
	}

	.op-pill.active {
		border-color: var(--td-accent);
		background: var(--td-accent-soft);
		color: var(--td-accent);
	}

	.lib-search {
		width: 100%;
		padding: 7px 9px;
		font-size: 12.5px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
	}

	.cat-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.cat-pill {
		padding: 3px 7px;
		font-size: 10.5px;
		font-weight: 600;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.cat-pill.active {
		border-color: var(--td-ink);
		background: var(--td-ink);
		color: #ffffff;
	}

	.symbol-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 7px;
	}

	.sym-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 8px 6px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
		cursor: pointer;
		text-align: center;
	}

	.sym-card:hover {
		border-color: var(--td-ink);
		background: var(--td-bg);
	}

	.sym-card.active {
		border-color: var(--td-accent);
		background: var(--td-accent-soft);
	}

	.sym-preview {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 48px;
		height: 48px;
		color: var(--td-ink);
	}

	.sym-name {
		font-size: 11px;
		font-weight: 600;
		line-height: 1.2;
	}

	.sym-dim {
		font-size: 9.5px;
		color: var(--td-ink-muted);
	}

	/* Takeoff */
	.takeoff-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 11.5px;
	}

	.takeoff-table th,
	.takeoff-table td {
		padding: 5px 4px;
		border-bottom: 1px solid var(--td-line);
		text-align: left;
	}

	.takeoff-table th {
		font-size: 10.5px;
		color: var(--td-ink-muted);
		font-weight: 600;
	}

	.takeoff-table tbody tr {
		cursor: pointer;
	}

	.takeoff-table tbody tr:hover,
	.takeoff-table tbody tr.selected {
		background: var(--td-accent-soft);
	}

	.takeoff-table .num {
		text-align: right;
		white-space: nowrap;
	}

	.mat-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.mat-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 12px;
		padding: 5px 8px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
	}

	/* Layers & Templates */
	.layer-list {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.layer-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 5px 7px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		font-size: 12px;
		cursor: pointer;
	}

	.layer-name {
		flex: 1;
	}

	.layer-code {
		font-size: 10px;
		color: var(--td-ink-muted);
	}

	.tpl-list {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.tpl-btn {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: 7px 9px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink);
		cursor: pointer;
		text-align: left;
	}

	.tpl-btn:hover {
		border-color: var(--td-ink);
		background: var(--td-surface);
	}

	.tpl-name {
		font-size: 12px;
		font-weight: 600;
	}

	.tpl-meta {
		font-size: 10.5px;
		color: var(--td-ink-muted);
	}

	.sr-input {
		display: none;
	}

	.account-card {
		display: block;
		padding: 9px 10px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
	}

	.account-card:hover {
		border-color: var(--td-ink);
	}

	.acc-title {
		font-size: 12px;
		font-weight: 700;
	}

	.acc-sub {
		font-size: 11px;
		color: var(--td-ink-secondary);
		margin-top: 2px;
	}

		/* Responsive breakpoints */
		.show-xs {
			display: none;
		}

		.mobile-action-bar {
			display: none;
		}

		@media (max-width: 1120px) {
			.hide-md {
				display: none;
			}
		}

		@media (max-width: 880px) {
			.hide-sm {
				display: none;
			}

			.mobile-inspector-btn {
				display: inline-flex;
			}

			.inspector {
				position: absolute;
				top: 0;
				right: 0;
				bottom: 0;
				z-index: 25;
				transform: translateX(100%);
				transition: transform 180ms ease;
				box-shadow: -8px 0 24px rgba(17, 20, 24, 0.14);
			}

			.inspector.mobile-open {
				transform: translateX(0);
			}
		}

		@media (max-width: 640px) {
			.hide-xs {
				display: none !important;
			}

			.show-xs {
				display: inline;
			}

			.topbar {
				padding: 0 8px;
				gap: 6px;
			}

			.topbar-left,
			.topbar-center,
			.topbar-right {
				gap: 5px;
			}

			.brand-text,
			.plan-name-input,
			.topbar-divider {
				display: none;
			}

			.view-seg button {
				padding: 4px 8px;
				font-size: 11.5px;
			}

			.tb-btn {
				padding: 4px 9px;
				font-size: 11.5px;
			}

			.mobile-action-bar {
				display: flex;
				align-items: center;
				gap: 6px;
				padding: 5px 8px;
				background: var(--td-bg);
				border-bottom: 1px solid var(--td-line);
				flex-shrink: 0;
				overflow-x: auto;
			}

			.mob-act-btn {
				padding: 4px 9px;
				font-size: 11.5px;
				font-weight: 600;
				border: 1px solid var(--td-line-strong);
				border-radius: var(--radius-sm);
				background: var(--td-surface);
				color: var(--td-ink);
				white-space: nowrap;
				cursor: pointer;
			}

			.mob-act-btn:disabled {
				opacity: 0.4;
				cursor: not-allowed;
			}
		}

		.plans-menu-wrap {
			position: relative;
		}

		.plans-trigger {
			display: inline-flex;
			align-items: center;
			gap: 5px;
		}

		.plans-backdrop {
			position: fixed;
			inset: 0;
			z-index: 55;
		}

		.plans-popover {
			position: fixed;
			top: 46px;
			left: 12px;
			z-index: 60;
			width: 280px;
			max-height: calc(100dvh - 60px);
			overflow-y: auto;
			padding: 6px;
			background: var(--td-surface);
			border: 1px solid var(--td-line-strong);
			border-radius: var(--radius-md);
			box-shadow: 0 16px 40px rgba(17, 20, 24, 0.16);
			display: flex;
			flex-direction: column;
			gap: 2px;
		}

		.plans-group-label {
			padding: 6px 8px 4px;
			font-size: 11px;
			font-weight: 700;
			color: var(--td-ink-muted);
			letter-spacing: 0.02em;
		}

		.plans-item {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
			width: 100%;
			padding: 7px 8px;
			border: none;
			border-radius: var(--radius-sm);
			background: transparent;
			color: var(--td-ink);
			font-size: 12.5px;
			font-weight: 500;
			text-align: left;
			cursor: pointer;
		}

		.plans-item.strong {
			font-weight: 700;
			color: var(--td-accent);
		}

		.plans-item:hover {
			background: var(--td-bg);
		}

		.plans-meta {
			font-size: 11px;
			color: var(--td-ink-muted);
			white-space: nowrap;
		}

		.plans-sep {
			height: 1px;
			background: var(--td-line);
			margin: 4px 0;
		}

		@media (max-width: 640px) {
			.plans-popover {
				top: 84px;
				left: 8px;
				width: min(290px, calc(100vw - 16px));
			}
		}

		.quickstart-grid {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 6px;
		}

		.qs-btn {
			padding: 6px 8px;
			font-size: 12px;
			font-weight: 600;
			border: 1px solid var(--td-line-strong);
			border-radius: var(--radius-sm);
			background: var(--td-bg);
			color: var(--td-ink);
			cursor: pointer;
			text-align: center;
		}

		.qs-btn:hover {
			border-color: var(--td-accent);
			color: var(--td-accent);
			background: var(--td-accent-soft);
		}

		.qs-download-btn {
			margin-top: 8px;
		}
</style>
