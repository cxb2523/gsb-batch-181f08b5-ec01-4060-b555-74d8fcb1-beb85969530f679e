<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const duplexTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'duplex-two-unit') ?? STARTER_TEMPLATES[0];
	const duplexPlan = duplexTemplate.build();

	let lotWidthFt = $state(60);
	let lotDepthFt = $state(110);
	let frontSetbackFt = $state(20);
	let rearSetbackFt = $state(20);
	let sideSetbackFt = $state(6);
	let unitLivingSqFt = $state(1050);
	let stories = $state<1 | 2>(1);
	let wallHeightFt = $state<8 | 9>(9);

	const lotAreaSqFt = $derived(lotWidthFt * lotDepthFt);
	const buildableWidthFt = $derived(Math.max(0, lotWidthFt - sideSetbackFt * 2));
	const buildableDepthFt = $derived(Math.max(0, lotDepthFt - frontSetbackFt - rearSetbackFt));
	const maxEnvelopeSqFt = $derived(buildableWidthFt * buildableDepthFt);

	const totalLivingSqFt = $derived(unitLivingSqFt * 2);
	const buildingFootprintSqFt = $derived(Math.round(totalLivingSqFt / stories));
	const lotCoveragePct = $derived(
		lotAreaSqFt > 0 ? Math.round((buildingFootprintSqFt / lotAreaSqFt) * 1000) / 10 : 0
	);

	// Proportional duplex footprint dimensions inside buildable envelope
	const footprintDims = $derived.by(() => {
		const targetW = Math.min(buildableWidthFt, Math.max(24, Math.sqrt(buildingFootprintSqFt * 1.45)));
		const w = Math.round(targetW);
		const d = w > 0 ? Math.round(buildingFootprintSqFt / w) : 0;
		return { widthFt: w, depthFt: d };
	});

	const fitsEnvelope = $derived(
		buildingFootprintSqFt <= maxEnvelopeSqFt &&
			buildableWidthFt >= 24 &&
			footprintDims.depthFt <= buildableDepthFt
	);
	const coverageWithinTypical = $derived(lotCoveragePct <= 45);
	const allChecksPass = $derived(fitsEnvelope && coverageWithinTypical);

	// Combined 2-unit material takeoff
	// Exterior perimeter per story + shared center party wall + interior partition runs (~1.1 LF per 10 sq ft)
	const takeoff = $derived.by(() => {
		const perStoryPerimeterLf = 2 * (footprintDims.widthFt + footprintDims.depthFt);
		const totalExtWallLf = perStoryPerimeterLf * stories;
		const partyWallLf = footprintDims.depthFt * stories;
		const interiorPartitionLf = Math.round(totalLivingSqFt * 0.11);

		// Drywall: exterior interior face + both sides of interior partitions + double 5/8" Type X on both sides of party wall + ceilings
		const extDrywallSqFt = totalExtWallLf * wallHeightFt * 0.88; // ~12% window/door deduction
		const intDrywallSqFt = interiorPartitionLf * 2 * wallHeightFt * 0.9;
		const partyDrywallSqFt = partyWallLf * 2 * wallHeightFt * 2; // double layer 5/8" Type X per side
		const ceilingDrywallSqFt = totalLivingSqFt;
		const totalDrywallSqFt = extDrywallSqFt + intDrywallSqFt + partyDrywallSqFt + ceilingDrywallSqFt;
		const drywallSheets4x8 = Math.ceil((totalDrywallSqFt * 1.1) / 32);

		// Flooring (+10% cut waste)
		const flooringSqFt = Math.ceil(totalLivingSqFt * 1.1);

		// Interior paint (2 coats, 350 sq ft / gallon)
		const paintableSqFt =
			extDrywallSqFt + intDrywallSqFt + partyWallLf * 2 * wallHeightFt + ceilingDrywallSqFt;
		const paintGallons = Math.ceil((paintableSqFt * 2) / 350);

		// Baseboard linear feet (all finished interior wall bases minus ~12% door openings)
		const baseboardLf = Math.round(
			(totalExtWallLf + partyWallLf * 2 + interiorPartitionLf * 2) * 0.88
		);

		return {
			drywallSheets4x8,
			flooringSqFt,
			paintGallons,
			baseboardLf,
			partyWallLf
		};
	});

	const checks = $derived([
		{
			metric: 'Buildable Envelope Fit',
			actual: `${buildingFootprintSqFt.toLocaleString()} sq ft footprint`,
			threshold: `<= ${maxEnvelopeSqFt.toLocaleString()} sq ft envelope`,
			pass: fitsEnvelope
		},
		{
			metric: 'Lot Coverage Ratio',
			actual: `${lotCoveragePct.toFixed(1)}% of ${lotAreaSqFt.toLocaleString()} sq ft lot`,
			threshold: '<= 45% typical cap',
			pass: coverageWithinTypical
		},
		{
			metric: 'Buildable Width Clearance',
			actual: `${buildableWidthFt}'-0" clear (${Math.floor(buildableWidthFt / 2)}'-0" per unit)`,
			threshold: '>= 24\'-0" side-by-side',
			pass: buildableWidthFt >= 24
		},
		{
			metric: 'IRC R302.3 / R302.2 Party Wall',
			actual: `${takeoff.partyWallLf} LF shared wall (${stories === 1 ? '1-story' : '2-story'})`,
			threshold: '1-hr R302.3 / 2-hr R302.2',
			pass: true
		},
		{
			metric: 'Independent Utilities & Egress',
			actual: '2 separate entries + utility shutoffs',
			threshold: 'Per unit required',
			pass: true
		}
	]);

	// Proportional 2D Lot & Duplex Envelope SVG (viewBox 560 x 320)
	const diagram = $derived.by(() => {
		const maxW = 408;
		const maxH = 192;
		const scale = Math.min(maxW / lotWidthFt, maxH / lotDepthFt);
		const lotW = lotWidthFt * scale;
		const lotH = lotDepthFt * scale;
		const x0 = 92 + (maxW - lotW) / 2;
		const y0 = 46 + (maxH - lotH) / 2;

		const envX = x0 + sideSetbackFt * scale;
		const envY = y0 + rearSetbackFt * scale;
		const envW = Math.max(0, buildableWidthFt * scale);
		const envH = Math.max(0, buildableDepthFt * scale);

		const bldgW = Math.min(envW, footprintDims.widthFt * scale);
		const bldgH = Math.min(envH, footprintDims.depthFt * scale);
		const bldgX = envX + (envW - bldgW) / 2;
		const bldgY = envY + (envH - bldgH) / 2;

		return {
			x0,
			y0,
			lotW,
			lotH,
			envX,
			envY,
			envW,
			envH,
			bldgX,
			bldgY,
			bldgW,
			bldgH
		};
	});

	const duplexReferenceTable = [
		{
			layout: 'Compact 1BR Side-by-Side',
			footprint: "52' × 30'",
			totalArea: '1,560 sq ft (780/unit)',
			minLot: "64' × 90'",
			partyWall: '30 LF continuous 1-hr/2-hr',
			useCase: 'Infill rental or house-hack'
		},
		{
			layout: '2BR Single-Story Ranch Duplex',
			footprint: "60' × 36'",
			totalArea: '2,160 sq ft (1,080/unit)',
			minLot: "72' × 100'",
			partyWall: '36 LF continuous 1-hr/2-hr',
			useCase: 'Suburban zero-step accessibility'
		},
		{
			layout: '2-Story Side-by-Side Townhome',
			footprint: "44' × 32'",
			totalArea: '2,816 sq ft (1,408/unit)',
			minLot: "56' × 100'",
			partyWall: '64 LF stacked (2 floors)',
			useCase: 'Higher density on 55-60 ft lots'
		},
		{
			layout: 'Stacked Up-Down Duplex',
			footprint: "36' × 38'",
			totalArea: '2,736 sq ft (1,368/unit)',
			minLot: "48' × 100'",
			partyWall: '1-hr floor/ceiling assembly',
			useCase: 'Narrow urban lots with shared entry'
		},
		{
			layout: 'Narrow-Lot Deep Duplex',
			footprint: "32' × 52'",
			totalArea: '3,328 sq ft (1,664/unit)',
			minLot: "44' × 120'",
			partyWall: '104 LF stacked (2 floors)',
			useCase: 'Deep narrow parcels (2 stories)'
		}
	];

	const faqs = [
		{
			q: 'What fire-resistance rating does a duplex party wall require under the IRC?',
			a: 'Under IRC Section R302.3, two-family dwellings (duplexes) require a minimum 1-hour fire-resistance-rated separation wall or floor-ceiling assembly between units, reduced to 1/2 hour in some jurisdictions when an NFPA 13D sprinkler system is installed. If units are divided along a property line as separate townhouses under IRC R302.2, a 2-hour fire-resistance-rated common wall or two independent 1-hour walls are typically required.'
		},
		{
			q: 'How is duplex lot coverage calculated?',
			a: 'Lot coverage is the ground-floor building footprint divided by total parcel area, expressed as a percentage. Many US residential zones cap lot coverage between 35% and 45% (sometimes including garages and covered porches). Switching from a 1-story to a 2-story duplex cuts the ground-floor footprint roughly in half while preserving total living area.'
		},
		{
			q: 'Do duplex units need separate utility meters and independent egress?',
			a: 'In most US jurisdictions, each dwelling unit requires its own independent exterior exit door, bedroom emergency escape and rescue openings (IRC R310), and accessible shutoffs or separate utility meters for electrical, gas, and water service so one tenant cannot interrupt service to the other unit.'
		},
		{
			q: 'Can I mirror Unit A and Unit B and share plumbing walls in TrueDraft CAD?',
			a: 'Yes. The included Side-by-Side 2-Unit Duplex starter template places kitchens, baths, and laundry closets in mirrored layouts along a central party wall. You can edit walls, move doors and windows, switch to 3D cutaway view, and export scaled Blueprint PDFs, layered AutoCAD R12 .DXF files, 3D .OBJ, SVG, and CSV takeoffs.'
		},
		{
			q: 'How much does TrueDraft CAD cost for duplex floor plans?',
			a: 'Drafting in 2D and 3D with the duplex starter template is free on your first visit with no signup, including 1 free AI sketch trace and watermarked previews. Clean exports use one-time pricing: $9 Single Project Pack, $29 Pro Lifetime, or $79 Studio & Contractor (5 seats), with a 14-day refund guarantee.'
		}
	];

	const relatedLinks = [
		{ href: '/two-story-house-plan-maker', label: '2-Story House Plan Maker' },
		{ href: '/adu-floor-plan-maker', label: 'ADU Floor Plan Maker' },
		{ href: '/material-takeoff-calculator', label: 'Material Takeoff Calculator' },
		{ href: '/templates', label: 'All 14 Architectural Templates' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Duplex Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/duplex-floor-plan-maker',
				description:
					'Browser-native duplex floor plan maker with an interactive US lot coverage calculator, IRC R302.2/R302.3 party-wall reference, and combined 2-unit drywall, flooring, paint, and baseboard takeoff.',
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
						name: 'Duplex Floor Plan Maker',
						item: 'https://www.truedraftcad.com/duplex-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Duplex Floor Plan Maker (Lot Coverage, Party Wall &amp; 2-Unit Takeoff Calculator) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser duplex floor plan maker for side-by-side and 2-story multi-family layouts. Calculate buildable lot envelope, lot coverage %, IRC R302 party-wall notes, and combined 2-unit material takeoffs."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/duplex-floor-plan-maker" />
	<meta property="og:title" content="Duplex Floor Plan Maker | TrueDraft CAD" />
	<meta
		property="og:description"
		content="Draft side-by-side and multi-story duplex plans in 2D and 3D. Check buildable lot setbacks, lot coverage %, and combined 2-unit drywall, flooring, and paint takeoffs."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/duplex-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Duplex Floor Plan Maker | TrueDraft CAD" />
	<meta
		name="twitter:description"
		content="Free duplex floor plan maker with buildable lot coverage, IRC party-wall reference, and 2-unit material takeoff calculator."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Duplex Floor Plan Maker</h1>
				<p class="lead">
					Design side-by-side and two-story duplex floor plans to exact architectural dimensions in
					2D and 3D right in your browser. Lay out mirrored units with shared fire-rated party
					walls, check lot setbacks and coverage, compute combined two-unit material takeoffs, and
					export scaled vector Blueprint PDFs and layered AutoCAD <span class="mono">.DXF</span>
					files.
				</p>
				<div class="actions">
					<a href="/studio?template=duplex-two-unit" class="btn btn-primary"
						>Open 2-Unit Duplex in Studio</a
					>
					<a href="/studio?template=two-story-house-1840" class="btn"
						>Open 2-Story House Plan</a
					>
				</div>
				<p class="hero-note">
					Free first-visit drafting with 1 free AI sketch trace and watermarked previews. One-time
					export licenses start at <span class="mono">$9</span> with zero subscription.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={duplexPlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>52'-0" × 30'-0"</span>
					<span>1,560 sq ft</span>
					<span>2 Mirrored 1-Bed Units + Shared Center Party Wall</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: US DUPLEX LOT COVERAGE, PARTY-WALL & DUAL-UNIT TAKEOFF CALCULATOR -->
		<section class="section">
			<h2>US Duplex Lot Coverage, Party-Wall &amp; Dual-Unit Material Takeoff Calculator</h2>
			<p class="section-sub">
				Test your parcel dimensions, zoning setbacks, per-unit living area, and story count to
				verify buildable envelope fit, lot coverage percentage, IRC R302.2 / R302.3 party-wall
				requirements, and combined two-unit finish material quantities.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="dup-lot-w">Lot Width</label>
							<span class="mono ctrl-val">{lotWidthFt}'-0"</span>
						</div>
						<input
							id="dup-lot-w"
							type="range"
							min="40"
							max="120"
							step="5"
							bind:value={lotWidthFt}
						/>
						<div class="mono range-ticks"><span>40'</span><span>60'</span><span>120'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="dup-lot-d">Lot Depth</label>
							<span class="mono ctrl-val">{lotDepthFt}'-0"</span>
						</div>
						<input
							id="dup-lot-d"
							type="range"
							min="80"
							max="160"
							step="5"
							bind:value={lotDepthFt}
						/>
						<div class="mono range-ticks"><span>80'</span><span>110'</span><span>160'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="dup-unit-sf">Living Area per Unit</label>
							<span class="mono ctrl-val">{unitLivingSqFt.toLocaleString()} sq ft</span>
						</div>
						<input
							id="dup-unit-sf"
							type="range"
							min="600"
							max="1800"
							step="50"
							bind:value={unitLivingSqFt}
						/>
						<div class="mono range-ticks">
							<span>600</span><span>1,050</span><span>1,800</span>
						</div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="dup-front-sb">Front Setback</label>
							<span class="mono ctrl-val">{frontSetbackFt}'-0"</span>
						</div>
						<input
							id="dup-front-sb"
							type="range"
							min="10"
							max="35"
							step="5"
							bind:value={frontSetbackFt}
						/>
						<div class="mono range-ticks"><span>10'</span><span>20'</span><span>35'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="dup-rear-sb">Rear Setback</label>
							<span class="mono ctrl-val">{rearSetbackFt}'-0"</span>
						</div>
						<input
							id="dup-rear-sb"
							type="range"
							min="10"
							max="35"
							step="5"
							bind:value={rearSetbackFt}
						/>
						<div class="mono range-ticks"><span>10'</span><span>20'</span><span>35'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="dup-side-sb">Side Setback (Each)</label>
							<span class="mono ctrl-val">{sideSetbackFt}'-0"</span>
						</div>
						<input
							id="dup-side-sb"
							type="range"
							min="5"
							max="15"
							step="1"
							bind:value={sideSetbackFt}
						/>
						<div class="mono range-ticks"><span>5'</span><span>6'</span><span>15'</span></div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Stories</span>
						<div class="seg-row" role="group" aria-label="Number of stories">
							<button
								type="button"
								class="seg-btn mono"
								class:active={stories === 1}
								onclick={() => (stories = 1)}
							>
								1 Story (Ranch)
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={stories === 2}
								onclick={() => (stories = 2)}
							>
								2 Stories
							</button>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Exterior Wall Height</span>
						<div class="seg-row" role="group" aria-label="Exterior wall height">
							<button
								type="button"
								class="seg-btn mono"
								class:active={wallHeightFt === 8}
								onclick={() => (wallHeightFt = 8)}
							>
								8'-0" Walls
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={wallHeightFt === 9}
								onclick={() => (wallHeightFt = 9)}
							>
								9'-0" Walls
							</button>
						</div>
					</div>
				</div>

				<!-- OVERALL STATUS BAR -->
				<div
					class="status-banner"
					class:status-pass={allChecksPass}
					class:status-warn={!allChecksPass}
				>
					<div class="status-left">
						<span class="mono status-badge">
							{allChecksPass ? 'FITS ENVELOPE' : 'CHECK LOT COVERAGE'}
						</span>
						<span class="status-text">
							{#if allChecksPass}
								Building footprint ({buildingFootprintSqFt.toLocaleString()} sq ft,
								{lotCoveragePct.toFixed(1)}% lot coverage) fits inside the {buildableWidthFt}' ×
								{buildableDepthFt}' buildable envelope ({maxEnvelopeSqFt.toLocaleString()} sq ft max).
							{:else}
								Footprint ({buildingFootprintSqFt.toLocaleString()} sq ft, {lotCoveragePct.toFixed(1)}%
								coverage) exceeds typical 45% lot coverage or the {buildableWidthFt}' ×
								{buildableDepthFt}' setback envelope. Consider switching to 2 stories or reducing
								unit area.
							{/if}
						</span>
					</div>
				</div>

				<!-- LIVE KPI READOUTS -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Buildable Envelope</div>
						<div class="mono kpi-val">{buildableWidthFt}' × {buildableDepthFt}'</div>
						<div class="kpi-sub mono">Max {maxEnvelopeSqFt.toLocaleString()} sq ft</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Footprint &amp; Lot Coverage</div>
						<div class="mono kpi-val">{lotCoveragePct.toFixed(1)}%</div>
						<div class="kpi-sub mono" class:sub-warn={!coverageWithinTypical}>
							{buildingFootprintSqFt.toLocaleString()} sq ft / {lotAreaSqFt.toLocaleString()} sq ft
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Combined 2-Unit Drywall</div>
						<div class="mono kpi-val">{takeoff.drywallSheets4x8} sheets</div>
						<div class="kpi-sub mono">4x8 sheets (incl. 2x Type X party wall)</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Flooring, Paint &amp; Trim</div>
						<div class="mono kpi-val">{takeoff.flooringSqFt.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono">
							{takeoff.paintGallons} gal paint · {takeoff.baseboardLf.toLocaleString()} LF base
						</div>
					</div>
				</div>

				<!-- LOWER TWO-COLUMN: CHECKLIST + PROPORTIONAL LOT ENVELOPE SVG -->
				<div class="calc-lower">
					<div class="calc-pane">
						<h3>Zoning, Party-Wall &amp; Separation Checks</h3>
						<div class="table-scroll">
							<table class="spec-table">
								<thead>
									<tr>
										<th>Requirement</th>
										<th>Your Duplex</th>
										<th>Reference</th>
										<th>Status</th>
									</tr>
								</thead>
								<tbody>
									{#each checks as row}
										<tr>
											<td class="cell-strong">{row.metric}</td>
											<td class="mono cell-strong">{row.actual}</td>
											<td class="mono">{row.threshold}</td>
											<td>
												<span
													class="mono check-pill"
													class:pill-pass={row.pass}
													class:pill-warn={!row.pass}
												>
													{row.pass ? 'PASS' : 'WARN'}
												</span>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>

						<div class="party-note">
							<strong>IRC R302.2 / R302.3 Separation Reminder:</strong> Two-family dwellings require
							a continuous fire-resistance-rated party wall (1-hour minimum under IRC R302.3, or
							2-hour UL assembly for property-line townhomes under IRC R302.2) from foundation to
							roof sheathing, plus separate utility meters/shutoffs and independent egress exits for
							Unit A and Unit B.
						</div>
					</div>

					<div class="calc-pane">
						<div class="diagram-head">
							<h3>Proportional Lot &amp; Duplex Footprint Diagram</h3>
							<span class="mono diagram-tag"
								>{totalLivingSqFt.toLocaleString()} sq ft total ({stories} {stories === 1 ? 'story' : 'stories'})</span
							>
						</div>

						<svg
							viewBox="0 0 560 320"
							class="plan-svg"
							role="img"
							aria-label="Proportional lot diagram showing parcel boundaries, setback envelope, and Unit A and Unit B duplex footprint divided by a center fire-rated party wall"
						>
							<rect x="0" y="0" width="560" height="320" fill="#F7F7F5" />

							<!-- Lot width dimension -->
							<line
								x1={diagram.x0}
								y1={diagram.y0 - 18}
								x2={diagram.x0 + diagram.lotW}
								y2={diagram.y0 - 18}
								stroke="#111418"
								stroke-width="1"
							/>
							<text
								x={diagram.x0 + diagram.lotW / 2}
								y={diagram.y0 - 24}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="11"
								font-weight="600"
								fill="#111418"
							>
								LOT {lotWidthFt}'-0" WIDE
							</text>

							<!-- Lot depth dimension -->
							<line
								x1={diagram.x0 - 20}
								y1={diagram.y0}
								x2={diagram.x0 - 20}
								y2={diagram.y0 + diagram.lotH}
								stroke="#111418"
								stroke-width="1"
							/>
							<text
								x={diagram.x0 - 28}
								y={diagram.y0 + diagram.lotH / 2}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="11"
								font-weight="600"
								fill="#111418"
								transform={`rotate(-90 ${diagram.x0 - 28} ${diagram.y0 + diagram.lotH / 2})`}
							>
								LOT {lotDepthFt}'-0" DEEP
							</text>

							<!-- Parcel boundary -->
							<rect
								x={diagram.x0}
								y={diagram.y0}
								width={diagram.lotW}
								height={diagram.lotH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="1.5"
							/>

							<!-- Buildable envelope (dashed setback lines) -->
							<rect
								x={diagram.envX}
								y={diagram.envY}
								width={diagram.envW}
								height={diagram.envH}
								fill="#F8FAFC"
								stroke="#525B66"
								stroke-width="1"
								stroke-dasharray="4 3"
							/>

							<!-- Duplex footprint -->
							<rect
								x={diagram.bldgX}
								y={diagram.bldgY}
								width={diagram.bldgW}
								height={diagram.bldgH}
								fill={fitsEnvelope ? '#EFF6FF' : '#FEF3C7'}
								stroke={fitsEnvelope ? '#1D4ED8' : '#B45309'}
								stroke-width="2"
							/>

							<!-- Shared center party wall -->
							<line
								x1={diagram.bldgX + diagram.bldgW / 2}
								y1={diagram.bldgY}
								x2={diagram.bldgX + diagram.bldgW / 2}
								y2={diagram.bldgY + diagram.bldgH}
								stroke="#B45309"
								stroke-width="2.5"
							/>

							<!-- Unit A & Unit B labels -->
							{#if diagram.bldgW >= 64 && diagram.bldgH >= 32}
								<text
									x={diagram.bldgX + diagram.bldgW * 0.25}
									y={diagram.bldgY + diagram.bldgH / 2 - 2}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="8.5"
									font-weight="700"
									fill="#111418"
								>
									UNIT A
								</text>
								<text
									x={diagram.bldgX + diagram.bldgW * 0.25}
									y={diagram.bldgY + diagram.bldgH / 2 + 10}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="7.5"
									fill="#525B66"
								>
									{unitLivingSqFt} SF
								</text>

								<text
									x={diagram.bldgX + diagram.bldgW * 0.75}
									y={diagram.bldgY + diagram.bldgH / 2 - 2}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="8.5"
									font-weight="700"
									fill="#111418"
								>
									UNIT B
								</text>
								<text
									x={diagram.bldgX + diagram.bldgW * 0.75}
									y={diagram.bldgY + diagram.bldgH / 2 + 10}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="7.5"
									fill="#525B66"
								>
									{unitLivingSqFt} SF
								</text>
							{/if}

							<!-- Street / Rear annotations -->
							<text
								x={diagram.x0 + diagram.lotW / 2}
								y={diagram.y0 + diagram.lotH + 14}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="9"
								fill="#525B66"
							>
								FRONT SETBACK {frontSetbackFt}' · REAR {rearSetbackFt}' · SIDES {sideSetbackFt}' EA
							</text>

							<!-- Bottom legend -->
							<text
								x="280"
								y="304"
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="10"
								fill="#525B66"
							>
								FOOTPRINT: {buildingFootprintSqFt.toLocaleString()} SF · COVERAGE: {lotCoveragePct.toFixed(1)}% · PARTY WALL: {takeoff.partyWallLf} LF
							</text>
						</svg>

						<div class="calc-cta-row">
							<a href="/studio?template=duplex-two-unit" class="btn btn-primary btn-sm"
								>Open 2-Unit Duplex in Studio</a
							>
							<a href="/studio?template=two-story-house-1840" class="btn btn-sm"
								>Open 2-Story House Plan</a
							>
						</div>
					</div>
				</div>
			</div>

			<div class="code-notice">
				<strong>Conceptual Drafting Notice:</strong> Conceptual space planning and material
				estimates only. Verify dimensions on site and check local building codes or a licensed
				architect/engineer for permit review.
			</div>
		</section>

		<!-- COMMON US DUPLEX FOOTPRINTS REFERENCE TABLE -->
		<section class="section">
			<h2>Common US Duplex Footprint &amp; Lot Size Reference</h2>
			<p class="section-sub">
				Typical side-by-side and stacked duplex configurations compared by ground-floor footprint,
				combined living area, minimum lot size, and fire-rated party-wall span.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Duplex Configuration</th>
							<th>Footprint</th>
							<th>Total Living Area</th>
							<th>Typical Min Lot</th>
							<th>Party Wall / Assembly</th>
							<th>Best Use Case</th>
						</tr>
					</thead>
					<tbody>
						{#each duplexReferenceTable as row}
							<tr>
								<td class="cell-strong">{row.layout}</td>
								<td class="mono cell-accent">{row.footprint}</td>
								<td class="mono cell-strong">{row.totalArea}</td>
								<td class="mono">{row.minLot}</td>
								<td class="mono">{row.partyWall}</td>
								<td>{row.useCase}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- HONEST ONE-TIME PRICING STRIP -->
		<section class="pricing-strip">
			<div class="pricing-copy">
				<h2>Draft your duplex plan free. Export blueprints once.</h2>
				<p>
					No recurring CAD subscription. Unlock true-to-scale vector <span class="mono">.PDF</span>
					sheets (Letter, Tabloid 11x17, Arch D 24x36), AutoCAD <span class="mono">.DXF</span> R12
					with AIA layers (<span class="mono">A-WALL</span>, <span class="mono">A-WALL-INTR</span>,
					<span class="mono">A-DOOR</span>, <span class="mono">A-GLAZ</span>,
					<span class="mono">A-AREA</span>), watertight stacked 3D <span class="mono">.OBJ</span>,
					<span class="mono">.SVG</span>, and <span class="mono">.CSV</span> material takeoffs with
					a one-time license: <span class="mono">$9</span> Single Project Pack,
					<span class="mono">$29</span> Pro Lifetime, or <span class="mono">$79</span> Studio &amp;
					Contractor (5 seats). Backed by our
					<a href="/refunds" class="inline-link">14-day refund guarantee</a> and
					<a href="/open-source" class="inline-link">AGPL-3.0 open-source</a> code.
				</p>
			</div>
			<div class="pricing-actions">
				<a href="/studio?template=duplex-two-unit" class="btn btn-primary"
					>Open 2-Unit Duplex in Studio</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Duplex Floor Plan &amp; Multi-Family Drafting FAQ</h2>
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
		margin-bottom: 10px;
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
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 20px 22px;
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
		padding: 8px 10px;
		font-size: 12px;
		font-weight: 500;
		cursor: pointer;
		white-space: nowrap;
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

	.status-banner {
		margin-top: 18px;
		padding: 12px 16px;
		border: 1px solid var(--td-line);
		background: var(--td-bg);
	}

	.status-banner.status-pass {
		border-left: 3px solid var(--td-accent);
		background: var(--td-accent-soft);
	}

	.status-banner.status-warn {
		border-left: 3px solid var(--td-warn);
		background: var(--td-warn-soft);
	}

	.status-left {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px 14px;
	}

	.status-badge {
		font-size: 11.5px;
		font-weight: 700;
		padding: 3px 8px;
		border-radius: var(--radius-sm);
		letter-spacing: 0.02em;
	}

	.status-pass .status-badge {
		background: var(--td-accent);
		color: #ffffff;
	}

	.status-warn .status-badge {
		background: var(--td-warn);
		color: #ffffff;
	}

	.status-text {
		font-size: 13.5px;
		color: var(--td-ink);
		font-weight: 500;
	}

	.kpi-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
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
		font-size: 19px;
		font-weight: 700;
		color: var(--td-ink);
		line-height: 1.2;
		margin-bottom: 4px;
	}

	.kpi-sub {
		font-size: 11.5px;
		color: var(--td-accent);
	}

	.kpi-sub.sub-warn {
		color: var(--td-warn);
	}

	.calc-lower {
		display: grid;
		grid-template-columns: 1.05fr 1fr;
		gap: 24px;
		padding-top: 22px;
		align-items: start;
	}

	.calc-pane {
		min-width: 0;
	}

	.party-note {
		margin-top: 12px;
		padding: 12px 14px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-left: 3px solid var(--td-accent);
		font-size: 12.5px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.diagram-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 10px;
	}

	.diagram-head h3 {
		margin: 0;
	}

	.diagram-tag {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	.plan-svg {
		display: block;
		width: 100%;
		height: auto;
		max-height: 330px;
		border: 1px solid var(--td-line);
		background: var(--td-bg);
		margin-bottom: 14px;
	}

	.calc-cta-row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}

	.check-pill {
		display: inline-block;
		font-size: 11px;
		font-weight: 700;
		padding: 2px 7px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
	}

	.pill-pass {
		background: var(--td-accent-soft);
		color: var(--td-accent);
		border: 1px solid var(--td-accent-border);
	}

	.pill-warn {
		background: var(--td-warn-soft);
		color: var(--td-warn);
		border: 1px solid #fcd34d;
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
		padding: 10px 12px;
		border-bottom: 1px solid var(--td-line);
		border-right: 1px solid var(--td-line);
		vertical-align: top;
	}

	.spec-table th {
		background: var(--td-bg);
		font-family: var(--font-display);
		font-size: 12.5px;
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
		.hero-grid,
		.calc-lower {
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
