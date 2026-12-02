<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import { PRICING_TIERS } from '#lib/cad/types.js';
	import {
		captureAttribution,
		getSessionId,
		trackBeginCheckout,
		trackEvent
	} from '#lib/analytics.js';
	import { onMount } from 'svelte';

	interface HeroVariant {
		headlineLines: string[];
		subcopy: string;
		primaryLabel: string;
		primaryHref: string;
		secondaryLabel: string;
		secondaryHref: string;
		quickLinks: Array<{ label: string; href: string }>;
	}

	const DEFAULT_QUICK_LINKS = [
		{ label: '2-Story Modern House', href: '/studio?template=two-story-house-1840' },
		{ label: '2-Bed Craftsman', href: '/studio?template=craftsman-2br' },
		{ label: 'Garage Conversion ADU', href: '/studio?template=garage-conversion-adu' },
		{ label: 'Kitchen Remodel', href: '/studio?template=kitchen-remodel' },
		{ label: 'Primary Bath', href: '/studio?template=primary-bath' }
	];

	const HERO_VARIANTS: Record<string, HeroVariant> = {
		default: {
			headlineLines: ['Draw to scale.', 'Export real blueprints.', 'Own it forever.'],
			subcopy:
				'Open-source 2D and 3D floor plan CAD that runs right in your browser. Draw walls to the inch, trace a hand sketch or listing photo, walk through in live 3D, and export true-to-scale Architectural PDFs, layered AutoCAD .DXF, and Material Takeoffs.',
			primaryLabel: 'Launch Free CAD Studio',
			primaryHref: '/studio',
			secondaryLabel: 'Trace a Sketch or Photo',
			secondaryHref: '/studio?modal=trace',
			quickLinks: DEFAULT_QUICK_LINKS
		},
			sketch_to_cad: {
				headlineLines: ['Turn a hand sketch or photo', 'into scaled CAD.'],
				subcopy:
					'Upload a hand-drawn sketch, photo, or listing floor plan (PDF, PNG, JPG, or WebP) and convert it into editable, dimensionally accurate 2D walls, doors, windows, and a live 3D walkthrough. Export scaled Blueprint PDFs and AutoCAD .DXF with zero subscription.',
			primaryLabel: 'Trace Your Sketch or Photo',
			primaryHref: '/studio?modal=trace',
			secondaryLabel: 'Draw From Scratch',
			secondaryHref: '/studio',
			quickLinks: DEFAULT_QUICK_LINKS
		},
		remodel_planner: {
			headlineLines: ['Plan your kitchen, bath,', 'or ADU to the inch.'],
			subcopy:
				'Draft exact wall lengths, island clearances, cabinetry, plumbing fixtures, and live material takeoffs in your browser. Inspect in 3D and print true-to-scale 1/4"=1\' Blueprint PDFs for contractors without a monthly subscription.',
			primaryLabel: 'Open Kitchen Remodel',
			primaryHref: '/studio?template=kitchen-remodel',
			secondaryLabel: 'Trace Existing Plan',
			secondaryHref: '/studio?modal=trace',
			quickLinks: [
				{ label: 'Kitchen Remodel', href: '/studio?template=kitchen-remodel' },
				{ label: 'Primary Bath', href: '/studio?template=primary-bath' },
				{ label: 'Backyard ADU', href: '/studio?template=backyard-adu' },
				{ label: 'Living Room', href: '/studio?template=living-room' }
			]
		},
		room_planner: {
			headlineLines: ['Arrange rooms in 2D.', 'Walk through in 3D.'],
			subcopy:
				'Lay out living rooms, dining spaces, kitchens, and bedrooms with 76 scaled architectural and MEP symbols. Switch to stacked 3D walkthrough anytime and export clean scaled sheets with a one-time license.',
			primaryLabel: 'Open Room Planner',
			primaryHref: '/studio?template=living-room',
			secondaryLabel: 'Quick Room Wizard',
			secondaryHref: '/studio?modal=quickroom',
			quickLinks: [
				{ label: 'Living Room', href: '/studio?template=living-room' },
				{ label: 'Kitchen Remodel', href: '/studio?template=kitchen-remodel' },
				{ label: 'Primary Bath', href: '/studio?template=primary-bath' },
				{ label: '2-Bed Craftsman', href: '/studio?template=craftsman-2br' }
			]
		},
		blueprint_maker: {
			headlineLines: ['Draft scaled architectural', 'blueprints in your browser.'],
			subcopy:
				'Compile true-to-scale Sheet A1.0 floor plans and Sheet A2.0 door, window, and material schedules on Letter, Tabloid, or Arch D paper. Export vector PDF and AIA-layered AutoCAD .DXF with a single one-time payment.',
			primaryLabel: 'Open Blueprint Studio',
			primaryHref: '/studio?template=craftsman-2br',
			secondaryLabel: 'Preview Sheet A1.0',
			secondaryHref: '/studio?template=craftsman-2br&view=blueprint',
			quickLinks: DEFAULT_QUICK_LINKS
		},
		cad_nosub: {
			headlineLines: ['2D and 3D floor plan CAD.', 'Pay once, own forever.'],
			subcopy:
				'Skip recurring $29/month floor plan subscriptions. Draw to exact US architectural or metric scale right in your browser, walk through in 3D, and unlock clean Blueprint PDF, AutoCAD .DXF, and 3D .OBJ exports for one flat fee.',
			primaryLabel: 'Launch Free CAD Studio',
			primaryHref: '/studio',
			secondaryLabel: 'Trace a Sketch or Photo',
			secondaryHref: '/studio?modal=trace',
			quickLinks: DEFAULT_QUICK_LINKS
		}
	};

		let activeCampaign = $state<string>('default');
		let hero = $derived(HERO_VARIANTS[activeCampaign] ?? HERO_VARIANTS.default);
		let heroPreviewMode = $state<'split' | 'blueprint'>('split');

		let checkoutBusyTier = $state<string | null>(null);
		let checkoutError = $state('');

		onMount(() => {
			const params = new URLSearchParams(window.location.search);
			const urlCampaign = params.get('utm_campaign')?.trim().toLowerCase();
			const attr = captureAttribution();
			const resolved = urlCampaign || attr.utm_campaign?.trim().toLowerCase() || '';
			if (resolved && resolved in HERO_VARIANTS) {
				activeCampaign = resolved;
				if (resolved === 'blueprint_maker') {
					heroPreviewMode = 'blueprint';
				}
			}
		trackEvent('landing_view', {
			meta: activeCampaign !== 'default' ? { heroVariant: activeCampaign } : undefined
		});
	});

	async function buyDirect(tier: 'single' | 'pro' | 'studio', priceUsd: number) {
		checkoutBusyTier = tier;
		checkoutError = '';
		try {
			trackBeginCheckout(tier, priceUsd);
			const res = await fetch('/api/checkout', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					tier,
					utm: { ...captureAttribution(), sessionId: getSessionId() }
				})
			});
			const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
			if (!res.ok || !data.url) {
				throw new Error(data.error ?? 'Could not start checkout. Please try again.');
			}
			window.location.assign(data.url);
		} catch (err) {
			checkoutError = (err as Error).message;
			checkoutBusyTier = null;
		}
	}

	const softwareAppJsonLd = JSON.stringify({
		'@context': 'https://schema.org',
		'@type': 'SoftwareApplication',
		name: 'TrueDraft CAD',
		softwareVersion: '1.3.0',
		url: 'https://www.truedraftcad.com',
		description:
			'Open-source browser 2D/3D multi-story floor plan CAD (up to 6 floors + Basement), bidirectional AutoCAD .DXF import and AIA-layered export, 76 architectural & MEP symbols, stacked 3D cutaway walkthrough, and true-to-scale multi-sheet Blueprint PDF (A1.1, A1.2, A2.0).',
		applicationCategory: 'DesignApplication',
		operatingSystem: 'Web',
		license: 'https://www.truedraftcad.com/open-source',
		publisher: {
			'@type': 'Organization',
			name: 'Lindberg Moore LLC'
		},
		offers: [
			{
				'@type': 'Offer',
				name: 'Free Studio',
				price: '0',
				priceCurrency: 'USD',
				availability: 'https://schema.org/InStock'
			},
				{
					'@type': 'Offer',
					name: 'Single Project',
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
					name: 'Studio',
					price: '79',
					priceCurrency: 'USD',
					availability: 'https://schema.org/InStock'
				}
		]
	});

	const templates = [
		{
			id: 'two-story-house-1840',
			name: '2-Story Modern House',
			area: '1,904 sq ft',
			details: '34ft × 28ft 2-story residence with aligned stairs, 3 beds, 2.5 baths & full ground floor'
		},
		{
			id: 'craftsman-2br',
			name: '2-Bedroom Craftsman Cottage',
			area: '1,180 sq ft',
			details: 'Open living/kitchen, 2 beds, 2 baths, hallway & closets'
		},
		{
			id: 'garage-conversion-adu',
			name: '2-Car Garage Conversion ADU',
			area: '440 sq ft',
			details: '20ft × 22ft studio ADU with galley kitchen, full bath & front windows'
		},
		{
			id: 'adu-2br-960',
			name: 'Backyard 2-Bedroom ADU',
			area: '960 sq ft',
			details: '32ft × 30ft detached 2BR ADU with central living core, bath & laundry'
		},
		{
			id: 'kitchen-remodel',
			name: 'Modern Kitchen & 8ft Island',
			area: '340 sq ft',
			details: 'L-cabinets, 36" range, double sink, walk-in pantry & nook'
		},
		{
			id: 'primary-bath',
			name: 'Primary Bathroom Suite',
			area: '165 sq ft',
			details: 'Double vanity, freestanding tub, walk-in shower & WC'
		},
		{
			id: 'backyard-adu',
			name: 'Backyard ADU Guest House',
			area: '540 sq ft',
			details: 'Studio living, kitchenette, full bath, laundry & patio slider'
		},
		{
			id: 'ranch-3br',
			name: '3-Bedroom Ranch + 2-Car Garage',
			area: '1,740 sq ft',
			details: 'Great room, primary suite, 2 beds, 2 baths & attached garage'
		},
		{
			id: 'living-room',
			name: 'Living & Dining Room Layout',
			area: '352 sq ft',
			details: '22ft × 16ft open living/dining with sectional, media console, dining table & patio slider'
		}
	];

	const workflowTools = [
		{
			href: '/sketch-to-cad',
			title: 'Sketch, Photo & PDF to CAD Trace',
			desc: 'Convert hand sketches, listing photos, or scanned PDFs into scaled 2D CAD walls and editable openings.'
		},
		{
			href: '/floor-plan-to-dxf',
			title: 'AutoCAD .DXF Importer & AIA-Layered Exporter',
			desc: 'Import existing .DXF drawings or export clean AIA layers (A-WALL, A-DOOR, A-GLAZ, A-ELEC, A-PLMB).'
		},
		{
			href: '/two-story-house-plan-maker',
			title: 'Multi-Story & 2-Story House Floor Plan Maker',
			desc: 'Draft up to 6 floors + Basement with 2D Ghost Below stair alignment and an IRC stair run calculator.'
		},
		{
			href: '/adu-floor-plan-maker',
			title: 'ADU & Garage Conversion Floor Plan Maker',
			desc: 'Launch 2-car garage conversion and detached backyard ADU templates dimensioned to US clearances.'
		},
		{
			href: '/blueprint-to-3d',
			title: '2D Blueprint to Stacked 3D Cutaway & .OBJ',
			desc: 'Walk through stacked multi-story rooms in real-time WebGL 3D and export triangulated .OBJ meshes.'
		},
		{
			href: '/material-takeoff-calculator',
			title: 'Room Drywall, Paint, Baseboard & Flooring Takeoff Calculator',
			desc: 'Free multi-room takeoff estimator for 4×8 & 4×12 drywall sheets, 2-coat paint, baseboard LF & CSV export.'
		}
	];

	const faqs = [
		{
			q: 'Do I have to pay a monthly subscription?',
				a: 'No. Every TrueDraft CAD license ($9 Single Project, $29 Pro Lifetime, $79 Studio) is a one-time payment. Nothing ever auto-renews.'
		},
		{
			q: 'Can I test it on my own floor plan before paying?',
			a: 'Yes — zero account required. Open the CAD Studio right now, draw your rooms to exact dimensions (or trace 1 hand sketch / floor plan image with AI), walk through in 3D, check your live material takeoff, and inspect the Blueprint Sheet preview before deciding to unlock exports.'
		},
		{
			q: 'Will my PDF print to exact 1/4" = 1\'-0" architectural scale?',
			a: 'Yes. Our vector PDF compiler draws true physical dimensions on Letter (8.5×11), Tabloid (11×17), and Arch D (24×36) sheets at 1/4"=1\', 3/16"=1\', 1/8"=1\', 1:50, or 1:100 — including multi-story packets (A1.1, A1.2, A2.0) you can measure directly with an architect\'s scale ruler.'
		},
		{
			q: 'What CAD software opens TrueDraft .DXF and .OBJ files?',
			a: 'TrueDraft supports both AutoCAD .DXF import and DXF R12 export on standard AIA layers (A-WALL, A-WALL-INTR, A-DOOR, A-GLAZ, A-ELEC, A-PLMB, A-FURN, A-AREA, A-ANNO-DIMS) compatible with AutoCAD, LibreCAD, QCAD, Revit, Chief Architect, and SketchUp. Stacked 3D .OBJ models open cleanly in SketchUp, Blender, and Rhino.'
		},
		{
			q: 'Can I submit TrueDraft plans for a building permit?',
			a: 'TrueDraft CAD produces clean conceptual floor plans, schedules, and material takeoffs ideal for homeowner planning, HOA review, contractor bids, and handing off clean DXF base drawings to a local draftsman or architect. Municipal permit sets may require review and a stamp from a licensed architect or structural engineer.'
		},
		{
			q: 'How easy are refunds?',
			a: '100% money-back guarantee within 14 days — submit your checkout email on our Refunds page or email anders@truedraftcad.com and we refund your original card with zero hassle.'
		}
	];
</script>

<svelte:head>
	<title>TrueDraft CAD — Open-Source Multi-Story 2D/3D Floor Plan &amp; Blueprint Maker</title>
	<meta
		name="description"
		content="Open-source browser 2D/3D multi-story floor plan CAD (up to 6 floors + Basement). Import & export AIA-layered AutoCAD .DXF, 76 architectural & MEP symbols, stacked 3D cutaway walkthrough, and true-to-scale multi-sheet Blueprint PDFs (A1.1, A1.2, A2.0)."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/" />
	{@html `<script type="application/ld+json">${softwareAppJsonLd.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main>
	<!-- HERO -->
	<section class="hero">
		<div class="td-container hero-grid">
			<div class="hero-copy">
				<h1>
					{#each hero.headlineLines as line, idx}
						{#if idx > 0}<br />{/if}{line}
					{/each}
				</h1>
				<p class="hero-sub">
					{hero.subcopy}
				</p>

				<div class="hero-actions">
					<a href={hero.primaryHref} class="btn btn-primary btn-lg">{hero.primaryLabel}</a>
					<a href={hero.secondaryHref} class="btn btn-lg">{hero.secondaryLabel}</a>
				</div>

				<div class="hero-proof">
						<span>Zero signup to draw</span>
						<span class="dot">·</span>
							<span>Clean PDF, AutoCAD .DXF &amp; 3D .OBJ from $9 once</span>
						<span class="dot">·</span>
						<span>14-day easy refunds</span>
						<span class="dot">·</span>
						<span>AGPL-3.0 Open Source</span>
				</div>

				<div class="quick-links">
					<span class="quick-label mono">Try instant demo:</span>
					{#each hero.quickLinks as link}
						<a href={link.href}>{link.label}</a>
					{/each}
				</div>
			</div>

				<!-- Live Studio 2D+3D & Architectural Blueprint Showcase Card -->
				<div class="blueprint-frame">
					<div class="bp-bar">
						<div class="bp-tabs" role="tablist" aria-label="Studio preview mode">
							<button
								type="button"
								role="tab"
								aria-selected={heroPreviewMode === 'split'}
								class="bp-tab"
								class:active={heroPreviewMode === 'split'}
								onclick={() => (heroPreviewMode = 'split')}
							>
								Live 2D + 3D Studio
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={heroPreviewMode === 'blueprint'}
								class="bp-tab"
								class:active={heroPreviewMode === 'blueprint'}
								onclick={() => (heroPreviewMode = 'blueprint')}
							>
								Blueprint Sheet A1.0
							</button>
						</div>
							<span class="mono bp-scale">
								{heroPreviewMode === 'split'
									? '2 STORIES · 1,904 SQ FT'
									: '1/4" = 1\'-0" · 1,180 SQ FT'}
							</span>
						</div>
						<a
							href={heroPreviewMode === 'split'
								? '/studio?template=two-story-house-1840&view=split'
								: '/studio?template=craftsman-2br&view=blueprint'}
							class="bp-canvas-link"
							aria-label={heroPreviewMode === 'split'
								? 'Open 2-Story Modern House in TrueDraft CAD Studio'
								: 'Open 2-Bedroom Craftsman Cottage Blueprint in TrueDraft CAD Studio'}
						>
							<div class="bp-canvas" class:split-canvas={heroPreviewMode === 'split'}>
								{#if heroPreviewMode === 'split'}
									<img
										src="/studio-split-3d.webp"
										alt="TrueDraft CAD Split 2D Blueprint and stacked 2-story 3D architectural cutaway of a 1,904 sq ft modern house"
										class="bp-split-img"
										width="936"
										height="648"
										fetchpriority="high"
									/>
							{:else}
						<svg viewBox="0 0 640 420" class="bp-svg" role="img" aria-label="Scaled architectural floor plan preview showing living room, kitchen, two bedrooms, two bathrooms, doors, windows, and dimensions">
						<!-- Blueprint fine drafting grid -->
						<defs>
							<pattern id="bpgrid" width="20" height="20" patternUnits="userSpaceOnUse">
								<path d="M 20 0 L 0 0 0 20" fill="none" stroke="#ECEEF2" stroke-width="0.7" />
							</pattern>
						</defs>
						<rect width="640" height="420" fill="#FFFFFF" />
						<rect x="20" y="20" width="600" height="380" fill="url(#bpgrid)" stroke="#111418" stroke-width="1.5" />
						<rect x="24" y="24" width="592" height="372" fill="none" stroke="#111418" stroke-width="0.6" />

						<!-- Room floor washes -->
						<rect x="76" y="76" width="224" height="194" fill="#F8F5EE" />
						<rect x="300" y="76" width="160" height="194" fill="#F2F5F8" />
						<rect x="76" y="270" width="164" height="90" fill="#F5F5F3" />
						<rect x="240" y="270" width="110" height="90" fill="#EEF4F8" />
						<rect x="350" y="270" width="110" height="90" fill="#F5F5F3" />

						<!-- Exterior walls (thick dark poche) -->
						<path d="M72 72 H464 V364 H72 Z" fill="none" stroke="#111418" stroke-width="8" />
						<!-- Interior partition walls -->
						<line x1="300" y1="76" x2="300" y2="270" stroke="#475569" stroke-width="5" />
						<line x1="76" y1="270" x2="460" y2="270" stroke="#475569" stroke-width="5" />
						<line x1="240" y1="270" x2="240" y2="360" stroke="#475569" stroke-width="5" />
						<line x1="350" y1="270" x2="350" y2="360" stroke="#475569" stroke-width="5" />

						<!-- Window cutouts (glazing blue) -->
						<g stroke="#1D4ED8" stroke-width="2">
							<rect x="130" y="68" width="76" height="8" fill="#FFFFFF" stroke="#111418" stroke-width="1" />
							<line x1="130" y1="72" x2="206" y2="72" />
							<rect x="348" y="68" width="68" height="8" fill="#FFFFFF" stroke="#111418" stroke-width="1" />
							<line x1="348" y1="72" x2="416" y2="72" />
							<rect x="460" y="140" width="8" height="72" fill="#FFFFFF" stroke="#111418" stroke-width="1" />
							<line x1="464" y1="140" x2="464" y2="212" />
							<rect x="118" y="360" width="70" height="8" fill="#FFFFFF" stroke="#111418" stroke-width="1" />
							<line x1="118" y1="364" x2="188" y2="364" />
							<rect x="376" y="360" width="56" height="8" fill="#FFFFFF" stroke="#111418" stroke-width="1" />
							<line x1="376" y1="364" x2="432" y2="364" />
						</g>

						<!-- Doors with quarter-circle swing arcs -->
						<g>
							<!-- Entry door -->
							<rect x="68" y="188" width="8" height="36" fill="#FFFFFF" />
							<line x1="76" y1="188" x2="110" y2="188" stroke="#111418" stroke-width="2" />
							<path d="M110 188 A34 34 0 0 1 76 224" fill="none" stroke="#1D4ED8" stroke-width="1" stroke-dasharray="3 2" />
							<!-- Bed 1 door -->
							<rect x="188" y="267" width="32" height="6" fill="#FFFFFF" />
							<line x1="188" y1="270" x2="188" y2="300" stroke="#111418" stroke-width="1.6" />
							<path d="M188 300 A30 30 0 0 0 220 270" fill="none" stroke="#1D4ED8" stroke-width="1" stroke-dasharray="3 2" />
							<!-- Bath door -->
							<rect x="278" y="267" width="28" height="6" fill="#FFFFFF" />
							<line x1="278" y1="270" x2="278" y2="296" stroke="#111418" stroke-width="1.6" />
							<path d="M278 296 A26 26 0 0 0 306 270" fill="none" stroke="#1D4ED8" stroke-width="1" stroke-dasharray="3 2" />
							<!-- Bed 2 door -->
							<rect x="380" y="267" width="32" height="6" fill="#FFFFFF" />
							<line x1="380" y1="270" x2="380" y2="300" stroke="#111418" stroke-width="1.6" />
							<path d="M380 300 A30 30 0 0 0 412 270" fill="none" stroke="#1D4ED8" stroke-width="1" stroke-dasharray="3 2" />
							<!-- Kitchen cased opening -->
							<rect x="297" y="138" width="6" height="64" fill="#FFFFFF" />
						</g>

						<!-- Architectural Fixtures (Sofa, Coffee Table, Kitchen Island, Range, Bed, Tub) -->
						<g fill="#FFFFFF" stroke="#475569" stroke-width="1.1">
							<!-- Living Sofa + Table -->
							<rect x="108" y="102" width="110" height="38" rx="2" />
							<line x1="108" y1="112" x2="218" y2="112" />
							<line x1="145" y1="112" x2="145" y2="140" />
							<line x1="181" y1="112" x2="181" y2="140" />
							<rect x="132" y="156" width="64" height="30" />
							<!-- Kitchen Counters + Island + Sink -->
							<path d="M304 80 H456 V112 H336 V246 H304 Z" fill="#F8FAFC" />
							<rect x="368" y="84" width="36" height="24" />
							<circle cx="378" cy="91" r="4" /><circle cx="394" cy="91" r="4" />
							<circle cx="378" cy="101" r="4" /><circle cx="394" cy="101" r="4" />
							<rect x="366" y="148" width="68" height="36" fill="#FFFFFF" />
							<rect x="384" y="155" width="32" height="22" />
							<!-- Primary Bed -->
							<rect x="90" y="286" width="76" height="62" />
							<rect x="95" y="291" width="28" height="16" />
							<rect x="132" y="291" width="28" height="16" />
							<!-- Bath Tub & Vanity -->
							<rect x="246" y="316" width="58" height="38" rx="3" />
							<rect x="251" y="321" width="48" height="28" rx="6" />
							<rect x="314" y="324" width="30" height="26" />
							<!-- Study/Bed 2 Desk -->
							<rect x="394" y="288" width="56" height="26" />
						</g>

						<!-- Room labels + areas -->
						<g text-anchor="middle" font-family="Inter, sans-serif">
							<text x="188" y="218" font-size="11" font-weight="700" fill="#111418">LIVING ROOM</text>
							<text x="188" y="232" font-size="10" font-family="JetBrains Mono, monospace" fill="#1D4ED8">368 sq ft</text>

							<text x="400" y="214" font-size="11" font-weight="700" fill="#111418">KITCHEN</text>
							<text x="400" y="228" font-size="10" font-family="JetBrains Mono, monospace" fill="#1D4ED8">244 sq ft</text>

							<text x="196" y="322" font-size="9.5" font-weight="700" fill="#111418">PRIMARY BED</text>
							<text x="196" y="335" font-size="9" font-family="JetBrains Mono, monospace" fill="#1D4ED8">218 sq ft</text>

							<text x="295" y="302" font-size="9" font-weight="700" fill="#111418">BATH</text>
							<text x="295" y="313" font-size="8.5" font-family="JetBrains Mono, monospace" fill="#1D4ED8">96 sq ft</text>

							<text x="405" y="336" font-size="9.5" font-weight="700" fill="#111418">BEDROOM 2</text>
							<text x="405" y="349" font-size="9" font-family="JetBrains Mono, monospace" fill="#1D4ED8">164 sq ft</text>
						</g>

						<!-- Outer architectural dimension chains -->
						<g stroke="#111418" stroke-width="0.9" font-family="JetBrains Mono, monospace" font-size="10" fill="#111418">
							<!-- Top total dimension -->
							<line x1="72" y1="48" x2="464" y2="48" />
							<line x1="72" y1="42" x2="72" y2="62" />
							<line x1="464" y1="42" x2="464" y2="62" />
							<line x1="68" y1="52" x2="76" y2="44" stroke-width="1.4" />
							<line x1="460" y1="52" x2="468" y2="44" stroke-width="1.4" />
							<rect x="242" y="39" width="52" height="16" fill="#FFFFFF" stroke="none" />
							<text x="268" y="51" text-anchor="middle" stroke="none" font-weight="600">38'-0"</text>

							<!-- Left total dimension -->
							<line x1="48" y1="72" x2="48" y2="364" />
							<line x1="42" y1="72" x2="62" y2="72" />
							<line x1="42" y1="364" x2="62" y2="364" />
							<line x1="44" y1="76" x2="52" y2="68" stroke-width="1.4" />
							<line x1="44" y1="368" x2="52" y2="360" stroke-width="1.4" />
							<g transform="translate(43, 218) rotate(-90)">
								<rect x="-26" y="-8" width="52" height="15" fill="#FFFFFF" stroke="none" />
								<text x="0" y="3" text-anchor="middle" stroke="none" font-weight="600">28'-0"</text>
							</g>
						</g>

						<!-- Right-hand Architectural Title Block -->
						<g transform="translate(486, 24)">
							<rect x="0" y="0" width="130" height="372" fill="#FFFFFF" stroke="#111418" stroke-width="1" />
							<line x1="0" y1="68" x2="130" y2="68" stroke="#111418" stroke-width="0.8" />
							<line x1="0" y1="150" x2="130" y2="150" stroke="#111418" stroke-width="0.8" />
							<line x1="0" y1="252" x2="130" y2="252" stroke="#111418" stroke-width="0.8" />
							<line x1="0" y1="316" x2="130" y2="316" stroke="#111418" stroke-width="0.8" />

							<!-- North Arrow -->
							<g transform="translate(65, 34)">
								<circle cx="0" cy="0" r="18" fill="none" stroke="#111418" stroke-width="1" />
								<polygon points="0,-16 6,8 0,3 -6,8" fill="#111418" />
								<text x="0" y="-20" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8" font-weight="700" fill="#111418">N</text>
							</g>

							<text x="10" y="88" font-family="JetBrains Mono, monospace" font-size="8" fill="#64748B">PROJECT</text>
							<text x="10" y="104" font-family="Space Grotesk, sans-serif" font-size="11.5" font-weight="700" fill="#111418">CRAFTSMAN</text>
							<text x="10" y="119" font-family="Space Grotesk, sans-serif" font-size="11.5" font-weight="700" fill="#111418">COTTAGE 2BR</text>
							<text x="10" y="137" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">1,180 NET SQ FT</text>

							<text x="10" y="170" font-family="JetBrains Mono, monospace" font-size="8" fill="#64748B">TAKEOFF EST.</text>
							<text x="10" y="187" font-family="JetBrains Mono, monospace" font-size="9" fill="#111418">WALLS: 214 LF</text>
							<text x="10" y="203" font-family="JetBrains Mono, monospace" font-size="9" fill="#111418">DRYWALL: 92 SH</text>
							<text x="10" y="219" font-family="JetBrains Mono, monospace" font-size="9" fill="#111418">PAINT: 11 GAL</text>
							<text x="10" y="235" font-family="JetBrains Mono, monospace" font-size="9" fill="#111418">DOORS/WIN: 14</text>

							<text x="10" y="272" font-family="JetBrains Mono, monospace" font-size="8" fill="#64748B">SCALE</text>
							<text x="10" y="290" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#1D4ED8">1/4" = 1'-0"</text>
							<text x="10" y="305" font-family="JetBrains Mono, monospace" font-size="8" fill="#475569">ARCH D · 24×36</text>

							<text x="10" y="336" font-family="JetBrains Mono, monospace" font-size="8" fill="#64748B">SHEET</text>
							<text x="10" y="360" font-family="Space Grotesk, sans-serif" font-size="22" font-weight="700" fill="#111418">A1.0</text>
							</g>
						</svg>
							{/if}
						</div>
						<div class="bp-foot">
							<span>
									{heroPreviewMode === 'split'
										? 'Stacked 2-Story 2D CAD + Three.js 3D Cutaway & Walkthrough'
										: 'True-to-Scale Vector PDF Sheet A1.0 + Material Takeoff'}
							</span>
							<span class="bp-cta">Edit this plan live →</span>
						</div>
					</a>
				</div>
		</div>
	</section>

	<!-- 4-COLUMN ARCHITECTURAL SPEC STRIP -->
	<section class="spec-strip">
		<div class="td-container">
			<div class="spec-grid">
				<div class="spec-cell">
					<div class="mono spec-num">01 — Multi-Story CAD &amp; PDF</div>
					<h3>Up to 6 floors + Basement</h3>
					<p>
						Draft multi-story residences with 2D <span class="mono">Ghost Below</span> onion-skin
						stair &amp; wall alignment. Compile true-to-scale Multi-Sheet PDF packets (<span
							class="mono">A1.1, A1.2, A2.0</span
						>) on Letter, Tabloid 11×17, or Arch D 24×36.
					</p>
				</div>
				<div class="spec-cell">
					<div class="mono spec-num">02 — AutoCAD .DXF Import &amp; Export</div>
					<h3>AIA layers &amp; 76 MEP symbols</h3>
					<p>
						Import existing <span class="mono">.DXF</span> plans or export clean AutoCAD DXF R12 on
						standard AIA layers (<span class="mono">A-WALL</span>, <span class="mono">A-DOOR</span>,
						<span class="mono">A-GLAZ</span>, <span class="mono">A-ELEC</span>,
						<span class="mono">A-PLMB</span>) with 76 architectural &amp; MEP symbols.
					</p>
				</div>
				<div class="spec-cell">
					<div class="mono spec-num">03 — Sketch-to-CAD Trace</div>
					<h3>Start from paper or a listing image</h3>
					<p>
						Upload a phone photo of your hand sketch or a PDF floor plan. Trace walls automatically
						with AI Sketch-to-CAD or calibrate any image with 2-point true scale calibration and
						draft directly on top.
					</p>
				</div>
				<div class="spec-cell">
					<div class="mono spec-num">04 — Stacked 3D Cutaway &amp; Walkthrough</div>
					<h3>Walk every story before you build</h3>
					<p>
						Switch instantly between 2D plan, Stacked 3D Multi-Story Cutaway with inter-story slabs,
						and first-person WASD walkthrough. Export triangulated 3D <span class="mono">.OBJ</span>
						models and combined room material takeoffs.
					</p>
				</div>
			</div>
		</div>
	</section>

	<!-- STARTER TEMPLATES -->
	<section class="section">
		<div class="td-container">
			<div class="section-head">
				<div>
					<h2>Start from a real plan or blank grid</h2>
					<p class="section-sub">
						Every starter template is closed-loop, dimensioned to US architectural standards, and
						editable right in your browser with zero login.
					</p>
				</div>
					<div style="display:flex;gap:10px;flex-wrap:wrap;">
						<a href="/templates" class="btn">Browse All 14 Templates</a>
						<a href="/studio?template=blank" class="btn">Open Blank Grid</a>
					</div>
			</div>

				<div class="template-grid">
					{#each templates as tpl}
						<a href="/studio?template={tpl.id}" class="tpl-card">
							<div class="tpl-top">
								<span class="tpl-name">{tpl.name}</span>
								<span class="mono tpl-area">{tpl.area}</span>
							</div>
							<p class="tpl-desc">{tpl.details}</p>
							<span class="tpl-open">Open in CAD Studio →</span>
						</a>
					{/each}
				</div>
			</div>
		</section>

		<!-- ARCHITECTURAL WORKFLOWS & FREE TOOLS -->
		<section class="section workflows-band">
			<div class="td-container">
				<div class="section-head">
					<div>
						<h2>Architectural Workflows &amp; Free Tools</h2>
						<p class="section-sub">
							Dedicated browser drafting workflows, multi-story elevation &amp; stair calculators,
							and free material takeoff estimators built on the TrueDraft CAD engine.
						</p>
					</div>
				</div>

				<div class="workflow-grid">
					{#each workflowTools as tool}
						<a href={tool.href} class="wf-card">
							<div>
								<h3 class="wf-title">{tool.title}</h3>
								<p class="wf-desc">{tool.desc}</p>
							</div>
							<span class="wf-link">Open guide &amp; tool →</span>
						</a>
					{/each}
				</div>
			</div>
		</section>

	<!-- COMPARISON TABLE -->
	<section class="section surface-band">
		<div class="td-container">
			<div class="section-head">
				<div>
					<h2>Why rent your own floor plan every month?</h2>
					<p class="section-sub">
						Most online room planners hook you with a free editor, then lock crisp exports behind
						$24–$39/month subscriptions or blurry watermarks. TrueDraft CAD is open-source and
						one-time.
					</p>
				</div>
			</div>

			<div class="table-scroll">
				<table class="compare-table">
					<thead>
						<tr>
							<th>Capability</th>
							<th class="highlight">TrueDraft CAD</th>
							<th>Typical Subscription Planners</th>
							<th>ChatGPT / AI Image Generators</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td>Pricing model</td>
							<td class="highlight"><strong>$9–$29 once (no subscription)</strong></td>
							<td>$60–$288/year auto-renewing</td>
							<td>$20/month</td>
						</tr>
						<tr>
							<td>Exact wall dimensions &amp; scale ruler accuracy</td>
							<td class="highlight"><strong>Exact vector geometry (1/4"=1')</strong></td>
							<td>Limited to higher tiers</td>
							<td>Hallucinated dimensions &amp; doors</td>
						</tr>
							<tr>
								<td>Layered AutoCAD .DXF &amp; 3D .OBJ export</td>
								<td class="highlight"><strong>Included from $9 (all formats)</strong></td>
							<td>Usually unavailable or $40+/mo</td>
							<td>Not supported</td>
						</tr>
						<tr>
							<td>Automatic Room Sq Ft &amp; Material Takeoff</td>
							<td class="highlight"><strong>Live planar solver + Sheet A2.0 PDF</strong></td>
							<td>Partial area only</td>
							<td>Manual / inaccurate</td>
						</tr>
						<tr>
							<td>Interactive 2D CAD + 3D Walkthrough</td>
							<td class="highlight"><strong>60fps browser CAD + WebGL 3D</strong></td>
							<td>Yes (proprietary cloud lock-in)</td>
							<td>Static image only</td>
						</tr>
						<tr>
							<td>Source code &amp; file ownership</td>
							<td class="highlight"><strong>Open Source (AGPL-3.0) · Local JSON</strong></td>
							<td>Closed proprietary platform</td>
							<td>Closed platform</td>
						</tr>
					</tbody>
				</table>
			</div>
		</div>
	</section>

	<!-- PRICING -->
	<section id="pricing" class="section">
		<div class="td-container">
			<div class="section-head">
				<div>
					<h2>Simple one-time licenses. Zero subscriptions.</h2>
					<p class="section-sub">
						Draw, trace, and preview your floor plan free in the Studio first. Upgrade once when
						you are ready for clean, unwatermarked blueprints, AutoCAD DXF, and 3D OBJ exports.
					</p>
				</div>
			</div>

			{#if checkoutError}
				<div class="checkout-err" role="alert">{checkoutError}</div>
			{/if}

			<div class="pricing-grid">
				{#each PRICING_TIERS as tier}
					<div class="price-card" class:featured={tier.tier === 'pro'}>
						<div class="price-top">
							<div class="price-name-row">
								<h3>{tier.name}</h3>
								{#if tier.badge}
									<span class="badge mono">{tier.badge}</span>
								{/if}
							</div>
							<div class="price-figure">
								<span class="amount">${tier.priceUsd}</span>
								{#if tier.compareAtUsd}
									<span class="compare mono">${tier.compareAtUsd}</span>
								{/if}
								<span class="cadence">one-time</span>
							</div>
							<p class="price-summary">{tier.summary}</p>
						</div>

						<ul class="price-list">
							{#each tier.features as feat}
								<li>{feat}</li>
							{/each}
						</ul>

						<div class="price-actions">
							<button
								type="button"
								class="btn {tier.tier === 'pro' ? 'btn-primary' : 'btn-dark'}"
								style="width: 100%;"
								disabled={checkoutBusyTier !== null}
								onclick={() => buyDirect(tier.tier, tier.priceUsd)}
							>
								{checkoutBusyTier === tier.tier
									? 'Opening Stripe Checkout…'
									: `Buy ${tier.tier === 'single' ? 'Single Pack' : tier.tier === 'pro' ? 'Pro Lifetime' : 'Studio'} — $${tier.priceUsd}`}
							</button>
							<a href="/studio" class="try-link">Or try free in Studio first →</a>
						</div>
					</div>
				{/each}
			</div>

			<div class="guarantee-bar">
				<div>
					<strong>14-Day 100% Money-Back Guarantee</strong> — Not thrilled with your blueprints or
					CAD export? Request a full refund in 30 seconds at
					<a href="/refunds" class="inline-link">/refunds</a>.
				</div>
				<div class="mono">Secure checkout via Stripe · Instant license unlock</div>
			</div>
		</div>
	</section>

	<!-- FAQ -->
	<section class="section surface-band">
		<div class="td-container">
			<h2 style="margin-bottom: 24px;">Common Questions</h2>
			<div class="faq-grid">
				{#each faqs as item}
					<div class="faq-item">
						<h3>{item.q}</h3>
						<p>{item.a}</p>
					</div>
				{/each}
			</div>

			<div class="bottom-cta">
				<div>
					<h2>Ready to draft your floor plan?</h2>
					<p class="section-sub">
						Open the full 2D/3D CAD Studio right now — no signup, no credit card, no install.
					</p>
				</div>
				<a href="/studio" class="btn btn-primary btn-lg">Launch TrueDraft Studio — Free</a>
			</div>
		</div>
	</section>
</main>

<SiteFooter />

<style>
	.hero {
		background: var(--td-surface);
		border-bottom: 1px solid var(--td-line);
		padding: 48px 0 56px;
	}

	.hero-grid {
		display: grid;
		grid-template-columns: 1.02fr 1.15fr;
		gap: 40px;
		align-items: center;
	}

	.hero-copy h1 {
		font-size: clamp(34px, 4.4vw, 52px);
		line-height: 1.06;
		margin-bottom: 18px;
	}

	.hero-sub {
		font-size: 16.5px;
		line-height: 1.6;
		color: var(--td-ink-secondary);
		margin: 0 0 26px;
		max-width: 540px;
	}

	.hero-actions {
		display: flex;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 18px;
	}

	.hero-proof {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		font-size: 13px;
		color: var(--td-ink-muted);
		margin-bottom: 22px;
	}

	.dot {
		color: var(--td-line-strong);
	}

	.quick-links {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		padding-top: 16px;
		border-top: 1px solid var(--td-line);
		font-size: 13px;
	}

	.quick-label {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	.quick-links a {
		color: var(--td-accent);
		font-weight: 500;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.blueprint-frame {
		display: block;
		background: #ffffff;
		border: 1px solid var(--td-ink);
		box-shadow: 0 12px 32px rgba(17, 20, 24, 0.07);
		transition: transform 140ms ease, box-shadow 140ms ease;
	}

	.blueprint-frame:hover {
		transform: translateY(-2px);
		box-shadow: 0 18px 40px rgba(17, 20, 24, 0.11);
	}

	.bp-bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 9px 14px;
		background: var(--td-ink);
		color: #ffffff;
		font-size: 11.5px;
		gap: 12px;
		flex-wrap: wrap;
	}

		.bp-scale {
			color: #93c5fd;
		}

		.bp-tabs {
			display: flex;
			align-items: center;
			gap: 4px;
		}

		.bp-tab {
			appearance: none;
			border: 1px solid rgba(255, 255, 255, 0.18);
			background: transparent;
			color: #cbd5e1;
			font-family: var(--font-mono);
			font-size: 11px;
			font-weight: 500;
			padding: 4px 9px;
			border-radius: 3px;
			cursor: pointer;
			transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
		}

		.bp-tab:hover {
			color: #ffffff;
			border-color: rgba(255, 255, 255, 0.4);
		}

		.bp-tab.active {
			background: var(--td-accent);
			border-color: var(--td-accent);
			color: #ffffff;
			font-weight: 600;
		}

		.bp-canvas-link {
			display: block;
			color: inherit;
			text-decoration: none;
		}

		.bp-canvas {
			padding: 10px;
			background: #f5f6f8;
		}

		.bp-canvas.split-canvas {
			padding: 0;
			background: #ffffff;
		}

		.bp-split-img {
			display: block;
			width: 100%;
			height: auto;
			aspect-ratio: 932 / 644;
			object-fit: cover;
		}

	.bp-svg {
		display: block;
		width: 100%;
		height: auto;
	}

	.bp-foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 10px 14px;
		border-top: 1px solid var(--td-line);
		font-size: 13px;
		color: var(--td-ink-secondary);
		gap: 12px;
	}

	.bp-cta {
		color: var(--td-accent);
		font-weight: 600;
	}

	.spec-strip {
		background: var(--td-bg);
		border-bottom: 1px solid var(--td-line);
	}

	.spec-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		border-left: 1px solid var(--td-line);
	}

	.spec-cell {
		padding: 28px 22px;
		border-right: 1px solid var(--td-line);
		background: var(--td-surface);
	}

	.spec-num {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-accent);
		margin-bottom: 10px;
	}

	.spec-cell h3 {
		font-size: 17px;
		margin-bottom: 8px;
	}

	.spec-cell p {
		margin: 0;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		line-height: 1.55;
	}

	.section {
		padding: 64px 0;
	}

	.surface-band {
		background: var(--td-surface);
		border-top: 1px solid var(--td-line);
		border-bottom: 1px solid var(--td-line);
	}

	.section-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 20px;
		margin-bottom: 28px;
		flex-wrap: wrap;
	}

	.section-head h2 {
		font-size: clamp(24px, 3vw, 32px);
		margin-bottom: 8px;
	}

	.section-sub {
		margin: 0;
		color: var(--td-ink-secondary);
		max-width: 660px;
		font-size: 15px;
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
	}

	.tpl-card:hover {
		border-color: var(--td-accent);
	}

	.tpl-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 10px;
		margin-bottom: 8px;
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

	.tpl-desc {
		margin: 0 0 14px;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
	}

	.tpl-open {
		font-size: 13px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.workflows-band {
		border-top: 1px solid var(--td-line);
	}

	.workflow-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16px;
	}

	.wf-card {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 20px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		transition: border-color 120ms ease;
	}

	.wf-card:hover {
		border-color: var(--td-accent);
	}

	.wf-title {
		font-size: 16px;
		line-height: 1.3;
		margin-bottom: 8px;
		color: var(--td-ink);
	}

	.wf-desc {
		margin: 0 0 14px;
		font-size: 13.5px;
		line-height: 1.55;
		color: var(--td-ink-secondary);
	}

	.wf-link {
		font-size: 13px;
		font-weight: 600;
		color: var(--td-accent);
	}

	.table-scroll {
		overflow-x: auto;
	}

	.compare-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 14px;
		border: 1px solid var(--td-line);
	}

	.compare-table th,
	.compare-table td {
		text-align: left;
		padding: 13px 16px;
		border-bottom: 1px solid var(--td-line);
		border-right: 1px solid var(--td-line);
	}

	.compare-table th {
		background: var(--td-bg);
		font-family: var(--font-display);
		font-size: 14px;
	}

	.compare-table .highlight {
		background: var(--td-accent-soft);
	}

	.pricing-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 20px;
		align-items: stretch;
	}

	.price-card {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 26px;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
	}

	.price-card.featured {
		border: 2px solid var(--td-accent);
	}

	.price-name-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 8px;
		margin-bottom: 12px;
		flex-wrap: wrap;
	}

	.price-card h3 {
		font-size: 18px;
	}

	.badge {
		font-size: 11px;
		font-weight: 600;
		padding: 3px 8px;
		background: var(--td-accent-soft);
		color: var(--td-accent);
		border: 1px solid var(--td-accent-border);
	}

	.price-figure {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin-bottom: 10px;
	}

	.amount {
		font-family: var(--font-display);
		font-size: 40px;
		font-weight: 700;
		line-height: 1;
	}

	.compare {
		font-size: 16px;
		color: var(--td-ink-muted);
		text-decoration: line-through;
	}

	.cadence {
		font-size: 14px;
		color: var(--td-ink-secondary);
	}

	.price-summary {
		margin: 0 0 18px;
		font-size: 14px;
		color: var(--td-ink-secondary);
		padding-bottom: 16px;
		border-bottom: 1px solid var(--td-line);
	}

	.price-list {
		list-style: none;
		padding: 0;
		margin: 0 0 24px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		font-size: 13.5px;
		color: var(--td-ink-secondary);
		flex: 1;
	}

	.price-list li {
		padding-left: 18px;
		position: relative;
	}

	.price-list li::before {
		content: '✓';
		position: absolute;
		left: 0;
		color: var(--td-accent);
		font-weight: 700;
	}

	.price-actions {
		display: flex;
		flex-direction: column;
		gap: 10px;
		align-items: center;
	}

	.try-link {
		font-size: 13px;
		color: var(--td-ink-secondary);
	}

	.try-link:hover {
		color: var(--td-accent);
		text-decoration: underline;
	}

	.checkout-err {
		margin-bottom: 16px;
		padding: 12px 16px;
		background: var(--td-danger-soft);
		border: 1px solid #fecaca;
		color: var(--td-danger);
		font-size: 14px;
	}

	.guarantee-bar {
		margin-top: 24px;
		padding: 16px 20px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
		font-size: 14px;
	}

	.guarantee-bar .mono {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	.inline-link {
		color: var(--td-accent);
		text-decoration: underline;
	}

	.faq-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 24px;
		padding-bottom: 44px;
		border-bottom: 1px solid var(--td-line);
	}

	.faq-item h3 {
		font-size: 16px;
		margin-bottom: 6px;
	}

	.faq-item p {
		margin: 0;
		font-size: 14px;
		color: var(--td-ink-secondary);
	}

	.bottom-cta {
		padding-top: 40px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 24px;
		flex-wrap: wrap;
	}

	.bottom-cta h2 {
		font-size: 26px;
		margin-bottom: 6px;
	}

	@media (max-width: 980px) {
		.hero-grid {
			grid-template-columns: 1fr;
		}
		.spec-grid {
			grid-template-columns: repeat(2, 1fr);
		}
		.template-grid,
		.workflow-grid,
		.pricing-grid {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 640px) {
		.spec-grid,
		.faq-grid {
			grid-template-columns: 1fr;
		}
		.spec-grid {
			border-left: none;
		}
		.spec-cell {
			border-right: none;
			border-bottom: 1px solid var(--td-line);
		}
	}
</style>
