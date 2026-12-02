<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	type FlooringType = 'Hardwood' | 'Tile' | 'Carpet' | 'LVP / Concrete';
	type CeilingHeightFt = 8 | 9 | 10;

	interface RoomInput {
		id: number;
		name: string;
		lengthFt: number;
		widthFt: number;
		ceilingFt: CeilingHeightFt;
		doors: number;
		windows: number;
		flooring: FlooringType;
	}

	const FLOORING_TYPES: FlooringType[] = ['Hardwood', 'Tile', 'Carpet', 'LVP / Concrete'];

	let nextId = 4;
	let rooms = $state<RoomInput[]>([
		{
			id: 1,
			name: 'Living Room',
			lengthFt: 18,
			widthFt: 14,
			ceilingFt: 9,
			doors: 2,
			windows: 3,
			flooring: 'Hardwood'
		},
		{
			id: 2,
			name: 'Kitchen',
			lengthFt: 14,
			widthFt: 12,
			ceilingFt: 9,
			doors: 1,
			windows: 2,
			flooring: 'Tile'
		},
		{
			id: 3,
			name: 'Primary Bedroom',
			lengthFt: 15,
			widthFt: 13,
			ceilingFt: 9,
			doors: 2,
			windows: 2,
			flooring: 'Carpet'
		}
	]);

	let deductOpenings = $state(true);
	let drywallSheetSize = $state<'4x8' | '4x12'>('4x8');
	let wastePct = $state<10 | 15>(10);
	let copyState = $state<'idle' | 'copied'>('idle');

	const sheetAreaSqFt = $derived(drywallSheetSize === '4x8' ? 32 : 48);
	const wasteMultiplier = $derived(1 + wastePct / 100);

	function safeNum(n: number): number {
		return Number.isFinite(n) && n > 0 ? n : 0;
	}

	function safeInt(n: number): number {
		return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
	}

	const computedRooms = $derived(
		rooms.map((room) => {
			const L = safeNum(room.lengthFt);
			const W = safeNum(room.widthFt);
			const H = safeNum(room.ceilingFt);
			const doors = safeInt(room.doors);
			const windows = safeInt(room.windows);

			const floorArea = L * W;
			const perimeter = 2 * (L + W);
			const grossWallArea = perimeter * H;
			const openingDeduction = deductOpenings ? doors * 21 + windows * 15 : 0;
			const netWallArea = Math.max(0, grossWallArea - openingDeduction);
			const drywallSurfaceSqFt = netWallArea + floorArea;
			const drywallSheets = Math.ceil((drywallSurfaceSqFt * wasteMultiplier) / sheetAreaSqFt);
			const paintGallonsExact = (netWallArea * 2) / 350;
			const baseboardLf = Math.ceil(Math.max(0, perimeter - doors * 3) * 1.1);
			const flooringWithWaste = Math.ceil(floorArea * wasteMultiplier);

			return {
				...room,
				floorArea,
				perimeter,
				grossWallArea,
				netWallArea,
				drywallSurfaceSqFt,
				drywallSheets,
				paintGallonsExact,
				baseboardLf,
				flooringWithWaste
			};
		})
	);

	const totals = $derived.by(() => {
		let floorArea = 0;
		let perimeter = 0;
		let grossWallArea = 0;
		let netWallArea = 0;
		let drywallSurfaceSqFt = 0;
		let baseboardRawLf = 0;
		const flooringByType: Record<FlooringType, number> = {
			Hardwood: 0,
			Tile: 0,
			Carpet: 0,
			'LVP / Concrete': 0
		};

		for (const r of computedRooms) {
			floorArea += r.floorArea;
			perimeter += r.perimeter;
			grossWallArea += r.grossWallArea;
			netWallArea += r.netWallArea;
			drywallSurfaceSqFt += r.drywallSurfaceSqFt;
			baseboardRawLf += Math.max(0, r.perimeter - safeInt(r.doors) * 3);
			flooringByType[r.flooring] += r.floorArea;
		}

		const drywallSheets = Math.ceil((drywallSurfaceSqFt * wasteMultiplier) / sheetAreaSqFt);
		const paintGallons = Math.ceil((netWallArea * 2) / 350);
		const baseboardLf = Math.ceil(baseboardRawLf * 1.1);
		const flooringWithWaste = Math.ceil(floorArea * wasteMultiplier);

		const flooringBreakdown = FLOORING_TYPES.filter((t) => flooringByType[t] > 0).map((t) => ({
			type: t,
			netSqFt: Math.round(flooringByType[t]),
			withWasteSqFt: Math.ceil(flooringByType[t] * wasteMultiplier)
		}));

		return {
			floorArea,
			perimeter,
			grossWallArea,
			netWallArea,
			drywallSheets,
			paintGallons,
			baseboardLf,
			flooringWithWaste,
			flooringBreakdown
		};
	});

	function addRoom() {
		rooms = [
			...rooms,
			{
				id: nextId++,
				name: `Room ${rooms.length + 1}`,
				lengthFt: 12,
				widthFt: 10,
				ceilingFt: 9,
				doors: 1,
				windows: 1,
				flooring: 'Hardwood'
			}
		];
	}

	function removeRoom(id: number) {
		if (rooms.length <= 1) return;
		rooms = rooms.filter((r) => r.id !== id);
	}

	function formatSummaryText(): string {
		const lines: string[] = [
			'TrueDraft CAD — Multi-Room Material Takeoff Summary',
			`Settings: ${drywallSheetSize} drywall (${sheetAreaSqFt} sq ft/sheet) | ${wastePct}% waste | Opening deductions: ${deductOpenings ? 'On (-21 sq ft/door, -15 sq ft/window)' : 'Off'}`,
			'',
			`COMBINED TOTALS (${computedRooms.length} rooms):`,
			`- Net Floor Area: ${Math.round(totals.floorArea).toLocaleString()} sq ft`,
			`- Perimeter: ${Math.round(totals.perimeter).toLocaleString()} LF`,
			`- Gross Wall Area: ${Math.round(totals.grossWallArea).toLocaleString()} sq ft`,
			`- Net Wall Area: ${Math.round(totals.netWallArea).toLocaleString()} sq ft`,
			`- Drywall Sheets (${drywallSheetSize}, walls + ceiling, +${wastePct}%): ${totals.drywallSheets} sheets`,
			`- Interior Wall Paint (2 coats @ 350 sq ft/gal): ${totals.paintGallons} gal`,
			`- Baseboard Trim (perimeter - 3'/door + 10%): ${totals.baseboardLf} LF`,
			`- Total Flooring (+${wastePct}% waste): ${totals.flooringWithWaste.toLocaleString()} sq ft`
		];

		if (totals.flooringBreakdown.length > 0) {
			lines.push(
				`  Flooring by type: ${totals.flooringBreakdown.map((b) => `${b.type}: ${b.withWasteSqFt} sq ft`).join(' | ')}`
			);
		}

		lines.push('', 'PER-ROOM BREAKDOWN:');
		for (const r of computedRooms) {
			lines.push(
				`- ${r.name || 'Unnamed Room'} (${r.lengthFt}' × ${r.widthFt}', ${r.ceilingFt}' ceiling): ${Math.round(r.floorArea)} sq ft floor | ${Math.round(r.netWallArea)} sq ft net wall | ${r.drywallSheets} sheets | ${r.paintGallonsExact.toFixed(1)} gal paint | ${r.baseboardLf} LF baseboard | ${r.flooringWithWaste} sq ft ${r.flooring}`
			);
		}
		lines.push(
			'',
			'Note: Conceptual planning estimate only. Verify measurements and waste factors with your contractor or supplier before purchasing.'
		);
		return lines.join('\n');
	}

	async function copySummary() {
		try {
			await navigator.clipboard.writeText(formatSummaryText());
			copyState = 'copied';
			setTimeout(() => {
				copyState = 'idle';
			}, 2200);
		} catch {
			copyState = 'idle';
		}
	}

	function csvEscape(val: string | number): string {
		const str = String(val);
		if (str.includes(',') || str.includes('"') || str.includes('\n')) {
			return `"${str.replace(/"/g, '""')}"`;
		}
		return str;
	}

	function downloadCsv() {
		const header = [
			'Room Name',
			'Length (ft)',
			'Width (ft)',
			'Ceiling (ft)',
			'Doors',
			'Windows',
			'Flooring Type',
			'Net Floor Area (sq ft)',
			'Perimeter (LF)',
			'Gross Wall Area (sq ft)',
			'Net Wall Area (sq ft)',
			`Drywall Sheets (${drywallSheetSize} +${wastePct}%)`,
			'Wall Paint (gal, 2 coats)',
			'Baseboard Trim (LF +10%)',
			`Flooring Area (sq ft +${wastePct}%)`
		];

		const rows = computedRooms.map((r) => [
			r.name || 'Unnamed Room',
			r.lengthFt,
			r.widthFt,
			r.ceilingFt,
			r.doors,
			r.windows,
			r.flooring,
			Math.round(r.floorArea),
			Math.round(r.perimeter),
			Math.round(r.grossWallArea),
			Math.round(r.netWallArea),
			r.drywallSheets,
			r.paintGallonsExact.toFixed(1),
			r.baseboardLf,
			r.flooringWithWaste
		]);

		rows.push([
			'COMBINED TOTAL',
			'',
			'',
			'',
			rooms.reduce((s, r) => s + safeInt(r.doors), 0),
			rooms.reduce((s, r) => s + safeInt(r.windows), 0),
			totals.flooringBreakdown.map((b) => `${b.type}: ${b.withWasteSqFt} sf`).join('; '),
			Math.round(totals.floorArea),
			Math.round(totals.perimeter),
			Math.round(totals.grossWallArea),
			Math.round(totals.netWallArea),
			totals.drywallSheets,
			totals.paintGallons,
			totals.baseboardLf,
			totals.flooringWithWaste
		]);

		const csv = [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n') + '\n';
		const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = 'truedraft-material-takeoff.csv';
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
	}

	const relatedLinks = [
		{ href: '/two-story-house-plan-maker', label: '2-Story House Plan Maker' },
		{ href: '/adu-floor-plan-maker', label: 'ADU & Garage Conversion Maker' },
		{ href: '/floor-plan-to-dxf', label: 'AutoCAD .DXF Import & Export' },
		{ href: '/sketch-to-cad', label: 'Sketch, Photo & PDF to CAD' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'WebApplication',
				name: 'TrueDraft CAD — Multi-Room Material Takeoff Calculator',
				applicationCategory: 'UtilityApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/material-takeoff-calculator',
				description:
					'Free interactive multi-room material takeoff calculator for contractors and remodelers. Calculate 4x8 and 4x12 drywall sheets, 2-coat interior paint gallons, baseboard trim LF, and flooring square footage with waste and instant CSV export.',
				offers: {
					'@type': 'Offer',
					price: '0',
					priceCurrency: 'USD'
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
						name: 'Material Takeoff Calculator',
						item: 'https://www.truedraftcad.com/material-takeoff-calculator'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Room Drywall, Paint, Baseboard &amp; Flooring Takeoff Calculator | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free multi-room material takeoff calculator for US contractors, estimators, and remodelers. Estimate 4×8 and 4×12 drywall sheets, 2-coat interior paint gallons, baseboard LF, and flooring sq ft with instant CSV export."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/material-takeoff-calculator" />
	<meta
		property="og:title"
		content="Room Drywall, Paint, Baseboard & Flooring Takeoff Calculator | TrueDraft CAD"
	/>
	<meta
		property="og:description"
		content="Calculate 4×8 & 4×12 drywall sheets, interior wall paint (2 coats), baseboard trim LF, and flooring sq ft across multiple rooms with free CSV download."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/material-takeoff-calculator" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<section class="hero">
			<h1>Multi-Room Material Takeoff Calculator</h1>
			<p class="lead">
				Estimate <span class="mono">4×8</span> or <span class="mono">4×12</span> drywall sheets
				(walls + ceiling), interior paint gallons (2 coats at <span class="mono">350 sq ft/gal</span>),
				baseboard trim linear feet, and flooring square footage with waste across multiple rooms.
				Zero login required — copy your summary or download a clean <span class="mono">.CSV</span>
				immediately.
			</p>
		</section>

		<!-- CALCULATOR WORKSHEET -->
		<section class="section">
			<div class="calc-shell">
				<!-- GLOBAL ESTIMATING CONTROLS -->
				<div class="settings-bar">
					<div class="settings-left">
						<div class="ctrl-group">
							<span class="ctrl-label">Drywall Sheet Size</span>
							<div class="seg-row" role="group" aria-label="Drywall sheet size">
								<button
									type="button"
									class="seg-btn mono"
									class:active={drywallSheetSize === '4x8'}
									onclick={() => (drywallSheetSize = '4x8')}
								>
									4×8 (32 sq ft)
								</button>
								<button
									type="button"
									class="seg-btn mono"
									class:active={drywallSheetSize === '4x12'}
									onclick={() => (drywallSheetSize = '4x12')}
								>
									4×12 (48 sq ft)
								</button>
							</div>
						</div>

						<div class="ctrl-group">
							<span class="ctrl-label">Drywall &amp; Flooring Waste</span>
							<div class="seg-row" role="group" aria-label="Material waste factor">
								<button
									type="button"
									class="seg-btn mono"
									class:active={wastePct === 10}
									onclick={() => (wastePct = 10)}
								>
									10% Standard
								</button>
								<button
									type="button"
									class="seg-btn mono"
									class:active={wastePct === 15}
									onclick={() => (wastePct = 15)}
								>
									15% Complex
								</button>
							</div>
						</div>

						<div class="ctrl-group ctrl-check">
							<label class="check-label">
								<input type="checkbox" bind:checked={deductOpenings} />
								<span>Deduct openings (<span class="mono">21 sf</span>/door, <span class="mono">15 sf</span>/window)</span>
							</label>
						</div>
					</div>

					<div class="settings-actions">
						<button type="button" class="btn btn-sm" onclick={copySummary}>
							{copyState === 'copied' ? 'Copied Summary' : 'Copy Summary'}
						</button>
						<button type="button" class="btn btn-primary btn-sm" onclick={downloadCsv}>
							Download Free Takeoff .CSV
						</button>
					</div>
				</div>

				<!-- COMBINED TOTALS KPI STRIP -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Drywall Sheets ({drywallSheetSize})</div>
						<div class="mono kpi-val">{totals.drywallSheets} sheets</div>
						<div class="kpi-sub mono">
							Walls + ceiling · +{wastePct}% waste
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Interior Wall Paint</div>
						<div class="mono kpi-val">{totals.paintGallons} gal</div>
						<div class="kpi-sub mono">
							2 coats @ 350 sq ft/gal ({Math.round(totals.netWallArea).toLocaleString()} net sf)
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Baseboard Trim</div>
						<div class="mono kpi-val">{totals.baseboardLf.toLocaleString()} LF</div>
						<div class="kpi-sub mono">
							Perimeter − 3'/door · +10% waste
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Total Flooring Area</div>
						<div class="mono kpi-val">{totals.flooringWithWaste.toLocaleString()} sq ft</div>
						<div class="kpi-sub mono">
							{Math.round(totals.floorArea).toLocaleString()} net sq ft · +{wastePct}% waste
						</div>
					</div>
				</div>

				{#if totals.flooringBreakdown.length > 0}
					<div class="flooring-bar">
						<span class="flooring-bar-label">Flooring by material (+{wastePct}% waste):</span>
						{#each totals.flooringBreakdown as item}
							<span class="flooring-chip mono">
								{item.type}: <strong>{item.withWasteSqFt.toLocaleString()} sq ft</strong>
							</span>
						{/each}
					</div>
				{/if}

				<!-- ROOM INPUT TABLE -->
				<div class="table-head-row">
					<h2>Room Schedule &amp; Dimensions</h2>
					<button type="button" class="btn btn-sm" onclick={addRoom}>+ Add Room</button>
				</div>

				<div class="table-scroll">
					<table class="input-table">
						<thead>
							<tr>
								<th>Room Name</th>
								<th>Length (ft)</th>
								<th>Width (ft)</th>
								<th>Ceiling</th>
								<th>Doors</th>
								<th>Windows</th>
								<th>Flooring</th>
								<th aria-label="Remove room"></th>
							</tr>
						</thead>
						<tbody>
							{#each rooms as room (room.id)}
								<tr>
									<td>
										<input
											type="text"
											class="cell-input name-input"
											bind:value={room.name}
											aria-label="Room name"
										/>
									</td>
									<td>
										<input
											type="number"
											min="1"
											max="250"
											step="0.5"
											class="cell-input num-input mono"
											bind:value={room.lengthFt}
											aria-label="Room length in feet"
										/>
									</td>
									<td>
										<input
											type="number"
											min="1"
											max="250"
											step="0.5"
											class="cell-input num-input mono"
											bind:value={room.widthFt}
											aria-label="Room width in feet"
										/>
									</td>
									<td>
										<select
											class="cell-select mono"
											bind:value={room.ceilingFt}
											aria-label="Ceiling height in feet"
										>
											<option value={8}>8'-0"</option>
											<option value={9}>9'-0"</option>
											<option value={10}>10'-0"</option>
										</select>
									</td>
									<td>
										<input
											type="number"
											min="0"
											max="20"
											step="1"
											class="cell-input small-input mono"
											bind:value={room.doors}
											aria-label="Number of doors"
										/>
									</td>
									<td>
										<input
											type="number"
											min="0"
											max="30"
											step="1"
											class="cell-input small-input mono"
											bind:value={room.windows}
											aria-label="Number of windows"
										/>
									</td>
									<td>
										<select
											class="cell-select"
											bind:value={room.flooring}
											aria-label="Flooring type"
										>
											{#each FLOORING_TYPES as ftype}
												<option value={ftype}>{ftype}</option>
											{/each}
										</select>
									</td>
									<td class="action-cell">
										<button
											type="button"
											class="remove-btn"
											disabled={rooms.length <= 1}
											onclick={() => removeRoom(room.id)}
											aria-label="Remove {room.name || 'room'}"
										>
											Remove
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>

				<!-- PER-ROOM TAKEOFF OUTPUT TABLE -->
				<div class="table-head-row" style="margin-top: 28px;">
					<h2>Per-Room &amp; Combined Takeoff Breakdown</h2>
				</div>

				<div class="table-scroll">
					<table class="spec-table">
						<thead>
							<tr>
								<th>Room</th>
								<th>Floor (sf)</th>
								<th>Perim (LF)</th>
								<th>Gross Wall</th>
								<th>Net Wall</th>
								<th>Drywall ({drywallSheetSize})</th>
								<th>Paint (2 ct)</th>
								<th>Baseboard</th>
								<th>Flooring (+{wastePct}%)</th>
							</tr>
						</thead>
						<tbody>
							{#each computedRooms as r (r.id)}
								<tr>
									<td class="cell-strong">{r.name || 'Unnamed Room'}</td>
									<td class="mono">{Math.round(r.floorArea).toLocaleString()}</td>
									<td class="mono">{Math.round(r.perimeter).toLocaleString()}</td>
									<td class="mono">{Math.round(r.grossWallArea).toLocaleString()}</td>
									<td class="mono">{Math.round(r.netWallArea).toLocaleString()}</td>
									<td class="mono cell-accent">{r.drywallSheets} sh</td>
									<td class="mono">{r.paintGallonsExact.toFixed(1)} gal</td>
									<td class="mono">{r.baseboardLf} LF</td>
									<td class="mono">{r.flooringWithWaste.toLocaleString()} sf ({r.flooring})</td>
								</tr>
							{/each}
							<tr class="totals-row">
								<td class="cell-strong">Combined Total ({computedRooms.length} rooms)</td>
								<td class="mono cell-strong">{Math.round(totals.floorArea).toLocaleString()}</td>
								<td class="mono cell-strong">{Math.round(totals.perimeter).toLocaleString()}</td>
								<td class="mono cell-strong">{Math.round(totals.grossWallArea).toLocaleString()}</td>
								<td class="mono cell-strong">{Math.round(totals.netWallArea).toLocaleString()}</td>
								<td class="mono cell-accent">{totals.drywallSheets} sh</td>
								<td class="mono cell-strong">{totals.paintGallons} gal</td>
								<td class="mono cell-strong">{totals.baseboardLf.toLocaleString()} LF</td>
								<td class="mono cell-strong">{totals.flooringWithWaste.toLocaleString()} sf</td>
							</tr>
						</tbody>
					</table>
				</div>
			</div>

			<div class="code-notice">
				<strong>Estimating Disclaimer:</strong> Material takeoff quantities are calculated for
				conceptual planning and budgeting (<span class="mono">21 sq ft</span> per standard door,
				<span class="mono">15 sq ft</span> per window, <span class="mono">350 sq ft/gal</span> paint
				coverage per coat, <span class="mono">3 ft</span> baseboard door deduction + 10% trim waste).
				Verify exact site measurements, cut layouts, ceiling texture, primer coats, and supplier
				pack sizes before purchasing materials.
			</div>
		</section>

		<!-- CONVERSION CALLOUT TO CAD STUDIO -->
		<section class="section">
			<div class="studio-callout">
				<div class="callout-copy">
					<h2>Need True-to-Scale Blueprints &amp; Automatic Schedules?</h2>
					<p>
						TrueDraft CAD automatically computes live material takeoffs directly from your drawn 2D
						walls, exact door &amp; window widths, and multi-story room loops — then compiles Sheet
						<span class="mono">A2.0</span> Door, Window &amp; Material Schedules alongside
						<span class="mono">1/4" = 1'-0"</span> Architectural Blueprint PDFs and AutoCAD
						<span class="mono">.DXF</span> files from <span class="mono">$9</span> one-time.
					</p>
				</div>
				<div class="callout-actions">
					<a href="/studio" class="btn btn-primary">Open CAD Studio →</a>
					<a href="/studio?template=two-story-house-1840" class="btn">Try 2-Story House Demo</a>
				</div>
			</div>
		</section>

		<section class="section">
			<h2>Related CAD Workflows &amp; Tools</h2>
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
		padding: 56px 0 80px;
	}

	.hero {
		max-width: 860px;
		padding-bottom: 32px;
		border-bottom: 1px solid var(--td-line);
	}

	h1 {
		font-size: clamp(28px, 4vw, 42px);
		line-height: 1.12;
		margin-bottom: 14px;
	}

	h2 {
		font-size: clamp(18px, 2.2vw, 22px);
		margin-bottom: 8px;
	}

	.lead {
		font-size: 16px;
		color: var(--td-ink-secondary);
		margin: 0;
		line-height: 1.6;
	}

	.section {
		padding-top: 36px;
	}

	.calc-shell {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 24px;
	}

	.settings-bar {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 20px;
		flex-wrap: wrap;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--td-line);
	}

	.settings-left {
		display: flex;
		flex-wrap: wrap;
		gap: 16px 24px;
		align-items: flex-end;
	}

	.settings-actions {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}

	.ctrl-group {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.ctrl-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.seg-row {
		display: inline-flex;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		overflow: hidden;
		background: var(--td-bg);
	}

	.seg-btn {
		appearance: none;
		border: none;
		border-right: 1px solid var(--td-line);
		background: transparent;
		color: var(--td-ink-secondary);
		padding: 7px 12px;
		font-size: 12.5px;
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

	.ctrl-check {
		padding-bottom: 5px;
	}

	.check-label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--td-ink);
		cursor: pointer;
		user-select: none;
	}

	.check-label input {
		width: 15px;
		height: 15px;
		accent-color: var(--td-accent);
		cursor: pointer;
	}

	.kpi-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 12px;
		padding: 20px 0;
		border-bottom: 1px solid var(--td-line);
	}

	.kpi-box {
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		padding: 14px 16px;
	}

	.kpi-label {
		font-size: 12px;
		color: var(--td-ink-secondary);
		margin-bottom: 6px;
		font-weight: 500;
	}

	.kpi-val {
		font-size: 22px;
		font-weight: 700;
		color: var(--td-ink);
		line-height: 1.2;
		margin-bottom: 4px;
	}

	.kpi-sub {
		font-size: 11.5px;
		color: var(--td-accent);
	}

	.flooring-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
		padding: 12px 0;
		border-bottom: 1px solid var(--td-line);
		font-size: 12.5px;
		color: var(--td-ink-secondary);
	}

	.flooring-bar-label {
		font-weight: 600;
		color: var(--td-ink);
	}

	.flooring-chip {
		padding: 3px 9px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		font-size: 12px;
		color: var(--td-ink);
	}

	.table-head-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		margin: 22px 0 12px;
		flex-wrap: wrap;
	}

	.table-head-row h2 {
		margin: 0;
	}

	.table-scroll {
		overflow-x: auto;
		-webkit-overflow-scrolling: touch;
	}

	.input-table,
	.spec-table {
		width: 100%;
		border-collapse: collapse;
		border: 1px solid var(--td-line);
		background: var(--td-surface);
		font-size: 13.5px;
	}

	.input-table th,
	.input-table td,
	.spec-table th,
	.spec-table td {
		text-align: left;
		padding: 9px 11px;
		border-bottom: 1px solid var(--td-line);
		border-right: 1px solid var(--td-line);
		vertical-align: middle;
	}

	.input-table th,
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
		white-space: nowrap;
	}

	.totals-row td {
		background: var(--td-accent-soft);
		color: var(--td-ink);
		border-top: 1px solid var(--td-accent-border);
	}

	.cell-strong {
		font-weight: 600;
		color: var(--td-ink);
	}

	.cell-accent {
		font-weight: 700;
		color: var(--td-accent);
	}

	.cell-input,
	.cell-select {
		width: 100%;
		padding: 6px 8px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
		font-size: 13.5px;
	}

	.cell-input:focus,
	.cell-select:focus {
		outline: none;
		border-color: var(--td-accent);
	}

	.name-input {
		min-width: 150px;
	}

	.num-input {
		width: 82px;
	}

	.small-input {
		width: 64px;
	}

	.cell-select {
		min-width: 90px;
		cursor: pointer;
	}

	.action-cell {
		text-align: center;
		width: 78px;
	}

	.remove-btn {
		appearance: none;
		border: 1px solid var(--td-line);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
		font-size: 12px;
		padding: 5px 9px;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.remove-btn:hover:not(:disabled) {
		border-color: var(--td-danger);
		color: var(--td-danger);
		background: var(--td-danger-soft);
	}

	.remove-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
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

	.studio-callout {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-left: 3px solid var(--td-accent);
		padding: 28px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 24px;
		flex-wrap: wrap;
	}

	.callout-copy {
		max-width: 720px;
	}

	.callout-copy p {
		margin: 0;
		font-size: 14.5px;
		color: var(--td-ink-secondary);
		line-height: 1.6;
	}

	.callout-actions {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}

	.cross-links {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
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
		.kpi-grid {
			grid-template-columns: repeat(2, 1fr);
		}
		.cross-links {
			grid-template-columns: repeat(2, 1fr);
		}
	}

	@media (max-width: 560px) {
		.page {
			padding: 36px 0 60px;
		}
		.calc-shell {
			padding: 16px;
		}
		.kpi-grid,
		.cross-links {
			grid-template-columns: 1fr;
		}
		.studio-callout {
			padding: 20px;
		}
	}
</style>
