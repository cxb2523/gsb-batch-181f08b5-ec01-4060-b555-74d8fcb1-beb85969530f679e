<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const garageTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'detached-garage-workshop') ?? STARTER_TEMPLATES[0];
	const garagePlan = garageTemplate.build();

	type VehicleClassId = 'compact' | 'suv' | 'pickup';
	type DoorStyleId = 'single-9x7' | 'wide-10x8' | 'double-16x7' | 'double-18x8';

	const VEHICLE_CLASSES: Record<
		VehicleClassId,
		{ label: string; shortLabel: string; lengthFt: number; widthFt: number }
	> = {
		compact: { label: "Compact / Sedan (15.5' × 6.0')", shortLabel: 'Sedan', lengthFt: 15.5, widthFt: 6.0 },
		suv: { label: "Mid-Size SUV (16.5' × 6.5')", shortLabel: 'Mid SUV', lengthFt: 16.5, widthFt: 6.5 },
		pickup: { label: "Full-Size Pickup (19.5' × 6.8')", shortLabel: 'Pickup', lengthFt: 19.5, widthFt: 6.8 }
	};

	const DOOR_STYLES: Record<
		DoorStyleId,
		{ label: string; widthFt: number; heightFt: number; isDouble: boolean }
	> = {
		'single-9x7': { label: "Single 9' × 7'", widthFt: 9, heightFt: 7, isDouble: false },
		'wide-10x8': { label: "Wide 10' × 8'", widthFt: 10, heightFt: 8, isDouble: false },
		'double-16x7': { label: "Double 16' × 7'", widthFt: 16, heightFt: 7, isDouble: true },
		'double-18x8': { label: "Double 18' × 8'", widthFt: 18, heightFt: 8, isDouble: true }
	};

	let garageWidthFt = $state(28);
	let garageDepthFt = $state(24);
	let vehicleCount = $state<1 | 2 | 3>(2);
	let vehicleClass = $state<VehicleClassId>('suv');
	let doorStyle = $state<DoorStyleId>('single-9x7');
	let workbenchDepthIn = $state<24 | 30>(24);

	function formatFtIn(feetVal: number): string {
		const sign = feetVal < 0 ? '-' : '';
		const totalIn = Math.round(Math.abs(feetVal) * 12);
		const ft = Math.floor(totalIn / 12);
		const rem = totalIn % 12;
		return `${sign}${ft}'-${rem}"`;
	}

	const vehicle = $derived(VEHICLE_CLASSES[vehicleClass]);
	const door = $derived(DOOR_STYLES[doorStyle]);
	const workbenchDepthFt = $derived(workbenchDepthIn / 12);

	// 6" exterior framed walls on each side = 1.0 ft deducted for interior clear span
	const interiorWidthFt = $derived(Math.max(10, garageWidthFt - 1));
	const interiorDepthFt = $derived(Math.max(10, garageDepthFt - 1));
	const totalAreaSqFt = $derived(garageWidthFt * garageDepthFt);

	// Front + rear walk clearance behind workbench
	const frontRearWalkClearanceFt = $derived(interiorDepthFt - vehicle.lengthFt - workbenchDepthFt);

	// Bay zone vs dedicated side workshop zone
	const bayAllocation = $derived.by(() => {
		// Reserve a comfortable parking envelope (vehicle width + 3.0' door swing per bay + 1.0' outer margin)
		const comfortableParkingW = vehicleCount * (vehicle.widthFt + 3.0) + 1.0;
		let workshopW = 0;
		if (interiorWidthFt >= comfortableParkingW + 3.5) {
			workshopW = Math.floor((interiorWidthFt - comfortableParkingW) * 2) / 2;
		}
		const parkingZoneW = interiorWidthFt - workshopW;
		const totalSideClearance = parkingZoneW - vehicleCount * vehicle.widthFt;
		const sideGapFt = totalSideClearance / (vehicleCount + 1);
		const workshopAreaSqFt = Math.round(workshopW * interiorDepthFt);
		return {
			workshopW,
			workshopAreaSqFt,
			parkingZoneW,
			sideGapFt
		};
	});

	// Concrete slab cubic yards (4" standard vs 6" reinforced shop/lift slab, +10% waste)
	const slab4Cy = $derived(((totalAreaSqFt * (4 / 12)) / 27) * 1.1);
	const slab6Cy = $derived(((totalAreaSqFt * (6 / 12)) / 27) * 1.1);

	const walkStatus = $derived(
		frontRearWalkClearanceFt >= 3.0
			? 'Comfortable'
			: frontRearWalkClearanceFt >= 1.5
				? 'Tight'
				: 'Insufficient'
	);

	const sideStatus = $derived(
		bayAllocation.sideGapFt >= 2.75
			? 'Comfortable'
			: bayAllocation.sideGapFt >= 2.0
				? 'Tight'
				: 'Insufficient'
	);

	// Proportional SVG diagram (viewBox 560 x 320)
	const diagram = $derived.by(() => {
		const maxW = 420;
		const maxH = 210;
		const scale = Math.min(maxW / garageWidthFt, maxH / garageDepthFt);
		const drawW = garageWidthFt * scale;
		const drawH = garageDepthFt * scale;
		const x0 = 86 + (maxW - drawW) / 2;
		const y0 = 56 + (maxH - drawH) / 2;
		const wallPx = Math.max(3, 0.5 * scale);
		const innerX = x0 + wallPx;
		const innerY = y0 + wallPx;
		const innerW = drawW - wallPx * 2;
		const innerH = drawH - wallPx * 2;
		const benchH = workbenchDepthFt * scale;
		const workshopW = bayAllocation.workshopW * scale;
		const parkZoneW = innerW - workshopW;

		const cars: Array<{ x: number; y: number; w: number; h: number; idx: number }> = [];
		const carW = vehicle.widthFt * scale;
		const carH = Math.min(vehicle.lengthFt * scale, Math.max(20, innerH - benchH - 8));
		const gapPx = (parkZoneW - vehicleCount * carW) / (vehicleCount + 1);
		const carY = innerY + benchH + Math.max(4, (innerH - benchH - carH) / 2);

		for (let i = 0; i < vehicleCount; i++) {
			cars.push({
				x: innerX + gapPx * (i + 1) + carW * i,
				y: carY,
				w: carW,
				h: carH,
				idx: i + 1
			});
		}

		// Overhead doors along the bottom wall within the parking zone
		const doors: Array<{ x1: number; x2: number }> = [];
		const doorW = Math.min(door.widthFt * scale, parkZoneW - 8);
		if (door.isDouble) {
			const cx = innerX + parkZoneW / 2;
			doors.push({ x1: cx - doorW / 2, x2: cx + doorW / 2 });
		} else {
			for (let i = 0; i < vehicleCount; i++) {
				const slotCenter = innerX + (parkZoneW / vehicleCount) * (i + 0.5);
				const maxSlotDoor = parkZoneW / vehicleCount - 6;
				const dw = Math.min(door.widthFt * scale, maxSlotDoor);
				doors.push({ x1: slotCenter - dw / 2, x2: slotCenter + dw / 2 });
			}
		}

		return {
			x0,
			y0,
			drawW,
			drawH,
			innerX,
			innerY,
			innerW,
			innerH,
			benchH,
			workshopW,
			parkZoneW,
			cars,
			doors
		};
	});

	const garageDimensionsTable = [
		{
			size: "20' × 20'",
			area: '400 sq ft',
			capacity: '2 compact cars (tight)',
			doors: "One 16' × 7' double door",
			workshop: 'Minimal bench space',
			slab4: '5.4 CY',
			slab6: '8.1 CY'
		},
		{
			size: "24' × 24'",
			area: '576 sq ft',
			capacity: '2 mid-size SUVs',
			doors: "Two 9' × 7' or one 16' × 7'",
			workshop: 'Rear 24" workbench + storage',
			slab4: '7.8 CY',
			slab6: '11.7 CY'
		},
		{
			size: "28' × 24'",
			area: '672 sq ft',
			capacity: '2 full-size vehicles + shop',
			doors: "Two 9' × 7' or 10' × 8' doors",
			workshop: "Dedicated 7' × 23' side workshop",
			slab4: '9.1 CY',
			slab6: '13.7 CY'
		},
		{
			size: "30' × 28'",
			area: '840 sq ft',
			capacity: '2 full-size pickups + bench',
			doors: "Two 10' × 8' high-clearance",
			workshop: "Generous side shop + 30\" rear bench",
			slab4: '11.4 CY',
			slab6: '17.1 CY'
		},
		{
			size: "36' × 24'",
			area: '864 sq ft',
			capacity: '3 vehicles or 2 + large shop',
			doors: "Three 9' × 7' or 16' + 9'",
			workshop: 'Full single-bay wood/auto shop',
			slab4: '11.7 CY',
			slab6: '17.6 CY'
		}
	];

	const faqs = [
		{
			q: 'What is the ideal size for a 2-car detached garage with a workshop?',
			a: 'A 28\' x 24\' (672 sq ft) footprint is a practical US standard: it fits two mid-size SUVs through 9\' or 10\' doors while preserving roughly a 7-foot-wide side workshop zone and a 24-inch rear workbench. If you park full-size crew-cab pickups (19.5\'+ long), step up to 28\' or 30\' depth.'
		},
		{
			q: 'Should I choose two 9-foot single doors or one 16-foot double overhead door?',
			a: 'Two 9\' x 7\' or 10\' x 8\' single doors give wider side-mirror clearance and cleaner separation between bays, while a 16\' or 18\' double door reduces structural center-post framing and makes backing trailers or projects easier. You can test both layouts in the calculator and swap door widths directly in CAD Studio.'
		},
		{
			q: 'Can I export my detached garage plan at 1/4" = 1\' scale for permit review and bids?',
			a: 'Yes. TrueDraft CAD exports crisp 1/4" = 1\'-0" vector Blueprint PDFs with exterior dimension chains, door and window schedules, layered AutoCAD .DXF files, 3D .OBJ geometry, and CSV material takeoffs.'
		},
		{
			q: 'How much does TrueDraft CAD cost for a detached garage project?',
			a: 'Drafting and 3D inspection are free with zero signup. When you are ready to export clean blueprints and DXF files, unlock once for $9 (Single Project), $29 (Pro Lifetime), or $79 (Studio, 5 seats) with a 14-day refund guarantee and zero monthly subscription.'
		}
	];

	const relatedLinks = [
		{ href: '/barndominium-floor-plan-maker', label: 'Barndominium Floor Plan Maker' },
		{ href: '/adu-floor-plan-maker', label: 'ADU & Garage Conversion Maker' },
		{ href: '/basement-floor-plan-maker', label: 'Finished Basement Plan Maker' },
		{ href: '/templates', label: 'All 14 Architectural Templates' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Detached Garage and Workshop Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/garage-floor-plan-maker',
				description:
					'Design dimensioned 2-car, 3-car, and detached garage workshop floor plans in 2D and 3D. Includes a live vehicle, overhead door, workbench clearance, and concrete slab calculator with 1/4"=1\' PDF and AutoCAD .DXF export.',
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
						name: 'Detached Garage & Workshop Floor Plan Maker',
						item: 'https://www.truedraftcad.com/garage-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Detached Garage &amp; Workshop Floor Plan Maker (Bay Clearance Calculator) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser detached garage and 2-car workshop floor plan maker. Check vehicle door-swing clearances, overhead doors, workbench depth, and slab concrete CY, then export 1/4&quot;=1' PDF and AutoCAD .DXF."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/garage-floor-plan-maker" />
	<meta
		property="og:title"
		content="Detached Garage & Workshop Floor Plan Maker | TrueDraft CAD"
	/>
	<meta
		property="og:description"
		content="Draft dimensioned 2-car, 3-car, and workshop detached garages in 2D and 3D. Test vehicle, workbench, and overhead door clearances live and export 1/4&quot;=1' Blueprint PDFs."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/garage-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta
		name="twitter:title"
		content="Detached Garage & Workshop Floor Plan Maker | TrueDraft CAD"
	/>
	<meta
		name="twitter:description"
		content="Edit a 28x24 detached 2-car garage and workshop plan free in 2D/3D and calculate vehicle clearance, workshop area, and 4&quot;/6&quot; slab cubic yards."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Detached Garage &amp; Workshop Floor Plan Maker</h1>
				<p class="lead">
					Draft dimensioned 2-car, 3-car, and workshop garage layouts to the exact inch in your
					browser. Verify overhead door widths, vehicle walk-around clearances, and bench zones in
					2D and 3D cutaway, then export true-to-scale <span class="mono">1/4" = 1'-0"</span>
					Blueprint PDFs and AutoCAD <span class="mono">.DXF</span> files for site review and
					contractor bids.
				</p>
				<div class="actions">
					<a href="/studio?template=detached-garage-workshop" class="btn btn-primary"
						>Edit 2-Car Garage &amp; Workshop Free</a
					>
					<a href="/studio?template=detached-garage-workshop&view=3d" class="btn"
						>Inspect 3D Cutaway</a
					>
				</div>
				<p class="hero-note">
					Zero signup required to customize bays, side man-doors, and shop layouts. One-time export
					licenses start at <span class="mono">$9</span> with zero subscription.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={garagePlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>28'-0" × 24'-0"</span>
					<span>672 sq ft</span>
					<span>Two 9' Overhead Bays + Workshop Zone</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: GARAGE BAY, VEHICLE & OVERHEAD DOOR CLEARANCE CALCULATOR -->
		<section class="section">
			<h2>Garage Bay, Vehicle &amp; Overhead Door Clearance Calculator</h2>
			<p class="section-sub">
				Configure your garage footprint, vehicle count and class, overhead door style, and rear
				workbench depth to verify walk-around and door-opening clearances, side workshop width, and
				concrete slab volume.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="gar-width">Garage Width</label>
							<span class="mono ctrl-val">{garageWidthFt}'-0"</span>
						</div>
						<input
							id="gar-width"
							type="range"
							min="20"
							max="44"
							step="1"
							bind:value={garageWidthFt}
						/>
						<div class="mono range-ticks"><span>20'</span><span>28'</span><span>44'</span></div>
					</div>

					<div class="ctrl-group slider-group">
						<div class="ctrl-top">
							<label class="ctrl-label" for="gar-depth">Garage Depth</label>
							<span class="mono ctrl-val">{garageDepthFt}'-0"</span>
						</div>
						<input
							id="gar-depth"
							type="range"
							min="20"
							max="36"
							step="1"
							bind:value={garageDepthFt}
						/>
						<div class="mono range-ticks"><span>20'</span><span>24'</span><span>36'</span></div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Vehicle Bays</span>
						<div class="seg-row" role="group" aria-label="Number of vehicle bays">
							{#each [1, 2, 3] as count}
								<button
									type="button"
									class="seg-btn mono"
									class:active={vehicleCount === count}
									onclick={() => (vehicleCount = count as 1 | 2 | 3)}
								>
									{count} {count === 1 ? 'Bay' : 'Bays'}
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group">
						<label class="ctrl-label" for="veh-class">Vehicle Class</label>
						<select id="veh-class" class="select-input" bind:value={vehicleClass}>
							{#each Object.entries(VEHICLE_CLASSES) as [id, v]}
								<option value={id}>{v.label}</option>
							{/each}
						</select>
					</div>

					<div class="ctrl-group">
						<label class="ctrl-label" for="door-style">Overhead Door Style</label>
						<select id="door-style" class="select-input" bind:value={doorStyle}>
							{#each Object.entries(DOOR_STYLES) as [id, d]}
								<option value={id}>{d.label}</option>
							{/each}
						</select>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Rear Workbench Depth</span>
						<div class="seg-row" role="group" aria-label="Rear workbench depth">
							{#each [24, 30] as d}
								<button
									type="button"
									class="seg-btn mono"
									class:active={workbenchDepthIn === d}
									onclick={() => (workbenchDepthIn = d as 24 | 30)}
								>
									{d}"
								</button>
							{/each}
						</div>
					</div>
				</div>

				<!-- LIVE KPI READOUTS -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Front / Rear Walk Clearance</div>
						<div class="mono kpi-val">{formatFtIn(frontRearWalkClearanceFt)}</div>
						<div class="kpi-sub mono" class:sub-warn={walkStatus !== 'Comfortable'}>
							{walkStatus} (after {workbenchDepthIn}" bench)
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Side Door-Opening Clearance</div>
						<div class="mono kpi-val">{formatFtIn(bayAllocation.sideGapFt)}</div>
						<div class="kpi-sub mono" class:sub-warn={sideStatus !== 'Comfortable'}>
							{sideStatus} per bay aisle
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Dedicated Workshop Zone</div>
						<div class="mono kpi-val">
							{#if bayAllocation.workshopW > 0}
								{formatFtIn(bayAllocation.workshopW)} wide
							{:else}
								Rear bench only
							{/if}
						</div>
						<div class="kpi-sub mono">
							{#if bayAllocation.workshopW > 0}
								{bayAllocation.workshopAreaSqFt} sq ft side shop
							{:else}
								Widen garage for dedicated bay
							{/if}
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Est. Concrete Slab (+10% waste)</div>
						<div class="mono kpi-val">{slab4Cy.toFixed(1)} / {slab6Cy.toFixed(1)} CY</div>
						<div class="kpi-sub mono">4" standard / 6" lift slab</div>
					</div>
				</div>

				<!-- PROPORTIONAL SVG BAY DIAGRAM -->
				<div class="diagram-panel">
					<div class="diagram-head">
						<h3>Proportional Garage Bay &amp; Clearance Diagram</h3>
						<span class="mono diagram-tag"
							>{garageWidthFt}'-0" × {garageDepthFt}'-0" ({totalAreaSqFt} sq ft) · {door.label}</span
						>
					</div>

					<svg
						viewBox="0 0 560 320"
						class="bay-svg"
						role="img"
						aria-label="Proportional 2D garage bay diagram showing overhead doors, vehicles, rear workbench, and workshop zone"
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
							{garageWidthFt}'-0" OVERALL WIDTH
						</text>

						<!-- Left overall depth dimension -->
						<line
							x1={diagram.x0 - 20}
							y1={diagram.y0}
							x2={diagram.x0 - 20}
							y2={diagram.y0 + diagram.drawH}
							stroke="#111418"
							stroke-width="1"
						/>
						<line
							x1={diagram.x0 - 26}
							y1={diagram.y0}
							x2={diagram.x0 - 14}
							y2={diagram.y0}
							stroke="#111418"
							stroke-width="1"
						/>
						<line
							x1={diagram.x0 - 26}
							y1={diagram.y0 + diagram.drawH}
							x2={diagram.x0 - 14}
							y2={diagram.y0 + diagram.drawH}
							stroke="#111418"
							stroke-width="1"
						/>
						<text
							x={diagram.x0 - 28}
							y={diagram.y0 + diagram.drawH / 2}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="11"
							font-weight="600"
							fill="#111418"
							transform={`rotate(-90 ${diagram.x0 - 28} ${diagram.y0 + diagram.drawH / 2})`}
						>
							{garageDepthFt}'-0"
						</text>

						<!-- Exterior wall shell -->
						<rect
							x={diagram.x0}
							y={diagram.y0}
							width={diagram.drawW}
							height={diagram.drawH}
							fill="#111418"
						/>
						<!-- Interior slab -->
						<rect
							x={diagram.innerX}
							y={diagram.innerY}
							width={diagram.innerW}
							height={diagram.innerH}
							fill="#FFFFFF"
						/>

						<!-- Rear workbench strip -->
						<rect
							x={diagram.innerX}
							y={diagram.innerY}
							width={diagram.innerW}
							height={diagram.benchH}
							fill="#F0F1EE"
							stroke="#BCC3CC"
							stroke-width="1"
						/>
						<text
							x={diagram.innerX + diagram.innerW / 2}
							y={diagram.innerY + diagram.benchH / 2 + 3}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="9.5"
							fill="#4C5561"
						>
							{workbenchDepthIn}" WORKBENCH ZONE
						</text>

						<!-- Dedicated Workshop Zone (right side) -->
						{#if diagram.workshopW > 0}
							<rect
								x={diagram.innerX + diagram.parkZoneW}
								y={diagram.innerY + diagram.benchH}
								width={diagram.workshopW}
								height={diagram.innerH - diagram.benchH}
								fill="#EFF4FF"
								stroke="#1D4ED8"
								stroke-width="1"
								stroke-dasharray="4 3"
							/>
							{#if diagram.workshopW >= 46}
								<text
									x={diagram.innerX + diagram.parkZoneW + diagram.workshopW / 2}
									y={diagram.innerY + diagram.benchH + (diagram.innerH - diagram.benchH) / 2 - 4}
									text-anchor="middle"
									font-family="Space Grotesk, sans-serif"
									font-size={diagram.workshopW < 68 ? '9' : '10.5'}
									font-weight="700"
									fill="#1D4ED8"
								>
									{diagram.workshopW < 58 ? 'SHOP' : 'WORKSHOP'}
								</text>
								<text
									x={diagram.innerX + diagram.parkZoneW + diagram.workshopW / 2}
									y={diagram.innerY + diagram.benchH + (diagram.innerH - diagram.benchH) / 2 + 11}
									text-anchor="middle"
									font-family="JetBrains Mono, monospace"
									font-size="9.5"
									fill="#1E40AF"
								>
									{bayAllocation.workshopW}' W
								</text>
							{/if}
						{/if}

						<!-- Vehicle footprints -->
						{#each diagram.cars as car}
							<rect
								x={car.x}
								y={car.y}
								width={car.w}
								height={car.h}
								rx="6"
								fill="#F7F7F5"
								stroke="#111418"
								stroke-width="1.4"
							/>
							<!-- Windshield & rear glass drafting lines -->
							<line
								x1={car.x + 4}
								y1={car.y + car.h * 0.24}
								x2={car.x + car.w - 4}
								y2={car.y + car.h * 0.24}
								stroke="#707A87"
								stroke-width="1"
							/>
							<line
								x1={car.x + 4}
								y1={car.y + car.h * 0.78}
								x2={car.x + car.w - 4}
								y2={car.y + car.h * 0.78}
								stroke="#707A87"
								stroke-width="1"
							/>
							<text
								x={car.x + car.w / 2}
								y={car.y + car.h / 2 - 3}
								text-anchor="middle"
								font-family="Space Grotesk, sans-serif"
								font-size="10.5"
								font-weight="700"
								fill="#111418"
							>
								BAY {car.idx}
							</text>
							<text
								x={car.x + car.w / 2}
								y={car.y + car.h / 2 + 10}
								text-anchor="middle"
								font-family="JetBrains Mono, monospace"
								font-size="9"
								fill="#4C5561"
							>
								{vehicle.shortLabel}
							</text>
						{/each}

						<!-- Overhead door openings along bottom wall -->
						{#each diagram.doors as d}
							<line
								x1={d.x1}
								y1={diagram.y0 + diagram.drawH - 2}
								x2={d.x2}
								y2={diagram.y0 + diagram.drawH - 2}
								stroke="#FFFFFF"
								stroke-width="5"
							/>
							<line
								x1={d.x1}
								y1={diagram.y0 + diagram.drawH - 2}
								x2={d.x2}
								y2={diagram.y0 + diagram.drawH - 2}
								stroke="#1D4ED8"
								stroke-width="2.5"
								stroke-dasharray="6 3"
							/>
						{/each}

						<text
							x={diagram.x0 + diagram.drawW / 2}
							y={diagram.y0 + diagram.drawH + 22}
							text-anchor="middle"
							font-family="JetBrains Mono, monospace"
							font-size="10.5"
							fill="#1D4ED8"
						>
							OVERHEAD ENTRY WALL · {door.label.toUpperCase()}
						</text>
					</svg>

					<div class="calc-cta-row">
						<a href="/studio?template=detached-garage-workshop" class="btn btn-primary btn-sm"
							>Customize 2-Car Garage &amp; Workshop in Studio</a
						>
						<a href="/studio?template=blank" class="btn btn-sm">Start Custom Garage Grid</a>
					</div>
				</div>
			</div>

			<div class="code-notice">
				<strong>Conceptual Drafting &amp; Site Notice:</strong> Vehicle clearances assume 6" framed
				exterior walls and centered bay parking; slab estimates exclude footings, stem walls, and
				aprons. Always confirm property-line setbacks, maximum accessory structure height, header
				sizing over wide overhead doors, and permit drawings with your local building department or
				a licensed architect/PE.
			</div>
		</section>

		<!-- COMMON US DETACHED GARAGE DIMENSIONS REFERENCE TABLE -->
		<section class="section">
			<h2>Common US Detached Garage Dimensions Reference</h2>
			<p class="section-sub">
				Standard detached 2-car, workshop, and 3-car garage footprints compared by door
				configuration, shop allowance, and concrete slab cubic yards (including 10% waste).
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Footprint</th>
							<th>Area</th>
							<th>Vehicle Capacity</th>
							<th>Typical Overhead Doors</th>
							<th>Workshop Allowance</th>
							<th>4" Slab</th>
							<th>6" Slab</th>
						</tr>
					</thead>
					<tbody>
						{#each garageDimensionsTable as row}
							<tr>
								<td class="mono cell-accent">{row.size}</td>
								<td class="mono cell-strong">{row.area}</td>
								<td>{row.capacity}</td>
								<td class="mono">{row.doors}</td>
								<td>{row.workshop}</td>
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
				<h2>Draft your garage free. Export scaled blueprints once.</h2>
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
				<a href="/studio?template=detached-garage-workshop" class="btn btn-primary"
					>Edit 2-Car Garage &amp; Workshop Free</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Detached Garage &amp; Workshop Drafting FAQ</h2>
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

	.select-input {
		width: 100%;
		padding: 8px 10px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		background: var(--td-bg);
		color: var(--td-ink);
		font-size: 13.5px;
		font-weight: 500;
		cursor: pointer;
	}

	.select-input:focus {
		outline: 2px solid var(--td-accent);
		outline-offset: -1px;
		background: var(--td-surface);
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
		padding: 8px 14px;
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

	.bay-svg {
		display: block;
		width: 100%;
		height: auto;
		max-height: 330px;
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
