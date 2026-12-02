<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	const dxfSpecs = [
		{
			param: 'File Format & Version',
			value: 'AutoCAD DXF R12 (AC1009) ASCII',
			notes: 'Broadest cross-platform CAD compatibility without binary version lock-in.'
		},
		{
			param: 'True-Scale Units',
			value: '$INSUNITS=1 (Inches) or $INSUNITS=4 (Millimeters)',
			notes: 'Exported 1:1 in physical model space matching your project unit setting.'
		},
		{
			param: 'Coordinate System',
			value: 'Right-handed Y-up CAD coordinates',
			notes: 'Matches standard 2D CAD drafting orientation with origin anchored cleanly.'
		},
		{
			param: 'Wall Geometry',
			value: 'Double-line wall shells split at door & window openings',
			notes: 'Mitered exterior corners and T-junctions with real openings carved out.'
		},
		{
			param: 'Doors & Windows',
			value: 'Door leaf LINE entities + true ARC swing paths',
			notes: 'Placed on dedicated A-DOOR (ACI 30) and A-GLAZ (ACI 5) layers.'
		},
		{
			param: 'AIA Layers & ACI Colors',
			value: 'A-WALL (7), A-WALL-INTR (8), A-DOOR (30), A-GLAZ (5), A-ELEC (2), A-PLMB (4), A-FURN (9), A-AREA (3), A-ANNO-DIMS (1), A-ANNO-TEXT (7)',
			notes: 'Dedicated architectural, electrical, plumbing/MEP, annotation, and room boundary layers.'
		},
		{
			param: 'DXF Floor Plan Import',
			value: 'LINE, LWPOLYLINE, POLYLINE, TEXT, and MTEXT parsing',
			notes: 'Built-in double-line wall shell centerline solver converts imported ASCII DXF (R12–2018) plans into editable walls.'
		}
	];

	const compatibility = [
		{
			software: 'AutoCAD / AutoCAD LT',
			behavior: 'Opens directly via File > Open at 1:1 model space scale with all AIA layers and ACI colors intact.'
		},
		{
			software: 'LibreCAD',
			behavior: 'Native R12 ASCII support. Preserves wall shells, ARC door swings, room area text, and layer visibility toggles.'
		},
		{
			software: 'QCAD',
			behavior: 'Imports full layer table, dimension lines, and exact inch or millimeter coordinates ready for plotting.'
		},
		{
			software: 'Chief Architect',
			behavior: 'Import via File > Import > Import Drawing (DXF) to use as a true-scale CAD detail or wall trace reference.'
		},
		{
			software: 'SketchUp Pro',
			behavior: 'Import .DXF into model space with preserve-origin and exact inches/mm units for immediate push-pull extrusion.'
		},
		{
			software: 'Rhino 3D',
			behavior: 'Reads all closed polylines, wall shells, and layer colors directly into Rhino layer panels.'
		},
		{
			software: 'Autodesk Revit',
			behavior: 'Attach via Insert > Link CAD or Import CAD on any floor level with Auto-Detect units.'
		}
	];

	const comparisonRows = [
		{
			feature: 'Pricing Model',
			truedraft: '$9 Single Project or $29 Pro Lifetime (one-time)',
			subscription: 'Recurring monthly or annual seat fees'
		},
		{
			feature: 'Runtime & Setup',
			truedraft: 'Browser-native; opens in seconds with zero install',
			subscription: 'Desktop installers, license managers, or cloud lock-in'
		},
		{
			feature: 'AutoCAD .DXF Export & Import',
			truedraft: 'Deterministic DXF R12 export + built-in DXF wall import',
			subscription: 'Often restricted to higher paid tiers'
		},
		{
			feature: 'Source Code & Transparency',
			truedraft: 'GNU AGPL-3.0 open source on GitHub',
			subscription: 'Closed proprietary codebase'
		},
		{
			feature: 'Project File Ownership',
			truedraft: 'Open JSON, DXF R12, Vector PDF, and 3D OBJ files',
			subscription: 'Proprietary binary or cloud-only project containers'
		}
	];

	const relatedLinks = [
		{ href: '/sketch-to-cad', label: 'Sketch & Photo to CAD' },
		{ href: '/blueprint-to-3d', label: '2D Blueprint to 3D .OBJ' },
		{ href: '/adu-floor-plan-maker', label: 'ADU & Garage Conversion Maker' },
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
				url: 'https://www.truedraftcad.com/floor-plan-to-dxf',
				description:
					'Browser floor plan CAD software with native AutoCAD DXF R12 export, DXF floor plan import, AIA CAD layers, and one-time pricing with no subscription.',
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
						name: 'Floor Plan to DXF',
						item: 'https://www.truedraftcad.com/floor-plan-to-dxf'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Floor Plan CAD Software with AutoCAD .DXF Export &amp; Import | TrueDraft CAD</title>
	<meta
		name="description"
		content="Browser floor plan CAD software with native AutoCAD DXF R12 export, DXF floor plan import, AIA CAD layers, and one-time pricing without a subscription."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/floor-plan-to-dxf" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<section class="hero">
			<h1>Floor Plan CAD With Native AutoCAD .DXF Export and Import</h1>
			<p class="lead">
				Draft floor plans to the inch or millimeter in your browser and export clean, 1:1 true-scale
				AutoCAD <span class="mono">.DXF</span> R12 files organized on standard AIA layers. Already
				have a <span class="mono">.DXF</span> drawing? Import it straight into TrueDraft CAD to edit
				walls, inspect in 3D, and print scaled blueprint sheets.
			</p>
			<div class="actions">
				<a href="/studio" class="btn btn-primary">Open Floor Plan CAD Studio</a>
				<a href="/studio?modal=dxf" class="btn">Import an Existing .DXF</a>
			</div>
			<p class="hero-note">
				Free to draw, import, and preview. One-time export packs start at $9 ($29 Pro Lifetime, $79
				Studio Team for 5 seats) with 14-day refunds.
			</p>
		</section>

		<section class="section">
			<h2>Technical .DXF Specification</h2>
			<p class="section-sub">
				TrueDraft CAD writes deterministic ASCII DXF R12 directly from the parametric wall graph.
				Every entity is emitted at real-world dimensions with clean layer separation.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Specification</th>
							<th>TrueDraft CAD Output</th>
							<th>Engineering Details</th>
						</tr>
					</thead>
					<tbody>
						{#each dxfSpecs as row}
							<tr>
								<td class="cell-strong">{row.param}</td>
								<td class="mono cell-accent">{row.value}</td>
								<td>{row.notes}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="section">
			<h2>Verified CAD Software Compatibility</h2>
			<p class="section-sub">
				Because TrueDraft CAD targets the universal DXF R12 (<span class="mono">AC1009</span>)
				specification, contractors, architects, and drafters can open your files across major 2D and
				3D desktop packages.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>CAD Application</th>
							<th>How It Opens TrueDraft .DXF Files</th>
						</tr>
					</thead>
					<tbody>
						{#each compatibility as item}
							<tr>
								<td class="cell-strong">{item.software}</td>
								<td>{item.behavior}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

			<section class="section">
				<h2>One-Time CAD Ownership vs. Subscription Tools</h2>
				<p class="section-sub">
					Keep permanent access to your drawings in open formats without paying a recurring seat fee
					every year. Compare multi-year costs in our
					<a href="/floor-plan-software-no-subscription" class="inline-link"
						>No-Subscription Floor Plan CAD Calculator</a
					>.
				</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Capability</th>
							<th class="highlight">TrueDraft CAD</th>
							<th>Typical Subscription CAD Tools</th>
						</tr>
					</thead>
					<tbody>
						{#each comparisonRows as row}
							<tr>
								<td class="cell-strong">{row.feature}</td>
								<td class="highlight cell-ink">{row.truedraft}</td>
								<td>{row.subscription}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="section">
			<div class="cta-bar">
				<div>
					<h2>Start Drafting or Inspect the DXF Compiler</h2>
					<p class="section-sub" style="margin-bottom: 0;">
						Free to draw and preview plus 1 free AI trace. Single Project Pack is $9 one-time
						(includes Scaled PDF, AutoCAD .DXF, 3D .OBJ, 4K PNG, SVG, CSV, and 5 AI traces), Pro
						Lifetime is $29, and Studio Team (5 seats) is $79. Backed by
						<a href="/refunds" class="inline-link">14-day easy refunds</a>.
					</p>
				</div>
				<div class="actions" style="margin-bottom: 0;">
					<a href="/studio" class="btn btn-primary">Open Floor Plan CAD Studio</a>
					<a
						href="https://github.com/truedraftcad/truedraft-cad"
						target="_blank"
						rel="noopener noreferrer"
						class="btn">View Source on GitHub</a
					>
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

	.spec-table .highlight {
		background: var(--td-accent-soft);
	}

	.cell-strong {
		font-weight: 600;
		color: var(--td-ink);
		white-space: nowrap;
	}

	.cell-ink {
		font-weight: 500;
		color: var(--td-ink);
	}

	.cell-accent {
		font-size: 13px;
		color: var(--td-accent);
	}

	.cta-bar {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 28px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 24px;
		flex-wrap: wrap;
	}

	.inline-link {
		color: var(--td-accent);
		text-decoration: underline;
		text-underline-offset: 2px;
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
		.cross-links {
			grid-template-columns: repeat(2, 1fr);
		}
	}

	@media (max-width: 560px) {
		.page {
			padding: 36px 0 60px;
		}

		.cross-links {
			grid-template-columns: 1fr;
		}

		.cta-bar {
			padding: 20px;
		}
	}
</style>
