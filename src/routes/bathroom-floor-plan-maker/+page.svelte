<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const bathTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'primary-bath') ?? STARTER_TEMPLATES[0];
	const bathPlan = bathTemplate.build();

	type VanityOption = 'single-36' | 'double-60' | 'double-72';
	type WetZoneOption = 'alcove-tub' | 'walkin-shower' | 'tub-and-shower';

	let roomWidthFt = $state(11);
	let roomDepthFt = $state(9);
	let ceilingHeightFt = $state<8 | 9 | 10>(9);
	let vanityConfig = $state<VanityOption>('double-60');
	let wetZone = $state<WetZoneOption>('tub-and-shower');
	let toiletBayIn = $state<30 | 36>(36);

	function formatFtIn(feetVal: number): string {
		const sign = feetVal < 0 ? '-' : '';
		const totalIn = Math.round(Math.abs(feetVal) * 12);
		const ft = Math.floor(totalIn / 12);
		const rem = totalIn % 12;
		return `${sign}${ft}'-${rem}"`;
	}

	const vanityWidthIn = $derived(
		vanityConfig === 'single-36' ? 36 : vanityConfig === 'double-60' ? 60 : 72
	);
	const vanityLabel = $derived(
		vanityConfig === 'single-36'
			? 'Single 36"'
			: vanityConfig === 'double-60'
				? 'Double 60"'
				: 'Double 72"'
	);
	const sinkCount = $derived(vanityConfig === 'single-36' ? 1 : 2);

	const wetZoneSpec = $derived.by(() => {
		if (wetZone === 'alcove-tub') {
			return {
				label: '30x60 Alcove Tub',
				widthIn: 60,
				depthIn: 30,
				wallPerimeterFt: 10,
				fixtureCount: 1
			};
		}
		if (wetZone === 'walkin-shower') {
			return {
				label: '36x48 Walk-In Shower',
				widthIn: 48,
				depthIn: 36,
				wallPerimeterFt: 10,
				fixtureCount: 1
			};
		}
		return {
			label: 'Separate Tub + 36x48 Shower',
			widthIn: 108,
			depthIn: 36,
			wallPerimeterFt: 16,
			fixtureCount: 2
		};
	});

	const floorAreaSqFt = $derived(Math.round(roomWidthFt * roomDepthFt));
	const roomWidthIn = $derived(Math.round(roomWidthFt * 12));
	const roomDepthIn = $derived(Math.round(roomDepthFt * 12));

	// Opposing-wall fixture fit:
	// North wall: Vanity (21" deep) + Toilet bay (28" front projection)
	// South wall: Wet zone (30" tub depth or 36" shower depth)
	const vanityToiletRunIn = $derived(vanityWidthIn + toiletBayIn);
	const frontClearanceIn = $derived(roomDepthIn - 28 - wetZoneSpec.depthIn);

	// Exhaust fan CFM per ASHRAE 62.2 / IRC M1505
	const continuousCfm = $derived(Math.max(50, Math.ceil(floorAreaSqFt)));
	const intermittentCfm = $derived(
		floorAreaSqFt <= 80 ? 80 : floorAreaSqFt <= 110 ? 110 : Math.ceil(floorAreaSqFt / 10) * 10
	);

	// Tile + backer board + moisture-resistant drywall estimates
	const wetWallHeightFt = $derived(Math.min(ceilingHeightFt, 8));
	const wetWallSqFt = $derived(Math.round(wetZoneSpec.wallPerimeterFt * wetWallHeightFt));
	const netTileSqFt = $derived(floorAreaSqFt + wetWallSqFt);
	const grossTileSqFt = $derived(Math.ceil(netTileSqFt * 1.15));

	const cementBoardSheets = $derived(Math.ceil((wetWallSqFt * 1.1) / 32));
	const grossWallAndCeilingSqFt = $derived(
		2 * (roomWidthFt + roomDepthFt) * ceilingHeightFt + floorAreaSqFt
	);
	const mrDrywallSqFt = $derived(Math.max(32, grossWallAndCeilingSqFt - wetWallSqFt));
	const mrDrywallSheets = $derived(Math.ceil((mrDrywallSqFt * 1.1) / 32));

	const totalPlumbingFixtures = $derived(sinkCount + 1 + wetZoneSpec.fixtureCount);
	const gfciOutlets = $derived(sinkCount === 2 ? 2 : 1);

	const checks = $derived([
		{
			metric: 'Vanity + Toilet Wall Fit',
			actual: `${vanityToiletRunIn}" needed vs ${roomWidthIn}" room width`,
			threshold: `<= ${roomWidthIn}"`,
			pass: vanityToiletRunIn <= roomWidthIn
		},
		{
			metric: 'Wet-Zone Width Fit',
			actual: `${wetZoneSpec.widthIn}" needed vs ${roomWidthIn}" room width`,
			threshold: `<= ${roomWidthIn}"`,
			pass: wetZoneSpec.widthIn <= roomWidthIn
		},
		{
			metric: 'IRC Front Fixture Clearance',
			actual: `${frontClearanceIn}" clear aisle`,
			threshold: '>= 21" IRC min',
			pass: frontClearanceIn >= 21
		},
		{
			metric: 'NKBA Front Fixture Clearance',
			actual: `${frontClearanceIn}" clear aisle`,
			threshold: '>= 24" NKBA rec',
			pass: frontClearanceIn >= 24
		},
		{
			metric: 'Toilet Bay Width',
			actual: `${toiletBayIn}" bay (${toiletBayIn / 2}" to centerline)`,
			threshold: '30" IRC / 36" NKBA',
			pass: toiletBayIn >= 36
		}
	]);

	const allChecksPass = $derived(checks.every((c) => c.pass));
	const ircCorePass = $derived(
		vanityToiletRunIn <= roomWidthIn && wetZoneSpec.widthIn <= roomWidthIn && frontClearanceIn >= 21
	);

	// Proportional 2D Bathroom SVG Diagram (viewBox 560 x 320)
	const diagram = $derived.by(() => {
		const maxW = 416;
		const maxH = 204;
		const scale = Math.min(maxW / roomWidthFt, maxH / roomDepthFt);
		const drawW = roomWidthFt * scale;
		const drawH = roomDepthFt * scale;
		const x0 = 88 + (maxW - drawW) / 2;
		const y0 = 54 + (maxH - drawH) / 2;
		const wallPx = 4;
		const innerX = x0 + wallPx;
		const innerY = y0 + wallPx;
		const innerW = drawW - wallPx * 2;
		const innerH = drawH - wallPx * 2;

		const pxPerIn = scale / 12;

		// Top wall: Vanity (left) + Toilet bay (right)
		const vanityW = Math.min(innerW * 0.68, Math.max(36, vanityWidthIn * pxPerIn));
		const vanityH = Math.min(innerH * 0.34, Math.max(20, 21 * pxPerIn));
		const toiletW = Math.min(innerW - vanityW - 4, Math.max(28, toiletBayIn * pxPerIn));
		const toiletH = Math.min(innerH * 0.38, Math.max(24, 28 * pxPerIn));
		const toiletX = innerX + innerW - toiletW;

		// Bottom wall: Wet zone
		const wetH = Math.min(innerH * 0.44, Math.max(26, wetZoneSpec.depthIn * pxPerIn));
		const wetY = innerY + innerH - wetH;

		const hasBoth = wetZone === 'tub-and-shower';
		const tubW = hasBoth
			? Math.min(innerW * 0.56, Math.max(44, 60 * pxPerIn))
			: Math.min(innerW, Math.max(44, wetZoneSpec.widthIn * pxPerIn));
		const showerW = hasBoth ? Math.max(36, Math.min(innerW - tubW - 2, 48 * pxPerIn)) : 0;

		const aisleTop = innerY + Math.max(vanityH, toiletH);
		const aisleBottom = wetY;
		const aislePx = Math.max(0, aisleBottom - aisleTop);
		const aisleMidY = (aisleTop + aisleBottom) / 2;

		return {
			x0,
			y0,
			drawW,
			drawH,
			innerX,
			innerY,
			innerW,
			innerH,
			vanityW,
			vanityH,
			toiletX,
			toiletW,
			toiletH,
			wetY,
			wetH,
			hasBoth,
			tubW,
			showerW,
			aisleTop,
			aisleBottom,
			aislePx,
			aisleMidY
		};
	});

	const bathReferenceTable = [
		{
			type: 'Powder Room (Half Bath)',
			size: "3'-6\" × 6'-0\"",
			area: '21 sq ft',
			vanity: '24" pedestal or vanity',
			wetZone: 'None (WC + lavatory)',
			fan: '50 CFM continuous / 80 CFM'
		},
		{
			type: 'Standard Hall Bath',
			size: "5'-0\" × 8'-0\"",
			area: '40 sq ft',
			vanity: '30" to 36" single vanity',
			wetZone: '30" × 60" alcove tub/shower',
			fan: '50 CFM continuous / 80 CFM'
		},
		{
			type: 'Three-Quarter Guest Bath',
			size: "6'-0\" × 9'-0\"",
			area: '54 sq ft',
			vanity: '36" to 48" single vanity',
			wetZone: '36" × 48" walk-in shower',
			fan: '55 CFM continuous / 80 CFM'
		},
		{
			type: 'Primary Bath (Double Vanity)',
			size: "11'-0\" × 9'-0\"",
			area: '99 sq ft',
			vanity: '60" double vanity',
			wetZone: 'Tub + 36" × 48" shower',
			fan: '100 CFM continuous / 110 CFM'
		},
		{
			type: 'Primary Suite + Private WC',
			size: "16'-0\" × 10'-6\"",
			area: '168 sq ft',
			vanity: '72" double vanity + linen',
			wetZone: 'Freestanding tub + shower + WC',
			fan: '170 CFM or dual 110 CFM'
		}
	];

	const faqs = [
		{
			q: 'What are the IRC and NKBA minimum toilet clearance rules?',
			a: 'Under IRC Section R307.1, a water closet requires at least 15 inches from its centerline to any side wall, vanity, or fixture (30 inches total compartment width) and at least 21 inches of clear floor space in front of the bowl. NKBA Bathroom Planning Guidelines recommend increasing side clearance to 18 inches each side (36 inches total) and at least 24 to 30 inches of front clearance.'
		},
		{
			q: 'How much tile and cement backer board should I order for a bathroom remodel?',
			a: 'Measure total floor area plus all wet-zone shower or tub surround walls up to the tile stop height (typically 8 feet or full ceiling height), then add 15% waste for cuts, niches, and breakage. For cement backer board and moisture-resistant drywall, divide net square footage by 32 sq ft per 4x8 sheet and add 10% for framing waste.'
		},
		{
			q: 'What exhaust fan CFM size is required for a US bathroom?',
			a: 'IRC Section M1505 and ASHRAE 62.2 require local mechanical exhaust rated at a minimum of 50 CFM intermittent (or 20 CFM continuous) for standard bathrooms, while industry best practice sizes fans at 1 CFM per square foot for bathrooms over 50 sq ft, typically stepping up to 80 to 110 CFM intermittent units vented directly outdoors.'
		},
		{
			q: 'Can I export my bathroom layout to scaled Blueprint PDF and AutoCAD .DXF?',
			a: 'Yes. TrueDraft CAD exports true-to-scale vector Blueprint PDFs on Letter, Tabloid 11x17, and Arch D 24x36 sheets, layered AutoCAD R12 .DXF files with AIA layers (including A-WALL, A-WALL-INTR, A-DOOR, A-GLAZ, A-ELEC, A-PLMB, A-FURN, A-AREA, and A-ANNO-DIMS), watertight stacked 3D .OBJ meshes, SVG, and CSV material takeoffs.'
		},
		{
			q: 'Is TrueDraft CAD free to try without a subscription?',
			a: 'Yes. You can draft in 2D and 3D on your first visit with zero signup, including 1 free AI sketch trace and watermarked blueprint previews. When you need clean exports, choose a one-time license: $9 Single Project Pack, $29 Pro Lifetime, or $79 Studio & Contractor (5 seats), backed by a 14-day refund guarantee.'
		}
	];

	const relatedLinks = [
		{ href: '/templates', label: 'All 14 Architectural Templates' },
		{ href: '/kitchen-floor-plan-maker', label: 'Kitchen Floor Plan Maker' },
		{ href: '/material-takeoff-calculator', label: 'Material Takeoff Calculator' },
		{ href: '/floor-plan-to-dxf', label: 'Export Floor Plan to .DXF' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Bathroom Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/bathroom-floor-plan-maker',
				description:
					'Browser-native bathroom floor plan maker with an interactive US NKBA and IRC clearance checker, exhaust fan CFM calculator, and wet-zone tile and backer board takeoff estimator.',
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
						name: 'Bathroom Floor Plan Maker',
						item: 'https://www.truedraftcad.com/bathroom-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Bathroom Floor Plan Maker (NKBA &amp; IRC Clearance + Tile Takeoff Calculator) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser bathroom floor plan maker and remodel layout tool. Check IRC and NKBA fixture clearances, exhaust fan CFM, wet-zone tile, and cement board sheets, then export scaled PDF and AutoCAD .DXF."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/bathroom-floor-plan-maker" />
	<meta property="og:title" content="Bathroom Floor Plan Maker | TrueDraft CAD" />
	<meta
		property="og:description"
		content="Draft dimensioned bathroom floor plans in 2D and 3D. Verify IRC and NKBA fixture clearances, exhaust fan CFM, and wet-zone material takeoffs with zero subscription."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/bathroom-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Bathroom Floor Plan Maker | TrueDraft CAD" />
	<meta
		name="twitter:description"
		content="Free bathroom floor plan maker with NKBA and IRC clearance checker, exhaust fan CFM sizing, and wet-zone tile takeoff."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Bathroom Floor Plan Maker</h1>
				<p class="lead">
					Lay out primary baths, hall baths, and powder rooms to the exact inch in 2D and 3D right
					in your browser. Place single or double vanities, walk-in showers, alcove or freestanding
					tubs, and plumbing symbols, verify NKBA and IRC fixture clearances, and export
					true-to-scale vector Blueprint PDFs and layered AutoCAD <span class="mono">.DXF</span>
					drawings.
				</p>
				<div class="actions">
					<a href="/studio?template=primary-bath" class="btn btn-primary"
						>Open Primary Bathroom in Studio</a
					>
					<a href="/studio?template=blank" class="btn">Start Blank Bathroom Plan</a>
				</div>
				<p class="hero-note">
					Free first-visit drafting with 1 free AI sketch trace and watermarked previews. One-time
					export licenses start at <span class="mono">$9</span> with zero subscription.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={bathPlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>16'-0" × 10'-6"</span>
					<span>168 sq ft</span>
					<span>Double Vanity, Tub, Walk-In Shower &amp; Private WC</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: US NKBA / IRC BATHROOM CLEARANCE & WET-ZONE TAKEOFF CALCULATOR -->
		<section class="section">
			<h2>US NKBA &amp; IRC Bathroom Clearance and Wet-Zone Takeoff Calculator</h2>
			<p class="section-sub">
				Enter your room width, depth, ceiling height, vanity size, and wet-zone fixtures to test
				IRC minimum (<span class="mono">21"</span> front / <span class="mono">30"</span> toilet
				bay) and NKBA recommended (<span class="mono">24"</span> front /
				<span class="mono">36"</span> toilet bay) clearances alongside exhaust fan CFM, tile, and
				backer board estimates.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="bath-width">Room Width</label>
							<span class="mono ctrl-val">{formatFtIn(roomWidthFt)}</span>
						</div>
						<input
							id="bath-width"
							type="range"
							min="5"
							max="18"
							step="0.5"
							bind:value={roomWidthFt}
						/>
						<div class="mono range-ticks"><span>5'</span><span>11'</span><span>18'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="bath-depth">Room Depth</label>
							<span class="mono ctrl-val">{formatFtIn(roomDepthFt)}</span>
						</div>
						<input
							id="bath-depth"
							type="range"
							min="5"
							max="16"
							step="0.5"
							bind:value={roomDepthFt}
						/>
						<div class="mono range-ticks"><span>5'</span><span>9'</span><span>16'</span></div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Ceiling Height</span>
						<div class="seg-row" role="group" aria-label="Ceiling height">
							{#each [8, 9, 10] as h}
								<button
									type="button"
									class="seg-btn mono"
									class:active={ceilingHeightFt === h}
									onclick={() => (ceilingHeightFt = h as 8 | 9 | 10)}
								>
									{h}'-0"
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Vanity Configuration</span>
						<div class="seg-row" role="group" aria-label="Vanity configuration">
							<button
								type="button"
								class="seg-btn mono"
								class:active={vanityConfig === 'single-36'}
								onclick={() => (vanityConfig = 'single-36')}
							>
								Single 36"
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={vanityConfig === 'double-60'}
								onclick={() => (vanityConfig = 'double-60')}
							>
								Double 60"
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={vanityConfig === 'double-72'}
								onclick={() => (vanityConfig = 'double-72')}
							>
								Double 72"
							</button>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Wet Zone</span>
						<div class="seg-row seg-wrap" role="group" aria-label="Wet zone configuration">
							<button
								type="button"
								class="seg-btn mono"
								class:active={wetZone === 'alcove-tub'}
								onclick={() => (wetZone = 'alcove-tub')}
							>
								30x60 Tub
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={wetZone === 'walkin-shower'}
								onclick={() => (wetZone = 'walkin-shower')}
							>
								36x48 Shower
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={wetZone === 'tub-and-shower'}
								onclick={() => (wetZone = 'tub-and-shower')}
							>
								Tub + Shower
							</button>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Toilet Bay Width</span>
						<div class="seg-row" role="group" aria-label="Toilet bay width">
							<button
								type="button"
								class="seg-btn mono"
								class:active={toiletBayIn === 30}
								onclick={() => (toiletBayIn = 30)}
							>
								30" IRC Min
							</button>
							<button
								type="button"
								class="seg-btn mono"
								class:active={toiletBayIn === 36}
								onclick={() => (toiletBayIn = 36)}
							>
								36" NKBA Rec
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
							{allChecksPass ? 'PASS' : ircCorePass ? 'IRC MIN / CHECK NKBA' : 'NEEDS ADJUSTMENT'}
						</span>
						<span class="status-text">
							{#if allChecksPass}
								All IRC minimum and NKBA recommended clearances satisfied ({frontClearanceIn}" front
								aisle, {toiletBayIn}" toilet bay, {floorAreaSqFt} sq ft floor area).
							{:else if ircCorePass}
								Meets IRC baseline clearances ({frontClearanceIn}" front aisle), but falls below
								NKBA recommended spacing on one or more items below.
							{:else}
								Fixture run or front clearance exceeds the current {formatFtIn(roomWidthFt)} ×
								{formatFtIn(roomDepthFt)} envelope. Increase room size or choose a compact fixture
								set.
							{/if}
						</span>
					</div>
				</div>

				<!-- LIVE KPI READOUTS -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Floor Area &amp; Exhaust Fan</div>
						<div class="mono kpi-val">{floorAreaSqFt} sq ft</div>
						<div class="kpi-sub mono">
							Fan: {continuousCfm} CFM cont. / {intermittentCfm} CFM int.
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Floor + Wet-Wall Tile (+15%)</div>
						<div class="mono kpi-val">{grossTileSqFt} sq ft</div>
						<div class="kpi-sub mono">{netTileSqFt} sq ft net ({wetWallSqFt} wet wall)</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Board Sheets (4x8, +10%)</div>
						<div class="mono kpi-val">{cementBoardSheets} CB / {mrDrywallSheets} MR</div>
						<div class="kpi-sub mono">Cement board + MR drywall</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Plumbing &amp; GFCI Rough-In</div>
						<div class="mono kpi-val">{totalPlumbingFixtures} fixtures</div>
						<div class="kpi-sub mono">20A GFCI circuit · {gfciOutlets} basin GFCI</div>
					</div>
				</div>

				<!-- LOWER TWO-COLUMN: IRC/NKBA CHECKLIST + PROPORTIONAL 2D DIAGRAM -->
				<div class="calc-lower">
					<div class="calc-pane">
						<h3>IRC &amp; NKBA Clearance Checks</h3>
						<div class="table-scroll">
							<table class="spec-table">
								<thead>
									<tr>
										<th>Check</th>
										<th>Your Layout</th>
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
							<h3>Proportional 2D Bathroom Zone Diagram</h3>
							<span class="mono diagram-tag"
								>{formatFtIn(roomWidthFt)} × {formatFtIn(roomDepthFt)} ({floorAreaSqFt} sq ft)</span
							>
						</div>

						<svg
							viewBox="0 0 560 320"
							class="plan-svg"
							role="img"
							aria-label="Proportional 2D bathroom clearance diagram showing vanity, toilet bay, opposing wet zone, and clear front aisle"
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
								{formatFtIn(roomWidthFt)} WIDTH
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
								{formatFtIn(roomDepthFt)} DEPTH
							</text>

							<!-- Room shell -->
							<rect
								x={diagram.x0}
								y={diagram.y0}
								width={diagram.drawW}
								height={diagram.drawH}
								fill="#FFFFFF"
								stroke="#111418"
								stroke-width="2.5"
							/>

							<!-- Vanity -->
							<rect
								x={diagram.innerX}
								y={diagram.innerY}
								width={diagram.vanityW}
								height={diagram.vanityH}
								fill="#EAECEF"
								stroke="#111418"
								stroke-width="1.2"
							/>
							<text
								x={diagram.innerX + diagram.vanityW / 2}
								y={diagram.innerY + diagram.vanityH / 2 + 3}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8.5"
								font-weight="700"
								fill="#111418"
							>
								{vanityLabel.toUpperCase()}
							</text>

							<!-- Toilet bay -->
							<rect
								x={diagram.toiletX}
								y={diagram.innerY}
								width={diagram.toiletW}
								height={diagram.toiletH}
								fill="#F8FAFC"
								stroke={toiletBayIn >= 36 ? '#1D4ED8' : '#B45309'}
								stroke-width="1.2"
								stroke-dasharray="3 2"
							/>
							<text
								x={diagram.toiletX + diagram.toiletW / 2}
								y={diagram.innerY + diagram.toiletH / 2 + 3}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="8.5"
								font-weight="700"
								fill="#111418"
							>
								WC {toiletBayIn}"
							</text>

							<!-- Wet zone -->
							{#if diagram.hasBoth}
								<rect
									x={diagram.innerX}
									y={diagram.wetY}
									width={diagram.tubW}
									height={diagram.wetH}
									fill="#EFF6FF"
									stroke="#1D4ED8"
									stroke-width="1.3"
								/>
								<text
									x={diagram.innerX + diagram.tubW / 2}
									y={diagram.wetY + diagram.wetH / 2 + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="8.5"
									font-weight="700"
									fill="#1D4ED8"
								>
									TUB 30×60
								</text>
								<rect
									x={diagram.innerX + diagram.innerW - diagram.showerW}
									y={diagram.wetY}
									width={diagram.showerW}
									height={diagram.wetH}
									fill="#EFF6FF"
									stroke="#1D4ED8"
									stroke-width="1.3"
								/>
								<text
									x={diagram.innerX + diagram.innerW - diagram.showerW / 2}
									y={diagram.wetY + diagram.wetH / 2 + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="8.5"
									font-weight="700"
									fill="#1D4ED8"
								>
									SHOWER
								</text>
							{:else}
								<rect
									x={diagram.innerX}
									y={diagram.wetY}
									width={diagram.tubW}
									height={diagram.wetH}
									fill="#EFF6FF"
									stroke="#1D4ED8"
									stroke-width="1.3"
								/>
								<text
									x={diagram.innerX + diagram.tubW / 2}
									y={diagram.wetY + diagram.wetH / 2 + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="9"
									font-weight="700"
									fill="#1D4ED8"
								>
									{wetZone === 'alcove-tub' ? 'ALCOVE TUB 30×60' : 'WALK-IN SHOWER 36×48'}
								</text>
							{/if}

							<!-- Front clearance indicator -->
							{#if diagram.aislePx >= 18}
								<line
									x1={diagram.innerX + diagram.innerW * 0.5}
									y1={diagram.aisleTop + 2}
									x2={diagram.innerX + diagram.innerW * 0.5}
									y2={diagram.aisleBottom - 2}
									stroke={frontClearanceIn >= 24 ? '#1D4ED8' : '#B45309'}
									stroke-width="1.2"
								/>
								<rect
									x={diagram.innerX + diagram.innerW * 0.5 - 48}
									y={diagram.aisleMidY - 8}
									width="96"
									height="16"
									rx="2"
									fill="#FFFFFF"
									stroke={frontClearanceIn >= 24 ? '#BFDBFE' : '#FCD34D'}
									stroke-width="1"
								/>
								<text
									x={diagram.innerX + diagram.innerW * 0.5}
									y={diagram.aisleMidY + 3}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="8.5"
									font-weight="700"
									fill={frontClearanceIn >= 24 ? '#1D4ED8' : '#B45309'}
								>
									{frontClearanceIn}" CLEAR AISLE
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
								AREA: {floorAreaSqFt} SQ FT · FAN: {intermittentCfm} CFM · TILE (+15%): {grossTileSqFt} SQ FT
							</text>
						</svg>

						<div class="calc-cta-row">
							<a href="/studio?template=primary-bath" class="btn btn-primary btn-sm"
								>Open Primary Bathroom in Studio</a
							>
							<a href="/studio?template=blank" class="btn btn-sm">Start Blank Bathroom Plan</a>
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

		<!-- COMMON US BATHROOM DIMENSIONS REFERENCE TABLE -->
		<section class="section">
			<h2>Common US Bathroom Layout Dimensions Reference</h2>
			<p class="section-sub">
				Standard residential bathroom footprints compared by vanity size, wet-zone fixtures, and
				typical ASHRAE 62.2 / IRC exhaust fan capacity.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Bathroom Type</th>
							<th>Typical Footprint</th>
							<th>Floor Area</th>
							<th>Vanity Allowance</th>
							<th>Wet Zone</th>
							<th>Exhaust Fan</th>
						</tr>
					</thead>
					<tbody>
						{#each bathReferenceTable as row}
							<tr>
								<td class="cell-strong">{row.type}</td>
								<td class="mono cell-accent">{row.size}</td>
								<td class="mono cell-strong">{row.area}</td>
								<td>{row.vanity}</td>
								<td>{row.wetZone}</td>
								<td class="mono">{row.fan}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- HONEST ONE-TIME PRICING STRIP -->
		<section class="pricing-strip">
			<div class="pricing-copy">
				<h2>Draft your bathroom remodel free. Export blueprints once.</h2>
				<p>
					No recurring CAD subscription. Unlock clean vector <span class="mono">.PDF</span> sheets
					(Letter, Tabloid 11x17, Arch D 24x36), AutoCAD <span class="mono">.DXF</span> R12 with
					AIA layers (<span class="mono">A-WALL</span>, <span class="mono">A-PLMB</span>,
					<span class="mono">A-ELEC</span>), watertight stacked 3D <span class="mono">.OBJ</span>,
					<span class="mono">.SVG</span>, and <span class="mono">.CSV</span> material takeoffs with
					a one-time license: <span class="mono">$9</span> Single Project Pack,
					<span class="mono">$29</span> Pro Lifetime, or <span class="mono">$79</span> Studio &amp;
					Contractor (5 seats). Backed by our
					<a href="/refunds" class="inline-link">14-day refund guarantee</a> and
					<a href="/open-source" class="inline-link">AGPL-3.0 open-source</a> code.
				</p>
			</div>
			<div class="pricing-actions">
				<a href="/studio?template=primary-bath" class="btn btn-primary"
					>Open Primary Bathroom in Studio</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Bathroom Floor Plan &amp; Remodel Drafting FAQ</h2>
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

	.seg-row {
		display: inline-flex;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		overflow: hidden;
		background: var(--td-bg);
		width: fit-content;
		max-width: 100%;
	}

	.seg-wrap {
		flex-wrap: wrap;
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
