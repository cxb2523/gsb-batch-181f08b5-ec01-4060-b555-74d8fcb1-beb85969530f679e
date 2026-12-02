<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const kitchenTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'kitchen-remodel') ?? STARTER_TEMPLATES[0];
	const kitchenPlan = kitchenTemplate.build();

	type CookMode = '1-cook' | '2-cooks';

	let kitchenWidthFt = $state(18);
	let kitchenDepthFt = $state(14);
	let hasIsland = $state(true);
	let islandLengthFt = $state(8);
	let islandDepthFt = $state(3.5);
	let sinkToRangeFt = $state(6.5);
	let rangeToFridgeFt = $state(7.5);
	let fridgeToSinkFt = $state(7.0);
	let cookMode = $state<CookMode>('1-cook');

	function formatFtIn(feetVal: number): string {
		const sign = feetVal < 0 ? '-' : '';
		const totalIn = Math.round(Math.abs(feetVal) * 12);
		const ft = Math.floor(totalIn / 12);
		const rem = totalIn % 12;
		return `${sign}${ft}'-${rem}"`;
	}

	const targetWorkAisleIn = $derived(cookMode === '1-cook' ? 42 : 48);
	const targetEndWalkwayIn = 36;

	const trianglePerimeterFt = $derived(
		Math.round((sinkToRangeFt + rangeToFridgeFt + fridgeToSinkFt) * 10) / 10
	);

	// Work aisle clearance:
	// With center island: (Depth - 2ft top perimeter counter - IslandDepth) / 2
	// Without island (L-shape / galley): Depth - 4ft (opposing 24" counters)
	const workAisleFt = $derived(
		hasIsland ? (kitchenDepthFt - 2 - islandDepthFt) / 2 : kitchenDepthFt - 4
	);
	const workAisleIn = $derived(Math.round(workAisleFt * 12));

	// End-walkway clearance around island:
	// With center island + 2ft left perimeter counter: (Width - 2ft - IslandLength) / 2
	// Without island: full clear span past left counter
	const endWalkwayFt = $derived(
		hasIsland ? (kitchenWidthFt - 2 - islandLengthFt) / 2 : kitchenWidthFt - 2
	);
	const endWalkwayIn = $derived(Math.round(endWalkwayFt * 12));

	// Estimated perimeter L-shape cabinetry linear feet and total countertop surface area (sq ft)
	// Top run (kitchenWidthFt) + left return (kitchenDepthFt - 2ft corner overlap) - 2ft doorway/fridge clearance
	const perimeterCabinetryLf = $derived(Math.max(8, Math.round((kitchenWidthFt + kitchenDepthFt - 4) * 10) / 10));
	const perimeterCounterSqFt = $derived(perimeterCabinetryLf * 2);
	const islandCounterSqFt = $derived(hasIsland ? Math.round(islandLengthFt * islandDepthFt * 10) / 10 : 0);
	const totalCounterSqFt = $derived(Math.round((perimeterCounterSqFt + islandCounterSqFt) * 10) / 10);

	const kitchenAreaSqFt = $derived(Math.round(kitchenWidthFt * kitchenDepthFt));

	const nkbaChecks = $derived([
		{
			ref: 'NKBA Triangle Leg 1',
			metric: 'Sink to Range Leg',
			actual: `${formatFtIn(sinkToRangeFt)} (${sinkToRangeFt.toFixed(1)}')`,
			threshold: "4'-0\" to 9'-0\"",
			pass: sinkToRangeFt >= 4 && sinkToRangeFt <= 9
		},
		{
			ref: 'NKBA Triangle Leg 2',
			metric: 'Range to Fridge Leg',
			actual: `${formatFtIn(rangeToFridgeFt)} (${rangeToFridgeFt.toFixed(1)}')`,
			threshold: "4'-0\" to 9'-0\"",
			pass: rangeToFridgeFt >= 4 && rangeToFridgeFt <= 9
		},
		{
			ref: 'NKBA Triangle Leg 3',
			metric: 'Fridge to Sink Leg',
			actual: `${formatFtIn(fridgeToSinkFt)} (${fridgeToSinkFt.toFixed(1)}')`,
			threshold: "4'-0\" to 9'-0\"",
			pass: fridgeToSinkFt >= 4 && fridgeToSinkFt <= 9
		},
		{
			ref: 'NKBA Perimeter',
			metric: 'Total Work Triangle Perimeter',
			actual: `${formatFtIn(trianglePerimeterFt)} (${trianglePerimeterFt.toFixed(1)}')`,
			threshold: "13'-0\" to 26'-0\"",
			pass: trianglePerimeterFt >= 13 && trianglePerimeterFt <= 26
		},
		{
			ref: 'NKBA Work Aisle',
			metric: cookMode === '1-cook' ? 'Primary Work Aisle (1 Cook)' : 'Primary Work Aisle (2 Cooks)',
			actual: `${workAisleIn}" (${formatFtIn(workAisleFt)})`,
			threshold: `>= ${targetWorkAisleIn}"`,
			pass: workAisleIn >= targetWorkAisleIn
		},
		{
			ref: 'NKBA Walkway',
			metric: hasIsland ? 'Island End-Walkway Clearance' : 'Clear End Walkway (No Island)',
			actual: hasIsland ? `${endWalkwayIn}" (${formatFtIn(endWalkwayFt)})` : `${endWalkwayIn}" open`,
			threshold: `>= ${targetEndWalkwayIn}"`,
			pass: endWalkwayIn >= targetEndWalkwayIn
		}
	]);

	const allChecksPass = $derived(nkbaChecks.every((c) => c.pass));

	// Proportional 2D SVG diagram (viewBox 560 x 320)
	const diagram = $derived.by(() => {
		const maxW = 416;
		const maxH = 204;
		const scale = Math.min(maxW / kitchenWidthFt, maxH / kitchenDepthFt);
		const drawW = kitchenWidthFt * scale;
		const drawH = kitchenDepthFt * scale;
		const x0 = 88 + (maxW - drawW) / 2;
		const y0 = 56 + (maxH - drawH) / 2;
		const wallPx = 4;
		const innerX = x0 + wallPx;
		const innerY = y0 + wallPx;
		const innerW = drawW - wallPx * 2;
		const innerH = drawH - wallPx * 2;

		const counterPx = Math.max(22, Math.min(34, 2.0 * scale));

		// Appliance boxes with generous padding
		const sinkW = Math.min(54, Math.max(40, 3.2 * scale));
		const sinkH = Math.max(15, counterPx - 6);
		const sinkCx = innerX + innerW * 0.52;
		const sinkCy = innerY + counterPx * 0.5;

		const rangeW = Math.max(16, counterPx - 6);
		const rangeH = Math.min(48, Math.max(36, 3.0 * scale));
		const rangeCx = innerX + counterPx * 0.5;
		const rangeCy = innerY + Math.min(innerH - rangeH / 2 - 10, Math.max(counterPx + rangeH / 2 + 12, innerH * 0.6));

		const fridgeW = Math.max(18, Math.min(28, 2.5 * scale));
		const fridgeH = Math.min(50, Math.max(38, 3.2 * scale));
		const fridgeCx = innerX + innerW - fridgeW / 2 - 2;
		const fridgeCy = innerY + Math.min(innerH - fridgeH / 2 - 10, Math.max(counterPx + fridgeH / 2 + 12, innerH * 0.6));

		// Center island box (clamped inside clear room zone so it never overlaps walls)
		const availW = Math.max(24, innerW - counterPx - fridgeW - 20);
		const availH = Math.max(20, innerH - counterPx - 20);
		const rawIslandW = islandLengthFt * scale;
		const rawIslandH = islandDepthFt * scale;
		const islandW = Math.min(rawIslandW, availW);
		const islandH = Math.min(rawIslandH, availH);
		const islandX = innerX + counterPx + (innerW - counterPx - fridgeW - islandW) * 0.5;
		const islandY = innerY + counterPx + (innerH - counterPx - islandH) * 0.5;

		// Anchor triangle vertices at the front edge of each appliance (never over appliance labels)
		const sinkVx = sinkCx;
		const sinkVy = sinkCy + sinkH / 2 + 1;
		const rangeVx = rangeCx + rangeW / 2 + 1;
		const rangeVy = rangeCy;
		const fridgeVx = fridgeCx - fridgeW / 2 - 1;
		const fridgeVy = fridgeCy;

		// Work triangle midpoints for leg labels (offset slightly outward to avoid island/aisle badges)
		const midSR = { x: (sinkVx + rangeVx) / 2 - 16, y: (sinkVy + rangeVy) / 2 + 2 };
		const midFS = { x: (fridgeVx + sinkVx) / 2 + 16, y: (fridgeVy + sinkVy) / 2 + 2 };
		const midRF = {
			x: (rangeVx + fridgeVx) / 2,
			y: hasIsland ? Math.min(innerY + innerH - 12, islandY + islandH + 14) : (rangeVy + fridgeVy) / 2 + 12
		};

		const islandFitsFullLabel = islandW >= 104 && islandH >= 40;
		const islandFitsShortLabel = islandW >= 58 && islandH >= 24;

		return {
			x0,
			y0,
			drawW,
			drawH,
			innerX,
			innerY,
			innerW,
			innerH,
			counterPx,
			sinkW,
			sinkH,
			sinkCx,
			sinkCy,
			rangeW,
			rangeH,
			rangeCx,
			rangeCy,
			fridgeW,
			fridgeH,
			fridgeCx,
			fridgeCy,
			sinkVx,
			sinkVy,
			rangeVx,
			rangeVy,
			fridgeVx,
			fridgeVy,
			islandX,
			islandY,
			islandW,
			islandH,
			islandFitsFullLabel,
			islandFitsShortLabel,
			midSR,
			midRF,
			midFS
		};
	});

	const kitchenReferenceTable = [
		{
			layout: 'Galley',
			size: "8' × 12'",
			area: '96 sq ft',
			aisle: '48" single work corridor',
			island: 'No island (opposing 24" runs)',
			cabinetry: '20 LF / 40 sq ft counter'
		},
		{
			layout: 'L-Shape',
			size: "12' × 12'",
			area: '144 sq ft',
			aisle: '48"+ open floor zone',
			island: 'Optional movable prep cart',
			cabinetry: '20 LF / 40 sq ft counter'
		},
		{
			layout: 'L-Shape + Island',
			size: "18' × 14'",
			area: '252 sq ft',
			aisle: '48" to 51" work aisle',
			island: "8' × 3.5' center island (3 to 4 stools)",
			cabinetry: '28 LF / 84 sq ft counter'
		},
		{
			layout: 'U-Shape',
			size: "14' × 14'",
			area: '196 sq ft',
			aisle: '48" to 60" central work zone',
			island: "Compact 4' × 3' prep island max",
			cabinetry: '34 LF / 68 sq ft counter'
		},
		{
			layout: 'Large Chef Kitchen',
			size: "20' × 16'",
			area: '320 sq ft',
			aisle: '48" to 54" two-cook aisles',
			island: "10' × 4' island + pantry wall",
			cabinetry: '32 LF / 104 sq ft counter'
		}
	];

	const faqs = [
		{
			q: 'What are the NKBA kitchen work triangle rules?',
			a: 'The National Kitchen & Bath Association (NKBA) planning guidelines recommend keeping each leg of the work triangle (sink, cooktop/range, and refrigerator) between 4 feet and 9 feet, with the total sum of all three legs between 13 feet and 26 feet. No major traffic lane should cut directly through the triangle.'
		},
		{
			q: 'How much clearance do I need around a kitchen island?',
			a: 'For a single-cook kitchen, NKBA recommends at least 42 inches of clear work aisle between perimeter countertops and the island edge. For two-cook kitchens or busy family zones, increase the primary work aisle to at least 48 inches. Secondary walkways without appliances should maintain at least 36 inches of clearance.'
		},
		{
			q: 'Can I export my kitchen remodel floor plan to 1/4" = 1\' Blueprint PDF and AutoCAD .DXF?',
			a: 'Yes. TrueDraft CAD exports true-to-scale 1/4" = 1\'-0" vector Blueprint PDFs with dimension chains, cabinet and appliance symbols, layered AutoCAD R12 .DXF files, 3D .OBJ geometry, and .CSV material takeoffs ready for cabinet makers and general contractors.'
		},
		{
			q: 'Do I need a subscription to design a kitchen floor plan?',
			a: 'No. Drafting in 2D, inspecting the 3D cutaway, and using the starter kitchen remodel template are free with zero signup. When you want clean, watermark-free exports, unlock once for $9 (Single Project), $29 (Pro Lifetime), or $79 (Studio, 5 seats) with a 14-day refund guarantee.'
		}
	];

	const relatedLinks = [
		{ href: '/templates', label: 'All 14 Architectural Templates' },
		{ href: '/material-takeoff-calculator', label: 'Material Takeoff Calculator' },
		{ href: '/blueprint-to-3d', label: '2D Blueprint to 3D Cutaway' },
		{ href: '/floor-plan-to-dxf', label: 'Export Floor Plan to .DXF' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Kitchen Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/kitchen-floor-plan-maker',
				description:
					'Free browser kitchen floor plan maker and remodel layout planner. Check NKBA work triangle legs, 42-inch and 48-inch island work aisles, and countertop square footage, then export 1/4"=1\' Blueprint PDFs and AutoCAD .DXF.',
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
						name: 'Kitchen Floor Plan Maker',
						item: 'https://www.truedraftcad.com/kitchen-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Kitchen Floor Plan Maker (NKBA Work Triangle &amp; Island Clearance Calculator) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser kitchen floor plan maker and remodel layout planner. Verify NKBA work triangle legs, 42&quot;/48&quot; island work aisles, and countertop area in 2D/3D, then export 1/4&quot;=1' Blueprint PDF and AutoCAD .DXF."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/kitchen-floor-plan-maker" />
	<meta property="og:title" content="Kitchen Floor Plan Maker | TrueDraft CAD" />
	<meta
		property="og:description"
		content="Draft dimensioned kitchen remodel floor plans in 2D and 3D. Check NKBA work triangle and island clearances live and export 1/4&quot;=1' Blueprint PDFs and AutoCAD .DXF."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/kitchen-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Kitchen Floor Plan Maker | TrueDraft CAD" />
	<meta
		name="twitter:description"
		content="Free kitchen remodel layout planner with NKBA work triangle and island clearance calculator. Export scaled 1/4&quot;=1' PDF and AutoCAD .DXF with zero subscription."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Kitchen Floor Plan Maker</h1>
				<p class="lead">
					Remodel kitchen layouts to the exact inch in 2D and 3D right in your browser. Place
					base cabinets, center islands, appliances, and plumbing or electrical symbols, verify
					aisle clearances, and export true-to-scale <span class="mono">1/4" = 1'-0"</span>
					Blueprint PDFs and layered AutoCAD <span class="mono">.DXF</span> files for cabinet
					quotes and contractor bids.
				</p>
				<div class="actions">
					<a href="/studio?template=kitchen-remodel" class="btn btn-primary"
						>Edit Kitchen Remodel Plan Free</a
					>
					<a href="/studio?template=kitchen-remodel&view=3d" class="btn">Inspect 3D Cutaway</a>
				</div>
				<p class="hero-note">
					Zero signup required to customize cabinets, island dimensions, and openings. One-time
					export licenses start at <span class="mono">$9</span> with zero subscription.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={kitchenPlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>26'-0" × 13'-0"</span>
					<span>338 sq ft</span>
					<span>L-Shape + 8' Island + Pantry &amp; Nook</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: NKBA KITCHEN WORK TRIANGLE & ISLAND AISLE CLEARANCE CALCULATOR -->
		<section class="section">
			<h2>NKBA Kitchen Work Triangle &amp; Island Aisle Clearance Calculator</h2>
			<p class="section-sub">
				Dial in your room width, depth, island dimensions, and work triangle leg lengths to test
				against NKBA reference thresholds for single-cook (<span class="mono">42"</span> aisle)
				and two-cook (<span class="mono">48"</span> aisle) kitchen layouts, plus estimated
				countertop area and perimeter cabinetry run.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="kit-width">Kitchen Width</label>
							<span class="mono ctrl-val">{kitchenWidthFt}'-0"</span>
						</div>
						<input
							id="kit-width"
							type="range"
							min="10"
							max="24"
							step="1"
							bind:value={kitchenWidthFt}
						/>
						<div class="mono range-ticks"><span>10'</span><span>18'</span><span>24'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="kit-depth">Kitchen Depth</label>
							<span class="mono ctrl-val">{kitchenDepthFt}'-0"</span>
						</div>
						<input
							id="kit-depth"
							type="range"
							min="9"
							max="20"
							step="1"
							bind:value={kitchenDepthFt}
						/>
						<div class="mono range-ticks"><span>9'</span><span>14'</span><span>20'</span></div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Center Island</span>
						<div class="seg-row" role="group" aria-label="Center island toggle">
							<button
								type="button"
								class="seg-btn mono"
								class:active={hasIsland}
								onclick={() => (hasIsland = true)}
							>
								Yes (Island)
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={!hasIsland}
								onclick={() => (hasIsland = false)}
							>
								No (L / Galley)
							</button>
						</div>
					</div>

					<div class="ctrl-group slider-group" class:ctrl-disabled={!hasIsland}>
						<div class="ctrl-top">
							<label class="ctrl-label" for="isl-len">Island Length</label>
							<span class="mono ctrl-val"
								>{hasIsland ? formatFtIn(islandLengthFt) : 'Off'}</span
							>
						</div>
						<input
							id="isl-len"
							type="range"
							min="4"
							max="12"
							step="0.5"
							disabled={!hasIsland}
							bind:value={islandLengthFt}
						/>
						<div class="mono range-ticks"><span>4'</span><span>8'</span><span>12'</span></div>
					</div>

					<div class="ctrl-group slider-group" class:ctrl-disabled={!hasIsland}>
						<div class="ctrl-top">
							<label class="ctrl-label" for="isl-depth">Island Depth</label>
							<span class="mono ctrl-val"
								>{hasIsland ? formatFtIn(islandDepthFt) : 'Off'}</span
							>
						</div>
						<input
							id="isl-depth"
							type="range"
							min="2.5"
							max="4.5"
							step="0.5"
							disabled={!hasIsland}
							bind:value={islandDepthFt}
						/>
						<div class="mono range-ticks"><span>2.5'</span><span>3.5'</span><span>4.5'</span></div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Cook Mode (Work Aisle Target)</span>
						<div class="seg-row" role="group" aria-label="Cook mode work aisle target">
							<button
								type="button"
								class="seg-btn mono"
								class:active={cookMode === '1-cook'}
								onclick={() => (cookMode = '1-cook')}
							>
								1 Cook (42")
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={cookMode === '2-cooks'}
								onclick={() => (cookMode = '2-cooks')}
							>
								2 Cooks (48")
							</button>
						</div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="leg-sr">Sink-to-Range Leg</label>
							<span class="mono ctrl-val">{sinkToRangeFt.toFixed(1)}'</span>
						</div>
						<input
							id="leg-sr"
							type="range"
							min="4"
							max="11"
							step="0.5"
							bind:value={sinkToRangeFt}
						/>
						<div class="mono range-ticks"><span>4'</span><span>6.5'</span><span>11'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="leg-rf">Range-to-Fridge Leg</label>
							<span class="mono ctrl-val">{rangeToFridgeFt.toFixed(1)}'</span>
						</div>
						<input
							id="leg-rf"
							type="range"
							min="4"
							max="11"
							step="0.5"
							bind:value={rangeToFridgeFt}
						/>
						<div class="mono range-ticks"><span>4'</span><span>7.5'</span><span>11'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="leg-fs">Fridge-to-Sink Leg</label>
							<span class="mono ctrl-val">{fridgeToSinkFt.toFixed(1)}'</span>
						</div>
						<input
							id="leg-fs"
							type="range"
							min="4"
							max="11"
							step="0.5"
							bind:value={fridgeToSinkFt}
						/>
						<div class="mono range-ticks"><span>4'</span><span>7.0'</span><span>11'</span></div>
					</div>
				</div>

				<!-- OVERALL STATUS BAR -->
				<div
					class="status-banner"
					class:status-pass={allChecksPass}
					class:status-warn={!allChecksPass}
				>
					<div class="status-left">
						<span class="mono status-badge"
							>{allChecksPass ? 'PASS' : 'NEEDS ADJUSTMENT'}</span
						>
						<span class="status-text">
							{#if allChecksPass}
								All 6 NKBA work triangle and aisle clearance guidelines satisfied ({trianglePerimeterFt.toFixed(
									1
								)}' perimeter, {workAisleIn}" primary work aisle).
							{:else}
								One or more triangle legs or island clearances fall outside NKBA reference
								ranges. Review highlighted rows below.
							{/if}
						</span>
					</div>
				</div>

				<!-- LIVE KPI READOUTS -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Work Triangle Perimeter</div>
						<div class="mono kpi-val">{trianglePerimeterFt.toFixed(1)}'</div>
						<div
							class="kpi-sub mono"
							class:sub-warn={trianglePerimeterFt < 13 || trianglePerimeterFt > 26}
						>
							Target 13' to 26' NKBA
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Primary Work Aisle</div>
						<div class="mono kpi-val">{workAisleIn}" ({formatFtIn(workAisleFt)})</div>
						<div class="kpi-sub mono" class:sub-warn={workAisleIn < targetWorkAisleIn}>
							{workAisleIn >= targetWorkAisleIn ? 'PASS' : 'NEEDS ADJUSTMENT'} (min {targetWorkAisleIn}")
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">End-Walkway Clearance</div>
						<div class="mono kpi-val">
							{hasIsland ? `${endWalkwayIn}"` : 'Open'}
						</div>
						<div class="kpi-sub mono" class:sub-warn={endWalkwayIn < targetEndWalkwayIn}>
							{hasIsland ? `Target >= ${targetEndWalkwayIn}" min` : `${endWalkwayIn}" clear span`}
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Est. Countertop &amp; Cabinetry</div>
						<div class="mono kpi-val">{totalCounterSqFt} sq ft</div>
						<div class="kpi-sub mono">{perimeterCabinetryLf} LF perimeter run</div>
					</div>
				</div>

				<!-- LOWER TWO-COLUMN: NKBA CHECKLIST TABLE + PROPORTIONAL 2D DIAGRAM -->
				<div class="calc-lower">
					<div class="calc-pane">
						<h3>NKBA Work Triangle &amp; Clearance Checks</h3>
						<div class="table-scroll">
							<table class="spec-table">
								<thead>
									<tr>
										<th>Guideline</th>
										<th>Your Layout</th>
										<th>NKBA Target</th>
										<th>Status</th>
									</tr>
								</thead>
								<tbody>
									{#each nkbaChecks as row}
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
													{row.pass ? 'PASS' : 'NEEDS ADJUSTMENT'}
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
							<h3>Proportional 2D Kitchen &amp; Triangle Diagram</h3>
							<span class="mono diagram-tag"
								>{kitchenWidthFt}'-0" × {kitchenDepthFt}'-0" ({kitchenAreaSqFt} sq ft)</span
							>
						</div>

						<svg
							viewBox="0 0 560 320"
							class="kitchen-svg"
							role="img"
							aria-label="Proportional 2D kitchen floor plan diagram showing perimeter counters, center island, work aisle clearance, and dashed NKBA work triangle"
						>
							<rect x="0" y="0" width="560" height="320" fill="#F7F7F5" />

							<!-- Top overall width dimension -->
							<line
								x1={diagram.x0}
								y1={diagram.y0 - 20}
								x2={diagram.x0 + diagram.drawW}
								y2={diagram.y0 - 20}
								stroke="#111418"
								stroke-width="1"
							/>
							<line
								x1={diagram.x0}
								y1={diagram.y0 - 26}
								x2={diagram.x0}
								y2={diagram.y0 - 14}
								stroke="#111418"
								stroke-width="1"
							/>
							<line
								x1={diagram.x0 + diagram.drawW}
								y1={diagram.y0 - 26}
								x2={diagram.x0 + diagram.drawW}
								y2={diagram.y0 - 14}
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
								{kitchenWidthFt}'-0" WIDTH
							</text>

							<!-- Left overall depth dimension -->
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
								{kitchenDepthFt}'-0" DEPTH
							</text>

							<!-- Exterior kitchen room shell -->
							<rect
								x={diagram.x0}
								y={diagram.y0}
								width={diagram.drawW}
								height={diagram.drawH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="2.5"
							/>

							<!-- L-Shape 24" perimeter counters (top + left) -->
							<rect
								x={diagram.innerX}
								y={diagram.innerY}
								width={diagram.innerW}
								height={diagram.counterPx}
								fill="#EAECEF"
								stroke="#525B66"
								stroke-width="1"
							/>
							<rect
								x={diagram.innerX}
								y={diagram.innerY + diagram.counterPx}
								width={diagram.counterPx}
								height={diagram.innerH - diagram.counterPx}
								fill="#EAECEF"
								stroke="#525B66"
								stroke-width="1"
							/>

							<!-- Sink box on top counter -->
							<rect
								x={diagram.sinkCx - diagram.sinkW / 2}
								y={diagram.sinkCy - diagram.sinkH / 2}
								width={diagram.sinkW}
								height={diagram.sinkH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="1.2"
							/>
							<text
								x={diagram.sinkCx}
								y={diagram.sinkCy + 3}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8.5"
								font-weight="700"
								fill="#111418"
							>
								SINK
							</text>

							<!-- Range box on left counter -->
							<rect
								x={diagram.rangeCx - diagram.rangeW / 2}
								y={diagram.rangeCy - diagram.rangeH / 2}
								width={diagram.rangeW}
								height={diagram.rangeH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="1.2"
							/>
							<text
								x={diagram.rangeCx}
								y={diagram.rangeCy + 3}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8"
								font-weight="700"
								fill="#111418"
								transform={`rotate(-90 ${diagram.rangeCx} ${diagram.rangeCy})`}
							>
								RANGE
							</text>

							<!-- Refrigerator box on right wall -->
							<rect
								x={diagram.fridgeCx - diagram.fridgeW / 2}
								y={diagram.fridgeCy - diagram.fridgeH / 2}
								width={diagram.fridgeW}
								height={diagram.fridgeH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="1.2"
							/>
							<text
								x={diagram.fridgeCx}
								y={diagram.fridgeCy + 3}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8"
								font-weight="700"
								fill="#111418"
								transform={`rotate(-90 ${diagram.fridgeCx} ${diagram.fridgeCy})`}
							>
								FRIDGE
							</text>

							<!-- Center Island (when toggled on) -->
							{#if hasIsland}
								<rect
									x={diagram.islandX}
									y={diagram.islandY}
									width={diagram.islandW}
									height={diagram.islandH}
									fill="#F8FAFC"
									stroke="#111418"
									stroke-width="1.5"
								/>
								{#if diagram.islandFitsFullLabel}
									<text
										x={diagram.islandX + diagram.islandW / 2}
										y={diagram.islandY + diagram.islandH / 2 - 2}
										text-anchor="middle"
										font-family="JetBrains Mono, monospace"
										font-size="9.5"
										font-weight="700"
										fill="#111418"
									>
										ISLAND
									</text>
									<text
										x={diagram.islandX + diagram.islandW / 2}
										y={diagram.islandY + diagram.islandH / 2 + 11}
										text-anchor="middle"
										font-family="JetBrains Mono, monospace"
										font-size="8.5"
										fill="#525B66"
									>
										{formatFtIn(islandLengthFt)} × {formatFtIn(islandDepthFt)}
									</text>
								{:else if diagram.islandFitsShortLabel}
									<text
										x={diagram.islandX + diagram.islandW / 2}
										y={diagram.islandY + diagram.islandH / 2 + 3}
										text-anchor="middle"
										font-family="JetBrains Mono, monospace"
										font-size="8.5"
										font-weight="700"
										fill="#111418"
									>
										ISLAND
									</text>
								{/if}

								<!-- Work aisle vertical dimension indicator between top counter and island -->
								{#if diagram.islandY - (diagram.innerY + diagram.counterPx) >= 20}
									<line
										x1={diagram.islandX + diagram.islandW * 0.5}
										y1={diagram.innerY + diagram.counterPx + 2}
										x2={diagram.islandX + diagram.islandW * 0.5}
										y2={diagram.islandY - 2}
										stroke={workAisleIn >= targetWorkAisleIn ? '#1D4ED8' : '#B45309'}
										stroke-width="1.2"
									/>
									<rect
										x={diagram.islandX + diagram.islandW * 0.5 - 32}
										y={(diagram.innerY + diagram.counterPx + diagram.islandY) / 2 - 7}
										width="64"
										height="14"
										rx="2"
										fill="#FFFFFF"
										stroke={workAisleIn >= targetWorkAisleIn ? '#BFDBFE' : '#FCD34D'}
										stroke-width="1"
									/>
									<text
										x={diagram.islandX + diagram.islandW * 0.5}
										y={(diagram.innerY + diagram.counterPx + diagram.islandY) / 2 + 3}
										text-anchor="middle"
										font-family="JetBrains Mono, monospace"
										font-size="8.5"
										font-weight="700"
										fill={workAisleIn >= targetWorkAisleIn ? '#1D4ED8' : '#B45309'}
									>
										{workAisleIn}" AISLE
									</text>
								{/if}
							{/if}

							<!-- Dashed Cobalt NKBA Work Triangle -->
							<polygon
								points={`${diagram.sinkVx},${diagram.sinkVy} ${diagram.rangeVx},${diagram.rangeVy} ${diagram.fridgeVx},${diagram.fridgeVy}`}
								fill="none"
								stroke="#1D4ED8"
								stroke-width="1.6"
								stroke-dasharray="5 4"
							/>

							<!-- Triangle vertices at appliance front edges -->
							<circle cx={diagram.sinkVx} cy={diagram.sinkVy} r="3" fill="#1D4ED8" />
							<circle cx={diagram.rangeVx} cy={diagram.rangeVy} r="3" fill="#1D4ED8" />
							<circle cx={diagram.fridgeVx} cy={diagram.fridgeVy} r="3" fill="#1D4ED8" />

							<!-- Triangle leg length pills -->
							<g>
								<rect
									x={diagram.midSR.x - 19}
									y={diagram.midSR.y - 8}
									width="38"
									height="15"
									rx="2"
									fill="#EFF6FF"
									stroke="#1D4ED8"
									stroke-width="1"
								/>
								<text
									x={diagram.midSR.x}
									y={diagram.midSR.y + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="9"
									font-weight="700"
									fill="#1D4ED8"
								>
									{sinkToRangeFt.toFixed(1)}'
								</text>
							</g>

							<g>
								<rect
									x={diagram.midFS.x - 19}
									y={diagram.midFS.y - 8}
									width="38"
									height="15"
									rx="2"
									fill="#EFF6FF"
									stroke="#1D4ED8"
									stroke-width="1"
								/>
								<text
									x={diagram.midFS.x}
									y={diagram.midFS.y + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="9"
									font-weight="700"
									fill="#1D4ED8"
								>
									{fridgeToSinkFt.toFixed(1)}'
								</text>
							</g>

							<g>
								<rect
									x={diagram.midRF.x - 19}
									y={diagram.midRF.y - 8}
									width="38"
									height="15"
									rx="2"
									fill="#EFF6FF"
									stroke="#1D4ED8"
									stroke-width="1"
								/>
								<text
									x={diagram.midRF.x}
									y={diagram.midRF.y + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="9"
									font-weight="700"
									fill="#1D4ED8"
								>
									{rangeToFridgeFt.toFixed(1)}'
								</text>
							</g>

							<!-- Bottom status legend inside SVG margin -->
							<text
								x="280"
								y="302"
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="10"
								fill="#525B66"
							>
								TRIANGLE: {trianglePerimeterFt.toFixed(1)}' · WORK AISLE: {workAisleIn}" · END WALKWAY: {hasIsland
									? `${endWalkwayIn}"`
									: 'OPEN'}
							</text>
						</svg>

						<div class="calc-cta-row">
							<a href="/studio?template=kitchen-remodel" class="btn btn-primary btn-sm"
								>Open Kitchen Remodel Template in Studio</a
							>
							<a href="/studio?template=blank" class="btn btn-sm">Start Blank Kitchen Grid</a>
						</div>
					</div>
				</div>
			</div>

			<div class="code-notice">
				<strong>Conceptual Drafting &amp; NKBA Planning Notice:</strong> Work triangle and aisle
				clearance checks reflect general NKBA Kitchen Planning Guidelines for conceptual space
				planning. Countertop surface area and cabinetry linear feet are planning estimates and do
				not deduct custom appliance cutouts, overhangs, or backsplash runs. Confirm electrical
				GFCI/dedicated circuits, range ventilation, plumbing rough-ins, and local building code
				requirements with a licensed contractor or kitchen designer before ordering cabinetry.
			</div>
		</section>

		<!-- COMMON US KITCHEN LAYOUT DIMENSIONS REFERENCE TABLE -->
		<section class="section">
			<h2>Common US Kitchen Layout Dimensions Reference</h2>
			<p class="section-sub">
				Standard residential kitchen footprints compared by aisle width, island allowance, and
				approximate cabinetry and countertop coverage.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Layout Style</th>
							<th>Typical Footprint</th>
							<th>Floor Area</th>
							<th>Work Aisle</th>
							<th>Island Allowance</th>
							<th>Est. Cabinetry / Counter</th>
						</tr>
					</thead>
					<tbody>
						{#each kitchenReferenceTable as row}
							<tr>
								<td class="cell-strong">{row.layout}</td>
								<td class="mono cell-accent">{row.size}</td>
								<td class="mono cell-strong">{row.area}</td>
								<td class="mono">{row.aisle}</td>
								<td>{row.island}</td>
								<td class="mono">{row.cabinetry}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- HONEST ONE-TIME PRICING STRIP -->
		<section class="pricing-strip">
			<div class="pricing-copy">
				<h2>Plan your kitchen remodel free. Export blueprints once.</h2>
				<p>
					No recurring CAD subscription. Unlock clean <span class="mono">1/4" = 1'-0"</span> vector
					<span class="mono">.PDF</span> sheets, layered AutoCAD <span class="mono">.DXF</span>, 3D
					<span class="mono">.OBJ</span>, and <span class="mono">.CSV</span> material takeoffs with
					a one-time license: <span class="mono">$9</span> Single Project,
					<span class="mono">$29</span> Pro Lifetime, or <span class="mono">$79</span> Studio (5
					seats). Backed by our <a href="/refunds" class="inline-link">14-day refund guarantee</a>
					and <a href="/open-source" class="inline-link">AGPL-3.0 open-source</a> code.
				</p>
			</div>
			<div class="pricing-actions">
				<a href="/studio?template=kitchen-remodel" class="btn btn-primary"
					>Edit Kitchen Remodel Plan Free</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Kitchen Floor Plan &amp; Remodel Drafting FAQ</h2>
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

	.ctrl-disabled {
		opacity: 0.45;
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

	.slider-group input[type='range']:disabled {
		cursor: not-allowed;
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
		font-size: 12.5px;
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

	.kitchen-svg {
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
