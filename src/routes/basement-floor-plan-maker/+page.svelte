<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import TemplatePreviewSvg from '#lib/components/TemplatePreviewSvg.svelte';
	import { STARTER_TEMPLATES } from '#lib/cad/templates.js';

	const basementTemplate =
		STARTER_TEMPLATES.find((t) => t.id === 'finished-basement-suite') ?? STARTER_TEMPLATES[0];
	const basementPlan = basementTemplate.build();

	let egressWidthIn = $state(24);
	let egressHeightIn = $state(36);
	let sillHeightIn = $state(42);
	let ceilingFeet = $state(7);
	let ceilingInches = $state(6);
	let basementWidthFt = $state(36);
	let basementLengthFt = $state(26);

	const netClearSqFt = $derived((egressWidthIn * egressHeightIn) / 144);
	const ceilingTotalIn = $derived(ceilingFeet * 12 + ceilingInches);
	const ceilingFtDec = $derived(ceilingTotalIn / 12);

	const checkAreaPass = $derived(netClearSqFt >= 5.7);
	const checkWidthPass = $derived(egressWidthIn >= 20);
	const checkHeightPass = $derived(egressHeightIn >= 24);
	const checkSillPass = $derived(sillHeightIn <= 44);
	const checkCeilingPass = $derived(ceilingTotalIn >= 84);
	const allChecksPass = $derived(
		checkAreaPass && checkWidthPass && checkHeightPass && checkSillPass && checkCeilingPass
	);

	// Basement finishing area & drywall takeoff (4'x8' = 32 sq ft per sheet + 10% waste)
	const basementAreaSqFt = $derived(basementWidthFt * basementLengthFt);
	const perimeterLf = $derived(2 * (basementWidthFt + basementLengthFt));
	const estPartitionLf = $derived(Math.round(perimeterLf * 0.55));
	const perimeterDrywallSqFt = $derived(perimeterLf * ceilingFtDec);
	const partitionDrywallSqFt = $derived(estPartitionLf * ceilingFtDec * 2);
	const ceilingDrywallSqFt = $derived(basementAreaSqFt);
	const totalWallDrywallSheets = $derived(
		Math.ceil(((perimeterDrywallSqFt + partitionDrywallSqFt) / 32) * 1.1)
	);
	const totalCeilingDrywallSheets = $derived(Math.ceil((ceilingDrywallSqFt / 32) * 1.1));
	const totalDrywallSheets = $derived(totalWallDrywallSheets + totalCeilingDrywallSheets);

	const ircChecks = $derived([
		{
			code: 'IRC R310.2.1',
			metric: 'Net Clear Opening Area',
			actual: `${netClearSqFt.toFixed(2)} sq ft`,
			threshold: 'Min 5.70 sq ft (below grade)',
			pass: checkAreaPass
		},
		{
			code: 'IRC R310.2.1',
			metric: 'Net Clear Opening Width',
			actual: `${egressWidthIn}"`,
			threshold: 'Min 20"',
			pass: checkWidthPass
		},
		{
			code: 'IRC R310.2.1',
			metric: 'Net Clear Opening Height',
			actual: `${egressHeightIn}"`,
			threshold: 'Min 24"',
			pass: checkHeightPass
		},
		{
			code: 'IRC R310.2.2',
			metric: 'Sill Height Above Floor',
			actual: `${sillHeightIn}"`,
			threshold: 'Max 44"',
			pass: checkSillPass
		},
		{
			code: 'IRC R305.1',
			metric: 'Habitable Ceiling Height',
			actual: `${ceilingFeet}'-${ceilingInches}" (${ceilingTotalIn}")`,
			threshold: `Min 7'-0" (6'-4" under beams/ducts)`,
			pass: checkCeilingPass
		}
	]);

	const zoningChecklist = [
		{
			num: '01',
			title: 'Egress Bedroom & Window Well Clearance',
			desc: 'Every below-grade sleeping room requires an emergency escape and rescue opening (min 5.7 sq ft net clear, 20" wide, 24" high, max 44" sill). Window wells need at least 9 sq ft horizontal area (min 36" projection) and a permanent ladder when deeper than 44".'
		},
		{
			num: '02',
			title: 'Wet Bar & Bathroom Plumbing Stack',
			desc: 'Group the basement wet bar, full bath, and laundry wall along or near your existing main sanitary stack to minimize concrete trenching, or plan an ejector pit where fixtures sit below the main sewer invert.'
		},
		{
			num: '03',
			title: 'Mechanical, HVAC & Panel Clearance',
			desc: 'Reserve an accessible utility room for the furnace, water heater, and sump pit. Maintain NEC 30" wide by 36" deep clear working space in front of the main electrical panel with zero shelving or obstructions.'
		},
		{
			num: '04',
			title: 'Stairs Under Level 1 via Ghost Alignment',
			desc: 'Use TrueDraft CAD multi-level drafting (Level B1 below Level 1) with 2D Ghost overlay so basement stairs, load-bearing teleposts, and plumbing chases align cleanly with the ground floor above while preserving 6\'-8" stair headroom.'
		}
	];

	const faqs = [
		{
			q: 'What makes a basement bedroom legally count as an egress bedroom under the IRC?',
			a: 'Under US IRC R310 reference rules, a below-grade sleeping room needs an operable egress window or exterior door with at least 5.7 sq ft of net clear opening (not rough-opening glass size), minimum 20 inches clear width, minimum 24 inches clear height, and a sill no higher than 44 inches above the finished floor. Always verify local amendments with your city or county building department.'
		},
		{
			q: 'Can I draft a Level B1 basement underneath my main floor plan?',
			a: 'Yes. TrueDraft CAD supports below-grade Level B1 modeling alongside Level 1 and upper floors in one file. You can align stairwells, bearing walls, and plumbing stacks using the 2D Ghost overlay and inspect stacked levels in 3D cutaway.'
		},
		{
			q: 'Does the drywall sheet calculator include interior partitions and ceiling?',
			a: 'Yes. The checker estimates 4\'x8\' sheets (with 10% waste) separately for perimeter furring walls, typical interior room partitions (about 55% of perimeter length, finished both sides), and the basement ceiling. Inside CAD Studio, your live takeoff recalculates from the exact walls you draw.'
		},
		{
			q: 'Can I export scaled blueprints for contractor bids without a subscription?',
			a: 'Yes. Editing templates and inspecting 3D cutaways are free with no signup. Clean 1/4" = 1\'-0" vector Blueprint PDFs, layered AutoCAD .DXF files, 3D .OBJ models, and .CSV material takeoffs unlock with a one-time license ($9 Single Project, $29 Pro Lifetime, or $79 Studio).'
		}
	];

	const relatedLinks = [
		{ href: '/two-story-house-plan-maker', label: '2-Story & Multi-Level Plan Maker' },
		{ href: '/barndominium-floor-plan-maker', label: 'Barndominium Floor Plan Maker' },
		{ href: '/garage-floor-plan-maker', label: 'Detached Garage & Workshop Maker' },
		{ href: '/templates', label: 'All 14 Architectural Templates' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD Finished Basement Floor Plan Maker',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/basement-floor-plan-maker',
				description:
					'Plan finished basement layouts (Level B1) with egress bedrooms, wet bars, stairs, and utility rooms. Includes an interactive US IRC R310 egress window and ceiling clearance checker plus scaled PDF and AutoCAD .DXF export.',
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
						name: 'Finished Basement Floor Plan Maker',
						item: 'https://www.truedraftcad.com/basement-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Finished Basement Floor Plan Maker (IRC R310 Egress Checker) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Free browser finished basement floor plan maker for Level B1 layouts with egress bedrooms, wet bars, and utility rooms. Check US IRC R310 egress window sizing and drywall sheets live."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/basement-floor-plan-maker" />
	<meta
		property="og:title"
		content="Finished Basement Floor Plan Maker (IRC R310 Egress Checker) | TrueDraft CAD"
	/>
	<meta
		property="og:description"
		content="Draft lower-level Level B1 basements with egress bedrooms, wet bars, and aligned stairs in 2D and 3D. Check IRC R310 egress windows and ceiling height live."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/basement-floor-plan-maker" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta
		name="twitter:title"
		content="Finished Basement Floor Plan Maker (IRC R310 Egress Checker) | TrueDraft CAD"
	/>
	<meta
		name="twitter:description"
		content="Edit a 36x26 finished basement suite free in 2D/3D and verify IRC R310 egress window openings, ceiling clearances, and finishing drywall sheet counts."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO WITH LIVE SSR TEMPLATE PREVIEW -->
		<section class="hero-grid">
			<div class="hero-copy">
				<h1>Finished Basement Floor Plan Maker</h1>
				<p class="lead">
					Model lower-level <span class="mono">Level B1</span> basement finishes with egress
					bedrooms, wet bars, full bathrooms, stair landings, and mechanical rooms to the exact inch
					in your browser. Inspect clearances in 3D cutaway and export scaled
					<span class="mono">1/4" = 1'-0"</span> Blueprint PDFs and layered AutoCAD
					<span class="mono">.DXF</span> files for contractors.
				</p>
				<div class="actions">
					<a href="/studio?template=finished-basement-suite" class="btn btn-primary"
						>Edit Finished Basement Suite Free</a
					>
					<a href="/studio?template=finished-basement-suite&view=3d" class="btn"
						>Inspect 3D Cutaway</a
					>
				</div>
				<p class="hero-note">
					Zero signup required to edit walls, egress windows, and wet bar layouts in 2D and 3D.
					One-time export licenses start at <span class="mono">$9</span>.
				</p>
			</div>

			<div class="preview-card">
				<div class="preview-frame">
					<TemplatePreviewSvg plan={basementPlan} width={640} height={400} />
				</div>
				<div class="preview-meta mono">
					<span>36'-0" × 26'-0"</span>
					<span>936 sq ft</span>
					<span>Level B1 · Basement</span>
				</div>
			</div>
		</section>

		<!-- INTERACTIVE TOOL: US IRC R310 BASEMENT EGRESS WINDOW & CEILING CLEARANCE CHECKER -->
		<section class="section">
			<h2>US IRC R310 Basement Egress Window &amp; Ceiling Clearance Checker</h2>
			<p class="section-sub">
				Enter your proposed egress window net clear opening, sill height, finished ceiling height,
				and basement footprint to check common US IRC R310 and R305 reference thresholds and
				estimate finishing drywall sheet counts.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group">
						<label class="ctrl-label" for="egress-w">Egress Net Clear Width (in)</label>
						<div class="input-row">
							<input
								id="egress-w"
								type="number"
								min="12"
								max="60"
								step="1"
								class="num-input mono"
								bind:value={egressWidthIn}
							/>
							<span class="mono unit-hint">min 20"</span>
						</div>
					</div>

					<div class="ctrl-group">
						<label class="ctrl-label" for="egress-h">Egress Net Clear Height (in)</label>
						<div class="input-row">
							<input
								id="egress-h"
								type="number"
								min="12"
								max="72"
								step="1"
								class="num-input mono"
								bind:value={egressHeightIn}
							/>
							<span class="mono unit-hint">min 24"</span>
						</div>
					</div>

					<div class="ctrl-group">
						<label class="ctrl-label" for="sill-h">Sill Height Above Floor (in)</label>
						<div class="input-row">
							<input
								id="sill-h"
								type="number"
								min="18"
								max="60"
								step="1"
								class="num-input mono"
								bind:value={sillHeightIn}
							/>
							<span class="mono unit-hint">max 44"</span>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Finished Ceiling Height</span>
						<div class="dual-input">
							<label class="sr-only" for="ceil-ft">Ceiling height feet</label>
							<input
								id="ceil-ft"
								type="number"
								min="6"
								max="10"
								step="1"
								class="num-input mono"
								bind:value={ceilingFeet}
							/>
							<span class="mono sep">ft</span>
							<label class="sr-only" for="ceil-in">Ceiling height inches</label>
							<input
								id="ceil-in"
								type="number"
								min="0"
								max="11"
								step="1"
								class="num-input mono"
								bind:value={ceilingInches}
							/>
							<span class="mono sep">in</span>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Basement Footprint (W × L ft)</span>
						<div class="dual-input">
							<label class="sr-only" for="base-w">Basement width in feet</label>
							<input
								id="base-w"
								type="number"
								min="16"
								max="80"
								step="1"
								class="num-input mono"
								bind:value={basementWidthFt}
							/>
							<span class="mono sep">×</span>
							<label class="sr-only" for="base-l">Basement length in feet</label>
							<input
								id="base-l"
								type="number"
								min="14"
								max="60"
								step="1"
								class="num-input mono"
								bind:value={basementLengthFt}
							/>
							<span class="mono sep">ft</span>
						</div>
					</div>
				</div>

				<!-- OVERALL STATUS BAR -->
				<div class="status-banner" class:status-pass={allChecksPass} class:status-warn={!allChecksPass}>
					<div class="status-left">
						<span class="mono status-badge"
							>{allChecksPass ? 'PASS' : 'NEEDS ADJUSTMENT'}</span
						>
						<span class="status-text">
							{#if allChecksPass}
								All 5 IRC R310 / R305 reference thresholds satisfied ({netClearSqFt.toFixed(2)} sq
								ft net clear opening, {ceilingFeet}'-{ceilingInches}" clear ceiling).
							{:else}
								One or more dimensions fall outside baseline IRC R310 / R305 reference thresholds.
								Review highlighted items below.
							{/if}
						</span>
					</div>
				</div>

				<!-- IRC CHECKS TABLE + FINISHING TAKEOFF -->
				<div class="calc-lower">
					<div class="calc-pane">
						<h3>IRC R310 &amp; R305 Reference Checks</h3>
						<div class="table-scroll">
							<table class="spec-table">
								<thead>
									<tr>
										<th>Code Ref</th>
										<th>Requirement</th>
										<th>Your Input</th>
										<th>IRC Threshold</th>
										<th>Status</th>
									</tr>
								</thead>
								<tbody>
									{#each ircChecks as row}
										<tr>
											<td class="mono cell-accent">{row.code}</td>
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
						<h3>Estimated Finishing Drywall Takeoff</h3>
						<div class="takeoff-grid">
							<div class="kpi-box">
								<div class="kpi-label">Basement Area</div>
								<div class="mono kpi-val">{basementAreaSqFt.toLocaleString()} sq ft</div>
								<div class="kpi-sub mono">{perimeterLf} LF perimeter</div>
							</div>
							<div class="kpi-box">
								<div class="kpi-label">Total 4' × 8' Drywall Sheets</div>
								<div class="mono kpi-val">{totalDrywallSheets} sheets</div>
								<div class="kpi-sub mono">Includes 10% waste factor</div>
							</div>
							<div class="kpi-box">
								<div class="kpi-label">Perimeter + Partition Walls</div>
								<div class="mono kpi-val">{totalWallDrywallSheets} sheets</div>
								<div class="kpi-sub mono">~{estPartitionLf} LF interior partitions</div>
							</div>
							<div class="kpi-box">
								<div class="kpi-label">Ceiling Drywall (4' × 8')</div>
								<div class="mono kpi-val">{totalCeilingDrywallSheets} sheets</div>
								<div class="kpi-sub mono">{ceilingDrywallSqFt.toLocaleString()} sq ft net</div>
							</div>
						</div>
						<div class="calc-cta-row">
							<a href="/studio?template=finished-basement-suite" class="btn btn-primary btn-sm"
								>Edit Finished Basement Suite in Studio</a
							>
							<a href="/studio?template=two-story-house-1840" class="btn btn-sm"
								>Open Multi-Story + Level B1</a
							>
						</div>
					</div>
				</div>
			</div>

			<div class="code-notice">
				<strong>Conceptual Drafting &amp; Local Code Notice:</strong> IRC R310 and R305 values shown
				here are general US reference thresholds for conceptual space planning and estimating. Net
				clear opening is measured with the sash fully open, not by rough frame size. Always confirm
				local AHJ amendments, window well dimensions, smoke/CO alarms, moisture barriers, and permit
				requirements with your local building department or a licensed architect/PE.
			</div>
		</section>

		<!-- COMMON BASEMENT ZONING CHECKLIST -->
		<section class="section">
			<h2>Basement Layout &amp; Zoning Planning Checklist</h2>
			<p class="section-sub">
				Four structural and code constraints to resolve early before framing interior partitions on
				a lower-level concrete slab.
			</p>
			<div class="feature-grid">
				{#each zoningChecklist as item}
					<div class="feat-card">
						<div class="mono feat-num">{item.num}</div>
						<h3>{item.title}</h3>
						<p>{item.desc}</p>
					</div>
				{/each}
			</div>
		</section>

		<!-- HONEST ONE-TIME PRICING STRIP -->
		<section class="pricing-strip">
			<div class="pricing-copy">
				<h2>Draft your basement free. Export scaled sheets once.</h2>
				<p>
					Draw Level B1 rooms, place egress windows and wet bar fixtures, and inspect 3D cutaways
					free with no account. Unlock clean vector <span class="mono">.PDF</span> blueprints,
					layered AutoCAD <span class="mono">.DXF</span>, 3D <span class="mono">.OBJ</span>, and
					<span class="mono">.CSV</span> material takeoffs for <span class="mono">$9</span> Single
					Project, <span class="mono">$29</span> Pro Lifetime, or <span class="mono">$79</span>
					Studio (5 seats). Backed by a
					<a href="/refunds" class="inline-link">14-day refund guarantee</a> and
					<a href="/open-source" class="inline-link">AGPL-3.0 open-source</a> code.
				</p>
			</div>
			<div class="pricing-actions">
				<a href="/studio?template=finished-basement-suite" class="btn btn-primary"
					>Edit Finished Basement Suite Free</a
				>
				<a href="/#pricing" class="btn">Compare Licenses</a>
			</div>
		</section>

		<!-- FAQ -->
		<section class="section">
			<h2>Finished Basement Drafting FAQ</h2>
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
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 16px;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--td-line);
		align-items: end;
	}

	.ctrl-group {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
	}

	.ctrl-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.input-row,
	.dual-input {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.num-input {
		width: 100%;
		min-width: 0;
		padding: 8px 10px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		background: var(--td-bg);
		color: var(--td-ink);
		font-size: 13.5px;
		font-weight: 600;
	}

	.num-input:focus {
		outline: 2px solid var(--td-accent);
		outline-offset: -1px;
		background: var(--td-surface);
	}

	.unit-hint,
	.sep {
		font-size: 11.5px;
		color: var(--td-ink-muted);
		white-space: nowrap;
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

	.calc-lower {
		display: grid;
		grid-template-columns: 1.35fr 1fr;
		gap: 24px;
		padding-top: 22px;
	}

	.calc-pane {
		min-width: 0;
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
		font-size: 13px;
	}

	.spec-table th,
	.spec-table td {
		text-align: left;
		padding: 10px 12px;
		border-bottom: 1px solid var(--td-line);
		border-right: 1px solid var(--td-line);
		vertical-align: middle;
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

	.takeoff-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px;
		margin-bottom: 16px;
	}

	.kpi-box {
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		padding: 12px 14px;
		min-width: 0;
	}

	.kpi-label {
		font-size: 11.5px;
		color: var(--td-ink-secondary);
		margin-bottom: 5px;
		font-weight: 500;
	}

	.kpi-val {
		font-size: 18px;
		font-weight: 700;
		color: var(--td-ink);
		line-height: 1.2;
		margin-bottom: 4px;
	}

	.kpi-sub {
		font-size: 11px;
		color: var(--td-accent);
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

	.feature-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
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
		line-height: 1.58;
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
		.feature-grid,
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
		.takeoff-grid,
		.cross-links {
			grid-template-columns: 1fr;
		}
		.pricing-strip {
			padding: 20px;
		}
	}
</style>
