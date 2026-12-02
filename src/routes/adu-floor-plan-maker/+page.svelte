<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	const templates = [
		{
			id: 'garage-conversion-adu',
			name: '2-Car Garage Conversion ADU',
			footprint: "20' × 22'",
			area: '~440 sq ft',
			details:
				'Standard detached or attached 2-car garage footprint converted to an open studio living and sleeping space, galley kitchen, dining nook, desk zone, and full 3-piece bath.'
		},
		{
			id: 'backyard-adu',
			name: 'Backyard Studio ADU',
			footprint: "30' × 18'",
			area: '~540 sq ft',
			details:
				'Compact detached studio cottage with full kitchen, 3-piece bath, laundry closet, sleeping zone, and wide patio entry.'
		},
		{
			id: 'adu-2br-960',
			name: '2-Bedroom Detached ADU',
			footprint: "32' × 30'",
			area: '~960 sq ft',
			details:
				'Two private bedrooms flanking a central kitchen/living/dining core, walk-in closet, full bath, laundry and utility alcove with water heater & 200A panel, and patio slider.'
		},
		{
			id: 'craftsman-2br',
			name: '2-Bedroom Craftsman Cottage',
			footprint: "42' × 28'",
			area: '~1,176 sq ft',
			details:
				'Full 2-bedroom single-story house plan with open living and kitchen, two full bathrooms, walk-in closet, laundry closet, and exterior dimension chains.'
		},
		{
			id: 'kitchen-remodel',
			name: 'Modern Kitchen & Island Remodel',
			footprint: "26' × 13'",
			area: '~338 sq ft',
			details:
				'Work-triangle kitchen remodel with 8-foot central island, perimeter base cabinets, walk-in pantry, butler bar, breakfast nook, range, refrigerator, and sink placement.'
		},
		{
			id: 'primary-bath',
			name: 'Primary Bathroom Suite',
			footprint: "16' × 10.5'",
			area: '~168 sq ft',
			details:
				'Double-vanity primary bathroom with walk-in shower, freestanding soaking tub, private water closet, and linen storage.'
		}
	];

	const planningReference = [
		{
			element: 'Interior Doors',
			dimension: '30"–32" wide × 80" high',
			notes: 'Typical bedroom and bath swing doors; 32" clear width improves accessibility.'
		},
		{
			element: 'Entry Doors',
			dimension: '36" wide × 80" high',
			notes: 'Standard primary residential exterior egress door width.'
		},
		{
			element: 'Hallways',
			dimension: '36" minimum clear width',
			notes: '42" recommended in primary circulation corridors or wheelchair-accessible ADUs.'
		},
		{
			element: 'Kitchen Counter Depth',
			dimension: '24" base cabinet (25.5" counter)',
			notes: 'Standard US base cabinet depth with 1.5" front counter overhang.'
		},
		{
			element: 'Island Walkway',
			dimension: '42" single cook / 48" two cooks',
			notes: 'Clearance measured counter-edge to counter-edge for appliance doors.'
		},
		{
			element: 'Toilet Centerline',
			dimension: '15" min (18" recommended)',
			notes: 'Measured from toilet centerline to side wall, vanity, or tub edge; 21"–24" front clearance.'
		},
		{
			element: 'Vanity Depth',
			dimension: '21" standard (18" compact)',
			notes: 'Compact 18" depth is common in narrow garage-conversion bathrooms.'
		},
		{
			element: 'Standard Stud Wall',
			dimension: '4.5" interior / 6" exterior',
			notes: '2×4 interior framing + 1/2" drywall both sides; 2×6 insulated exterior envelope.'
		}
	];

	const relatedLinks = [
		{ href: '/sketch-to-cad', label: 'Sketch & Photo to CAD' },
		{ href: '/floor-plan-to-dxf', label: 'AutoCAD .DXF Export & Import' },
		{ href: '/blueprint-to-3d', label: '2D Blueprint to 3D .OBJ' },
		{ href: '/open-source', label: 'Open-Source CAD (AGPL-3.0)' }
	];

	const SCHEMA_JSON = JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'SoftwareApplication',
				name: 'TrueDraft CAD',
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web Browser',
				url: 'https://www.truedraftcad.com/adu-floor-plan-maker',
				description:
					'Draw conceptual ADU floor plans, 2-car garage conversion layouts, and remodel blueprints to scale in the browser with instant Architectural PDF and AutoCAD .DXF export.',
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
						name: 'ADU Floor Plan Maker',
						item: 'https://www.truedraftcad.com/adu-floor-plan-maker'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>ADU &amp; Garage Conversion Floor Plan Maker | TrueDraft CAD</title>
	<meta
		name="description"
		content="Draft conceptual ADU floor plans, 2-car garage conversion layouts, and remodel blueprints to scale in your browser with instant Architectural PDF and AutoCAD .DXF export."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/adu-floor-plan-maker" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<section class="hero">
			<h1>ADU and Garage Conversion Floor Plan Maker</h1>
			<p class="lead">
				Lay out a 2-car garage conversion, detached backyard ADU, or interior remodel to the exact
				inch in your browser. Inspect proportions in live 3D walkthrough, track net square footage
				and drywall takeoffs automatically, and export scaled Architectural PDF sheets and AutoCAD
				<span class="mono">.DXF</span> files for contractors and designers.
			</p>
			<div class="actions">
				<a href="/studio?template=garage-conversion-adu" class="btn btn-primary"
					>Open 2-Car Garage ADU Template</a
				>
				<a href="/studio?template=adu-2br-960" class="btn">Open 2-Bed 960 sq ft ADU</a>
				<a href="/studio?modal=trace" class="btn">Trace Existing Garage Sketch</a>
			</div>
			<p class="hero-note">
				Zero signup required to launch any template, edit walls, and preview true-to-scale
				blueprints.
			</p>
		</section>

		<section class="section">
			<h2>Starter ADU and Remodel Templates</h2>
			<p class="section-sub">
				Select a closed-loop architectural starter plan to open directly in the browser CAD studio.
				Every wall length, opening width, and fixture can be resized to match your site measurements.
			</p>
			<div class="template-grid">
				{#each templates as tpl}
					<a href="/studio?template={tpl.id}" class="tpl-card">
						<div>
							<div class="tpl-top">
								<span class="tpl-name">{tpl.name}</span>
								<span class="mono tpl-area">{tpl.area}</span>
							</div>
							<div class="mono tpl-footprint">Footprint: {tpl.footprint}</div>
							<p class="tpl-desc">{tpl.details}</p>
						</div>
						<span class="tpl-open">Open in CAD Studio →</span>
					</a>
				{/each}
			</div>
		</section>

		<section class="section">
			<h2>US Residential Conceptual Space Planning Reference</h2>
			<p class="section-sub">
				Common residential dimensions used when laying out ADUs, garage conversions, kitchens, and
				baths in TrueDraft CAD.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Architectural Element</th>
							<th>Typical Planning Dimension</th>
							<th>Drafting Notes</th>
						</tr>
					</thead>
					<tbody>
						{#each planningReference as row}
							<tr>
								<td class="cell-strong">{row.element}</td>
								<td class="mono cell-accent">{row.dimension}</td>
								<td>{row.notes}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<div class="code-notice">
				<strong>Code &amp; Permit Notice:</strong> Local IRC and municipal ADU building codes vary
				by city and county (including setbacks, egress window sizes, ceiling heights, fire
				separation walls, and Title 24 / energy rules). Verify all site measurements in the field.
				Building permit submission in your jurisdiction may require review and a stamp from a
				licensed architect or structural engineer.
			</div>
		</section>

		<section class="section">
			<div class="pricing-strip">
				<div class="pricing-head">
					<div>
						<h2>One-Time Pricing for Homeowners and Builders</h2>
						<p class="section-sub">
							Draw, edit, and run 1 free AI trace with no subscription. Unlock clean exports with a
							single one-time payment and
							<a href="/refunds" class="inline-link">14-day easy refunds</a>.
						</p>
					</div>
					<a href="/studio?template=garage-conversion-adu" class="btn btn-primary"
						>Launch ADU Studio</a
					>
				</div>
				<div class="tier-row">
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Single Project Pack</span>
							<span class="mono tier-price">$9</span>
						</div>
						<p>
							One-time payment. All clean formats (Scaled PDF Sheet A1.0 + A2.0, AutoCAD .DXF, 3D
							.OBJ, 4K PNG, SVG, CSV takeoff) plus 5 AI traces.
						</p>
					</div>
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Pro Lifetime</span>
							<span class="mono tier-price">$29</span>
						</div>
						<p>
							Unlimited ADU and remodel projects, 25 AI traces, custom firm title block, and
							lifetime updates.
						</p>
					</div>
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Studio Team</span>
							<span class="mono tier-price">$79</span>
						</div>
						<p>
							5 team seats, 500 AI traces, custom firm title block, and AGPL-3.0 open-source
							transparency.
						</p>
					</div>
				</div>
			</div>
		</section>

		<section class="section">
			<h2>Related CAD Workflows</h2>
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
		max-width: 820px;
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
		margin-bottom: 12px;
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
		max-width: 720px;
	}

	.template-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16px;
	}

	.tpl-card {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 20px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		transition: border-color 120ms ease;
		min-width: 0;
	}

	.tpl-card:hover {
		border-color: var(--td-accent);
	}

	.tpl-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 10px;
		margin-bottom: 6px;
	}

	.tpl-name {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 16px;
		color: var(--td-ink);
	}

	.tpl-area {
		font-size: 12px;
		color: var(--td-accent);
		font-weight: 600;
		white-space: nowrap;
	}

	.tpl-footprint {
		font-size: 12px;
		color: var(--td-ink-muted);
		margin-bottom: 10px;
	}

	.tpl-desc {
		margin: 0 0 16px;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.tpl-open {
		font-size: 13px;
		font-weight: 600;
		color: var(--td-accent);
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
		font-size: 14px;
	}

	.spec-table th,
	.spec-table td {
		text-align: left;
		padding: 12px 16px;
		border-bottom: 1px solid var(--td-line);
		border-right: 1px solid var(--td-line);
		vertical-align: top;
	}

	.spec-table th {
		background: var(--td-bg);
		font-family: var(--font-display);
		font-size: 13.5px;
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
		white-space: nowrap;
	}

	.cell-accent {
		font-size: 13px;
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

	.pricing-strip {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 28px;
	}

	.pricing-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 20px;
		flex-wrap: wrap;
		margin-bottom: 22px;
	}

	.inline-link {
		color: var(--td-accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.tier-row {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16px;
	}

	.tier-box {
		border: 1px solid var(--td-line);
		background: var(--td-bg);
		padding: 18px;
		min-width: 0;
	}

	.tier-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
		margin-bottom: 8px;
	}

	.tier-name {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 15px;
		color: var(--td-ink);
	}

	.tier-price {
		font-size: 18px;
		font-weight: 700;
		color: var(--td-accent);
	}

	.tier-box p {
		margin: 0;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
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
		.template-grid,
		.cross-links {
			grid-template-columns: repeat(2, 1fr);
		}
	}

	@media (max-width: 760px) {
		.tier-row {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 560px) {
		.page {
			padding: 36px 0 60px;
		}

		.template-grid,
		.cross-links {
			grid-template-columns: 1fr;
		}

		.pricing-strip {
			padding: 20px;
		}
	}
</style>
