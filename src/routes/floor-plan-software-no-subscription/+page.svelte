<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	type HorizonMonths = 3 | 12 | 24 | 36;
	type SeatMode = 'solo' | 'team';

	let months = $state<HorizonMonths>(12);
	let projects = $state(3);
	let seatMode = $state<SeatMode>('solo');

	const HORIZON_OPTIONS: Array<{ value: HorizonMonths; label: string }> = [
		{ value: 3, label: '3 months' },
		{ value: 12, label: '12 months (1 year)' },
		{ value: 24, label: '24 months (2 years)' },
		{ value: 36, label: '36 months (3 years)' }
	];

	// Transparent 2026 published monthly per-seat benchmarks
	const SUB_PLANNER_MONTHLY = 29; // Typical browser room planner ($20-$39/mo)
	const DESKTOP_CAD_MONTHLY = 200; // Typical commercial desktop CAD suite ($180-$250/mo)

	const modeledSeats = $derived(seatMode === 'team' ? 3 : 1);

	const recommendedTier = $derived.by(() => {
		if (seatMode === 'team') {
			return {
				name: 'Studio Team (Up to 5 Seats)',
				price: 79,
				note: 'One-time license covering 2–5 team seats and unlimited projects'
			};
		}
		if (projects === 1) {
			return {
				name: 'Single Project Pack',
				price: 9,
				note: 'One-time export unlock for 1 complete floor plan project'
			};
		}
		return {
			name: 'Pro Lifetime',
			price: 29,
			note: 'One-time license for unlimited single- and multi-story projects'
		};
	});

	const subPlannerTotal = $derived(SUB_PLANNER_MONTHLY * months * modeledSeats);
	const subPlannerSavings = $derived(Math.max(0, subPlannerTotal - recommendedTier.price));

	const desktopCadTotal = $derived(DESKTOP_CAD_MONTHLY * months * modeledSeats);
	const desktopCadSavings = $derived(Math.max(0, desktopCadTotal - recommendedTier.price));

	function formatUsd(amount: number): string {
		return '$' + Math.round(amount).toLocaleString('en-US');
	}

	interface ComparisonRow {
		capability: string;
		truedraft: string;
		subPlanners: string;
		ossDesktop: string;
		commercialBim: string;
	}

	const architectureRows: ComparisonRow[] = [
		{
			capability: 'Pricing model',
			truedraft: 'Free to draft; $9 Single Project, $29 Pro Lifetime, or $79 Studio (5 seats) one-time',
			subPlanners: 'Recurring $20–$39/mo per seat (often billed annually)',
			ossDesktop: 'Free (GPL / open source)',
			commercialBim: '$180–$250/mo per seat subscription or $2,000+ perpetual + maintenance'
		},
		{
			capability: 'Runs in browser (no install)',
			truedraft: 'Yes — opens directly in modern desktop browsers with zero install or account',
			subPlanners: 'Yes — browser-based, typically requires account signup before saving',
			ossDesktop: 'No — desktop installer required (Windows, macOS, Linux)',
			commercialBim: 'No — heavy desktop workstation install (often Windows-primary)'
		},
		{
			capability: 'Multi-story (up to 6 floors + Basement)',
			truedraft: 'Yes — up to 6 above-grade floors + Basement with 2D Ghost Below alignment',
			subPlanners: 'Usually gated to higher paid monthly tiers; limited vertical stack controls',
			ossDesktop: 'Sweet Home 3D supports multiple levels; LibreCAD is 2D drafting only',
			commercialBim: 'Yes — full multi-story, split-level, roof framing, and structural modeling'
		},
		{
			capability: 'True physical-scale vector PDF (1/4"=1\'-0")',
			truedraft: 'Yes — deterministic 1/4"=1\'-0" & metric vector PDF packets (A1.0–A2.0)',
			subPlanners: 'Often rasterized, watermarked, or restricted to pro monthly tiers',
			ossDesktop: 'LibreCAD plots scaled 2D PDF; Sweet Home 3D focuses on visual prints',
			commercialBim: 'Yes — full architectural plotting, layout sheets, and title block sets'
		},
		{
			capability: 'AutoCAD .DXF import & AIA-layer export',
			truedraft: 'Yes — DXF R12 import + 1:1 model-space export on standard AIA layers',
			subPlanners: 'Rarely included on base plans; frequently locked behind top-tier subscriptions',
			ossDesktop: 'LibreCAD reads/writes native DXF; Sweet Home 3D has limited CAD DXF support',
			commercialBim: 'Yes — native DWG/DXF/IFC import and export'
		},
		{
			capability: 'Live 3D cutaway & .OBJ export',
			truedraft: 'Yes — real-time WebGL stacked 3D cutaway, WASD walkthrough, and .OBJ mesh export',
			subPlanners: 'Yes — 3D views included; .OBJ export often restricted or cloud-rendered',
			ossDesktop: 'Sweet Home 3D includes 3D preview & .OBJ export; LibreCAD is 2D only',
			commercialBim: 'Yes — full 3D rendering, sections, elevations, and BIM/OBJ/FBX export'
		},
		{
			capability: 'Material takeoff (drywall/paint/flooring)',
			truedraft: 'Yes — live room area, drywall sheet, paint gallon, flooring, and .CSV schedule',
			subPlanners: 'Basic room area labels; material takeoffs rarely included',
			ossDesktop: 'Manual measurement or third-party plugins required',
			commercialBim: 'Yes — detailed parametric schedules and full quantity takeoffs'
		},
		{
			capability: 'Open-source code',
			truedraft: 'Yes — GNU AGPL-3.0 source code published on GitHub',
			subPlanners: 'No — closed proprietary cloud software',
			ossDesktop: 'Yes — GPL open-source desktop codebases',
			commercialBim: 'No — closed proprietary software'
		},
		{
			capability: 'Best suited for',
			truedraft:
				'Homeowners, remodelers, ADU builders & contractors needing fast scaled plans and DXF/PDF exports without recurring fees',
			subPlanners: 'Interior staging, furniture mood boards, and marketing real-estate floor visuals',
			ossDesktop: 'Offline desktop workflows, Linux workstations, and zero-cost local 2D/3D drafting',
			commercialBim:
				'Licensed architects and engineering firms producing stamped structural/MEP permit construction sets'
		}
	];

	const starterTemplates = [
		{
			title: '2-Story Modern House (1,904 sq ft)',
			spec: '34\' × 28\' · 2 Stories · 3 Bed / 2.5 Bath',
			desc: 'Aligned stairwell across Level 1 and Level 2 with full ground floor living core and multi-sheet PDF packet.',
			href: '/studio?template=two-story-house-1840'
		},
		{
			title: 'Backyard Detached ADU',
			spec: '540 sq ft · Studio · Kitchen & Bath',
			desc: 'Compact backyard accessory dwelling unit with full galley kitchen, bathroom plumbing wall, and laundry closet.',
			href: '/studio?template=backyard-adu'
		},
		{
			title: '2-Car Garage Conversion',
			spec: '20\' × 22\' · 440 sq ft · ADU Conversion',
			desc: 'Standard two-car garage footprint converted into a livable studio with bath, kitchen run, and front glazing.',
			href: '/studio?template=garage-conversion-adu'
		},
		{
			title: 'Kitchen & Living Remodel',
			spec: '340 sq ft · 8\' Island · Pantry',
			desc: 'Open-concept kitchen renovation layout with 8-foot island clearance, walk-in pantry, and breakfast nook.',
			href: '/studio?template=kitchen-remodel'
		}
	];

	const faqs = [
		{
			q: 'Is TrueDraft CAD really free to try on my own plan?',
			a: 'Yes. You can open the CAD Studio in your browser with no account, draft your entire single- or multi-story floor plan to the exact inch or millimeter, import an existing .DXF, inspect the live 3D cutaway, and preview the scaled blueprint sheet for free. You only pay once if you choose to export clean, unwatermarked production files.'
		},
		{
			q: 'Why one-time pricing instead of a monthly subscription?',
			a: 'Most homeowners, remodelers, and builders do not draft floor plans every week of the year. Paying $29/month indefinitely just to keep access to a kitchen remodel or ADU drawing does not align with how residential projects work. TrueDraft CAD runs the 2D CAD solver, 3D WebGL viewport, and PDF/DXF/OBJ exporters locally in your browser, which keeps infrastructure overhead low enough to offer $9, $29, and $79 one-time licenses.'
		},
		{
			q: 'What happens to my files if I stop paying?',
			a: 'There is no recurring billing to stop. Your projects can be saved locally as plain open JSON files at any time, and exported deliverables are standard AutoCAD .DXF R12, vector .PDF, 3D .OBJ, .SVG, 4K .PNG, and .CSV files that open in any CAD viewer or editor forever without a TrueDraft login.'
		},
		{
			q: 'Can I self-host the AGPL-3.0 source code?',
			a: 'Yes. TrueDraft CAD is published under the GNU AGPL-3.0 license on GitHub. Developers, studios, and self-hosters can audit the geometry engine and exporters, build from source, or run their own instance under the terms of the AGPL-3.0 license. See the Open Source page for repository links and build instructions.'
		},
		{
			q: 'What if I need a refund?',
			a: 'Every one-time license ($9 Single Project, $29 Pro Lifetime, and $79 Studio Team) is backed by a straightforward 14-day refund guarantee. If the exported PDF, DXF, or 3D OBJ files do not fit your workflow, submit a request on the Refunds page or email support directly.'
		}
	];

	const relatedLinks = [
		{ href: '/two-story-house-plan-maker', label: '2-Story House Plan Maker' },
		{ href: '/floor-plan-to-dxf', label: 'AutoCAD .DXF Import & Export' },
		{ href: '/adu-floor-plan-maker', label: 'ADU & Garage Conversion Maker' },
		{ href: '/material-takeoff-calculator', label: 'Material Takeoff Calculator' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD — Floor Plan CAD Software With No Subscription',
				softwareVersion: '1.3.0',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/floor-plan-software-no-subscription',
				description:
					'Open-source browser 2D/3D multi-story floor plan CAD with no monthly subscription. Draft free and unlock one-time $9, $29, or $79 licenses for true-scale vector PDF, AutoCAD .DXF R12, and 3D .OBJ export.',
				license: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
				offers: [
					{
						'@type': 'Offer',
						name: 'Single Project Pack',
						price: '9',
						priceCurrency: 'USD',
						availability: 'https://schema.org/InStock'
					},
					{
						'@type': 'Offer',
						name: 'Pro Lifetime',
						price: '29',
						priceCurrency: 'USD',
						availability: 'https://schema.org/InStock'
					},
					{
						'@type': 'Offer',
						name: 'Studio Team (5 Seats)',
						price: '79',
						priceCurrency: 'USD',
						availability: 'https://schema.org/InStock'
					}
				]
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
						name: 'Floor Plan CAD Software With No Subscription',
						item: 'https://www.truedraftcad.com/floor-plan-software-no-subscription'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Floor Plan CAD Software with No Subscription (One-Time License) | TrueDraft CAD</title>
	<meta
		name="description"
		content="Open-source browser 2D/3D multi-story floor plan CAD with no monthly subscription. Compare subscription room planners vs one-time $9/$29 CAD export licenses for scaled PDF, AutoCAD .DXF, and 3D .OBJ."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/floor-plan-software-no-subscription" />
	<meta
		property="og:title"
		content="Floor Plan CAD Software with No Subscription (One-Time License) | TrueDraft CAD"
	/>
	<meta
		property="og:description"
		content="Open-source browser 2D/3D multi-story floor plan CAD with no monthly subscription. Draft free and unlock one-time $9/$29/$79 export licenses."
	/>
	<meta property="og:type" content="website" />
	<meta
		property="og:url"
		content="https://www.truedraftcad.com/floor-plan-software-no-subscription"
	/>
	<meta property="og:site_name" content="TrueDraft CAD" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<!-- HERO -->
		<section class="hero">
			<h1>Floor Plan CAD Software With No Subscription</h1>
			<p class="lead">
				Draft accurate 2D/3D single- and multi-story floor plans free in your browser with no
				account required. Pay once — <span class="mono">$9</span> Single Project,
				<span class="mono">$29</span> Pro Lifetime, or <span class="mono">$79</span> Studio (5
				seats) — only when you need clean, unwatermarked production exports: true-scale vector
				<span class="mono">.PDF</span>, layered AutoCAD <span class="mono">.DXF</span>, 3D
				<span class="mono">.OBJ</span>, and <span class="mono">.CSV</span> material takeoffs.
			</p>
			<div class="actions">
				<a href="/studio?template=two-story-house-1840" class="btn btn-primary"
					>Open 2-Story House Plan in CAD Studio →</a
				>
				<a href="/open-source" class="btn">Inspect AGPL-3.0 Open Source</a>
			</div>
			<p class="hero-note">
				Zero recurring billing. No cloud lock-in. Open-format exports backed by
				<a href="/refunds" class="inline-link">14-day easy refunds</a>.
			</p>
		</section>

		<!-- INTERACTIVE SUBSCRIPTION VS. ONE-TIME CAD COST CALCULATOR -->
		<section class="section">
			<h2>Subscription vs. One-Time CAD Cost Calculator</h2>
			<p class="section-sub">
				Select your planning horizon, project count, and team size to compare TrueDraft CAD's
				one-time license against typical recurring browser planners and desktop CAD subscriptions.
			</p>

			<div class="calc-shell">
				<div class="calc-controls">
					<div class="ctrl-group">
						<span class="ctrl-label">Usage Horizon</span>
						<div class="seg-row" role="group" aria-label="Usage horizon">
							{#each HORIZON_OPTIONS as opt}
								<button
									type="button"
									class="seg-btn"
									class:active={months === opt.value}
									onclick={() => (months = opt.value)}
								>
									{opt.label}
								</button>
							{/each}
						</div>
					</div>

					<div class="ctrl-group ctrl-slider">
						<div class="slider-head">
							<label for="project-count-slider" class="ctrl-label">Floor Plan Projects</label>
							<span class="mono slider-readout"
								>{projects} {projects === 1 ? 'project' : 'projects'}</span
							>
						</div>
						<input
							id="project-count-slider"
							type="range"
							min="1"
							max="12"
							step="1"
							bind:value={projects}
							class="range-input"
						/>
						<div class="mono slider-ticks" aria-hidden="true">
							<span>1</span>
							<span>6</span>
							<span>12</span>
						</div>
					</div>

					<div class="ctrl-group">
						<span class="ctrl-label">Seats Needed</span>
						<div class="seg-row" role="group" aria-label="Seats needed">
							<button
								type="button"
								class="seg-btn"
								class:active={seatMode === 'solo'}
								onclick={() => (seatMode = 'solo')}
							>
								1 person
							</button>
							<button
								type="button"
								class="seg-btn"
								class:active={seatMode === 'team'}
								onclick={() => (seatMode = 'team')}
							>
								2–5 team seats
							</button>
						</div>
					</div>
				</div>

				<!-- KEY KPI STRIP -->
				<div class="kpi-grid">
					<div class="kpi-box kpi-highlight">
						<div class="kpi-label">TrueDraft CAD ({recommendedTier.name})</div>
						<div class="mono kpi-val">{formatUsd(recommendedTier.price)}</div>
						<div class="kpi-sub mono">$0/mo recurring · Pay once</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Typical Browser Planner ($29/mo)</div>
						<div class="mono kpi-val">{formatUsd(subPlannerTotal)}</div>
						<div class="kpi-sub mono">
							Save {formatUsd(subPlannerSavings)} over {months} mo
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Desktop Architectural CAD ($200/mo)</div>
						<div class="mono kpi-val">{formatUsd(desktopCadTotal)}</div>
						<div class="kpi-sub mono">
							Save {formatUsd(desktopCadSavings)} over {months} mo
						</div>
					</div>
					<div class="kpi-box">
						<div class="kpi-label">Effective Cost Per Project (TrueDraft)</div>
						<div class="mono kpi-val">
							{formatUsd(recommendedTier.price / projects)}
						</div>
						<div class="kpi-sub mono">
							{projects} {projects === 1 ? 'project' : 'projects'} · {seatMode === 'team'
								? 'up to 5 seats'
								: '1 seat'}
						</div>
					</div>
				</div>

				<!-- COST BREAKDOWN TABLE -->
				<div class="calc-table-wrap">
					<div class="table-scroll">
						<table class="spec-table compare-table">
							<thead>
								<tr>
									<th>Licensing Model</th>
									<th>Tier / Benchmark</th>
									<th>Recurring Fee</th>
									<th>Total ({months} Months)</th>
									<th>Savings vs. TrueDraft</th>
								</tr>
							</thead>
							<tbody>
								<tr>
									<td class="cell-strong highlight">TrueDraft CAD (One-Time)</td>
									<td class="highlight">{recommendedTier.name}</td>
									<td class="mono highlight">$0 / mo</td>
									<td class="mono cell-strong highlight">{formatUsd(recommendedTier.price)}</td>
									<td class="mono cell-accent highlight">Baseline ($0 renewal)</td>
								</tr>
								<tr>
									<td class="cell-strong">Subscription Browser Planner</td>
									<td>
										$29/mo per seat benchmark{seatMode === 'team' ? ' (modeled at 3 seats)' : ''}
									</td>
									<td class="mono">{formatUsd(SUB_PLANNER_MONTHLY * modeledSeats)} / mo</td>
									<td class="mono cell-strong">{formatUsd(subPlannerTotal)}</td>
									<td class="mono cell-savings">Save {formatUsd(subPlannerSavings)}</td>
								</tr>
								<tr>
									<td class="cell-strong">Commercial Desktop CAD Suite</td>
									<td>
										$200/mo per seat benchmark{seatMode === 'team' ? ' (modeled at 3 seats)' : ''}
									</td>
									<td class="mono">{formatUsd(DESKTOP_CAD_MONTHLY * modeledSeats)} / mo</td>
									<td class="mono cell-strong">{formatUsd(desktopCadTotal)}</td>
									<td class="mono cell-savings">Save {formatUsd(desktopCadSavings)}</td>
								</tr>
							</tbody>
						</table>
					</div>

					<div class="calc-footer-row">
						<p class="tier-rec-note">
							<strong>Recommended for your inputs:</strong> {recommendedTier.name} ({formatUsd(
								recommendedTier.price
							)} once) — {recommendedTier.note}.
						</p>
						<a href="/#pricing" class="btn btn-primary btn-sm">Compare All One-Time Licenses →</a>
					</div>
				</div>
			</div>

			<div class="benchmark-notice">
				<strong>Benchmark Methodology:</strong> Monthly comparison figures reflect typical 2026
				published tiers for subscription browser room planners (<span class="mono">$20–$39/mo</span>
				per seat, modeled at <span class="mono">$29/mo</span>) and commercial desktop architectural
				CAD suites (<span class="mono">$180–$250/mo</span> per seat, modeled at
				<span class="mono">$200/mo</span>). Team mode models a 3-seat midpoint for a 2–5 person
				studio while TrueDraft Studio covers up to 5 seats for one flat
				<span class="mono">$79</span> fee. Compare these numbers directly against your own current
				renewal invoice.
			</div>
		</section>

		<!-- HONEST SIDE-BY-SIDE ARCHITECTURE COMPARISON TABLE -->
		<section class="section">
			<h2>Architecture &amp; Capability Comparison</h2>
			<p class="section-sub">
				Different tools solve different parts of the building lifecycle. Here is an honest
				side-by-side comparison of where browser one-time CAD, subscription planners, open-source
				desktop tools, and commercial BIM suites each fit best.
			</p>
			<div class="table-scroll">
				<table class="spec-table compare-table arch-table">
					<thead>
						<tr>
							<th>Capability</th>
							<th class="highlight">TrueDraft CAD (AGPL-3.0)</th>
							<th>Subscription Browser Planners</th>
							<th>Open-Source Desktop CAD (LibreCAD / Sweet Home 3D)</th>
							<th>Commercial Desktop BIM (AutoCAD / Revit / Chief Architect)</th>
						</tr>
					</thead>
					<tbody>
						{#each architectureRows as row}
							<tr>
								<td class="cell-strong">{row.capability}</td>
								<td class="highlight cell-ink">{row.truedraft}</td>
								<td>{row.subPlanners}</td>
								<td>{row.ossDesktop}</td>
								<td>{row.commercialBim}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- DIRECT TEMPLATE LAUNCH STRIP -->
		<section class="section">
			<h2>Try a Real Architectural Plan Free in Your Browser</h2>
			<p class="section-sub">
				Launch any starter template directly in the CAD Studio to test wall snapping, dimensioning,
				3D cutaway, and blueprint sheet scaling before paying anything.
			</p>
			<div class="template-grid">
				{#each starterTemplates as tpl}
					<a href={tpl.href} class="template-card">
						<div class="mono tpl-spec">{tpl.spec}</div>
						<h3>{tpl.title}</h3>
						<p>{tpl.desc}</p>
						<span class="tpl-cta">Open in CAD Studio →</span>
					</a>
				{/each}
			</div>
		</section>

		<!-- FACTUAL Q&A SECTION -->
		<section class="section">
			<h2>Questions About One-Time Floor Plan CAD</h2>
			<div class="qa-list">
				{#each faqs as item}
					<div class="qa-item">
						<h3>{item.q}</h3>
						<p>{item.a}</p>
					</div>
				{/each}
			</div>
			<div class="bottom-actions">
				<a href="/studio?template=two-story-house-1840" class="btn btn-primary"
					>Open 2-Story House Plan in CAD Studio →</a
				>
				<a href="/open-source" class="btn">Read AGPL-3.0 Source &amp; Self-Hosting Docs</a>
			</div>
		</section>

		<!-- RELATED WORKFLOWS -->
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
		margin-bottom: 8px;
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
		max-width: 780px;
	}

	/* CALCULATOR */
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

	.ctrl-slider {
		min-width: 220px;
		flex: 1 1 220px;
		max-width: 280px;
	}

	.ctrl-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.slider-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
	}

	.slider-readout {
		font-size: 12.5px;
		font-weight: 700;
		color: var(--td-accent);
	}

	.range-input {
		width: 100%;
		accent-color: var(--td-accent);
		cursor: pointer;
		margin: 4px 0 0;
	}

	.slider-ticks {
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		color: var(--td-ink-muted);
	}

	.seg-row {
		display: inline-flex;
		flex-wrap: wrap;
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
		padding: 8px 13px;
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

	.kpi-box.kpi-highlight {
		background: var(--td-accent-soft);
		border-color: var(--td-accent-border);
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

	.calc-table-wrap {
		padding-top: 20px;
	}

	.calc-footer-row {
		margin-top: 16px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
	}

	.tier-rec-note {
		margin: 0;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
	}

	.benchmark-notice {
		margin-top: 14px;
		padding: 14px 16px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-left: 3px solid var(--td-accent);
		font-size: 13px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	/* TABLES */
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
	}

	.spec-table td {
		color: var(--td-ink-secondary);
		line-height: 1.5;
	}

	.arch-table th,
	.arch-table td {
		min-width: 165px;
	}

	.arch-table th:first-child,
	.arch-table td:first-child {
		min-width: 180px;
	}

	.compare-table .highlight {
		background: var(--td-accent-soft);
		color: var(--td-ink);
	}

	.cell-ink {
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

	.cell-savings {
		font-weight: 600;
		color: var(--td-success);
		white-space: nowrap;
	}

	/* TEMPLATE STRIP */
	.template-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 14px;
	}

	.template-card {
		display: flex;
		flex-direction: column;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 20px;
		transition: border-color 120ms ease;
	}

	.template-card:hover {
		border-color: var(--td-accent);
	}

	.tpl-spec {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-accent);
		margin-bottom: 8px;
	}

	.template-card p {
		margin: 0 0 16px;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
		flex: 1;
	}

	.tpl-cta {
		font-size: 13px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.template-card:hover .tpl-cta {
		color: var(--td-accent);
	}

	/* Q&A */
	.qa-list {
		display: grid;
		grid-template-columns: 1fr;
		border: 1px solid var(--td-line);
		background: var(--td-surface);
	}

	.qa-item {
		padding: 20px 22px;
		border-bottom: 1px solid var(--td-line);
	}

	.qa-item:last-child {
		border-bottom: none;
	}

	.qa-item p {
		margin: 0;
		font-size: 14px;
		color: var(--td-ink-secondary);
		line-height: 1.6;
		max-width: 820px;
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

	/* CROSS LINKS */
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

	@media (max-width: 1024px) {
		.template-grid {
			grid-template-columns: repeat(2, 1fr);
		}
	}

	@media (max-width: 960px) {
		.kpi-grid,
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
		.template-grid,
		.cross-links {
			grid-template-columns: 1fr;
		}
		.seg-row {
			width: 100%;
		}
		.seg-btn {
			flex: 1 1 auto;
			text-align: center;
		}
	}
</style>
