<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import {
		computeAllLevels,
		computeCombinedBuildingTakeoff,
		type ComputedLevelEntry
	} from '#lib/cad/levels.js';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';
	import type { FloorPlan } from '#lib/cad/types.js';
	import { formatArea, formatLength, metersToFeet } from '#lib/cad/units.js';

	interface CatalogEntry {
		id: string;
		name: string;
		subtitle: string;
		category: string;
		plan: FloorPlan;
		levels: ComputedLevelEntry[];
		footprintLabel: string;
		areaLabel: string;
		floorCount: number;
		wallRunLf: number;
		roomCount: number;
		roomNames: string[];
		isBasementOnly: boolean;
	}

	const CATEGORY_ORDER = [
		'Multi-Story',
		'Residential',
		'ADU',
		'Basement & Garage',
		'Multi-Family',
		'Remodel',
		'Commercial',
		'Room Layout'
	];

	const TEMPLATE_GUIDE_URLS: Record<string, string> = {
		'barndominium-3br': '/barndominium-floor-plan-maker',
		'finished-basement-suite': '/basement-floor-plan-maker',
		'detached-garage-workshop': '/garage-floor-plan-maker',
		'kitchen-remodel': '/kitchen-floor-plan-maker',
		'primary-bath': '/bathroom-floor-plan-maker',
		'duplex-two-unit': '/duplex-floor-plan-maker',
		'studio-office': '/office-floor-plan-maker',
		'two-story-house-1840': '/two-story-house-plan-maker',
		'adu-2br-960': '/adu-floor-plan-maker'
	};

	const FEATURED_ORDER = [
		'two-story-house-1840',
		'barndominium-3br',
		'finished-basement-suite',
		'detached-garage-workshop',
		'adu-2br-960',
		'duplex-two-unit',
		'craftsman-2br',
		'ranch-3br',
		'garage-conversion-adu',
		'backyard-adu',
		'kitchen-remodel',
		'primary-bath',
		'studio-office',
		'living-room'
	];

	const ORDERED_TEMPLATES = [...STARTER_TEMPLATES].sort((a, b) => {
		const ia = FEATURED_ORDER.indexOf(a.id);
		const ib = FEATURED_ORDER.indexOf(b.id);
		return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
	});

	const catalogEntries: CatalogEntry[] = ORDERED_TEMPLATES.map((tpl) => {
		const plan = tpl.build();
		const levels = computeAllLevels(plan);
		const combined = computeCombinedBuildingTakeoff(levels);
		const primary =
			levels.find((e) => Math.abs(e.level.elevationM) < 1e-4) ?? levels[0];
		let minX = Infinity;
		let maxX = -Infinity;
		let minY = Infinity;
		let maxY = -Infinity;
		for (const w of primary.level.walls) {
			if (w.x1 < minX) minX = w.x1;
			if (w.x2 < minX) minX = w.x2;
			if (w.x1 > maxX) maxX = w.x1;
			if (w.x2 > maxX) maxX = w.x2;
			if (w.y1 < minY) minY = w.y1;
			if (w.y2 < minY) minY = w.y2;
			if (w.y1 > maxY) maxY = w.y1;
			if (w.y2 > maxY) maxY = w.y2;
		}
		const fpW = Number.isFinite(minX) && maxX > minX ? maxX - minX : primary.computed.bounds.width;
		const fpH = Number.isFinite(minY) && maxY > minY ? maxY - minY : primary.computed.bounds.height;
		const footprintLabel = `${formatLength(fpW, plan.units)} × ${formatLength(fpH, plan.units)}`;
		const areaLabel = formatArea(combined.floorAreaSqM, plan.units);
		const wallRunLf = Math.round(metersToFeet(combined.totalWallLengthM));
		const roomNames = levels.flatMap((e) => e.computed.rooms.map((r) => r.name));
		const isBasementOnly = levels.length === 1 && levels[0].level.elevationM < -1e-4;

		return {
			id: tpl.id,
			name: tpl.name,
			subtitle: tpl.subtitle,
			category: tpl.category,
			plan,
			levels,
			footprintLabel,
			areaLabel,
			floorCount: levels.length,
			wallRunLf,
			roomCount: combined.roomCount,
			roomNames,
			isBasementOnly
		};
	});

	const availableCategories = (() => {
		const present = new Set(catalogEntries.map((e) => e.category));
		const ordered = CATEGORY_ORDER.filter((c) => present.has(c));
		for (const c of present) {
			if (!ordered.includes(c)) ordered.push(c);
		}
		return ['All', ...ordered];
	})();

	const categoryCounts = (() => {
		const counts: Record<string, number> = { All: catalogEntries.length };
		for (const e of catalogEntries) {
			counts[e.category] = (counts[e.category] ?? 0) + 1;
		}
		return counts;
	})();

	let selectedCategory = $state('All');
	let searchQuery = $state('');
	let activeLevelByTemplate = $state<Record<string, string>>({});

	const filteredEntries = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return catalogEntries.filter((entry) => {
			if (selectedCategory !== 'All' && entry.category !== selectedCategory) {
				return false;
			}
			if (!q) return true;
			const haystack = [
				entry.name,
				entry.subtitle,
				entry.category,
				entry.footprintLabel,
				...entry.roomNames
			]
				.join(' ')
				.toLowerCase();
			return haystack.includes(q);
		});
	});

	function getSelectedLevelId(entry: CatalogEntry): string {
		return activeLevelByTemplate[entry.id] ?? entry.plan.activeLevelId ?? entry.levels[0].level.id;
	}

	function selectLevel(templateId: string, levelId: string): void {
		activeLevelByTemplate = { ...activeLevelByTemplate, [templateId]: levelId };
	}

	function shortLevelLabel(name: string, index: number, elevationM: number): string {
		if (elevationM < -1e-4) return 'B1';
		const match = name.match(/Level\s+(\d+)/i);
		if (match) return `L${match[1]}`;
		return `L${index + 1}`;
	}

	function resetFilters(): void {
		selectedCategory = 'All';
		searchQuery = '';
	}

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'CollectionPage',
				name: 'Editable Architectural Floor Plan Templates | TrueDraft CAD',
				url: 'https://www.truedraftcad.com/templates',
				description:
					'Browse 14 editable US architectural floor plan templates including 2-story homes, ADUs, finished basements, detached garages, barndominiums, duplexes, and kitchen remodels. Customize free in 2D/3D with no signup.',
				mainEntity: {
					'@type': 'ItemList',
					numberOfItems: catalogEntries.length,
					itemListElement: catalogEntries.map((entry, idx) => ({
						'@type': 'ListItem',
						position: idx + 1,
						name: entry.name,
						description: `${entry.subtitle} (${entry.footprintLabel}, ${entry.areaLabel})`,
						url: `https://www.truedraftcad.com/studio?template=${entry.id}`
					}))
				}
			},
			{
				'@type': 'BreadcrumbList',
				itemListElement: [
					{
						'@type': 'ListItem',
						position: 1,
						name: 'TrueDraft CAD',
						item: 'https://www.truedraftcad.com/'
					},
					{
						'@type': 'ListItem',
						position: 2,
						name: 'Architectural Floor Plan Templates',
						item: 'https://www.truedraftcad.com/templates'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Editable Architectural Floor Plan Templates (Free 2D/3D CAD) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Customize 14 true-to-scale US architectural floor plan templates free in your browser: 2-story houses, ADUs, finished basements, detached garages, barndominiums, duplexes, and remodels. One-time export from $9."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/templates" />
	<meta
		property="og:title"
		content="Editable Architectural Floor Plan Templates | TrueDraft CAD"
	/>
		<meta
			property="og:description"
			content="14 editable US architectural floor plan templates ready to customize in 2D and 3D with zero signup. Export true-scale PDF, AutoCAD .DXF, and 3D .OBJ with one-time pricing."
		/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/templates" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader active="templates" />

<main class="page">
	<div class="td-container">
		<!-- HEADER -->
		<section class="catalog-hero">
			<div class="hero-row">
					<div class="hero-copy">
						<h1>Editable Architectural Floor Plan Templates</h1>
						<p class="lead">
							Open any US floor plan template free in 2D and 3D with no signup. Unlock clean
							true-to-scale vector PDF, AutoCAD <span class="mono">.DXF</span>, and 3D
							<span class="mono">.OBJ</span> exports with a one-time license from
							<span class="mono">$9</span>. AGPL-3.0 open source.
						</p>
					</div>
				<div class="hero-actions">
					<a href="/studio?template=blank" class="btn">Start Blank Grid</a>
					<a href="/studio" class="btn btn-primary">Launch Studio</a>
				</div>
			</div>
		</section>

		<!-- FILTER & SEARCH BAR -->
		<section class="controls-bar" aria-label="Filter templates">
			<div class="category-tabs" role="tablist" aria-label="Template categories">
				{#each availableCategories as category}
					<button
						type="button"
						role="tab"
						aria-selected={selectedCategory === category}
						class="cat-tab"
						class:active={selectedCategory === category}
						onclick={() => (selectedCategory = category)}
					>
						<span>{category}</span>
						<span class="mono cat-count">{categoryCounts[category] ?? 0}</span>
					</button>
				{/each}
			</div>

			<div class="search-wrap">
				<label class="sr-only" for="template-search">Search floor plan templates</label>
				<input
					id="template-search"
					type="search"
					class="search-input"
					placeholder="Search plans, rooms, ADU, garage, duplex..."
					bind:value={searchQuery}
				/>
				{#if searchQuery.trim()}
					<button
						type="button"
						class="search-clear"
						aria-label="Clear search"
						onclick={() => (searchQuery = '')}
					>
						Clear
					</button>
				{/if}
			</div>
		</section>

		<!-- RESULTS SUMMARY -->
		<div class="results-meta mono">
			<span>
				Showing {filteredEntries.length} of {catalogEntries.length} templates
				{#if selectedCategory !== 'All'}· {selectedCategory}{/if}
				{#if searchQuery.trim()}· "{searchQuery.trim()}"{/if}
			</span>
			{#if selectedCategory !== 'All' || searchQuery.trim()}
				<button type="button" class="reset-link" onclick={resetFilters}>Reset filters</button>
			{/if}
		</div>

		<!-- TEMPLATE GRID -->
		{#if filteredEntries.length === 0}
			<div class="empty-state">
				<h2>No matching templates</h2>
				<p>
					Try a broader search term or start from an empty drafting sheet dimensioned to your exact
					lot or room measurements.
				</p>
				<div class="empty-actions">
					<button type="button" class="btn" onclick={resetFilters}>Show All Templates</button>
					<a href="/studio?template=blank" class="btn btn-primary">Open Blank Grid</a>
				</div>
			</div>
		{:else}
			<section class="template-grid" aria-label="Architectural floor plan templates">
				{#each filteredEntries as entry (entry.id)}
					{@const activeLvlId = getSelectedLevelId(entry)}
					<article class="sheet-card">
						<div class="preview-stage">
							<TemplatePreviewSvg plan={entry.plan} levelId={activeLvlId} width={640} height={390} />

							{#if entry.levels.length > 1}
								<div class="level-switcher" role="group" aria-label="Floor level preview">
									{#each entry.levels as lvlEntry, idx (lvlEntry.level.id)}
										<button
											type="button"
											class="level-btn mono"
											class:active={activeLvlId === lvlEntry.level.id}
											onclick={() => selectLevel(entry.id, lvlEntry.level.id)}
										>
											{shortLevelLabel(lvlEntry.level.name, idx, lvlEntry.level.elevationM)}
										</button>
									{/each}
								</div>
							{:else if entry.isBasementOnly}
								<div class="level-badge mono">B1 · Basement</div>
							{/if}
						</div>

						<div class="card-body">
							<div class="card-head">
								<h2 class="card-title">{entry.name}</h2>
								<span class="cat-badge">{entry.category}</span>
							</div>
							<p class="card-desc">{entry.subtitle}</p>

							<dl class="spec-bar mono" aria-label="Plan specifications">
								<div class="spec-item">
									<dt>Footprint</dt>
									<dd>{entry.footprintLabel}</dd>
								</div>
								<div class="spec-item">
									<dt>Area</dt>
									<dd>{entry.areaLabel}</dd>
								</div>
								<div class="spec-item">
									<dt>Floors</dt>
									<dd>{entry.floorCount}</dd>
								</div>
								<div class="spec-item">
									<dt>Wall Run</dt>
									<dd>{entry.wallRunLf} LF</dd>
								</div>
								<div class="spec-item">
									<dt>Rooms</dt>
									<dd>{entry.roomCount}</dd>
								</div>
							</dl>

								<div class="card-actions">
									<a href="/studio?template={entry.id}" class="btn btn-primary btn-sm">
										Open in Studio
									</a>
									<a href="/studio?template={entry.id}&view=3d" class="btn btn-sm">
										Inspect 3D
									</a>
									{#if TEMPLATE_GUIDE_URLS[entry.id]}
										<a href={TEMPLATE_GUIDE_URLS[entry.id]} class="guide-link">
											Guide &amp; Calculator →
										</a>
									{/if}
								</div>
						</div>
					</article>
				{/each}
			</section>
		{/if}

		<!-- BOTTOM CONVERSION STRIP -->
		<section class="conversion-strip">
			<div class="conv-copy">
				<h2>Draft free. Export production blueprints with a one-time license.</h2>
					<p>
						Every template opens with full 2D drafting, 3D cutaway walkthrough, and live material
						takeoffs at zero cost. Unlock clean true-scale vector <span class="mono">.PDF</span>,
						layered AutoCAD <span class="mono">.DXF</span>, and 3D <span class="mono">.OBJ</span>
						exports for <span class="mono">$9</span> Single Project, <span class="mono">$29</span>
						Pro Lifetime, or <span class="mono">$79</span> Studio (5 seats), with zero subscriptions.
					</p>
			</div>
			<div class="conv-actions">
				<a href="/floor-plan-software-no-subscription" class="btn">Compare One-Time Pricing</a>
				<a href="/open-source" class="btn">AGPL-3.0 Open Source</a>
			</div>
		</section>
	</div>
</main>

<SiteFooter />

<style>
	.page {
		padding: 36px 0 64px;
	}

	.catalog-hero {
		padding-bottom: 24px;
		border-bottom: 1px solid var(--td-line);
	}

	.hero-row {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 24px;
		flex-wrap: wrap;
	}

	.hero-copy {
		max-width: 760px;
	}

	h1 {
		font-size: clamp(28px, 3.6vw, 38px);
		line-height: 1.12;
		margin-bottom: 10px;
	}

	.lead {
		margin: 0;
		font-size: 15.5px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.hero-actions {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-shrink: 0;
	}

	/* Filter & search bar */
	.controls-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 20px 0 14px;
		flex-wrap: wrap;
	}

	.category-tabs {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.cat-tab {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 11px;
		font-size: 13px;
		font-weight: 500;
		color: var(--td-ink-secondary);
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-md);
		cursor: pointer;
		transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
	}

	.cat-tab:hover {
		border-color: var(--td-ink);
		color: var(--td-ink);
	}

	.cat-tab.active {
		background: var(--td-ink);
		border-color: var(--td-ink);
		color: #ffffff;
	}

	.cat-count {
		font-size: 11.5px;
		opacity: 0.72;
	}

	.search-wrap {
		position: relative;
		display: flex;
		align-items: center;
		min-width: 260px;
		flex: 0 1 320px;
	}

	.search-input {
		width: 100%;
		height: 36px;
		padding: 0 12px;
		font-size: 13.5px;
		color: var(--td-ink);
		background: var(--td-surface);
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		outline: none;
	}

	.search-input:focus {
		border-color: var(--td-accent);
		box-shadow: 0 0 0 2px var(--td-accent-soft);
	}

	.search-clear {
		position: absolute;
		right: 8px;
		padding: 2px 7px;
		font-size: 12px;
		font-weight: 500;
		color: var(--td-ink-secondary);
		background: var(--td-surface-muted);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	.results-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 12px;
		color: var(--td-ink-muted);
		margin-bottom: 16px;
	}

	.reset-link {
		background: none;
		border: none;
		padding: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--td-accent);
		cursor: pointer;
		text-decoration: underline;
	}

	/* Template architectural sheet grid */
	.template-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 20px;
	}

	.sheet-card {
		display: flex;
		flex-direction: column;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-md);
		overflow: hidden;
		transition: border-color 140ms ease;
	}

	.sheet-card:hover {
		border-color: var(--td-line-strong);
	}

	.preview-stage {
		position: relative;
		background: #ffffff;
		border-bottom: 1px solid var(--td-line);
		padding: 8px;
	}

	.level-switcher {
		position: absolute;
		top: 16px;
		right: 16px;
		display: inline-flex;
		background: rgba(255, 255, 255, 0.96);
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}

	.level-btn {
		padding: 4px 10px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-ink-secondary);
		background: transparent;
		border: none;
		border-right: 1px solid var(--td-line);
		cursor: pointer;
	}

	.level-btn:last-child {
		border-right: none;
	}

	.level-btn.active {
		background: var(--td-accent);
		color: #ffffff;
	}

	.level-badge {
		position: absolute;
		top: 16px;
		right: 16px;
		padding: 3px 8px;
		font-size: 11px;
		font-weight: 600;
		color: var(--td-ink-secondary);
		background: rgba(255, 255, 255, 0.94);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
	}

	.card-body {
		display: flex;
		flex-direction: column;
		flex: 1;
		padding: 18px 20px 20px;
		gap: 12px;
	}

	.card-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.card-title {
		font-size: 18px;
		line-height: 1.25;
	}

	.cat-badge {
		flex-shrink: 0;
		padding: 3px 8px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-ink-secondary);
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		white-space: nowrap;
	}

	.card-desc {
		margin: 0;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		line-height: 1.5;
	}

	.spec-bar {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, auto));
		gap: 8px 12px;
		margin: auto 0 0;
		padding: 10px 12px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
	}

	.spec-item {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.spec-item dt {
		font-size: 10.5px;
		color: var(--td-ink-muted);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.spec-item dd {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink);
		white-space: nowrap;
	}

	.card-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
		padding-top: 2px;
	}

	.guide-link {
		margin-left: auto;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--td-accent);
		white-space: nowrap;
	}

	.guide-link:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	/* Empty state */
	.empty-state {
		padding: 48px 24px;
		text-align: center;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-md);
	}

	.empty-state h2 {
		font-size: 20px;
		margin-bottom: 8px;
	}

	.empty-state p {
		margin: 0 auto 20px;
		max-width: 460px;
		color: var(--td-ink-secondary);
		font-size: 14px;
	}

	.empty-actions {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	/* Bottom conversion strip */
	.conversion-strip {
		margin-top: 40px;
		padding: 24px 28px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-md);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
		flex-wrap: wrap;
	}

	.conv-copy {
		max-width: 720px;
	}

	.conv-copy h2 {
		font-size: 20px;
		margin-bottom: 6px;
	}

	.conv-copy p {
		margin: 0;
		font-size: 14px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.conv-actions {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	@media (max-width: 960px) {
		.template-grid {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 600px) {
		.page {
			padding: 24px 0 48px;
		}

		.search-wrap {
			flex: 1 1 100%;
		}

		.spec-bar {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.conversion-strip {
			padding: 20px;
		}
	}
</style>
