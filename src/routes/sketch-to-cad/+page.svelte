<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	const steps = [
		{
			num: '01',
			title: 'Upload or Paste Source Image',
			desc: 'Drop a PNG, JPG, WebP, or PDF floor plan directly into the browser studio. Paste a screenshot from your clipboard or snap a photo of a hand-drawn grid sketch.'
		},
		{
			num: '02',
			title: 'Set True Physical Scale',
			desc: 'Run AI Sketch-to-CAD to extract wall centerlines, doors, windows, and room labels automatically, or lock any known wall length with 2-point manual scale calibration.'
		},
		{
			num: '03',
			title: 'Edit Vector Walls and Openings',
			desc: 'Refine corners with magnetic snapping, type exact wall lengths in feet-inches or millimeters, adjust 4.5" interior and 6" exterior wall thicknesses, and add 76 scale-accurate fixtures.'
		},
		{
			num: '04',
			title: 'Export Clean DXF, PDF, and OBJ',
			desc: 'Download true-to-scale Architectural PDFs (Letter, Tabloid 11x17, Arch D 24x36), AIA-layered AutoCAD .DXF R12, watertight 3D .OBJ, 4K PNG, SVG, and CSV material takeoffs.'
		}
	];

	const inputQuality = [
		{
			type: 'Paper Sketches',
			best: 'Dark ink or sharp pencil on plain or graph paper, photographed flat from directly above with at least one labeled exterior wall length.',
			fallback: 'Load as a faded background underlay, calibrate two points on a known wall, and trace vector walls directly over the sketch.'
		},
		{
			type: 'Phone Photos',
			best: 'Even daylight without heavy shadows across corners; keep the camera parallel to the page to avoid perspective skew.',
			fallback: 'Adjust underlay opacity and rotation in the studio, set a reference span (such as a 36" door or 20\' garage wall), and trace to scale.'
		},
		{
			type: 'Scanned PDFs',
			best: 'High-contrast black-and-white blueprint scans or vector architectural PDFs at 150 DPI or higher.',
			fallback: 'Rasterize the selected PDF page onto the canvas underlay, calibrate against the printed scale bar or exterior dimension chain, and snap walls cleanly.'
		},
		{
			type: 'Listing Screenshots',
			best: 'Clean 2D marketing floor plans from real estate listings showing room dimensions or overall footprint measurements.',
			fallback: 'Calibrate scale from any labeled room width (for example, 14\'-0" living room), trace exterior shell first, then split interior partitions.'
		}
	];

	const aiaLayers = [
		{ layer: 'A-WALL', aci: '7 (White/Black)', contents: 'Exterior structural wall polygons split cleanly at door and window openings.' },
		{ layer: 'A-WALL-INTR', aci: '8 (Dark Gray)', contents: 'Interior partition wall geometry with mitered T-junctions and corners.' },
		{ layer: 'A-DOOR', aci: '30 (Orange)', contents: 'Door leaves, jambs, bi-fold panels, and true CAD ARC swing paths.' },
		{ layer: 'A-GLAZ', aci: '5 (Blue)', contents: 'Window frames, glazing centerlines, and sill projections.' },
		{ layer: 'A-ELEC', aci: '2 (Yellow)', contents: 'Duplex & GFCI outlets, light switches, recessed cans, ceiling fans, smoke detectors, and 200A panels.' },
		{ layer: 'A-PLMB', aci: '4 (Cyan)', contents: 'MEP & plumbing fixtures including water heaters, mini-split HVAC units, and floor drains.' },
		{ layer: 'A-FURN', aci: '9 (Light Gray)', contents: 'Kitchen & bath fixtures, islands, casework, beds, seating, tables, and stairs.' },
		{ layer: 'A-AREA', aci: '3 (Green)', contents: 'Closed room boundary polylines and computed net square footage labels.' },
		{ layer: 'A-ANNO-DIMS', aci: '1 (Red)', contents: 'Exterior and interior architectural dimension chains and tick marks.' }
	];

	const relatedLinks = [
		{ href: '/floor-plan-to-dxf', label: 'AutoCAD .DXF Export & Import' },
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
				url: 'https://www.truedraftcad.com/sketch-to-cad',
				description:
					'Convert paper sketches, phone photos, and PDF floor plans into editable 2D CAD walls, scaled architectural PDF blueprints, and AIA-layered AutoCAD .DXF files in the browser.',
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
						name: 'Sketch to CAD',
						item: 'https://www.truedraftcad.com/sketch-to-cad'
					}
				]
			}
		]
	});
</script>

<svelte:head>
	<title>Sketch, Photo &amp; PDF to Editable CAD Floor Plan | TrueDraft CAD</title>
	<meta
		name="description"
		content="Convert paper sketches, phone photos, and PDF floor plans into editable 2D CAD walls, scaled architectural PDF blueprints, and AutoCAD .DXF files in your browser."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/sketch-to-cad" />
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<section class="hero">
			<h1>Convert a Paper Sketch, Photo, or PDF Into Editable CAD</h1>
			<p class="lead">
				Upload a hand-drawn floor plan, phone photo, scanned PDF, or listing screenshot. TrueDraft
				CAD turns it into editable vector walls, doors, windows, and room areas in your browser,
				ready to export as true-to-scale Architectural PDF blueprints, layered AutoCAD
				<span class="mono">.DXF</span>, and 3D <span class="mono">.OBJ</span>.
			</p>
			<div class="actions">
				<a href="/studio?modal=trace" class="btn btn-primary">Trace a Sketch or Photo Free</a>
				<a href="/studio" class="btn">Open Blank CAD Studio</a>
			</div>
			<p class="hero-note">
				Free to draw, trace 1 plan, and preview scaled sheets with zero account required. Pay once
				only when you want clean, unwatermarked exports.
			</p>
		</section>

		<section class="section">
			<h2>4-Step Sketch-to-CAD Drafting Workflow</h2>
			<div class="step-grid">
				{#each steps as step}
					<div class="step-card">
						<div class="mono step-num">STEP {step.num}</div>
						<h3>{step.title}</h3>
						<p>{step.desc}</p>
					</div>
				{/each}
			</div>
		</section>

		<section class="section">
			<h2>Supported Inputs and Scale Calibration</h2>
			<p class="section-sub">
				Every uploaded image can be traced automatically with AI Sketch-to-CAD or locked as a
				calibrated background underlay for manual vector drafting.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Input Source</th>
							<th>What Works Best</th>
							<th>Manual Scale Underlay Fallback</th>
						</tr>
					</thead>
					<tbody>
						{#each inputQuality as row}
							<tr>
								<td class="cell-strong">{row.type}</td>
								<td>{row.best}</td>
								<td>{row.fallback}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="section">
			<h2>Exported AIA CAD Layer Specification</h2>
			<p class="section-sub">
				Traced and edited plans compile to deterministic AutoCAD DXF R12 (<span class="mono"
					>AC1009</span
				>) at 1:1 true scale (<span class="mono">$INSUNITS=1</span> inches or
				<span class="mono">$INSUNITS=4</span> millimeters) organized by standard AIA CAD layers.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>AIA Layer</th>
							<th>ACI Color</th>
							<th>Exported CAD Geometry</th>
						</tr>
					</thead>
					<tbody>
						{#each aiaLayers as row}
							<tr>
								<td class="mono cell-accent">{row.layer}</td>
								<td class="mono">{row.aci}</td>
								<td>{row.contents}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="section">
			<div class="pricing-strip">
				<div class="pricing-head">
					<div>
						<h2>One-Time Pricing. No Subscription.</h2>
						<p class="section-sub">
							Draw, edit, and run 1 AI trace free. Unlock clean exports with a single payment,
							backed by a <a href="/refunds" class="inline-link">14-day refund guarantee</a> and
							<a
								href="https://github.com/truedraftcad/truedraft-cad"
								target="_blank"
								rel="noopener noreferrer"
								class="inline-link">GNU AGPL-3.0 open-source code</a
							>.
						</p>
					</div>
					<a href="/studio?modal=trace" class="btn btn-primary">Start Free Trace</a>
				</div>
				<div class="tier-row">
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Single Project Pack</span>
							<span class="mono tier-price">$9</span>
						</div>
						<p>
							One-time payment. All clean export formats (Scaled PDF, AutoCAD .DXF, 3D .OBJ, 4K
							PNG, SVG, CSV) plus 5 AI traces.
						</p>
					</div>
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Pro Lifetime</span>
							<span class="mono tier-price">$29</span>
						</div>
						<p>
							Unlimited projects, 25 AI traces, custom firm title block on blueprint sheets, and
							lifetime access.
						</p>
					</div>
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Studio Team</span>
							<span class="mono tier-price">$79</span>
						</div>
						<p>
							5 team seats, 500 AI traces, custom firm title block, and shared project export
							rights.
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
		max-width: 720px;
	}

	.step-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		border-top: 1px solid var(--td-line);
		border-left: 1px solid var(--td-line);
	}

	.step-card {
		background: var(--td-surface);
		border-right: 1px solid var(--td-line);
		border-bottom: 1px solid var(--td-line);
		padding: 22px 20px;
		min-width: 0;
	}

	.step-num {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-accent);
		margin-bottom: 10px;
	}

	.step-card p {
		margin: 0;
		font-size: 13.5px;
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
		font-weight: 600;
		color: var(--td-accent);
		white-space: nowrap;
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
		.step-grid,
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

		.step-grid,
		.cross-links {
			grid-template-columns: 1fr;
		}

		.pricing-strip {
			padding: 20px;
		}
	}
</style>
