<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const officeTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'studio-office') ?? STARTER_TEMPLATES[0];
	const officePlan = officeTemplate.build();

	let suiteWidthFt = $state(50);
	let suiteDepthFt = $state(25);
	let totalWorkstations = $state(8);
	let privateOffices = $state(1);
	let conferenceSeats = $state(8);

	const grossAreaSqFt = $derived(suiteWidthFt * suiteDepthFt);
	const sqFtPerPerson = $derived(Math.round(grossAreaSqFt / Math.max(1, totalWorkstations)));

	const densityRating = $derived.by(() => {
		if (sqFtPerPerson >= 175) return { label: 'Spacious', pass: true };
		if (sqFtPerPerson >= 125) return { label: 'Balanced', pass: true };
		return { label: 'Tight', pass: false };
	});

	// IBC Table 1004.5 Business Group B benchmark: 150 gross sq ft per occupant
	const ibcOccupancyBenchmark = $derived(Math.max(1, Math.floor(grossAreaSqFt / 150)));
	const ibcLoadPass = $derived(totalWorkstations <= ibcOccupancyBenchmark);

	// Space allocation breakdown
	const privateOfficeSqFt = $derived(privateOffices * 120); // 10' x 12' standard private office
	const conferenceSqFt = $derived(Math.max(140, conferenceSeats * 25));
	const openDeskCount = $derived(Math.max(0, totalWorkstations - privateOffices));
	const openDeskSqFt = $derived(openDeskCount * 45); // ~6'x7.5' desk + chair footprint
	const circulationSqFt = $derived(
		grossAreaSqFt - privateOfficeSqFt - conferenceSqFt - openDeskSqFt
	);
	const circulationRatio = $derived(grossAreaSqFt > 0 ? circulationSqFt / grossAreaSqFt : 0);

	// ADA accessible route & clearance estimates derived from suite depth & circulation margin
	const estMainAisleIn = $derived.by(() => {
		if (circulationSqFt < 60) return 30;
		if (circulationRatio >= 0.32 && suiteDepthFt >= 22) return 54;
		if (circulationRatio >= 0.24 && suiteDepthFt >= 18) return 44;
		if (circulationRatio >= 0.16) return 36;
		return 32;
	});

	const ada36Pass = $derived(estMainAisleIn >= 36);
	const ada44Pass = $derived(estMainAisleIn >= 44);
	const ada60TurnPass = $derived(circulationSqFt >= 160 && suiteDepthFt >= 18 && suiteWidthFt >= 18);

	// Commercial partition drywall & paint takeoff (9' partition height, 4x8 sheets +10% waste, 2 coats paint)
	const partitionTakeoff = $derived.by(() => {
		const partHeightFt = 9;
		// Each private office adds ~22 LF of shared/perimeter partition; conference room adds ~28-40 LF
		const privateLf = privateOffices > 0 ? privateOffices * 12 + 12 : 0;
		const confW = Math.max(12, Math.ceil(conferenceSeats * 1.5));
		const confD = 12;
		const confLf = confW + confD;
		const totalPartitionLf = privateLf + confLf;

		// Both sides of interior partitions + perimeter finish walls
		const partitionWallSqFt = totalPartitionLf * 2 * partHeightFt * 0.88;
		const perimeterWallSqFt = 2 * (suiteWidthFt + suiteDepthFt) * partHeightFt * 0.85;
		const drywallSheets4x8 = Math.max(4, Math.ceil((partitionWallSqFt * 1.1) / 32));
		const paintGallons = Math.ceil(((partitionWallSqFt + perimeterWallSqFt) * 2) / 350);

		return {
			totalPartitionLf,
			drywallSheets4x8,
			paintGallons
		};
	});

	// Dedicated workstation power/data circuit estimate
	const powerData = $derived.by(() => {
		const workstationCircuits = Math.ceil(totalWorkstations / 5); // ~5 workstations per 20A 120V circuit
		const supportCircuits = 2; // 1 dedicated conference/network rack + 1 kitchenette/copier circuit
		const totalCircuits20A = workstationCircuits + supportCircuits;
		const cat6Drops = totalWorkstations * 2 + 4; // 2 drops per workstation + conference/AP drops
		return {
			workstationCircuits,
			totalCircuits20A,
			cat6Drops
		};
	});

	const checks = $derived([
		{
			metric: 'Desk Density Rating',
			actual: `${sqFtPerPerson} sq ft / person (${densityRating.label})`,
			threshold: '>= 125 Balanced / >= 175 Spacious',
			pass: densityRating.pass
		},
		{
			metric: 'IBC Group B Occupancy (150 SF)',
			actual: `${totalWorkstations} planned vs ${ibcOccupancyBenchmark} benchmark`,
			threshold: `<= ${ibcOccupancyBenchmark} at 150 SF/person`,
			pass: ibcLoadPass
		},
		{
			metric: 'ADA 36" Continuous Corridor',
			actual: `~${estMainAisleIn}" main corridor`,
			threshold: '>= 36" ADA 403.5.1 min',
			pass: ada36Pass
		},
		{
			metric: '44" Preferred Main Aisle',
			actual: `~${estMainAisleIn}" main corridor`,
			threshold: '>= 44" preferred aisle',
			pass: ada44Pass
		},
		{
			metric: '60" Wheelchair Turning Circle',
			actual: `${Math.max(0, circulationSqFt)} sq ft open circulation`,
			threshold: '>= 60" dia clear zone (ADA 304)',
			pass: ada60TurnPass
		}
	]);

	const allChecksPass = $derived(checks.every((c) => c.pass));
	const coreAdaPass = $derived(ada36Pass && ada60TurnPass);

	// Proportional 2D Commercial Office Suite SVG Diagram (viewBox 560 x 320)
	const diagram = $derived.by(() => {
		const maxW = 416;
		const maxH = 204;
		const scale = Math.min(maxW / suiteWidthFt, maxH / suiteDepthFt);
		const drawW = suiteWidthFt * scale;
		const drawH = suiteDepthFt * scale;
		const x0 = 88 + (maxW - drawW) / 2;
		const y0 = 54 + (maxH - drawH) / 2;
		const wallPx = 4;
		const innerX = x0 + wallPx;
		const innerY = y0 + wallPx;
		const innerW = drawW - wallPx * 2;
		const innerH = drawH - wallPx * 2;

		// Right bay: Conference room (top) + Private offices (bottom)
		const hasRightRooms = privateOffices > 0 || conferenceSeats > 0;
		const rightZoneW = hasRightRooms ? Math.min(innerW * 0.38, Math.max(82, innerW * 0.34)) : 0;
		const openZoneW = innerW - rightZoneW;

		const confH = privateOffices > 0 ? innerH * 0.52 : innerH;
		const officeZoneH = innerH - confH;
		const shownOffices = Math.min(privateOffices, 3);

		// Main ADA corridor strip vertically between open desk bay and right rooms
		const aisleW = Math.min(28, Math.max(16, (estMainAisleIn / 12) * scale));
		const deskAreaW = Math.max(36, openZoneW - aisleW - 8);
		const aisleX = innerX + deskAreaW + 4;

		// Desk grid inside open workspace (max 12 visual rectangles for cleanliness)
		const visualDesks = Math.min(openDeskCount, 12);
		const cols = visualDesks <= 3 ? visualDesks : visualDesks <= 8 ? 4 : 4;
		const rows = cols > 0 ? Math.ceil(visualDesks / cols) : 0;
		const desks: Array<{ x: number; y: number; w: number; h: number }> = [];
		if (visualDesks > 0 && cols > 0 && rows > 0) {
			const cellW = (deskAreaW - 12) / cols;
			const cellH = (innerH - 20) / Math.max(rows, 2);
			const dW = Math.min(34, Math.max(12, cellW - 8));
			const dH = Math.min(18, Math.max(9, cellH - 12));
			for (let i = 0; i < visualDesks; i++) {
				const c = i % cols;
				const r = Math.floor(i / cols);
				desks.push({
					x: innerX + 8 + c * cellW + (cellW - dW) / 2,
					y: innerY + 12 + r * cellH + (cellH - dH) / 2,
					w: dW,
					h: dH
				});
			}
		}

		// 60" wheelchair turning circle (5' diameter)
		const turnR = Math.min(16, Math.max(8, 2.5 * scale));
		const turnCx = aisleX + aisleW / 2;
		const turnCy = innerY + innerH - turnR - 8;

		return {
			x0,
			y0,
			drawW,
			drawH,
			innerX,
			innerY,
			innerW,
			innerH,
			rightZoneW,
			openZoneW,
			confH,
			officeZoneH,
			shownOffices,
			aisleX,
			aisleW,
			desks,
			turnCx,
			turnCy,
			turnR
		};
	});

	const officeReferenceTable = [
		{
			tier: 'Startup Micro Suite',
			size: "24' × 25'",
			area: '600 sq ft',
			headcount: '3 to 4 desks',
			ibcCap: '4 occupants (Group B)',
			rooms: 'Open bay + 4-seat huddle'
		},
		{
			tier: 'Small Agency / Studio',
			size: "36' × 28'",
			area: '1,008 sq ft',
			headcount: '6 to 8 desks',
			ibcCap: '6 occupants (Group B)',
			rooms: 'Open bay, 1 office, 8-seat conf'
		},
		{
			tier: 'Boutique Commercial Suite',
			size: "50' × 25'",
			area: '1,250 sq ft',
			headcount: '6 to 10 desks',
			ibcCap: '8 occupants (Group B)',
			rooms: 'Open bay, glass conf, reception, break'
		},
		{
			tier: 'Growing Team Suite',
			size: "50' × 40'",
			area: '2,000 sq ft',
			headcount: '12 to 15 desks',
			ibcCap: '13 occupants (Group B)',
			rooms: 'Open bay, 2 offices, 10-seat conf'
		},
		{
			tier: 'Professional Practice',
			size: "64' × 50'",
			area: '3,200 sq ft',
			headcount: '18 to 24 desks',
			ibcCap: '21 occupants (Group B)',
			rooms: 'Open bay, 4 offices, 12-seat boardroom'
		}
	];

	const faqs = [
		{
			q: 'How many square feet per person do you need for a small office floor plan?',
			a: 'Most US small office tenant improvements target 125 to 175 gross square feet per person (balanced) for open desk bays plus a shared conference room and kitchenette. Under 125 sq ft per person feels tight once circulation aisles and support rooms are deducted, while 175+ sq ft per person provides generous spacing for private offices and reception areas.'
		},
		{
			q: 'What is the IBC Business Group B occupancy load factor for offices?',
			a: 'IBC Table 1004.5 sets the Business Group B occupant load factor at 150 gross square feet per occupant for standard office areas. Dividing gross suite square footage by 150 gives a quick conceptual occupancy benchmark used for egress, restroom fixture counts, and tenant improvement planning.'
		},
		{
			q: 'What are the key ADA aisle and turning clearances for a commercial office?',
			a: 'Under the 2010 ADA Standards for Accessible Design, continuous accessible routes require at least 36 inches of clear width (Section 403.5.1), main corridors are commonly planned at 44 inches or wider for comfortable two-way passage and egress, and key rooms, reception counters, and restrooms require a 60-inch diameter wheelchair turning circle (Section 304.3.1).'
		},
		{
			q: 'Can I export my commercial office layout to AutoCAD .DXF and scaled Blueprint PDF?',
			a: 'Yes. TrueDraft CAD exports true-to-scale vector Blueprint PDFs on Letter, Tabloid 11x17, and Arch D 24x36 sheets, AutoCAD R12 .DXF files organized into AIA layers (A-WALL, A-WALL-INTR, A-DOOR, A-GLAZ, A-ELEC, A-PLMB, A-FURN, A-AREA, A-ANNO-DIMS), watertight stacked 3D .OBJ meshes, SVG, and CSV takeoffs.'
		},
		{
			q: 'Do I need a monthly subscription to plan an office suite in TrueDraft CAD?',
			a: 'No. First-visit 2D/3D drafting, the Open Studio / Small Office template, 1 free AI sketch trace, and watermarked blueprint previews are free with zero signup. Clean exports use one-time licenses: $9 Single Project Pack, $29 Pro Lifetime, or $79 Studio & Contractor (5 seats), backed by a 14-day refund guarantee.'
		}
	];

	const relatedLinks = [
		{ href: '/templates', label: 'All 14 Architectural Templates' },
		{ href: '/floor-plan-to-dxf', label: 'Export Floor Plan to .DXF' },
		{ href: '/material-takeoff-calculator', label: 'Material Takeoff Calculator' },
		{ href: '/blueprint-to-3d', label: '2D Blueprint to 3D Cutaway' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Office Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/office-floor-plan-maker',
				description:
					'Browser-native small office floor plan maker with an interactive desk density, IBC Group B occupancy load, ADA aisle clearance, partition takeoff, and workstation power/data circuit calculator.',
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
						name: 'Office Floor Plan Maker',
						item: 'https://www.truedraftcad.com/office-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Office Floor Plan Maker (Desk Density, ADA Aisle &amp; IBC Occupancy Calculator) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser small office floor plan maker and space planner. Check desk density, IBC Business Group B occupancy load, ADA 36&quot;/44&quot;/60&quot; clearances, partition takeoff, and workstation circuits."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/office-floor-plan-maker" />
	<meta property="og:title" content="Office Floor Plan Maker | TrueDraft CAD" />
	<meta
		property="og:description"
		content="Draft small office suites in 2D and 3D. Check desk density, IBC Group B occupancy load, ADA corridor clearances, and export scaled Blueprint PDF and AutoCAD .DXF."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/office-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Office Floor Plan Maker | TrueDraft CAD" />
	<meta
		name="twitter:description"
		content="Free commercial small office floor plan maker with desk density, IBC occupancy, and ADA clearance checks."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Office Floor Plan Maker</h1>
				<p class="lead">
					Plan commercial small offices, creative studios, and tenant improvement suites to exact
					architectural scale in 2D and 3D right in your browser. Lay out workstation bays, glass
					conference rooms, private offices, and reception zones, check desk density and ADA
					accessible aisles, and export scaled vector Blueprint PDFs and layered AutoCAD
					<span class="mono">.DXF</span> files.
				</p>
				<div class="actions">
					<a href="/studio?template=studio-office" class="btn btn-primary"
						>Open Small Office in Studio</a
					>
					<a href="/templates" class="btn">Browse All 14 Templates</a>
				</div>
				<p class="hero-note">
					Free first-visit drafting with 1 free AI sketch trace and watermarked previews. One-time
					export licenses start at <span class="mono">$9</span> with zero subscription.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={officePlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>50'-0" × 25'-0"</span>
					<span>1,250 sq ft</span>
					<span>Open Workspace, Glass Conference Room, Reception &amp; Kitchenette</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: COMMERCIAL SMALL OFFICE DESK DENSITY, ADA AISLE & OCCUPANCY CALCULATOR -->
		<section class="section">
			<h2>Commercial Small Office Desk Density, ADA Aisle &amp; Occupancy Calculator</h2>
			<p class="section-sub">
				Adjust suite dimensions, workstation count, private offices, and conference seating to
				evaluate sq ft per person density, IBC Business Group B occupancy benchmarks
				(<span class="mono">150 gross sq ft/person</span>), ADA accessible route clearances,
				partition drywall/paint quantities, and dedicated workstation power/data circuits.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="off-width">Suite Width</label>
							<span class="mono ctrl-val">{suiteWidthFt}'-0"</span>
						</div>
						<input
							id="off-width"
							type="range"
							min="18"
							max="80"
							step="2"
							bind:value={suiteWidthFt}
						/>
						<div class="mono range-ticks"><span>18'</span><span>36'</span><span>80'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="off-depth">Suite Depth</label>
							<span class="mono ctrl-val">{suiteDepthFt}'-0"</span>
						</div>
						<input
							id="off-depth"
							type="range"
							min="16"
							max="60"
							step="2"
							bind:value={suiteDepthFt}
						/>
						<div class="mono range-ticks"><span>16'</span><span>28'</span><span>60'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="off-desks">Total Workstations</label>
							<span class="mono ctrl-val">{totalWorkstations} desks</span>
						</div>
						<input
							id="off-desks"
							type="range"
							min="2"
							max="40"
							step="1"
							bind:value={totalWorkstations}
						/>
						<div class="mono range-ticks"><span>2</span><span>8</span><span>40</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="off-priv">Private Offices</label>
							<span class="mono ctrl-val">{privateOffices}</span>
						</div>
						<input
							id="off-priv"
							type="range"
							min="0"
							max="6"
							step="1"
							bind:value={privateOffices}
						/>
						<div class="mono range-ticks"><span>0</span><span>1</span><span>6</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="off-conf">Conference Seats</label>
							<span class="mono ctrl-val">{conferenceSeats} seats</span>
						</div>
						<input
							id="off-conf"
							type="range"
							min="4"
							max="16"
							step="2"
							bind:value={conferenceSeats}
						/>
						<div class="mono range-ticks"><span>4</span><span>8</span><span>16</span></div>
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
							{allChecksPass ? 'BALANCED / COMPLIANT' : coreAdaPass ? 'CHECK DENSITY / IBC' : 'NEEDS ADJUSTMENT'}
						</span>
						<span class="status-text">
							{#if allChecksPass}
								{grossAreaSqFt.toLocaleString()} sq ft suite supports {totalWorkstations} workstations
								at {sqFtPerPerson} sq ft/person ({densityRating.label}), within IBC Group B
								benchmark ({ibcOccupancyBenchmark}) and ADA corridor clearances.
							{:else}
								{grossAreaSqFt.toLocaleString()} sq ft suite at {sqFtPerPerson} sq ft/person ({densityRating.label})
								triggers one or more density, IBC Group B ({ibcOccupancyBenchmark} benchmark), or ADA
								aisle warnings below.
							{/if}
						</span>
					</div>
				</div>

				<!-- LIVE KPI READOUTS -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Gross Suite Area &amp; Density</div>
						<div class="mono kpi-val">{grossAreaSqFt.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono" class:sub-warn={!densityRating.pass}>
							{sqFtPerPerson} sq ft/person ({densityRating.label})
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">IBC Group B Occupancy</div>
						<div class="mono kpi-val">{ibcOccupancyBenchmark} max</div>
						<div class="kpi-sub mono" class:sub-warn={!ibcLoadPass}>
							150 gross sq ft/person benchmark
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Partition Drywall &amp; Paint</div>
						<div class="mono kpi-val">{partitionTakeoff.drywallSheets4x8} sheets</div>
						<div class="kpi-sub mono">
							{partitionTakeoff.totalPartitionLf} LF wall · {partitionTakeoff.paintGallons} gal paint
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Power &amp; Data Circuits</div>
						<div class="mono kpi-val">{powerData.totalCircuits20A} × 20A</div>
						<div class="kpi-sub mono">
							{powerData.workstationCircuits} desk + 2 support · {powerData.cat6Drops} Cat6A drops
						</div>
					</div>
				</div>

				<!-- LOWER TWO-COLUMN: CHECKLIST + PROPORTIONAL OFFICE SUITE SVG -->
				<div class="calc-lower">
					<div class="calc-pane">
						<h3>Density, IBC Group B &amp; ADA Clearance Checks</h3>
						<div class="table-scroll">
							<table class="spec-table">
								<thead>
									<tr>
										<th>Metric</th>
										<th>Your Suite</th>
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
					</div>

					<div class="calc-pane">
						<div class="diagram-head">
							<h3>Proportional 2D Office Suite &amp; ADA Aisle Diagram</h3>
							<span class="mono diagram-tag"
								>{suiteWidthFt}'-0" × {suiteDepthFt}'-0" ({grossAreaSqFt.toLocaleString()} sq ft)</span
							>
						</div>

						<svg
							viewBox="0 0 560 320"
							class="plan-svg"
							role="img"
							aria-label="Proportional 2D commercial office suite diagram showing open workstation bay, ADA accessible corridor, 60-inch turning circle, conference room, and private offices"
						>
							<rect x="0" y="0" width="560" height="320" fill="#F7F7F5" />

							<!-- Width dimension -->
							<line
								x1={diagram.x0}
								y1={diagram.y0 - 20}
								x2={diagram.x0 + diagram.drawW}
								y2={diagram.y0 - 20}
								stroke="#111418"
								stroke-width="1"
							/>
							<text
								x={diagram.x0 + diagram.drawW / 2}
								y={diagram.y0 - 26}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="11"
								font-weight="600"
								fill="#111418"
							>
								{suiteWidthFt}'-0" SUITE WIDTH
							</text>

							<!-- Depth dimension -->
							<line
								x1={diagram.x0 - 22}
								y1={diagram.y0}
								x2={diagram.x0 - 22}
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
								{suiteDepthFt}'-0" DEPTH
							</text>

							<!-- Suite shell -->
							<rect
								x={diagram.x0}
								y={diagram.y0}
								width={diagram.drawW}
								height={diagram.drawH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="2.5"
							/>

							<!-- Open desk rectangles -->
							{#each diagram.desks as d}
								<rect
									x={d.x}
									y={d.y}
									width={d.w}
									height={d.h}
									fill="#EAECEF"
									stroke="#525B66"
									stroke-width="1"
								/>
							{/each}

							<!-- ADA main accessible aisle corridor -->
							<rect
								x={diagram.aisleX}
								y={diagram.innerY}
								width={diagram.aisleW}
								height={diagram.innerH}
								fill={ada44Pass ? '#EFF6FF' : '#FEF3C7'}
								stroke={ada44Pass ? '#1D4ED8' : '#B45309'}
								stroke-width="1"
								stroke-dasharray="4 3"
							/>
							<text
								x={diagram.aisleX + diagram.aisleW / 2}
								y={diagram.innerY + diagram.innerH * 0.38}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8"
								font-weight="700"
								fill={ada44Pass ? '#1D4ED8' : '#B45309'}
								transform={`rotate(-90 ${diagram.aisleX + diagram.aisleW / 2} ${diagram.innerY + diagram.innerH * 0.38})`}
							>
								{estMainAisleIn}" ADA AISLE
							</text>

							<!-- 60" wheelchair turning circle indicator -->
							<circle
								cx={diagram.turnCx}
								cy={diagram.turnCy}
								r={diagram.turnR}
								fill="none"
								stroke={ada60TurnPass ? '#1D4ED8' : '#B45309'}
								stroke-width="1.2"
								stroke-dasharray="2 2"
							/>
							<text
								x={diagram.turnCx}
								y={diagram.turnCy + 3}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="7.5"
								font-weight="700"
								fill={ada60TurnPass ? '#1D4ED8' : '#B45309'}
							>
								60"
							</text>

							<!-- Conference room (top right) -->
							<rect
								x={diagram.innerX + diagram.openZoneW}
								y={diagram.innerY}
								width={diagram.rightZoneW}
								height={diagram.confH}
								fill="#F8FAFC"
								stroke="#111418"
								stroke-width="1.4"
							/>
							<text
								x={diagram.innerX + diagram.openZoneW + diagram.rightZoneW / 2}
								y={diagram.innerY + diagram.confH / 2 - 2}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8.5"
								font-weight="700"
								fill="#111418"
							>
								CONF ROOM
							</text>
							<text
								x={diagram.innerX + diagram.openZoneW + diagram.rightZoneW / 2}
								y={diagram.innerY + diagram.confH / 2 + 10}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8"
								fill="#525B66"
							>
								{conferenceSeats} SEATS
							</text>

							<!-- Private offices (bottom right) -->
							{#if privateOffices > 0}
								<rect
									x={diagram.innerX + diagram.openZoneW}
									y={diagram.innerY + diagram.confH}
									width={diagram.rightZoneW}
									height={diagram.officeZoneH}
									fill="#FFFFFF"
									stroke="#111418"
									stroke-width="1.4"
								/>
								<text
									x={diagram.innerX + diagram.openZoneW + diagram.rightZoneW / 2}
									y={diagram.innerY + diagram.confH + diagram.officeZoneH / 2 + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="8.5"
									font-weight="700"
									fill="#111418"
								>
									{privateOffices} {privateOffices === 1 ? 'OFFICE' : 'OFFICES'}
								</text>
							{/if}

							<!-- Bottom status legend -->
							<text
								x="280"
								y="302"
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="10"
								fill="#525B66"
							>
								DENSITY: {sqFtPerPerson} SF/PERSON · IBC B: {ibcOccupancyBenchmark} MAX · CIRCUITS: {powerData.totalCircuits20A}×20A
							</text>
						</svg>

						<div class="calc-cta-row">
							<a href="/studio?template=studio-office" class="btn btn-primary btn-sm"
								>Open Small Office in Studio</a
							>
							<a href="/templates" class="btn btn-sm">Browse All 14 Templates</a>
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

		<!-- COMMON US SMALL OFFICE SUITE DIMENSIONS REFERENCE TABLE -->
		<section class="section">
			<h2>Common US Small Office Suite Dimensions Reference</h2>
			<p class="section-sub">
				Typical small-business tenant improvement suites compared by gross square footage,
				recommended desk count, IBC Group B occupancy load benchmark, and room mix.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Suite Tier</th>
							<th>Typical Footprint</th>
							<th>Gross Area</th>
							<th>Workstations</th>
							<th>IBC Group B (150 SF)</th>
							<th>Typical Room Mix</th>
						</tr>
					</thead>
					<tbody>
						{#each officeReferenceTable as row}
							<tr>
								<td class="cell-strong">{row.tier}</td>
								<td class="mono cell-accent">{row.size}</td>
								<td class="mono cell-strong">{row.area}</td>
								<td class="mono">{row.headcount}</td>
								<td class="mono">{row.ibcCap}</td>
								<td>{row.rooms}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- HONEST ONE-TIME PRICING STRIP -->
		<section class="pricing-strip">
			<div class="pricing-copy">
				<h2>Plan your office suite free. Export blueprints once.</h2>
				<p>
					No recurring CAD subscription. Unlock true-to-scale vector <span class="mono">.PDF</span>
					sheets (Letter, Tabloid 11x17, Arch D 24x36), AutoCAD <span class="mono">.DXF</span> R12
					with AIA layers (<span class="mono">A-WALL</span>, <span class="mono">A-FURN</span>,
					<span class="mono">A-ELEC</span>, <span class="mono">A-AREA</span>,
					<span class="mono">A-ANNO-DIMS</span>), watertight stacked 3D
					<span class="mono">.OBJ</span>, <span class="mono">.SVG</span>, and
					<span class="mono">.CSV</span> material takeoffs with a one-time license:
					<span class="mono">$9</span> Single Project Pack, <span class="mono">$29</span> Pro
					Lifetime, or <span class="mono">$79</span> Studio &amp; Contractor (5 seats). Backed by
					our <a href="/refunds" class="inline-link">14-day refund guarantee</a> and
					<a href="/open-source" class="inline-link">AGPL-3.0 open-source</a> code.
				</p>
			</div>
			<div class="pricing-actions">
				<a href="/studio?template=studio-office" class="btn btn-primary"
					>Open Small Office in Studio</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Small Office Floor Plan &amp; Space Planning FAQ</h2>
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
