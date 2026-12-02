<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	let stories = $state<2 | 3 | 4>(2);
	let includeBasement = $state(false);
	let ceilingHeightIn = $state<96 | 108 | 120>(108); // 8'-0", 9'-0", 10'-0"
	let slabDepthIn = $state<10 | 12 | 14>(10); // 10", 12", 14"

	function gcd(a: number, b: number): number {
		let x = Math.abs(a);
		let y = Math.abs(b);
		while (y !== 0) {
			const t = y;
			y = x % y;
			x = t;
		}
		return x || 1;
	}

	function formatFeetInches(totalInches: number, signed = false): string {
		const rounded = Math.round(totalInches);
		if (rounded === 0) return `0'-0"`;
		const sign = rounded < 0 ? '-' : signed ? '+' : '';
		const abs = Math.abs(rounded);
		const ft = Math.floor(abs / 12);
		const rem = abs % 12;
		return `${sign}${ft}'-${rem}"`;
	}

	function formatInchesSixteenth(inches: number): string {
		const sixteenths = Math.round(inches * 16);
		const whole = Math.floor(sixteenths / 16);
		const frac = sixteenths % 16;
		if (frac === 0) return `${whole}"`;
		const d = gcd(frac, 16);
		return `${whole}-${frac / d}/${16 / d}"`;
	}

	const floorToFloorIn = $derived(ceilingHeightIn + slabDepthIn);
	const risersPerFlight = $derived(Math.ceil(floorToFloorIn / 7.75));
	const riserHeightIn = $derived(floorToFloorIn / risersPerFlight);
	const treadsPerFlight = $derived(risersPerFlight - 1);
	const minStairRunIn = $derived(treadsPerFlight * 10);
	const totalWallHeightAboveGradeIn = $derived(
		stories * ceilingHeightIn + (stories - 1) * slabDepthIn
	);
	const totalStructureHeightIn = $derived(
		totalWallHeightAboveGradeIn + (includeBasement ? floorToFloorIn : 0)
	);

	interface LevelRow {
		sheet: string;
		label: string;
		elevationIn: number;
		ceilingIn: number;
		notes: string;
	}

	const levelRows = $derived.by(() => {
		const rows: LevelRow[] = [];
		const ordinalNames = [
			'Level 1 (Ground Floor)',
			'Level 2 (Second Floor)',
			'Level 3 (Third Floor)',
			'Level 4 (Fourth Floor)'
		];
		if (includeBasement) {
			rows.push({
				sheet: 'A1.0',
				label: 'Basement (Below Grade)',
				elevationIn: -floorToFloorIn,
				ceilingIn: ceilingHeightIn,
				notes: 'Foundation walls, mechanicals & stair landing'
			});
		}
		for (let i = 0; i < stories; i++) {
			rows.push({
				sheet: `A1.${i + 1}`,
				label: ordinalNames[i],
				elevationIn: i * floorToFloorIn,
				ceilingIn: ceilingHeightIn,
				notes:
					i === 0
						? 'Primary entry datum; base reference for Ghost Below'
						: 'Aligned over Level ' + i + ' via 2D Ghost Below overlay'
			});
		}
		return rows;
	});

	const sheetPacket = $derived.by(() => {
		const sheets = levelRows.map((row) => ({
			code: row.sheet,
			title: `${row.label} — 1/4" = 1'-0" Scaled Plan`
		}));
		sheets.push({
			code: 'A2.0',
			title: 'Combined Door, Window & Material Takeoff Schedules'
		});
		return sheets;
	});

	const engineeringFeatures = [
		{
			num: '01',
			title: '2D Ghost Below Onion-Skin Alignment',
			desc: 'Toggle a translucent projection of the floor below directly onto your active drafting grid so stairwells, load-bearing walls, and wet plumbing stacks align to the exact inch across levels.'
		},
		{
			num: '02',
			title: 'Stacked 3D Cutaway & Inter-Story Slabs',
			desc: 'Inspect all stories stacked simultaneously in real-time WebGL 3D with accurate floor joist/slab assemblies between levels, or isolate any story for interior WASD walkthrough.'
		},
		{
			num: '03',
			title: 'Multi-Sheet PDF Packet & Combined Schedules',
			desc: 'Compile a single vector PDF containing Sheet A1.0 (Basement), A1.1, A1.2, and Sheet A2.0 Combined Door, Window & Material Schedules, plus stacked 3D .OBJ and combined .CSV takeoff.'
		}
	];

	const relatedLinks = [
		{ href: '/material-takeoff-calculator', label: 'Material Takeoff Calculator' },
		{ href: '/adu-floor-plan-maker', label: 'ADU & Garage Conversion Maker' },
		{ href: '/floor-plan-to-dxf', label: 'AutoCAD .DXF Import & Export' },
		{ href: '/blueprint-to-3d', label: '2D Blueprint to Stacked 3D .OBJ' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD — Multi-Story & 2-Story House Plan Maker',
				softwareVersion: '1.3.0',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/two-story-house-plan-maker',
				description:
					'Draft 2-story houses, second-story additions, and basement + multi-story residences up to 6 floors in your browser with 2D Ghost Below alignment, IRC stair run calculator, stacked 3D cutaway, and multi-sheet Blueprint PDF.',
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
						name: '2-Story House Plan Maker',
						item: 'https://www.truedraftcad.com/two-story-house-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>2-Story House &amp; Multi-Story Floor Plan Maker | TrueDraft CAD</title>
	<meta
		name="description"
		content="Draft 2-story house plans, second-story additions, and basement + multi-story residences in your browser. Includes an interactive IRC stair run & elevation calculator, 2D Ghost Below alignment, and Multi-Sheet PDF export."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/two-story-house-plan-maker" />
	<meta property="og:title" content="2-Story House & Multi-Story Floor Plan Maker | TrueDraft CAD" />
	<meta
		property="og:description"
		content="Draft up to 6 floors + Basement with 2D Ghost Below stair alignment, stacked 3D cutaway, IRC stair run calculator, and true-to-scale Multi-Sheet PDF (A1.1, A1.2, A2.0)."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/two-story-house-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<section class="hero">
			<h1>Multi-Story &amp; 2-Story House Floor Plan Maker</h1>
			<p class="lead">
				Draft a 2-story modern residence, second-story addition, or basement + multi-level home to
				the exact inch in your browser. Align stairwells and plumbing stacks across floors with 2D
				<span class="mono">Ghost Below</span>, inspect stacked inter-story slabs in live 3D, and
				compile Multi-Sheet Architectural PDFs (<span class="mono">A1.0, A1.1, A1.2, A2.0</span>)
				with zero monthly subscription.
			</p>
			<div class="actions">
				<a href="/studio?template=two-story-house-1840" class="btn btn-primary"
					>Open 2-Story Modern House (1,904 sq ft) in CAD Studio →</a
				>
				<a href="/studio?template=blank" class="btn">Start Blank 2-Story Plan</a>
			</div>
			<p class="hero-note">
				Zero account required to draft, stack floors, and inspect 3D cutaways. Multi-story PDF
				packets, stacked 3D <span class="mono">.OBJ</span>, and combined schedules unlock once with
				<span class="mono">$29 Pro Lifetime</span>.
			</p>
		</section>

		<!-- INTERACTIVE UTILITY: MULTI-STORY ELEVATION & IRC STAIR RUN CALCULATOR -->
		<section class="section">
			<h2>Multi-Story Elevation &amp; IRC Stair Run Calculator</h2>
			<p class="section-sub">
				Configure your stories, ceiling height, and floor joist assembly to compute finished floor
				elevations, IRC-compliant stair geometry (max <span class="mono">7-3/4"</span> rise, min
				<span class="mono">10"</span> tread), and your multi-sheet blueprint packet.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group">
						<span class="ctrl-label">Above-Grade Stories</span>
						<div class="seg-row" role="group" aria-label="Number of above-grade stories">
							{#each [2, 3, 4] as count}
								<button
									type="button"
									class="seg-btn"
									class:active={stories === count}
									onclick={() => (stories = count as 2 | 3 | 4)}
								>
									{count} Stories
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Ceiling Height (Clear)</span>
						<div class="seg-row" role="group" aria-label="Ceiling height">
							{#each [
								{ val: 96, label: `8'-0"` },
								{ val: 108, label: `9'-0"` },
								{ val: 120, label: `10'-0"` }
							] as opt}
								<button
									type="button"
									class="seg-btn mono"
									class:active={ceilingHeightIn === opt.val}
									onclick={() => (ceilingHeightIn = opt.val as 96 | 108 | 120)}
								>
									{opt.label}
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Floor Joist / Slab Assembly</span>
						<div class="seg-row" role="group" aria-label="Floor joist or slab assembly depth">
							{#each [10, 12, 14] as depth}
								<button
									type="button"
									class="seg-btn mono"
									class:active={slabDepthIn === depth}
									onclick={() => (slabDepthIn = depth as 10 | 12 | 14)}
								>
									{depth}"
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group ctrl-check">
						<label class="check-label">
							<input type="checkbox" bind:checked={includeBasement} />
							<span>Include Basement below grade</span>
						</label>
					</div>
				</div>

				<!-- KEY KPI STRIP -->
				<div class="kpi-grid">
					<div class="kpi-box">
						<div class="kpi-label">Floor-to-Floor Rise</div>
						<div class="mono kpi-val">{formatFeetInches(floorToFloorIn)}</div>
						<div class="kpi-sub mono">{floorToFloorIn}" total per story</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">IRC Stair Risers / Height</div>
						<div class="mono kpi-val">
							{risersPerFlight} × {formatInchesSixteenth(riserHeightIn)}
						</div>
						<div class="kpi-sub mono">{riserHeightIn.toFixed(2)}" (IRC max 7.75")</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Min Horizontal Stair Run</div>
						<div class="mono kpi-val">{formatFeetInches(minStairRunIn)}</div>
						<div class="kpi-sub mono">{treadsPerFlight} treads @ 10" min depth</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Top Plate Height Above Grade</div>
						<div class="mono kpi-val">{formatFeetInches(totalWallHeightAboveGradeIn)}</div>
						<div class="kpi-sub mono">
							{#if includeBasement}
								{formatFeetInches(totalStructureHeightIn)} incl. basement
							{:else}
								{stories} stories · {sheetPacket.length} PDF sheets
							{/if}
						</div>
					</div>
				</div>

				<!-- ELEVATION SCHEDULE & SHEET PACKET -->
				<div class="calc-lower">
					<div class="calc-pane">
						<h3>Finished Floor Elevations</h3>
						<div class="table-scroll">
							<table class="spec-table">
								<thead>
									<tr>
										<th>Sheet</th>
										<th>Story Level</th>
										<th>Finished Floor</th>
										<th>Clear Ceiling</th>
									</tr>
								</thead>
								<tbody>
									{#each levelRows as row}
										<tr>
											<td class="mono cell-accent">{row.sheet}</td>
											<td class="cell-strong">{row.label}</td>
											<td class="mono cell-strong">{formatFeetInches(row.elevationIn, true)}</td>
											<td class="mono">{formatFeetInches(row.ceilingIn)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>

					<div class="calc-pane">
						<h3>Architectural Blueprint Packet</h3>
						<ul class="sheet-list">
							{#each sheetPacket as s}
								<li>
									<span class="mono sheet-code">{s.code}</span>
									<span class="sheet-title">{s.title}</span>
								</li>
							{/each}
						</ul>
						<div class="calc-cta-row">
							<a href="/studio?template=two-story-house-1840" class="btn btn-primary btn-sm"
								>Draft This Multi-Story Stack in Studio →</a
							>
						</div>
					</div>
				</div>
			</div>

			<div class="code-notice">
				<strong>Conceptual Drafting &amp; IRC Code Notice:</strong> Stair calculations follow IRC
				R311.7.5 maximum riser height (<span class="mono">7-3/4"</span>) and minimum tread depth (<span
					class="mono">10"</span
				>) for planning purposes. Local jurisdictions may require
				<span class="mono">11"</span> treads, specific headroom (<span class="mono">6'-8"</span> min),
				landings, or structural engineering stamps before permit submission.
			</div>
		</section>

		<!-- V1.3.0 MULTI-STORY ENGINEERING -->
		<section class="section">
			<h2>Built for Real Multi-Story Residential Drafting</h2>
			<p class="section-sub">
				TrueDraft CAD v1.3.0 handles up to 6 above-grade stories plus a Basement in one unified
				parametric file — keeping stair openings, walls, and schedules synchronized across every
				floor.
			</p>
			<div class="feature-grid">
				{#each engineeringFeatures as feat}
					<div class="feat-card">
						<div class="mono feat-num">{feat.num}</div>
						<h3>{feat.title}</h3>
						<p>{feat.desc}</p>
					</div>
				{/each}
			</div>
		</section>

		<!-- HONEST PRICING & COMPARISON TABLE -->
		<section class="section">
			<h2>One-Time Multi-Story License vs. Recurring CAD Subscriptions</h2>
			<p class="section-sub">
				Need a single-story remodel or ADU? Start at <span class="mono">$9</span> once. Drafting a
				2-story home, addition, or multi-level building? Unlock unlimited multi-story projects with
				<span class="mono">$29 Pro Lifetime</span> and
				<a href="/refunds" class="inline-link">14-day easy refunds</a>.
			</p>
			<div class="table-scroll">
				<table class="spec-table compare-table">
					<thead>
						<tr>
							<th>Capability</th>
							<th>Single Project Pack ($9 once)</th>
							<th class="highlight">Pro Lifetime ($29 once)</th>
							<th>Subscription Floor Plan Apps</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td class="cell-strong">Multi-Story Levels (up to 6 + Basement)</td>
							<td>Single floor export</td>
							<td class="highlight"><strong>Unlimited stories &amp; projects</strong></td>
							<td>$25–$49/month recurring</td>
						</tr>
						<tr>
							<td class="cell-strong">2D Ghost Below &amp; Stacked 3D Cutaway</td>
							<td>Preview in Studio</td>
							<td class="highlight"><strong>Full multi-story 2D + 3D + .OBJ</strong></td>
							<td>Varies; locked to cloud account</td>
						</tr>
						<tr>
							<td class="cell-strong">Multi-Sheet Vector PDF Packet</td>
							<td>Sheet A1.0 + A2.0 (1 floor)</td>
							<td class="highlight"><strong>A1.0, A1.1, A1.2… + A2.0 Combined</strong></td>
							<td>Watermarked or pro-tier only</td>
						</tr>
						<tr>
							<td class="cell-strong">AutoCAD .DXF Import &amp; AIA Export</td>
							<td>Included (1 project)</td>
							<td class="highlight"><strong>Unlimited .DXF + Combined .CSV</strong></td>
							<td>Often unavailable or $40+/mo</td>
						</tr>
						<tr>
							<td class="cell-strong">Ownership &amp; Renewal</td>
							<td>Pay once · No renewal</td>
							<td class="highlight"><strong>Pay once · Own forever (AGPL-3.0)</strong></td>
							<td>Auto-renews every month/year</td>
						</tr>
					</tbody>
				</table>
			</div>
			<div class="bottom-actions">
				<a href="/studio?template=two-story-house-1840" class="btn btn-primary"
					>Open 2-Story Modern House (1,904 sq ft) in CAD Studio →</a
				>
				<a href="/#pricing" class="btn">Compare All One-Time Licenses</a>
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
		padding-bottom: 40px;
		border-bottom: 1px solid var(--td-line);
	}

	h1 {
		font-size: clamp(28px, 4vw, 42px);
		line-height: 1.12;
		margin-bottom: 16px;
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
		font-size: 16px;
		color: var(--td-ink-secondary);
		margin: 0 0 24px;
		line-height: 1.6;
	}

	.actions {
		display: flex;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 14px;
	}

	.hero-note {
		margin: 0;
		font-size: 13px;
		color: var(--td-ink-muted);
	}

	.section {
		padding-top: 44px;
	}

	.section-sub {
		margin: 0 0 20px;
		font-size: 14.5px;
		color: var(--td-ink-secondary);
		max-width: 760px;
	}

	.calc-shell {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 24px;
	}

	.calc-controls {
		display: flex;
		flex-wrap: wrap;
		gap: 20px 28px;
		align-items: flex-end;
		padding-bottom: 22px;
		border-bottom: 1px solid var(--td-line);
	}

	.ctrl-group {
		display: flex;
		flex-direction: column;
		gap: 7px;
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
		padding: 8px 14px;
		font-size: 13.5px;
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
		padding-bottom: 6px;
	}

	.check-label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 13.5px;
		font-weight: 500;
		color: var(--td-ink);
		cursor: pointer;
		user-select: none;
	}

	.check-label input {
		width: 16px;
		height: 16px;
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

	.calc-lower {
		display: grid;
		grid-template-columns: 1.35fr 1fr;
		gap: 24px;
		padding-top: 22px;
	}

	.calc-pane {
		min-width: 0;
	}

	.sheet-list {
		list-style: none;
		margin: 0 0 18px;
		padding: 0;
		border: 1px solid var(--td-line);
		background: var(--td-bg);
	}

	.sheet-list li {
		display: flex;
		align-items: baseline;
		gap: 12px;
		padding: 10px 14px;
		border-bottom: 1px solid var(--td-line);
		font-size: 13.5px;
	}

	.sheet-list li:last-child {
		border-bottom: none;
	}

	.sheet-code {
		font-size: 12.5px;
		font-weight: 700;
		color: var(--td-accent);
		min-width: 40px;
	}

	.sheet-title {
		color: var(--td-ink);
	}

	.calc-cta-row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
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

	.compare-table .highlight {
		background: var(--td-accent-soft);
		color: var(--td-ink);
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

	.feature-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16px;
	}

	.feat-card {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 22px;
	}

	.feat-num {
		font-size: 12px;
		font-weight: 700;
		color: var(--td-accent);
		margin-bottom: 8px;
	}

	.feat-card p {
		margin: 0;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.inline-link {
		color: var(--td-accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.bottom-actions {
		margin-top: 20px;
		display: flex;
		gap: 12px;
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
		.calc-lower,
		.feature-grid {
			grid-template-columns: 1fr;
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
	}
</style>
