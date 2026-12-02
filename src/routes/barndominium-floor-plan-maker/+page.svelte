<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const barndoTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'barndominium-3br') ?? STARTER_TEMPLATES[0];
	const barndoPlan = barndoTemplate.build();

	let overallWidthFt = $state(60);
	let overallLengthFt = $state(40);
	let shopWidthFt = $state(24);
	let slabThicknessIn = $state<4 | 5 | 6>(6);
	let eaveHeightFt = $state<10 | 12 | 14 | 16>(12);

	const effectiveShopWidthFt = $derived(Math.min(shopWidthFt, Math.max(0, overallWidthFt - 16)));
	const livingWidthFt = $derived(Math.max(0, overallWidthFt - effectiveShopWidthFt));
	const totalFootprintSqFt = $derived(overallWidthFt * overallLengthFt);
	const shopSqFt = $derived(effectiveShopWidthFt * overallLengthFt);
	const livingSqFt = $derived(livingWidthFt * overallLengthFt);
	const shopPct = $derived(totalFootprintSqFt > 0 ? Math.round((shopSqFt / totalFootprintSqFt) * 100) : 0);
	const livingPct = $derived(100 - shopPct);
	const perimeterLf = $derived(2 * (overallWidthFt + overallLengthFt));
	const exteriorWallAreaSqFt = $derived(perimeterLf * eaveHeightFt);
	const slabNetCy = $derived((totalFootprintSqFt * (slabThicknessIn / 12)) / 27);
	const slabWithWasteCy = $derived(slabNetCy * 1.1);

	// Proportional 2D split diagram geometry (viewBox 560 x 300)
	const diagram = $derived.by(() => {
		const maxW = 410;
		const maxH = 195;
		const scale = Math.min(maxW / Math.max(1, overallWidthFt), maxH / Math.max(1, overallLengthFt));
		const drawW = overallWidthFt * scale;
		const drawH = overallLengthFt * scale;
		const x0 = 90 + (maxW - drawW) / 2;
		const y0 = 60 + (maxH - drawH) / 2;
		const livingW = livingWidthFt * scale;
		const shopW = effectiveShopWidthFt * scale;
		return { x0, y0, drawW, drawH, livingW, shopW };
	});

	const commonFootprints = [
		{
			size: "40' × 60'",
			total: '2,400 sq ft',
			split: "24' × 40' shop + 36' × 40' living",
			layout: '2 to 3 BR, 2 Bath, 2-bay shop',
			eave: "12' to 14'",
			slab4: '32.6 CY',
			slab6: '48.9 CY'
		},
		{
			size: "40' × 80'",
			total: '3,200 sq ft',
			split: "32' × 40' shop + 48' × 40' living",
			layout: '3 to 4 BR, 2.5 Bath, RV/equipment bay',
			eave: "14' to 16'",
			slab4: '43.5 CY',
			slab6: '65.2 CY'
		},
		{
			size: "50' × 60'",
			total: '3,000 sq ft',
			split: "24' × 50' shop + 36' × 50' living",
			layout: '3 BR + office, wide drive-through bay',
			eave: "12' to 16'",
			slab4: '40.7 CY',
			slab6: '61.1 CY'
		},
		{
			size: "60' × 40'",
			total: '2,400 sq ft',
			split: "24' × 40' shop + 36' × 40' living",
			layout: '3 BR, open great room, mudroom buffer',
			eave: "12' to 14'",
			slab4: '32.6 CY',
			slab6: '48.9 CY'
		}
	];

	const faqs = [
		{
			q: 'Can I customize the 60x40 barndominium floor plan with shop dimensions?',
			a: 'Yes. Open the 60x40 starter template directly in TrueDraft CAD Studio with zero signup. Drag any exterior shell wall or interior partition to match your post-frame column spacing (typically 8 ft, 10 ft, or 12 ft on center), resize roll-up shop doors, and add mudrooms, lofts, or porches.'
		},
		{
			q: 'What concrete slab thickness is typical for a barndominium with an attached shop?',
			a: 'Residential living quarters commonly use a 4-inch slab over vapor barrier and compacted base, while attached shop bays that carry tractors, two-post lifts, or heavy trucks typically step up to a 5-inch or 6-inch reinforced slab with thickened perimeter footings. Always confirm slab engineering with a local licensed structural engineer.'
		},
		{
			q: 'Can I export my barndominium plan to AutoCAD .DXF and scaled PDF for metal building quotes?',
			a: 'Yes. TrueDraft CAD exports layered AutoCAD .DXF R12 files (A-WALL, A-DOOR, A-GLAZ, A-DIM, A-FURN), true-to-scale 1/4" = 1\'-0" vector Blueprint PDFs with door/window schedules, 3D .OBJ geometry, and CSV material takeoffs.'
		},
		{
			q: 'Does TrueDraft CAD require a monthly subscription?',
			a: 'No. Drawing, editing templates, and inspecting 3D cutaways are free with no account required. Clean production exports unlock with a one-time license ($9 Single Project, $29 Pro Lifetime, or $79 Studio for 5 seats) backed by a 14-day refund guarantee and AGPL-3.0 open-source code.'
		}
	];

	const relatedLinks = [
		{ href: '/garage-floor-plan-maker', label: 'Detached Garage & Workshop Maker' },
		{ href: '/basement-floor-plan-maker', label: 'Finished Basement Plan Maker' },
		{ href: '/two-story-house-plan-maker', label: '2-Story House Plan Maker' },
		{ href: '/templates', label: 'All 14 Architectural Templates' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Barndominium Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/barndominium-floor-plan-maker',
				description:
					'Design 2D and 3D barndominium floor plans with attached high-bay shops, calculate shell concrete slab volume, and export scaled Blueprint PDF and AutoCAD .DXF files with one-time pricing.',
				license: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
				offers: {
					'@type': 'AggregateOffer',
					priceCurrency: 'USD',
					lowPrice: '9',
					highPrice: '79',
					offerCount: '3'
				}
			},
			{
				'@type': 'FAQPage',
				mainEntity: faqs.map((item) => ({
					'@type': 'Question',
					name: item.q,
					acceptedAnswer: {
						'@type': 'Answer',
						text: item.a
					}
				}))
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
						name: 'Barndominium Floor Plan Maker',
						item: 'https://www.truedraftcad.com/barndominium-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Barndominium Floor Plan Maker (60x40 + Shop &amp; Concrete Calculator) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser barndominium floor plan maker for post-frame and steel-building layouts with attached shop bays. Edit a 60x40 3BR barndominium in 2D/3D and calculate slab concrete CY."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/barndominium-floor-plan-maker" />
	<meta
		property="og:title"
		content="Barndominium Floor Plan Maker (60x40 + Shop Calculator) | TrueDraft CAD"
	/>
	<meta
		property="og:description"
		content="Lay out post-frame and steel barndominiums with attached shop bays in 2D and 3D. Includes a live shell split and concrete slab calculator plus scaled PDF and AutoCAD .DXF export."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/barndominium-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta
		name="twitter:title"
		content="Barndominium Floor Plan Maker (60x40 + Shop Calculator) | TrueDraft CAD"
	/>
	<meta
		name="twitter:description"
		content="Edit a 60x40 barndominium floor plan with high-bay shop free in 2D/3D and calculate concrete slab cubic yards, perimeter LF, and siding area."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Barndominium Floor Plan Maker</h1>
				<p class="lead">
					Draft steel-building and post-frame barndominium layouts with attached high-bay shops to
					the exact inch in your browser. Partition living quarters from equipment bays, inspect
					clearances in 3D cutaway, and export scaled <span class="mono">1/4" = 1'-0"</span>
					Blueprint PDFs and layered AutoCAD <span class="mono">.DXF</span> files for builders and
					lumberyards.
				</p>
				<div class="actions">
					<a href="/studio?template=barndominium-3br" class="btn btn-primary"
						>Edit 60x40 Barndominium Free</a
					>
					<a href="/studio?template=barndominium-3br&view=3d" class="btn">Inspect 3D Cutaway</a>
				</div>
				<p class="hero-note">
					Zero signup required to edit walls, shop doors, and fixtures in 2D and 3D. One-time export
					licenses start at <span class="mono">$9</span> with zero monthly subscription.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={barndoPlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>60'-0" × 40'-0"</span>
					<span>2,400 sq ft</span>
					<span>24' × 40' High-Bay Shop + 3BR Living Wing</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: BARNDOMINIUM SHELL, SHOP-VS-LIVING SPLIT & SLAB CALCULATOR -->
		<section class="section">
			<h2>Barndominium Shell, Shop-vs-Living Split &amp; Slab Concrete Calculator</h2>
			<p class="section-sub">
				Adjust your overall steel or post-frame footprint, attached shop bay width, slab thickness,
				and eave height to estimate living-to-shop square footage, concrete cubic yards (with 10%
				waste), exterior perimeter, and gross wall siding area.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="barndo-width">Overall Width</label>
							<span class="mono ctrl-val">{overallWidthFt}'-0"</span>
						</div>
						<input
							id="barndo-width"
							type="range"
							min="30"
							max="80"
							step="2"
							bind:value={overallWidthFt}
						/>
						<div class="mono range-ticks"><span>30'</span><span>60'</span><span>80'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="barndo-length">Overall Length</label>
							<span class="mono ctrl-val">{overallLengthFt}'-0"</span>
						</div>
						<input
							id="barndo-length"
							type="range"
							min="30"
							max="100"
							step="2"
							bind:value={overallLengthFt}
						/>
						<div class="mono range-ticks"><span>30'</span><span>60'</span><span>100'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="barndo-shop">Attached Shop Bay Width</label>
							<span class="mono ctrl-val">{effectiveShopWidthFt}'-0"</span>
						</div>
						<input
							id="barndo-shop"
							type="range"
							min="0"
							max={Math.min(40, Math.max(0, overallWidthFt - 16))}
							step="2"
							bind:value={shopWidthFt}
						/>
						<div class="mono range-ticks">
							<span>0' (All Living)</span>
							<span>{Math.min(40, Math.max(0, overallWidthFt - 16))}' max</span>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Slab Thickness</span>
						<div class="seg-row" role="group" aria-label="Concrete slab thickness">
							{#each [
								{ val: 4, label: '4" Std' },
								{ val: 5, label: '5" Heavy' },
								{ val: 6, label: '6" Shop' }
							] as opt}
								<button
									type="button"
									class="seg-btn mono"
									class:active={slabThicknessIn === opt.val}
									onclick={() => (slabThicknessIn = opt.val as 4 | 5 | 6)}
								>
									{opt.label}
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Ceiling / Eave Height</span>
						<div class="seg-row" role="group" aria-label="Ceiling or eave height">
							{#each [10, 12, 14, 16] as h}
								<button
									type="button"
									class="seg-btn mono"
									class:active={eaveHeightFt === h}
									onclick={() => (eaveHeightFt = h as 10 | 12 | 14 | 16)}
								>
									{h}'
								</button>
							{/each}
						</div>
					</div>
				</div>

				<!-- LIVE KPI READOUTS -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Total Footprint</div>
						<div class="mono kpi-val">{totalFootprintSqFt.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono">{overallWidthFt}' × {overallLengthFt}' shell</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Living Area</div>
						<div class="mono kpi-val">{livingSqFt.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono">{livingPct}% · {livingWidthFt}' × {overallLengthFt}'</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Shop Bay Area</div>
						<div class="mono kpi-val">{shopSqFt.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono">{shopPct}% · {effectiveShopWidthFt}' × {overallLengthFt}'</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Est. Concrete Slab ({slabThicknessIn}")</div>
						<div class="mono kpi-val">{slabWithWasteCy.toFixed(1)} CY</div>
						<div class="kpi-sub mono">{slabNetCy.toFixed(1)} CY net + 10% waste</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Exterior Perimeter</div>
						<div class="mono kpi-val">{perimeterLf.toLocaleString()} LF</div>
						<div class="kpi-sub mono">Thickened edge / stem wall run</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Est. Wall Framing / Siding</div>
						<div class="mono kpi-val">{exteriorWallAreaSqFt.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono">Gross perimeter @ {eaveHeightFt}' eave</div>
					</div>
				</div>

				<!-- PROPORTIONAL 2D SPLIT DIAGRAM -->
				<div class="diagram-panel">
					<div class="diagram-head">
						<h3>Proportional 2D Shell Split Diagram</h3>
						<span class="mono diagram-tag"
							>{overallWidthFt}'-0" × {overallLengthFt}'-0" · {eaveHeightFt}' Eave · {slabThicknessIn}" Slab</span
						>
					</div>

					<svg
						viewBox="0 0 560 300"
						class="split-svg"
						role="img"
						aria-label="Proportional 2D barndominium shell diagram showing living wing and attached shop bay"
					>
						<rect x="0" y="0" width="560" height="300" fill="#F7F7F5" />
						<defs>
							<pattern
								id="shop-hatch"
								width="10"
								height="10"
								patternUnits="userSpaceOnUse"
								patternTransform="rotate(45)"
							>
								<line x1="0" y1="0" x2="0" y2="10" stroke="#BFDBFE" stroke-width="1" />
							</pattern>
						</defs>

						<!-- Overall top dimension chain -->
						<line
							x1={diagram.x0}
							y1={diagram.y0 - 22}
							x2={diagram.x0 + diagram.drawW}
							y2={diagram.y0 - 22}
							stroke="#111418"
							stroke-width="1"
						/>
						<line
							x1={diagram.x0}
							y1={diagram.y0 - 28}
							x2={diagram.x0}
							y2={diagram.y0 - 16}
							stroke="#111418"
							stroke-width="1"
						/>
						<line
							x1={diagram.x0 + diagram.drawW}
							y1={diagram.y0 - 28}
							x2={diagram.x0 + diagram.drawW}
							y2={diagram.y0 - 16}
							stroke="#111418"
							stroke-width="1"
						/>
						<text
							x={diagram.x0 + diagram.drawW / 2}
							y={diagram.y0 - 28}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="11"
							font-weight="600"
							fill="#111418"
						>
							{overallWidthFt}'-0" OVERALL
						</text>

						<!-- Left overall length dimension chain -->
						<line
							x1={diagram.x0 - 22}
							y1={diagram.y0}
							x2={diagram.x0 - 22}
							y2={diagram.y0 + diagram.drawH}
							stroke="#111418"
							stroke-width="1"
						/>
						<line
							x1={diagram.x0 - 28}
							y1={diagram.y0}
							x2={diagram.x0 - 16}
							y2={diagram.y0}
							stroke="#111418"
							stroke-width="1"
						/>
						<line
							x1={diagram.x0 - 28}
							y1={diagram.y0 + diagram.drawH}
							x2={diagram.x0 - 16}
							y2={diagram.y0 + diagram.drawH}
							stroke="#111418"
							stroke-width="1"
						/>
						<text
							x={diagram.x0 - 30}
							y={diagram.y0 + diagram.drawH / 2}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="11"
							font-weight="600"
							fill="#111418"
							transform={`rotate(-90 ${diagram.x0 - 30} ${diagram.y0 + diagram.drawH / 2})`}
						>
							{overallLengthFt}'-0"
						</text>

						<!-- Living Wing -->
						<rect
							x={diagram.x0}
							y={diagram.y0}
							width={diagram.livingW}
							height={diagram.drawH}
							fill="#FFFFFF"
							stroke="#111418"
							stroke-width="2"
						/>
						<text
							x={diagram.x0 + diagram.livingW / 2}
							y={diagram.y0 + diagram.drawH / 2 - 14}
							text-anchor="middle"
							font-family="Space Grotesk, sans-serif"
							font-size="12"
							font-weight="700"
							fill="#111418"
						>
							LIVING WING
						</text>
						<text
							x={diagram.x0 + diagram.livingW / 2}
							y={diagram.y0 + diagram.drawH / 2 + 4}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="10"
							fill="#4C5561"
						>
							{livingWidthFt}' × {overallLengthFt}'
						</text>
						<text
							x={diagram.x0 + diagram.livingW / 2}
							y={diagram.y0 + diagram.drawH / 2 + 19}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="10"
							fill="#4C5561"
						>
							{livingSqFt.toLocaleString()} sq ft ({livingPct}%)
						</text>

						<!-- Shop Bay -->
						{#if diagram.shopW > 0}
							<rect
								x={diagram.x0 + diagram.livingW}
								y={diagram.y0}
								width={diagram.shopW}
								height={diagram.drawH}
								fill="#EFF4FF"
								stroke="#111418"
								stroke-width="2"
							/>
							<rect
								x={diagram.x0 + diagram.livingW}
								y={diagram.y0}
								width={diagram.shopW}
								height={diagram.drawH}
								fill="url(#shop-hatch)"
							/>
							<!-- Partition fire-separation wall highlight -->
							<line
								x1={diagram.x0 + diagram.livingW}
								y1={diagram.y0}
								x2={diagram.x0 + diagram.livingW}
								y2={diagram.y0 + diagram.drawH}
								stroke="#1D4ED8"
								stroke-width="2.5"
							/>
							<!-- Roll-up overhead door indicator on bottom wall -->
							<line
								x1={diagram.x0 + diagram.livingW + diagram.shopW * 0.2}
								y1={diagram.y0 + diagram.drawH}
								x2={diagram.x0 + diagram.livingW + diagram.shopW * 0.8}
								y2={diagram.y0 + diagram.drawH}
								stroke="#1D4ED8"
								stroke-width="4"
								stroke-dasharray="6 3"
							/>
							{#if diagram.shopW >= 82}
								<text
									x={diagram.x0 + diagram.livingW + diagram.shopW / 2}
									y={diagram.y0 + diagram.drawH / 2 - 8}
									text-anchor="middle"
									font-family="Space Grotesk, sans-serif"
									font-size="13"
									font-weight="700"
									fill="#1D4ED8"
								>
									SHOP BAY
								</text>
								<text
									x={diagram.x0 + diagram.livingW + diagram.shopW / 2}
									y={diagram.y0 + diagram.drawH / 2 + 10}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="10.5"
									fill="#1E40AF"
								>
									{effectiveShopWidthFt}' × {overallLengthFt}' ({shopPct}%)
								</text>
							{/if}
						{/if}

						<!-- Bottom sub-dimension callouts -->
						<text
							x={diagram.x0 + diagram.livingW / 2}
							y={diagram.y0 + diagram.drawH + 22}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="10.5"
							fill="#4C5561"
						>
							Living: {livingWidthFt}'-0"
						</text>
						{#if diagram.shopW > 0}
							<text
								x={diagram.x0 + diagram.livingW + diagram.shopW / 2}
								y={diagram.y0 + diagram.drawH + 22}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="10.5"
								fill="#1D4ED8"
							>
								Shop: {effectiveShopWidthFt}'-0"
							</text>
						{/if}
					</svg>

					<div class="calc-cta-row">
						<a href="/studio?template=barndominium-3br" class="btn btn-primary btn-sm"
							>Customize 60x40 Barndominium in Studio</a
						>
						<a href="/studio?template=blank" class="btn btn-sm">Start Custom Shell Footprint</a>
					</div>
				</div>
			</div>

			<div class="code-notice">
				<strong>Conceptual Drafting &amp; Estimating Notice:</strong> Slab concrete volumes and wall
				siding areas are conceptual planning estimates based on a flat monolithic slab (excluding
				thickened-edge footings, piers, and gable triangles). Always verify soil bearing, wind/snow
				loads, fire-separation walls between shop and living space, and permit drawings with your
				local building department and a licensed structural engineer (PE) or architect.
			</div>
		</section>

		<!-- COMMON US BARNDOMINIUM FOOTPRINTS TABLE -->
		<section class="section">
			<h2>Common US Barndominium Footprints &amp; Slab Reference</h2>
			<p class="section-sub">
				Standard post-frame and rigid-frame steel building sizes compared by living-to-shop split,
				recommended eave height, and estimated concrete volume (including 10% waste).
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Footprint</th>
							<th>Total Area</th>
							<th>Typical Shop / Living Split</th>
							<th>Common Layout</th>
							<th>Eave Height</th>
							<th>Est. 4" Slab</th>
							<th>Est. 6" Slab</th>
						</tr>
					</thead>
					<tbody>
						{#each commonFootprints as row}
							<tr>
								<td class="mono cell-accent">{row.size}</td>
								<td class="mono cell-strong">{row.total}</td>
								<td class="mono">{row.split}</td>
								<td>{row.layout}</td>
								<td class="mono">{row.eave}</td>
								<td class="mono">{row.slab4}</td>
								<td class="mono">{row.slab6}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- HONEST ONE-TIME PRICING STRIP -->
		<section class="pricing-strip">
			<div class="pricing-copy">
				<h2>Draft free. Export production blueprints once.</h2>
				<p>
					No recurring CAD subscription. Unlock clean scaled <span class="mono">.PDF</span>
					blueprints, layered AutoCAD <span class="mono">.DXF</span>, 3D
					<span class="mono">.OBJ</span>, and <span class="mono">.CSV</span> material takeoffs with a
					one-time license: <span class="mono">$9</span> Single Project,
					<span class="mono">$29</span> Pro Lifetime, or <span class="mono">$79</span> Studio (5
					seats). Backed by our <a href="/refunds" class="inline-link">14-day refund guarantee</a> and
					<a href="/open-source" class="inline-link">AGPL-3.0 open-source</a> code.
				</p>
			</div>
			<div class="pricing-actions">
				<a href="/studio?template=barndominium-3br" class="btn btn-primary"
					>Edit 60x40 Barndominium Free</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Barndominium Drafting FAQ</h2>
			<div class="faq-list">
				{#each faqs as item}
					<div class="faq-item">
						<h3>{item.q}</h3>
						<p>{item.a}</p>
					</div>
				{/each}
			</div>
		</section>

		<!-- RELATED WORKFLOWS -->
		<section class="section">
			<h2>Related Architectural Floor Plan Tools</h2>
			<div class="cross-links">
				{#each relatedLinks as item}
					<a href={item.href} class="cross-link">{item.label} →</a>
				{/each}
			</div>
		</section>
	</div>
</main>

<SiteFooter />

<style>
	.page {
		padding: 48px 0 80px;
	}

	.hero-grid {
		display: grid;
		grid-template-columns: 1.05fr 1fr;
		gap: 32px;
		align-items: center;
		padding-bottom: 40px;
		border-bottom: 1px solid var(--td-line);
	}

	.hero-copy {
		min-width: 0;
	}

	h1 {
		font-size: clamp(28px, 3.8vw, 42px);
		line-height: 1.12;
		margin-bottom: 14px;
	}

	h2 {
		font-size: clamp(20px, 2.5vw, 26px);
		margin-bottom: 10px;
	}

	h3 {
		font-size: 16px;
		margin-bottom: 8px;
	}

	.lead {
		margin: 0 0 22px;
		font-size: 15.5px;
		line-height: 1.6;
		color: var(--td-ink-secondary);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 14px;
	}

	.hero-note {
		margin: 0;
		font-size: 13px;
		color: var(--td-ink-muted);
	}

	.preview-card {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-md);
		overflow: hidden;
		min-width: 0;
	}

	.preview-frame {
		background: var(--td-surface);
		padding: 8px;
		border-bottom: 1px solid var(--td-line);
	}

	.preview-frame :global(svg) {
		display: block;
		width: 100%;
		height: auto;
	}

	.preview-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 10px 14px;
		font-size: 12px;
		color: var(--td-ink-secondary);
		background: var(--td-bg);
	}

	.section {
		padding-top: 44px;
	}

	.section-sub {
		margin: 0 0 20px;
		max-width: 780px;
		font-size: 14.5px;
		color: var(--td-ink-secondary);
		line-height: 1.6;
	}

	.calc-shell {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 24px;
	}

	.calc-controls {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 20px 24px;
		padding-bottom: 22px;
		border-bottom: 1px solid var(--td-line);
		align-items: end;
	}

	.ctrl-group {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
	}

	.ctrl-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
	}

	.ctrl-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.ctrl-val {
		font-size: 13px;
		font-weight: 700;
		color: var(--td-accent);
	}

	.slider-group input[type='range'] {
		width: 100%;
		accent-color: var(--td-accent);
		cursor: pointer;
	}

	.range-ticks {
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		color: var(--td-ink-muted);
	}

	.seg-row {
		display: inline-flex;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		overflow: hidden;
		background: var(--td-bg);
		width: fit-content;
		max-width: 100%;
	}

	.seg-btn {
		appearance: none;
		border: none;
		border-right: 1px solid var(--td-line);
		background: transparent;
		color: var(--td-ink-secondary);
		padding: 8px 12px;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
		transition: background 120ms ease, color 120ms ease;
	}

	.seg-btn:last-child {
		border-right: none;
	}

	.seg-btn:hover {
		background: var(--td-surface);
		color: var(--td-ink);
	}

	.seg-btn.active {
		background: var(--td-accent);
		color: #ffffff;
		font-weight: 600;
	}

	.kpi-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
		padding: 20px 0;
		border-bottom: 1px solid var(--td-line);
	}

	.kpi-box {
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		padding: 14px 16px;
		min-width: 0;
	}

	.kpi-label {
		font-size: 12px;
		color: var(--td-ink-secondary);
		margin-bottom: 6px;
		font-weight: 500;
	}

	.kpi-val {
		font-size: 20px;
		font-weight: 700;
		color: var(--td-ink);
		line-height: 1.2;
		margin-bottom: 4px;
	}

	.kpi-sub {
		font-size: 11.5px;
		color: var(--td-accent);
	}

	.diagram-panel {
		padding-top: 20px;
	}

	.diagram-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 12px;
	}

	.diagram-head h3 {
		margin: 0;
	}

	.diagram-tag {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	.split-svg {
		display: block;
		width: 100%;
		height: auto;
		max-height: 320px;
		border: 1px solid var(--td-line);
		background: var(--td-bg);
		margin-bottom: 16px;
	}

	.calc-cta-row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}

	.code-notice {
		margin-top: 14px;
		padding: 14px 16px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-left: 3px solid var(--td-warn);
		font-size: 13px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.table-scroll {
		overflow-x: auto;
		-webkit-overflow-scrolling: touch;
	}

	.spec-table {
		width: 100%;
		border-collapse: collapse;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		font-size: 13.5px;
	}

	.spec-table th,
	.spec-table td {
		text-align: left;
		padding: 11px 14px;
		border-bottom: 1px solid var(--td-line);
		border-right: 1px solid var(--td-line);
		vertical-align: top;
	}

	.spec-table th {
		background: var(--td-bg);
		font-family: var(--font-display);
		font-size: 13px;
		font-weight: 600;
		color: var(--td-ink);
		white-space: nowrap;
	}

	.spec-table td {
		color: var(--td-ink-secondary);
	}

	.cell-strong {
		font-weight: 600;
		color: var(--td-ink);
	}

	.cell-accent {
		font-weight: 600;
		color: var(--td-accent);
		white-space: nowrap;
	}

	.pricing-strip {
		margin-top: 44px;
		padding: 24px 28px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
		flex-wrap: wrap;
	}

	.pricing-copy {
		max-width: 720px;
	}

	.pricing-copy p {
		margin: 0;
		font-size: 14px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.pricing-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}

	.inline-link {
		color: var(--td-accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.faq-list {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
	}

	.faq-item {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 20px;
	}

	.faq-item p {
		margin: 0;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		line-height: 1.58;
	}

	.cross-links {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 12px;
	}

	.cross-link {
		display: block;
		padding: 14px 16px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		font-size: 13.5px;
		font-weight: 600;
		color: var(--td-ink);
		transition: border-color 120ms ease, color 120ms ease;
	}

	.cross-link:hover {
		border-color: var(--td-accent);
		color: var(--td-accent);
	}

	@media (max-width: 960px) {
		.hero-grid {
			grid-template-columns: 1fr;
		}
		.calc-controls {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.kpi-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.faq-list {
			grid-template-columns: 1fr;
		}
		.cross-links {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	@media (max-width: 560px) {
		.page {
			padding: 32px 0 60px;
		}
		.calc-shell {
			padding: 16px;
		}
		.calc-controls,
		.kpi-grid,
		.cross-links {
			grid-template-columns: 1fr;
		}
		.pricing-strip {
			padding: 20px;
		}
	}
</style>
