<script lang="ts">
		import {
			PRICING_TIERS,
			type ArchitecturalScale,
			type SheetSize
		} from '#lib/cad/types.js';
		import { syncPlanLevels } from '#lib/cad/levels.js';
		import { formatArea } from '#lib/cad/units.js';
	import { compilePlanToPdf, downloadBlob } from '#lib/exporters/pdf.js';
	import { compilePlanToDxf } from '#lib/exporters/dxf.js';
	import { compilePlanToObj } from '#lib/exporters/obj.js';
	import {
		compilePlanLevelsToStl,
		compilePlanToStl,
		estimateStlFootprintMm,
		STL_SCALE_OPTIONS,
		type StlScaleDenominator
	} from '#lib/exporters/stl.js';
	import { compilePlanToSvg } from '#lib/exporters/svg.js';
	import { compileTakeoffToCsv } from '#lib/exporters/csv.js';
	import {
		captureAttribution,
		getSessionId,
		trackBeginCheckout,
		trackEvent
	} from '#lib/analytics.js';
	import type { StudioStore } from './store.svelte.js';

	interface Props {
		store: StudioStore;
		open: boolean;
		onClose: () => void;
		onExport2dPng: (watermarked: boolean) => void;
		onExport3dPng: (watermarked: boolean) => void;
	}

	let { store, open, onClose, onExport2dPng, onExport3dPng }: Props = $props();

	const SHEET_OPTIONS: Array<{ value: SheetSize; label: string }> = [
		{ value: 'letter', label: 'Letter 8.5×11' },
		{ value: 'tabloid', label: 'Tabloid 11×17' },
		{ value: 'arch_d', label: 'Arch D 24×36' }
	];

	const SCALE_OPTIONS: ArchitecturalScale[] = [
		'1/4"=1\'',
		'3/16"=1\'',
		'1/8"=1\'',
		'1:50',
		'1:100'
	];

		let fitToSheet = $state(false);
		let includeScheduleSheet = $state(true);
		let exportScope = $state<'active' | 'all'>('active');
		let stlScale = $state<StlScaleDenominator>(100);
		let showTitleBlockEditor = $state(false);
		let checkoutLoadingTier = $state<'single' | 'pro' | 'studio' | null>(null);
		let checkoutError = $state<string | null>(null);
		let highlightedTier = $state<'single' | 'pro' | 'studio' | null>(null);
		let unlockSectionEl = $state<HTMLElement | null>(null);

		let showKeyEntry = $state(false);
		let keyInput = $state('');
		let keyLoading = $state(false);
		let keyError = $state<string | null>(null);

		let multiFloorUnlocked = $derived(store.isMultiFloorExportUnlocked());
		let useAllLevels = $derived(exportScope === 'all' && store.isMultiLevel);
		let pdfUnlocked = $derived(store.isProjectUnlocked('pdf'));
		let dxfUnlocked = $derived(store.isProjectUnlocked('dxf'));
		let objUnlocked = $derived(store.isProjectUnlocked('obj'));
		let pngUnlocked = $derived(store.isProjectUnlocked('png4k'));
		let svgUnlocked = $derived(store.isProjectUnlocked('svg'));
		let csvUnlocked = $derived(store.isProjectUnlocked('csv'));
		let stlUnlocked = $derived(objUnlocked);
		let stlFootprint = $derived.by(() => {
			if (!open) return null;
			return estimateStlFootprintMm(store.plan, {
				scaleDenominator: stlScale,
				allLevels: useAllLevels
			});
		});

	let showPricingSection = $derived(
		!store.license.licensed || store.license.tier === 'free' || store.license.tier === 'single'
	);

	let liveSheetPreviewSvg = $derived.by(() => {
		if (!open || store.license.licensed || !showPricingSection) return '';
		return compilePlanToSvg(store.plan, store.computed, {
			watermarked: false,
			includeTitleBlock: true,
			sheetSize: store.plan.sheetSize,
			scale: store.plan.scale
		});
	});

	let prevOpen = false;
		$effect(() => {
			if (open && !prevOpen) {
				exportScope = store.isMultiLevel && store.isMultiFloorExportUnlocked() ? 'all' : 'active';
				trackEvent('export_click', { tier: store.license.tier, meta: { planId: store.plan.id } });
				if (!store.license.licensed || store.license.tier === 'free') {
					trackEvent('paywall_view', { tier: store.license.tier, meta: { planId: store.plan.id } });
				}
			}
			prevOpen = open;
		});

	let licenseBadgeLabel = $derived.by(() => {
		if (!store.license.licensed || store.license.tier === 'free') return 'Free Preview';
		if (store.license.tier === 'single') return 'Single Project License';
		if (store.license.tier === 'pro') return 'Pro Lifetime License';
		return 'Studio License';
	});

	function slugName(): string {
		const clean = (store.plan.name || 'truedraft-plan')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '');
		return clean || 'truedraft-plan';
	}

	function focusTier(tier: 'single' | 'pro' | 'studio'): void {
		highlightedTier = tier;
		unlockSectionEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
		setTimeout(() => {
			if (highlightedTier === tier) highlightedTier = null;
		}, 2400);
	}

		function requireMultiFloorPro(): boolean {
			if (!useAllLevels || multiFloorUnlocked) return true;
			focusTier('pro');
			store.showToast(
				'Multi-floor packet export is included in Pro Lifetime ($29). Active-floor export is included in Single Project ($9).',
				'info',
				4600
			);
			return false;
		}

		function handleExportPdf(): void {
			if (!requireMultiFloorPro()) return;
			if (!pdfUnlocked) {
				focusTier(store.license.licensed ? 'pro' : 'single');
				return;
			}
			const { pdf, actualScaleLabel, scaleFitted } = compilePlanToPdf(store.plan, store.computed, {
				watermarked: false,
				includeScheduleSheet,
				fitToSheet,
				sheetSize: store.plan.sheetSize,
				scale: store.plan.scale,
				allLevels: useAllLevels
			});
			pdf.save(`${slugName()}.pdf`);
			store.trackFunnel('export_pdf', {
				watermarked: false,
				sheetSize: store.plan.sheetSize,
				scale: store.plan.scale,
				allLevels: useAllLevels
			});
			trackEvent('export_pdf', {
				meta: { watermarked: false, sheetSize: store.plan.sheetSize, allLevels: useAllLevels }
			});
			store.showToast(
				`Downloaded ${useAllLevels ? `${store.levels.length}-Floor ` : ''}Blueprint PDF (${actualScaleLabel}${scaleFitted ? ' · fitted' : ''}).`,
				'success',
				4200
			);
		}

		function handleExportDxf(): void {
			if (!dxfUnlocked) {
				focusTier(store.license.licensed ? 'pro' : 'single');
				return;
			}
			const dxf = compilePlanToDxf(store.plan, store.computed);
			downloadBlob(dxf, `${slugName()}.dxf`, 'application/dxf');
			store.trackFunnel('export_dxf');
			trackEvent('export_dxf');
			store.showToast('Downloaded layered AutoCAD .DXF (R12 AIA layers).', 'success');
		}

		function handleExportObj(): void {
			if (!requireMultiFloorPro()) return;
			if (!objUnlocked) {
				focusTier(store.license.licensed ? 'pro' : 'single');
				return;
			}
			const obj = compilePlanToObj(store.plan, store.computed, { allLevels: useAllLevels });
			downloadBlob(obj, `${slugName()}.obj`, 'text/plain;charset=utf-8');
			store.trackFunnel('export_obj', { allLevels: useAllLevels });
			trackEvent('export_obj', { meta: { allLevels: useAllLevels } });
			store.showToast(
				useAllLevels
					? `Downloaded stacked ${store.levels.length}-floor 3D .OBJ architectural mesh.`
					: 'Downloaded 3D .OBJ architectural mesh.',
				'success'
			);
		}

		function handleExportStl(): void {
			if (!requireMultiFloorPro()) return;
			if (!stlUnlocked) {
				focusTier(store.license.licensed ? 'pro' : 'single');
				return;
			}
			const stl = compilePlanToStl(store.plan, store.computed, {
				scaleDenominator: stlScale,
				allLevels: useAllLevels
			});
			const fp = estimateStlFootprintMm(store.plan, {
				scaleDenominator: stlScale,
				allLevels: useAllLevels
			});
			const blob = new Blob([stl.buffer as ArrayBuffer], { type: 'model/stl' });
			downloadBlob(
				blob,
				`${slugName()}-1-${stlScale}${useAllLevels ? '-stacked' : ''}.stl`,
				'model/stl'
			);
			store.trackFunnel('export_stl', {
				scaleDenominator: stlScale,
				allLevels: useAllLevels,
				mode: useAllLevels ? 'stacked' : 'single'
			});
			trackEvent('export_stl', {
				meta: {
					scaleDenominator: stlScale,
					allLevels: useAllLevels,
					mode: useAllLevels ? 'stacked' : 'single'
				}
			});
			store.showToast(
				`Downloaded ${useAllLevels ? `stacked ${store.levels.length}-floor ` : ''}3D-print .STL (1:${stlScale}, ${Math.round(fp.widthMm)}×${Math.round(fp.depthMm)}×${Math.round(fp.heightMm)} mm).`,
				'success',
				4200
			);
		}

		function handleExportStlSplitFloors(): void {
			if (!multiFloorUnlocked || !stlUnlocked) {
				focusTier('pro');
				store.showToast(
					'Split-by-Floor multi-story .STL export is included in Pro Lifetime ($29). Active-floor .STL is included in Single Project ($9).',
					'info',
					4600
				);
				return;
			}
			const floorExports = compilePlanLevelsToStl(store.plan, {
				scaleDenominator: stlScale
			});
			floorExports.forEach((item, idx) => {
				const blob = new Blob([item.stl.buffer as ArrayBuffer], { type: 'model/stl' });
				const filename = `${slugName()}-floor-${item.floorIndex}-${item.slug}-1-${stlScale}.stl`;
				setTimeout(() => {
					downloadBlob(blob, filename, 'model/stl');
				}, idx * 180);
			});
			store.trackFunnel('export_stl', {
				scaleDenominator: stlScale,
				allLevels: true,
				mode: 'split_floors',
				floors: floorExports.length
			});
			trackEvent('export_stl', {
				meta: {
					scaleDenominator: stlScale,
					mode: 'split_floors',
					floors: floorExports.length
				}
			});
			store.showToast(
				`Downloaded ${floorExports.length} bed-aligned floor .STL files (1:${stlScale}) for lift-off assembly.`,
				'success',
				4600
			);
		}

		function handleExportSvg(): void {
			if (!svgUnlocked) {
				focusTier(store.license.licensed ? 'pro' : 'single');
				return;
			}
			const svg = compilePlanToSvg(store.plan, store.computed, {
				watermarked: false,
				includeTitleBlock: true,
				sheetSize: store.plan.sheetSize,
				scale: store.plan.scale
			});
			downloadBlob(svg, `${slugName()}.svg`, 'image/svg+xml;charset=utf-8');
			store.trackFunnel('export_svg', { watermarked: false });
			store.showToast('Downloaded clean vector .SVG blueprint.', 'success');
		}

		function handleExportCsv(): void {
			if (!requireMultiFloorPro()) return;
			if (!csvUnlocked) {
				focusTier(store.license.licensed ? 'pro' : 'single');
				return;
			}
			const csv = compileTakeoffToCsv(store.plan, store.computed, { allLevels: useAllLevels });
			downloadBlob(csv, `${slugName()}-takeoff.csv`, 'text/csv;charset=utf-8');
			store.trackFunnel('export_csv', { allLevels: useAllLevels });
			store.showToast(
				useAllLevels
					? `Downloaded combined ${store.levels.length}-floor Material Takeoff .CSV.`
					: 'Downloaded Material Takeoff & Schedules .CSV.',
				'success'
			);
		}

		function handleExportJson(): void {
			const json = JSON.stringify(syncPlanLevels(store.plan), null, 2);
			downloadBlob(json, `${slugName()}.truedraft.json`, 'application/json;charset=utf-8');
			store.showToast('Saved project file (.truedraft.json).', 'success');
		}

	async function startCheckout(tier: 'single' | 'pro' | 'studio', priceUsd: number): Promise<void> {
		if (checkoutLoadingTier) return;
		checkoutLoadingTier = tier;
		checkoutError = null;
		store.persistNow();

		try {
			const attr = captureAttribution();
			trackBeginCheckout(tier, priceUsd);

			const res = await fetch('/api/checkout', {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					tier,
					projectId: store.plan.id,
					email: store.user?.email ?? undefined,
					utm: {
						source: attr.utm_source,
						medium: attr.utm_medium,
						campaign: attr.utm_campaign,
						term: attr.utm_term,
						gclid: attr.gclid,
						landingPath: attr.landing_path,
						sessionId: getSessionId()
					}
				})
			});

			const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
			if (!res.ok || !data.url) {
				checkoutError = data.error || 'Could not start Stripe Checkout. Please try again.';
				return;
			}

			window.location.href = data.url;
		} catch {
			checkoutError = 'Network error starting checkout. Please try again.';
		} finally {
			checkoutLoadingTier = null;
		}
	}

	async function handleActivateKey(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (keyLoading) return;
		keyError = null;
		keyLoading = true;
		try {
			const res = await store.activateLicenseKey(keyInput);
			if (!res.ok) {
				keyError = res.error || 'Invalid license key.';
			} else {
				keyInput = '';
				showKeyEntry = false;
			}
		} finally {
			keyLoading = false;
		}
	}

	function handleKeydown(e: KeyboardEvent): void {
		if (e.key === 'Escape' && open) {
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet titleBlockPanel()}
	<div class="tb-panel">
		<button
			type="button"
			class="tb-toggle"
			aria-expanded={showTitleBlockEditor}
			onclick={() => (showTitleBlockEditor = !showTitleBlockEditor)}
		>
			<span class="tb-toggle-title">Title Block &amp; Sheet Info</span>
			<span class="tb-toggle-summary mono">
				{store.plan.projectMeta.sheetNumber || 'A1.0'} · {store.plan.projectMeta.revision || 'Rev 0'}
				{#if store.plan.projectMeta.firmName} · {store.plan.projectMeta.firmName}{/if}
			</span>
			<svg
				width="14"
				height="14"
				viewBox="0 0 14 14"
				fill="none"
				class="tb-chevron"
				class:rotated={showTitleBlockEditor}
				aria-hidden="true"
			>
				<path d="M3.5 5.25L7 8.75L10.5 5.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
			</svg>
		</button>

		{#if showTitleBlockEditor}
			<div class="tb-grid">
				<label class="tb-field">
					<span>Project Name</span>
					<input
						type="text"
						value={store.plan.name}
						placeholder="Untitled Floor Plan"
						oninput={(e) => {
							store.plan = { ...store.plan, name: e.currentTarget.value };
							store.persistNow();
						}}
					/>
				</label>
				<label class="tb-field">
					<span>Firm / Company Name</span>
					<input
						type="text"
						value={store.plan.projectMeta.firmName}
						placeholder="Studio / Firm"
						oninput={(e) => store.updateProjectMeta({ firmName: e.currentTarget.value })}
					/>
				</label>
				<label class="tb-field">
					<span>Drawn By</span>
					<input
						type="text"
						value={store.plan.projectMeta.drawnBy}
						placeholder="Designer / Architect"
						oninput={(e) => store.updateProjectMeta({ drawnBy: e.currentTarget.value })}
					/>
				</label>
				<label class="tb-field">
					<span>Project Address</span>
					<input
						type="text"
						value={store.plan.projectMeta.address}
						placeholder="123 Main St, City, ST"
						oninput={(e) => store.updateProjectMeta({ address: e.currentTarget.value })}
					/>
				</label>
				<label class="tb-field">
					<span>Sheet #</span>
					<input
						type="text"
						class="mono"
						value={store.plan.projectMeta.sheetNumber}
						placeholder="A1.0"
						oninput={(e) => store.updateProjectMeta({ sheetNumber: e.currentTarget.value })}
					/>
				</label>
				<label class="tb-field">
					<span>Revision</span>
					<input
						type="text"
						class="mono"
						value={store.plan.projectMeta.revision}
						placeholder="A"
						oninput={(e) => store.updateProjectMeta({ revision: e.currentTarget.value })}
					/>
				</label>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet scopeSelector()}
	{#if store.isMultiLevel}
		<div class="scope-box" role="radiogroup" aria-label="Multi-floor export scope">
			<span class="scope-label">Export Scope</span>
			<div class="scope-options">
				<button
					type="button"
					role="radio"
					aria-checked={exportScope === 'active'}
					class="scope-opt"
					class:active={exportScope === 'active'}
					onclick={() => (exportScope = 'active')}
				>
					<span class="scope-opt-title">Active Floor Only ({store.activeLevel.name})</span>
					<span class="scope-opt-meta mono">Single $9 · Pro · Studio</span>
				</button>
				<button
					type="button"
					role="radio"
					aria-checked={exportScope === 'all'}
					class="scope-opt"
					class:active={exportScope === 'all'}
					onclick={() => (exportScope = 'all')}
				>
					<span class="scope-opt-head">
						<span class="scope-opt-title">All {store.levels.length} Floors</span>
						{#if !multiFloorUnlocked}
							<span class="scope-pro-pill mono">Pro $29</span>
						{/if}
					</span>
						<span class="scope-opt-meta mono">Multi-Sheet PDF · Stacked 3D .OBJ &amp; .STL · Combined CSV</span>
					</button>
				</div>
			</div>
		{/if}
	{/snippet}

	{#snippet stlExportPanel()}
		{@const stlActiveLocked = !stlUnlocked || (useAllLevels && !multiFloorUnlocked)}
		{@const fitsStandardBed =
			stlFootprint !== null && stlFootprint.widthMm <= 256 && stlFootprint.depthMm <= 256}
		<div class="stl-panel" class:locked={stlActiveLocked}>
			<div class="stl-head">
				<div class="stl-title-wrap">
					<span class="tile-title">3D Print .STL (Watertight FDM)</span>
					<span class="tile-badge" class:unlocked={!stlActiveLocked}>
						{#if useAllLevels && !multiFloorUnlocked}
							Pro $29
						{:else if stlUnlocked}
							{useAllLevels ? `${store.levels.length}-Floor STL` : `1:${stlScale} Ready`}
						{:else}
							{store.license.licensed ? 'Pro $29' : 'Single $9'}
						{/if}
					</span>
				</div>
				<div class="stl-scale-group" role="radiogroup" aria-label="3D print architectural scale">
					{#each STL_SCALE_OPTIONS as opt}
						<button
							type="button"
							role="radio"
							aria-checked={stlScale === opt.scale}
							class="stl-scale-btn mono"
							class:active={stlScale === opt.scale}
							onclick={() => (stlScale = opt.scale)}
						>
							{opt.label}
						</button>
					{/each}
				</div>
			</div>

			<div class="stl-meta-row">
				{#if stlFootprint}
					<span class="stl-dims mono">
						{Math.round(stlFootprint.widthMm)} × {Math.round(stlFootprint.depthMm)} × {Math.round(stlFootprint.heightMm)} mm
					</span>
					<span class="stl-spec-note">
						Z-up · 1.6 mm baseplate · walls &gt;= 1.2 mm ·
						<span class:stl-fit-ok={fitsStandardBed} class:stl-fit-warn={!fitsStandardBed}>
							{fitsStandardBed ? 'Fits 256×256 mm bed' : 'Exceeds 256 mm bed (try 1:150 or 1:200)'}
						</span>
					</span>
				{/if}
			</div>

			<div class="stl-actions">
				<button
					type="button"
					class="btn stl-dl-btn"
					class:btn-primary={!stlActiveLocked}
					onclick={handleExportStl}
				>
					{#if useAllLevels}
						Download Stacked {store.levels.length}-Floor .STL (1:{stlScale})
					{:else}
						Download 3D Print .STL (1:{stlScale})
					{/if}
				</button>

				{#if store.isMultiLevel}
					<button
						type="button"
						class="btn stl-split-btn"
						onclick={handleExportStlSplitFloors}
					>
						<span>Split by Floor ({store.levels.length} .STL files)</span>
						{#if !multiFloorUnlocked || !stlUnlocked}
							<span class="scope-pro-pill mono">Pro $29</span>
						{/if}
					</button>
				{/if}

				<a href="/floor-plan-to-stl" target="_blank" rel="noopener noreferrer" class="stl-calc-link">
					Bed Fit Calculator →
				</a>
			</div>
		</div>
	{/snippet}

{#if open}
	<div class="modal-backdrop" role="presentation" onclick={onClose}>
		<div
			class="modal-card"
			role="dialog"
			aria-modal="true"
			aria-labelledby="export-modal-title"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => {
				if (e.key !== 'Escape') e.stopPropagation();
			}}
		>
			<div class="modal-header">
				<div class="header-left">
					<div class="title-row">
						<h2 id="export-modal-title">Export Blueprint &amp; CAD Files</h2>
						<span class="license-pill" class:paid={store.license.licensed}>
							{licenseBadgeLabel}
						</span>
					</div>
						<p class="plan-summary mono">
							{store.plan.name} · {formatArea(store.isMultiLevel ? store.totalBuildingAreaSqM : store.computed.takeoff.totalNetAreaSqM, store.plan.units)}{#if store.isMultiLevel}{' '}({store.levels.length} floors){/if} ·
							{store.computed.rooms.length} {store.computed.rooms.length === 1 ? 'room' : 'rooms'} ·
							{store.plan.walls.length} walls
						</p>
				</div>
				<button type="button" class="icon-close" aria-label="Close" onclick={onClose}>
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
						<path d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
				</button>
			</div>

				<div class="modal-body">
						{#if !store.license.licensed && showPricingSection}
							<!-- Checkout-First Layout for Unlicensed Visitors -->
							<section class="unlock-section unlock-hero" bind:this={unlockSectionEl}>
								<div class="sheet-preview-banner">
										<div class="sheet-thumb-col">
											<div class="sheet-thumb-box" aria-hidden="true">
												{@html liveSheetPreviewSvg}
											</div>
											<div class="sheet-thumb-caption mono">
												{store.isMultiLevel ? `Sheet A1.1–A1.${store.levels.length} · Clean on unlock` : 'Your Sheet A1.0 · Clean on unlock'}
											</div>
										</div>
										<div class="sheet-banner-copy">
											<h3>Your Blueprint &amp; CAD Files Are Ready — Unlock from $9</h3>
											<div class="sheet-spec mono">
												{formatArea(store.isMultiLevel ? store.totalBuildingAreaSqM : store.computed.takeoff.totalNetAreaSqM, store.plan.units)}{#if store.isMultiLevel}{' '}({store.levels.length} floors){/if} ·
												{store.computed.rooms.length} {store.computed.rooms.length === 1 ? 'room' : 'rooms'} ·
												{store.plan.walls.length} walls · {store.plan.scale} true scale
											</div>
											<p>
												<strong>Your drawing is auto-saved safely in this browser.</strong> After quick Stripe
												Checkout, you return straight to this exact plan with clean {#if store.isMultiLevel}Multi-Story Sheet A1.1–A1.{store.levels.length} + A2.0 PDF, Stacked 3D .OBJ, Combined CSV{:else}Sheet A1.0 + A2.0 PDF, 3D .OBJ, Takeoff CSV{/if},
												AutoCAD .DXF, 4K PNG &amp; SVG unlocked immediately.
											</p>
										</div>
									</div>

								{#if checkoutError}
									<div class="error-box">{checkoutError}</div>
								{/if}

								<div class="tier-grid">
									{#each PRICING_TIERS as t}
										<div
											class="tier-card"
											class:featured={t.tier === 'pro'}
											class:highlighted={highlightedTier === t.tier}
										>
										<div class="tier-top">
											<div class="tier-name">{t.name}</div>
											{#if t.badge}
												<span class="tier-badge">{t.badge}</span>
											{/if}
										</div>

										<div class="tier-price">
											<span class="price-num mono">${t.priceUsd}</span>
											{#if t.compareAtUsd}
												<span class="price-compare mono">${t.compareAtUsd}</span>
											{/if}
											<span class="price-once">one-time</span>
										</div>

										<ul class="tier-features">
											{#each t.features as feat}
												<li>
													<svg width="12" height="12" viewBox="0 0 13 13" fill="none" aria-hidden="true">
														<path d="M2.5 6.8L5.2 9.4L10.5 3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" />
													</svg>
													<span>{feat}</span>
												</li>
											{/each}
										</ul>

											<button
												type="button"
												class="btn tier-cta"
												class:btn-primary={t.tier === 'pro'}
												class:btn-dark={t.tier === 'single' || t.tier === 'studio'}
												disabled={checkoutLoadingTier !== null}
												onclick={() => startCheckout(t.tier, t.priceUsd)}
											>
													{#if checkoutLoadingTier === t.tier}
														Redirecting to Checkout…
													{:else}
														{t.tier === 'single' ? `Unlock All Formats ($${t.priceUsd})` : t.tier === 'pro' ? `Unlock Pro Lifetime ($${t.priceUsd})` : `Unlock Studio ($${t.priceUsd})`}
													{/if}
											</button>
										</div>
									{/each}
								</div>

									<div class="reassurance-strip">
										<strong>14-Day 100% Money-Back Guarantee</strong> · Plan auto-saved in this tab · Keep editing &amp; re-exporting · Card, Apple Pay &amp; Google Pay via Stripe · Zero subscription.
									</div>
							</section>

								<!-- Sheet Settings & Deliverables Included on Unlock -->
								{@render titleBlockPanel()}
								{@render scopeSelector()}
								<div class="preview-strip">
								<div class="preview-strip-head">
									<span class="preview-strip-label">All formats unlocked immediately after checkout:</span>
										<div class="deliverable-chips mono">
											<span>Sheet A1.0 + A2.0 PDF</span>
											<span>AutoCAD .DXF</span>
											<span>3D .OBJ Mesh</span>
											<span>3D Print .STL</span>
											<span>4K 2D &amp; 3D PNG</span>
											<span>Vector SVG</span>
											<span>Takeoff CSV</span>
											<span>5 AI Traces</span>
										</div>
								</div>
								<div class="sheet-controls compact-controls">
									<label class="ctrl">
										<span>Sheet</span>
										<select
											value={store.plan.sheetSize}
											onchange={(e) =>
												store.setPlanSettings({ sheetSize: e.currentTarget.value as SheetSize })}
										>
											{#each SHEET_OPTIONS as opt}
												<option value={opt.value}>{opt.label}</option>
											{/each}
										</select>
									</label>
									<label class="ctrl">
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
									<label class="check-ctrl">
										<input type="checkbox" bind:checked={fitToSheet} />
										<span>Fit to sheet</span>
									</label>
										<label class="check-ctrl">
											<input type="checkbox" bind:checked={includeScheduleSheet} />
											<span>Sheet A2.0 Schedules</span>
										</label>
									</div>
								</div>
								{@render stlExportPanel()}
						{:else}
							<!-- Blueprint PDF Controls (Licensed View) -->
							<div class="sheet-controls">
								<label class="ctrl">
									<span>Sheet Size</span>
									<select
										value={store.plan.sheetSize}
										onchange={(e) =>
											store.setPlanSettings({ sheetSize: e.currentTarget.value as SheetSize })}
									>
										{#each SHEET_OPTIONS as opt}
											<option value={opt.value}>{opt.label}</option>
										{/each}
									</select>
								</label>

								<label class="ctrl">
									<span>Architectural Scale</span>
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

								<label class="check-ctrl">
									<input type="checkbox" bind:checked={fitToSheet} />
									<span>Fit to sheet</span>
								</label>

								<label class="check-ctrl">
									<input type="checkbox" bind:checked={includeScheduleSheet} />
									<span>Include Sheet A2.0 Schedules</span>
								</label>
							</div>

							{@render scopeSelector()}
							{@render titleBlockPanel()}

								<!-- Direct Export Buttons Grid -->
								<div class="export-grid">
									<button
										type="button"
										class="export-tile primary-tile"
										class:locked={!pdfUnlocked || (useAllLevels && !multiFloorUnlocked)}
										onclick={handleExportPdf}
									>
										<div class="tile-top">
											<span class="tile-title">Blueprint PDF</span>
											<span class="tile-badge" class:unlocked={pdfUnlocked && (!useAllLevels || multiFloorUnlocked)}>
												{#if useAllLevels && !multiFloorUnlocked}
													Pro $29
												{:else if pdfUnlocked}
													{useAllLevels ? `${store.levels.length} Floors` : 'A1.0 + A2.0'}
												{:else}
													Pro $29
												{/if}
											</span>
										</div>
										<span class="tile-desc">
											{useAllLevels
												? `Multi-sheet ${store.levels.length}-floor blueprint packet.`
												: pdfUnlocked
													? 'Clean scaled PDF with schedules.'
													: 'Upgrade to Pro for unlimited projects.'}
										</span>
									</button>

								<button
									type="button"
									class="export-tile"
									class:locked={!dxfUnlocked}
									onclick={handleExportDxf}
								>
									<div class="tile-top">
										<span class="tile-title">AutoCAD .DXF</span>
										<span class="tile-badge" class:unlocked={dxfUnlocked}>
												{dxfUnlocked ? 'AIA Layers' : 'Pro $29'}
										</span>
									</div>
									<span class="tile-desc">Layered R12 vector CAD (A-WALL/DOOR).</span>
								</button>

									<button
										type="button"
										class="export-tile"
										class:locked={!objUnlocked || (useAllLevels && !multiFloorUnlocked)}
										onclick={handleExportObj}
									>
										<div class="tile-top">
											<span class="tile-title">3D .OBJ Mesh</span>
											<span class="tile-badge" class:unlocked={objUnlocked && (!useAllLevels || multiFloorUnlocked)}>
												{#if useAllLevels && !multiFloorUnlocked}
													Pro $29
												{:else if objUnlocked}
													{useAllLevels ? `${store.levels.length}-Floor 3D` : '3D Mesh'}
												{:else}
													Pro $29
												{/if}
											</span>
										</div>
										<span class="tile-desc">
											{useAllLevels
												? `Stacked ${store.levels.length}-story 3D mesh for SketchUp/Blender.`
												: '3D walls & openings for SketchUp/Blender.'}
										</span>
									</button>

								<button
									type="button"
									class="export-tile"
									class:locked={!pngUnlocked}
									onclick={() => (pngUnlocked ? onExport2dPng(false) : focusTier('pro'))}
								>
									<div class="tile-top">
										<span class="tile-title">4K 2D PNG</span>
										<span class="tile-badge" class:unlocked={pngUnlocked}>
											{pngUnlocked ? '4K Clean' : 'Pro $29'}
										</span>
									</div>
									<span class="tile-desc">High-res 2D floor plan image.</span>
								</button>

								<button
									type="button"
									class="export-tile"
									class:locked={!pngUnlocked}
									onclick={() => (pngUnlocked ? onExport3dPng(false) : focusTier('pro'))}
								>
									<div class="tile-top">
										<span class="tile-title">4K 3D Render</span>
										<span class="tile-badge" class:unlocked={pngUnlocked}>
											{pngUnlocked ? '4K Clean' : 'Pro $29'}
										</span>
									</div>
									<span class="tile-desc">3D cutaway perspective render.</span>
								</button>

								<button
									type="button"
									class="export-tile"
									class:locked={!svgUnlocked}
									onclick={handleExportSvg}
								>
									<div class="tile-top">
										<span class="tile-title">Vector .SVG</span>
										<span class="tile-badge" class:unlocked={svgUnlocked}>
											{svgUnlocked ? 'Clean SVG' : 'Pro $29'}
										</span>
									</div>
									<span class="tile-desc">Scalable vector sheet with title block.</span>
								</button>

								<button
									type="button"
									class="export-tile"
									class:locked={!csvUnlocked || (useAllLevels && !multiFloorUnlocked)}
									onclick={handleExportCsv}
								>
									<div class="tile-top">
										<span class="tile-title">Takeoff .CSV</span>
											<span class="tile-badge" class:unlocked={csvUnlocked && (!useAllLevels || multiFloorUnlocked)}>
												{#if useAllLevels && !multiFloorUnlocked}
													Pro $29
												{:else if csvUnlocked}
													{useAllLevels ? 'All Floors' : 'Excel Ready'}
												{:else}
													Pro $29
												{/if}
											</span>
									</div>
									<span class="tile-desc">
										{useAllLevels
											? `Combined ${store.levels.length}-floor takeoff & per-level summary.`
											: 'Room sq ft, wall LF, drywall & schedules.'}
									</span>
								</button>

								<button type="button" class="export-tile" onclick={handleExportJson}>
									<div class="tile-top">
										<span class="tile-title">Backup .JSON</span>
										<span class="tile-badge unlocked">Free</span>
									</div>
									<span class="tile-desc">Portable open JSON project file.</span>
								</button>
							</div>

							{@render stlExportPanel()}

						<!-- Upgrade Section (for Single license holders wanting DXF/OBJ) -->
						{#if showPricingSection}
							<section class="unlock-section" bind:this={unlockSectionEl}>
								<div class="unlock-head">
									<div>
										<h3>Upgrade to Pro Lifetime for Unlimited Projects &amp; 25 AI Traces</h3>
										<p>Zero subscriptions. Instant upgrade applied to your session.</p>
									</div>
								</div>

								{#if checkoutError}
									<div class="error-box">{checkoutError}</div>
								{/if}

								<div class="tier-grid">
									{#each PRICING_TIERS as t}
										{@const isCurrent = store.license.licensed && store.license.tier === t.tier}
										<div
											class="tier-card"
											class:featured={t.tier === 'pro'}
											class:highlighted={highlightedTier === t.tier}
										>
											<div class="tier-top">
												<div class="tier-name">{t.name}</div>
												{#if t.badge}
													<span class="tier-badge">{t.badge}</span>
												{/if}
											</div>

											<div class="tier-price">
												<span class="price-num mono">${t.priceUsd}</span>
												{#if t.compareAtUsd}
													<span class="price-compare mono">${t.compareAtUsd}</span>
												{/if}
												<span class="price-once">one-time</span>
											</div>

												<ul class="tier-features">
													{#each t.features as feat}
													<li>
														<svg width="12" height="12" viewBox="0 0 13 13" fill="none" aria-hidden="true">
															<path d="M2.5 6.8L5.2 9.4L10.5 3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" />
														</svg>
														<span>{feat}</span>
													</li>
												{/each}
											</ul>

											<button
												type="button"
												class="btn tier-cta"
												class:btn-primary={t.tier === 'pro'}
												class:btn-dark={t.tier === 'studio'}
												disabled={isCurrent || checkoutLoadingTier !== null}
												onclick={() => startCheckout(t.tier, t.priceUsd)}
											>
												{#if isCurrent}
													Current License
												{:else if checkoutLoadingTier === t.tier}
													Redirecting to Checkout…
												{:else}
														Unlock {t.tier === 'single' ? `Single ($${t.priceUsd})` : t.tier === 'pro' ? `Pro Lifetime ($${t.priceUsd})` : `Studio ($${t.priceUsd})`}
												{/if}
											</button>
										</div>
									{/each}
								</div>

								<div class="reassurance-strip">
									One-time payment · Zero subscriptions · 14-day 100% money-back guarantee · Your floor plan stays saved when you return.
								</div>
							</section>
						{/if}
					{/if}

				<!-- Collapsible License Key Input -->
				<div class="key-section">
					<button
						type="button"
						class="key-toggle"
						onclick={() => {
							showKeyEntry = !showKeyEntry;
							keyError = null;
						}}
					>
						<span>Already have a license key?</span>
						<svg
							width="14"
							height="14"
							viewBox="0 0 14 14"
							fill="none"
							class:rotated={showKeyEntry}
						>
							<path d="M3.5 5.25L7 8.75L10.5 5.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
						</svg>
					</button>

					{#if showKeyEntry}
						<form class="key-form" onsubmit={handleActivateKey}>
							<input
								type="text"
								class="mono"
								bind:value={keyInput}
								placeholder="TD-PRO-XXXX-XXXX"
								disabled={keyLoading}
							/>
							<button type="submit" class="btn btn-dark btn-sm" disabled={keyLoading || !keyInput.trim()}>
								{keyLoading ? 'Verifying…' : 'Activate Key'}
							</button>
						</form>
						{#if keyError}
							<div class="key-error">{keyError}</div>
						{/if}
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 70;
		background: rgba(17, 20, 24, 0.48);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.modal-card {
		width: 100%;
		max-width: 920px;
		max-height: 92dvh;
		display: flex;
		flex-direction: column;
		background: var(--td-surface);
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		box-shadow: 0 24px 60px rgba(17, 20, 24, 0.2);
		overflow: hidden;
	}

		.modal-header {
			display: flex;
			align-items: flex-start;
			justify-content: space-between;
			gap: 12px;
			padding: 12px 18px;
			border-bottom: 1px solid var(--td-line);
			background: var(--td-surface);
			flex-shrink: 0;
		}

	.title-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.modal-header h2 {
		font-size: 17px;
		font-weight: 700;
		line-height: 1.2;
	}

	.license-pill {
		font-size: 11px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--td-line-strong);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
	}

	.license-pill.paid {
		border-color: #bbf7d0;
		background: var(--td-success-soft);
		color: var(--td-success);
	}

	.plan-summary {
		margin: 4px 0 0;
		font-size: 12px;
		color: var(--td-ink-secondary);
	}

	.icon-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		flex-shrink: 0;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.icon-close:hover {
		color: var(--td-ink);
		border-color: var(--td-ink);
	}

		.modal-body {
			padding: 12px 18px 14px;
			overflow-y: auto;
			display: flex;
			flex-direction: column;
			gap: 10px;
		}

		.sheet-controls {
			display: flex;
			align-items: center;
			flex-wrap: wrap;
			gap: 12px;
			padding: 7px 12px;
			background: var(--td-bg);
			border: 1px solid var(--td-line);
			border-radius: var(--radius-sm);
		}

	.ctrl {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink-secondary);
	}

	.ctrl select {
		padding: 5px 8px;
		font-size: 12.5px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
	}

	.check-ctrl {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12.5px;
		color: var(--td-ink);
		cursor: pointer;
	}

		.export-grid {
			display: grid;
			grid-template-columns: repeat(4, minmax(0, 1fr));
			gap: 7px;
		}

	@media (max-width: 820px) {
		.export-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	@media (max-width: 480px) {
		.export-grid {
			grid-template-columns: 1fr;
		}
	}

		.export-tile {
			display: flex;
			flex-direction: column;
			align-items: flex-start;
			gap: 3px;
			padding: 8px 10px;
			text-align: left;
			border: 1px solid var(--td-line);
			border-radius: var(--radius-sm);
			background: var(--td-surface);
			color: var(--td-ink);
			cursor: pointer;
			transition: border-color 120ms ease, background 120ms ease;
		}

	.export-tile:hover {
		border-color: var(--td-ink);
		background: var(--td-bg);
	}

	.export-tile.primary-tile {
		border-color: var(--td-accent);
		background: var(--td-accent-soft);
	}

	.export-tile.primary-tile:hover {
		border-color: var(--td-accent-hover);
	}

	.export-tile.locked {
		background: #fafaf8;
	}

	.tile-top {
		width: 100%;
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 6px;
	}

	.tile-title {
		font-size: 13px;
		font-weight: 700;
		line-height: 1.25;
	}

	.tile-badge {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--td-accent-border);
		background: var(--td-accent-soft);
		color: var(--td-accent);
		white-space: nowrap;
	}

	.tile-badge.unlocked {
		border-color: #bbf7d0;
		background: var(--td-success-soft);
		color: var(--td-success);
	}

	.tile-desc {
		font-size: 11.5px;
		line-height: 1.4;
		color: var(--td-ink-secondary);
	}

		.unlock-section {
			border-top: 1px solid var(--td-line);
			padding-top: 10px;
			display: flex;
			flex-direction: column;
			gap: 8px;
		}

		.unlock-head h3 {
			font-size: 14.5px;
			font-weight: 700;
		}

		.unlock-head p {
			margin: 2px 0 0;
			font-size: 12px;
			color: var(--td-ink-secondary);
		}

	.error-box {
		padding: 9px 12px;
		font-size: 12.5px;
		color: var(--td-danger);
		background: var(--td-danger-soft);
		border: 1px solid #fecaca;
		border-radius: var(--radius-sm);
	}

	.tier-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
	}

	@media (max-width: 780px) {
		.tier-grid {
			grid-template-columns: 1fr;
		}
	}

		.tier-card {
			display: flex;
			flex-direction: column;
			gap: 7px;
			padding: 11px 12px;
			border: 1px solid var(--td-line);
			border-radius: var(--radius-md);
			background: var(--td-surface);
			transition: border-color 150ms ease, box-shadow 150ms ease;
		}

	.tier-card.featured {
		border-color: var(--td-accent);
		box-shadow: 0 0 0 1px var(--td-accent);
	}

	.tier-card.highlighted {
		border-color: var(--td-accent);
		background: var(--td-accent-soft);
	}

		.tier-top {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 6px;
			flex-wrap: wrap;
		}

		.tier-name {
			font-family: var(--font-display);
			font-size: 13.5px;
			font-weight: 700;
			line-height: 1.2;
		}

		.tier-badge {
			font-size: 10px;
			font-weight: 700;
			padding: 2px 6px;
			border-radius: var(--radius-sm);
			background: var(--td-accent);
			color: #ffffff;
			white-space: nowrap;
		}

		.tier-price {
			display: flex;
			align-items: baseline;
			gap: 6px;
		}

		.price-num {
			font-size: 23px;
			font-weight: 700;
			line-height: 1;
			color: var(--td-ink);
		}

	.price-compare {
		font-size: 13px;
		color: var(--td-ink-muted);
		text-decoration: line-through;
	}

		.price-once {
			font-size: 12px;
			color: var(--td-ink-secondary);
		}

		.tier-features {
			list-style: none;
			margin: 0;
			padding: 0;
			display: flex;
			flex-direction: column;
			gap: 4px;
			flex: 1;
		}

		.tier-features li {
			display: flex;
			align-items: flex-start;
			gap: 6px;
			font-size: 11.5px;
			line-height: 1.3;
			color: var(--td-ink);
		}

	.tier-features svg {
		flex-shrink: 0;
		margin-top: 2px;
		color: var(--td-accent);
	}

	.tier-cta {
		width: 100%;
		margin-top: 4px;
	}

		.reassurance-strip {
			padding: 9px 12px;
			text-align: center;
			font-size: 12px;
			color: #0f5132;
			background: #f0fdf4;
			border: 1px solid #bbf7d0;
			border-radius: var(--radius-sm);
		}

	.unlock-hero {
		border-top: none;
		padding-top: 0;
	}

	.sheet-preview-banner {
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 10px 12px;
		background: var(--td-bg);
		border: 1px solid #dadde2;
		border-radius: var(--radius-sm);
	}

	.sheet-thumb-col {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	.sheet-thumb-box {
		width: 214px;
		aspect-ratio: 17 / 11;
		background: #ffffff;
		border: 1px solid #dadde2;
		border-radius: 2px;
		overflow: hidden;
		pointer-events: none;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.sheet-thumb-box :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.sheet-thumb-caption {
		font-size: 10px;
		font-weight: 500;
		color: #5a6270;
		letter-spacing: 0.01em;
	}

	.sheet-banner-copy {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.sheet-banner-copy h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 15px;
		font-weight: 700;
		line-height: 1.25;
		color: var(--td-ink);
	}

	.sheet-spec {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-accent);
	}

	.sheet-banner-copy p {
		margin: 0;
		font-size: 12px;
		line-height: 1.45;
		color: #5a6270;
	}

	@media (max-width: 680px) {
		.sheet-preview-banner {
			flex-direction: column;
			align-items: flex-start;
		}

		.sheet-thumb-col {
			align-items: flex-start;
		}

		.sheet-thumb-box {
			width: 100%;
			max-width: 240px;
		}
	}

	.preview-strip {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
	}

	.preview-strip-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px;
	}

	.preview-strip-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink-secondary);
	}

	.deliverable-chips {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}

	.deliverable-chips span {
		font-size: 10.5px;
		font-weight: 600;
		color: var(--td-ink);
		background: var(--td-surface);
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		padding: 3px 7px;
	}

	.compact-controls {
		padding: 6px 8px;
		background: var(--td-surface);
	}

	.key-section {
		border-top: 1px solid var(--td-line);
		padding-top: 12px;
	}

	.key-toggle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: none;
		background: none;
		padding: 0;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.key-toggle:hover {
		color: var(--td-ink);
	}

	.key-toggle svg {
		transition: transform 150ms ease;
	}

	.key-toggle svg.rotated {
		transform: rotate(180deg);
	}

	.key-form {
		display: flex;
		gap: 8px;
		margin-top: 10px;
		max-width: 440px;
	}

	.key-form input {
		flex: 1;
		padding: 7px 10px;
		font-size: 13px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
	}

		.key-error {
			margin-top: 6px;
			font-size: 12px;
			color: var(--td-danger);
		}

			.tb-panel {
				flex-shrink: 0;
				border: 1px solid var(--td-line);
				border-radius: var(--radius-sm);
				background: var(--td-bg);
				overflow: hidden;
			}

		.tb-toggle {
			width: 100%;
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
			padding: 9px 12px;
			border: none;
			background: transparent;
			color: var(--td-ink);
			font-size: 12.5px;
			font-weight: 600;
			cursor: pointer;
			text-align: left;
		}

		.tb-toggle:hover {
			background: rgba(17, 20, 24, 0.03);
		}

		.tb-toggle-title {
			flex-shrink: 0;
		}

		.tb-toggle-summary {
			flex: 1;
			font-size: 11px;
			font-weight: 500;
			color: var(--td-ink-secondary);
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
			text-align: right;
		}

		.tb-chevron {
			flex-shrink: 0;
			color: var(--td-ink-secondary);
			transition: transform 150ms ease;
		}

		.tb-chevron.rotated {
			transform: rotate(180deg);
		}

		.tb-grid {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 10px;
			padding: 10px 12px 12px;
			border-top: 1px solid var(--td-line);
			background: var(--td-surface);
		}

		.tb-field {
			display: flex;
			flex-direction: column;
			gap: 4px;
		}

		.tb-field span {
			font-size: 11px;
			font-weight: 600;
			color: var(--td-ink-secondary);
		}

		.tb-field input {
			width: 100%;
			padding: 6px 8px;
			font-size: 12.5px;
			color: var(--td-ink);
			background: var(--td-surface);
			border: 1px solid var(--td-line-strong);
			border-radius: var(--radius-sm);
		}

		.tb-field input:focus {
			outline: none;
			border-color: var(--td-accent);
			box-shadow: 0 0 0 2px rgba(29, 78, 216, 0.12);
		}

			.scope-box {
				flex-shrink: 0;
				display: flex;
				flex-direction: column;
				gap: 6px;
				padding: 10px 12px;
				border: 1px solid var(--td-line);
				border-radius: var(--radius-sm);
				background: var(--td-bg);
			}

		.scope-label {
			font-size: 11px;
			font-weight: 600;
			text-transform: uppercase;
			letter-spacing: 0.04em;
			color: var(--td-ink-secondary);
		}

		.scope-options {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 8px;
		}

		.scope-opt {
			display: flex;
			flex-direction: column;
			align-items: flex-start;
			gap: 3px;
			padding: 8px 10px;
			border: 1px solid var(--td-line-strong);
			border-radius: var(--radius-sm);
			background: var(--td-surface);
			color: var(--td-ink);
			text-align: left;
			cursor: pointer;
			transition: border-color 120ms ease, background 120ms ease;
		}

		.scope-opt:hover {
			border-color: var(--td-accent);
		}

		.scope-opt.active {
			border-color: var(--td-accent);
			background: #f0f4ff;
			box-shadow: inset 0 0 0 1px var(--td-accent);
		}

		.scope-opt-head {
			display: flex;
			align-items: center;
			gap: 6px;
			flex-wrap: wrap;
		}

		.scope-opt-title {
			font-size: 12.5px;
			font-weight: 600;
			color: var(--td-ink);
		}

		.scope-opt-meta {
			font-size: 10.5px;
			color: var(--td-ink-secondary);
		}

			.scope-pro-pill {
				font-size: 10px;
				font-weight: 600;
				padding: 1px 6px;
				border-radius: 3px;
				background: #111418;
				color: #ffffff;
			}

			.stl-panel {
				border: 1px solid var(--td-line);
				border-radius: var(--radius-sm);
				background: var(--td-surface);
				padding: 10px 12px;
				display: flex;
				flex-direction: column;
				gap: 8px;
			}

			.stl-panel.locked {
				background: #fafaf8;
			}

			.stl-head {
				display: flex;
				align-items: center;
				justify-content: space-between;
				gap: 10px;
				flex-wrap: wrap;
			}

			.stl-title-wrap {
				display: flex;
				align-items: center;
				gap: 8px;
				flex-wrap: wrap;
			}

			.stl-scale-group {
				display: inline-flex;
				border: 1px solid var(--td-line);
				border-radius: var(--radius-sm);
				overflow: hidden;
				background: var(--td-bg);
			}

			.stl-scale-btn {
				border: none;
				border-right: 1px solid var(--td-line);
				background: transparent;
				color: var(--td-ink-secondary);
				font-size: 11px;
				font-weight: 600;
				padding: 4px 9px;
				cursor: pointer;
				transition: background 110ms ease, color 110ms ease;
			}

			.stl-scale-btn:last-child {
				border-right: none;
			}

			.stl-scale-btn:hover {
				background: var(--td-surface);
				color: var(--td-ink);
			}

			.stl-scale-btn.active {
				background: var(--td-accent);
				color: #ffffff;
			}

			.stl-meta-row {
				display: flex;
				align-items: center;
				gap: 10px;
				flex-wrap: wrap;
				font-size: 11.5px;
				color: var(--td-ink-secondary);
			}

			.stl-dims {
				font-weight: 700;
				color: var(--td-ink);
				background: var(--td-bg);
				border: 1px solid var(--td-line);
				border-radius: var(--radius-sm);
				padding: 2px 7px;
			}

			.stl-fit-ok {
				color: var(--td-success);
				font-weight: 600;
			}

			.stl-fit-warn {
				color: #b45309;
				font-weight: 600;
			}

			.stl-actions {
				display: flex;
				align-items: center;
				gap: 8px;
				flex-wrap: wrap;
			}

			.stl-dl-btn,
			.stl-split-btn {
				font-size: 12px;
				padding: 6px 11px;
				display: inline-flex;
				align-items: center;
				gap: 6px;
			}

			.stl-calc-link {
				margin-left: auto;
				font-size: 11.5px;
				font-weight: 600;
				color: var(--td-accent);
				text-decoration: none;
			}

			.stl-calc-link:hover {
				text-decoration: underline;
			}

			@media (max-width: 680px) {
				.tb-grid {
					grid-template-columns: repeat(2, minmax(0, 1fr));
				}

				.scope-options {
					grid-template-columns: 1fr;
				}

				.stl-calc-link {
					margin-left: 0;
				}
			}
		</style>
