<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	type ScaleDenom = 50 | 100 | 150 | 200;
	type NozzleMm = 0.2 | 0.4 | 0.6;
	type UnitMode = 'imperial' | 'metric';
	type PrintLayout = 'split' | 'stacked';

	interface PrinterPreset {
		id: string;
		name: string;
		bedX: number;
		bedY: number;
		bedZ: number;
		note: string;
	}

	const PRINTER_PRESETS: PrinterPreset[] = [
		{
			id: 'bambu-x1c',
			name: 'Bambu Lab X1C / P1S / P2S',
			bedX: 256,
			bedY: 256,
			bedZ: 256,
			note: '256 × 256 × 256 mm'
		},
		{
			id: 'prusa-mk4s',
			name: 'Prusa MK4S / CORE One',
			bedX: 250,
			bedY: 210,
			bedZ: 220,
			note: '250 × 210 × 220 mm'
		},
		{
			id: 'ender-3',
			name: 'Creality Ender 3 / V3',
			bedX: 220,
			bedY: 220,
			bedZ: 250,
			note: '220 × 220 × 250 mm'
		},
		{
			id: 'a1-mini',
			name: 'Bambu Lab A1 Mini',
			bedX: 180,
			bedY: 180,
			bedZ: 180,
			note: '180 × 180 × 180 mm'
		},
		{
			id: 'neptune-4-plus',
			name: 'Elegoo Neptune 4 Plus',
			bedX: 320,
			bedY: 320,
			bedZ: 385,
			note: '320 × 320 × 385 mm'
		}
	];

	const SCALES: ScaleDenom[] = [50, 100, 150, 200];
	const NOZZLES: NozzleMm[] = [0.2, 0.4, 0.6];
	const FT_TO_M = 0.3048;
	const BASEPLATE_MM = 1.6;
	const SLAB_THICKNESS_M = 0.3;

	let unitMode = $state<UnitMode>('imperial');
	let selectedPrinterId = $state<string>('bambu-x1c');
	let widthInput = $state<number>(42);
	let depthInput = $state<number>(32);
	let ceilingInput = $state<number>(9);
	let stories = $state<number>(2);
	let scaleDenom = $state<ScaleDenom>(100);
	let nozzleMm = $state<NozzleMm>(0.4);
	let printLayout = $state<PrintLayout>('split');

	function switchUnits(next: UnitMode): void {
		if (next === unitMode) return;
		if (next === 'metric') {
			widthInput = Number((widthInput * FT_TO_M).toFixed(1));
			depthInput = Number((depthInput * FT_TO_M).toFixed(1));
			ceilingInput = Number((ceilingInput * FT_TO_M).toFixed(2));
		} else {
			widthInput = Math.round(widthInput / FT_TO_M);
			depthInput = Math.round(depthInput / FT_TO_M);
			ceilingInput = Number((ceilingInput / FT_TO_M).toFixed(1));
		}
		unitMode = next;
	}

	function safePos(n: number, fallback: number): number {
		return Number.isFinite(n) && n > 0 ? n : fallback;
	}

	let printer = $derived(
		PRINTER_PRESETS.find((p) => p.id === selectedPrinterId) ?? PRINTER_PRESETS[0]
	);

	let calc = $derived.by(() => {
		const wVal = safePos(widthInput, unitMode === 'imperial' ? 40 : 12);
		const dVal = safePos(depthInput, unitMode === 'imperial' ? 30 : 9);
		const hVal = safePos(ceilingInput, unitMode === 'imperial' ? 9 : 2.75);
		const floorCount = Math.max(1, Math.min(4, Math.round(safePos(stories, 1))));

		const widthM = unitMode === 'imperial' ? wVal * FT_TO_M : wVal;
		const depthM = unitMode === 'imperial' ? dVal * FT_TO_M : dVal;
		const ceilingM = unitMode === 'imperial' ? hVal * FT_TO_M : hVal;

		const mmPerMeter = 1000 / scaleDenom;
		const rawInteriorWallMm = 0.1143 * mmPerMeter;
		const rawExteriorWallMm = 0.1524 * mmPerMeter;
		const minPrintableWallMm = Math.max(1.2, Number((nozzleMm * 3).toFixed(1)));
		const effectiveInteriorWallMm = Math.max(rawInteriorWallMm, minPrintableWallMm);
		const effectiveExteriorWallMm = Math.max(rawExteriorWallMm, minPrintableWallMm);
		const autoThickened = rawInteriorWallMm < minPrintableWallMm;

		// Include exterior wall thickness in physical footprint
		const modelX = widthM * mmPerMeter + effectiveExteriorWallMm;
		const modelY = depthM * mmPerMeter + effectiveExteriorWallMm;
		const singleFloorZ = BASEPLATE_MM + ceilingM * mmPerMeter;
		const stackedZ =
			BASEPLATE_MM +
			(ceilingM * floorCount + SLAB_THICKNESS_M * Math.max(0, floorCount - 1)) * mmPerMeter;
		const modelZ = printLayout === 'split' ? singleFloorZ : stackedZ;

		const fitsNormal = modelX <= printer.bedX && modelY <= printer.bedY && modelZ <= printer.bedZ;
		const fitsRotated = modelY <= printer.bedX && modelX <= printer.bedY && modelZ <= printer.bedZ;
		const fitsBed = fitsNormal || fitsRotated;
		const rotatedForFit = !fitsNormal && fitsRotated;

		const drawW = rotatedForFit ? modelY : modelX;
		const drawD = rotatedForFit ? modelX : modelY;
		const marginX = printer.bedX - drawW;
		const marginY = printer.bedY - drawD;

		// Recommended scale that fits comfortably on selected printer bed
		let recommendedScale: ScaleDenom | null = null;
		for (const sc of SCALES) {
			const mpm = 1000 / sc;
			const testW = widthM * mpm + Math.max(0.1524 * mpm, minPrintableWallMm);
			const testD = depthM * mpm + Math.max(0.1524 * mpm, minPrintableWallMm);
			const ok =
				(testW <= printer.bedX && testD <= printer.bedY) ||
				(testD <= printer.bedX && testW <= printer.bedY);
			if (ok) {
				recommendedScale = sc;
				break;
			}
		}

		// Estimate filament weight (g) and print time per floor for PLA (1.24 g/cm3)
		// Baseplate solid volume + perimeter walls + estimated interior partition walls (~1.1x perimeter)
		const baseplateVolMm3 = modelX * modelY * BASEPLATE_MM * 0.72;
		const wallHeightMm = ceilingM * mmPerMeter;
		const perimeterMm = 2 * (modelX + modelY);
		const interiorWallLenMm = perimeterMm * 0.85;
		const wallVolMm3 =
			(perimeterMm * effectiveExteriorWallMm + interiorWallLenMm * effectiveInteriorWallMm) *
			wallHeightMm *
			0.78;
		const floorSolidVolCm3 = (baseplateVolMm3 + wallVolMm3) / 1000;
		const gramsPerFloor = Math.max(6, Math.round(floorSolidVolCm3 * 1.24));
		const totalGrams = gramsPerFloor * floorCount;

		// Print speed scales with nozzle diameter (effective average flow in cm3/hr incl. travels)
		const cm3PerHour = nozzleMm === 0.2 ? 4.5 : nozzleMm === 0.6 ? 21 : 13.5;
		const hoursPerFloor = floorSolidVolCm3 / cm3PerHour;
		const totalHours = hoursPerFloor * floorCount;

		return {
			widthM,
			depthM,
			ceilingM,
			floorCount,
			mmPerMeter,
			rawInteriorWallMm,
			rawExteriorWallMm,
			minPrintableWallMm,
			effectiveInteriorWallMm,
			effectiveExteriorWallMm,
			autoThickened,
			modelX,
			modelY,
			modelZ,
			singleFloorZ,
			stackedZ,
			fitsBed,
			fitsNormal,
			rotatedForFit,
			drawW,
			drawD,
			marginX,
			marginY,
			recommendedScale,
			gramsPerFloor,
			totalGrams,
			hoursPerFloor,
			totalHours
		};
	});

	function formatDuration(hours: number): string {
		const totalMins = Math.max(15, Math.round(hours * 60));
		const h = Math.floor(totalMins / 60);
		const m = totalMins % 60;
		return h > 0 ? `${h}h ${m}m` : `${m}m`;
	}

	// SVG diagram coordinate mapping
	let svgLayout = $derived.by(() => {
		const maxExtentX = Math.max(printer.bedX, calc.drawW);
		const maxExtentY = Math.max(printer.bedY, calc.drawD);
		const canvasW = 420;
		const canvasH = 340;
		const pad = 44;
		const pxPerMm = Math.min((canvasW - pad * 2) / maxExtentX, (canvasH - pad * 2) / maxExtentY);

		const bedWpx = printer.bedX * pxPerMm;
		const bedHpx = printer.bedY * pxPerMm;
		const bedX0 = (canvasW - bedWpx) / 2;
		const bedY0 = (canvasH - bedHpx) / 2;

		const modelWpx = calc.drawW * pxPerMm;
		const modelHpx = calc.drawD * pxPerMm;
		const modelX0 = bedX0 + (bedWpx - modelWpx) / 2;
		const modelY0 = bedY0 + (bedHpx - modelHpx) / 2;

		const gridLinesX: number[] = [];
		for (let mm = 20; mm < printer.bedX; mm += 20) {
			gridLinesX.push(bedX0 + mm * pxPerMm);
		}
		const gridLinesY: number[] = [];
		for (let mm = 20; mm < printer.bedY; mm += 20) {
			gridLinesY.push(bedY0 + mm * pxPerMm);
		}

		return {
			canvasW,
			canvasH,
			bedX0,
			bedY0,
			bedWpx,
			bedHpx,
			modelX0,
			modelY0,
			modelWpx,
			modelHpx,
			gridLinesX,
			gridLinesY
		};
	});

	const slicerTable = [
		{
			slicer: 'Bambu Studio',
			printers: 'Bambu Lab X1C, P1S, P2S, A1, A1 Mini',
			settings: '0.20 mm Standard profile, 2 walls, 15% gyroid infill, supports OFF'
		},
		{
			slicer: 'PrusaSlicer',
			printers: 'Prusa MK4S, CORE One, MINI+',
			settings: '0.20 mm Structural, Detect Thin Walls ON, Arachne perimeter generator'
		},
		{
			slicer: 'OrcaSlicer',
			printers: 'Voron, Creality K1, Bambu, QIDI',
			settings: 'Arachne wall generator, 0.4 mm nozzle, brim OFF (1.6 mm baseplate sits flat)'
		},
		{
			slicer: 'UltiMaker Cura',
			printers: 'Ender 3, Elegoo Neptune, Anycubic',
			settings: '0.20 mm layer height, Print Thin Walls enabled, Z-seam aligned to sharpest corner'
		}
	];

	const faqs = [
		{
			q: 'What scale is best for 3D printing a house floor plan?',
			a: 'For most single-family homes (1,200 to 2,600 sq ft), 1:100 architectural scale fits cleanly on a standard 256 x 256 mm build plate such as a Bambu Lab X1C or P1S. Larger homes or smaller 180 mm beds like the A1 Mini fit cleanly at 1:150 or 1:200, while individual rooms or ADUs print with rich interior detail at 1:50.'
		},
		{
			q: 'Why do thin interior walls disappear in Bambu Studio or PrusaSlicer?',
			a: 'A standard 4.5-inch interior drywall partition shrinks to 0.57 mm at 1:200 scale, which is narrower than two passes of a 0.4 mm FDM nozzle. TrueDraft CAD automatically enforces a minimum 1.2 mm printable wall thickness in the exported .STL so every partition slices cleanly as a solid 3-line wall.'
		},
		{
			q: 'How does Split-by-Floor 3D printing work for two-story houses?',
			a: 'Instead of printing an upper story over fragile interior supports, Split-by-Floor exports each level as its own bed-aligned binary .STL sitting flat at z = 0 with a 1.6 mm solid baseplate and shared horizontal origin. Every floor prints support-free, and you can lift upper floors off to inspect rooms and furniture layout.'
		},
		{
			q: 'Are TrueDraft .STL files watertight and ready for FDM slicing without repair?',
			a: 'Yes. TrueDraft compiles Little-Endian binary .STL meshes in right-handed Z-up millimeter coordinates with outward unit normals, solid room baseplates, corner junction posts, and clean doorway and window cutouts. Glass panes and fragile swinging door leaves are omitted so prints come off the plate crisp.'
		},
		{
			q: 'Does exporting .STL require a monthly subscription?',
			a: 'No. You can draw, trace 1 floor plan, and preview your 3D cutaway free with zero signup. Active-floor binary .STL export is included in the $9 one-time Single Project Pack, and multi-story Stacked + Split-by-Floor .STL export is included in the $29 one-time Pro Lifetime license.'
		}
	];

	const relatedLinks = [
		{ href: '/blueprint-to-3d', label: '2D Blueprint to 3D .OBJ' },
		{ href: '/two-story-house-plan-maker', label: '2-Story House Plan Maker' },
		{ href: '/floor-plan-to-dxf', label: 'AutoCAD .DXF Export & Import' },
		{ href: '/sketch-to-cad', label: 'Sketch & Photo to CAD' },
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
				url: 'https://www.truedraftcad.com/floor-plan-to-stl',
				description:
					'Convert 2D architectural floor plans into watertight binary .STL files for 3D printing with architectural scales (1:50 to 1:200), minimum 1.2 mm FDM wall thickness enforcement, and split-by-floor multi-story exports.',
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
						name: 'Floor Plan to STL',
						item: 'https://www.truedraftcad.com/floor-plan-to-stl'
					}
				]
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
			}
		]
	});
</script>

<svelte:head>
	<title>Floor Plan to STL Converter &amp; 3D-Print Scale Calculator | TrueDraft CAD</title>
	<meta
		name="description"
		content="Convert 2D floor plans into watertight binary .STL files for 3D printing. Check Bambu Lab, Prusa, and Ender 3 build-plate fit at 1:50, 1:100, 1:150, and 1:200 scales with automatic 1.2 mm wall enforcement and Split-by-Floor export."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/floor-plan-to-stl" />
	<meta
		property="og:title"
		content="Floor Plan to STL Converter &amp; 3D-Print Scale Calculator | TrueDraft CAD"
	/>
	<meta
		property="og:description"
		content="Check 3D-print build-plate fit for Bambu Lab, Prusa, and Ender 3 printers, verify FDM wall thickness, and export watertight binary .STL architectural models."
	/>
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://www.truedraftcad.com/floor-plan-to-stl" />
	<meta property="og:site_name" content="TrueDraft CAD" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta
		name="twitter:title"
		content="Floor Plan to STL Converter &amp; 3D-Print Scale Calculator | TrueDraft CAD"
	/>
	<meta
		name="twitter:description"
		content="Interactive architectural 3D-print scale and printer bed fit calculator plus watertight binary .STL export with Split-by-Floor multi-story support."
	/>
	{@html `<script type="application/ld+json">${SCHEMA_JSON.replace(/</g, '\\u003c')}</script>`}
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container">
		<section class="hero">
			<h1>Convert Floor Plans Into Watertight 3D-Printable .STL Models</h1>
			<p class="lead">
				Draft or trace your 2D floor plan in TrueDraft CAD and export bed-aligned binary
				<span class="mono">.STL</span> meshes scaled to <span class="mono">1:50</span>,
				<span class="mono">1:100</span>, <span class="mono">1:150</span>, or
				<span class="mono">1:200</span>. Automatic <span class="mono">1.2 mm</span> minimum wall
				enforcement, solid <span class="mono">1.6 mm</span> baseplates, and Split-by-Floor
				multi-story exports make every model print cleanly on Bambu Lab, Prusa, and Ender FDM
				printers.
			</p>
			<div class="actions">
				<a href="/studio?template=two-story-house-1840&view=split" class="btn btn-primary">
					Open 2-Story Plan in Studio
				</a>
				<a href="/studio?template=craftsman-2br&view=split" class="btn">
					Try 1-Story Craftsman Demo
				</a>
				<a href="/studio?modal=trace" class="btn">Trace Sketch or PDF to STL</a>
			</div>
		</section>

		<section class="section">
			<div class="calc-header">
				<div>
					<h2>Architectural 3D-Print Scale &amp; Build-Plate Fit Calculator</h2>
					<p class="section-sub">
						Enter your building footprint and printer bed size to check scale fit, nozzle wall
						thickness, PLA filament weight, and print time before exporting your
						<span class="mono">.STL</span>.
					</p>
				</div>
				<div class="unit-toggle" role="radiogroup" aria-label="Measurement units">
					<button
						type="button"
						role="radio"
						aria-checked={unitMode === 'imperial'}
						class="unit-btn mono"
						class:active={unitMode === 'imperial'}
						onclick={() => switchUnits('imperial')}
					>
						Feet (ft)
					</button>
					<button
						type="button"
						role="radio"
						aria-checked={unitMode === 'metric'}
						class="unit-btn mono"
						class:active={unitMode === 'metric'}
						onclick={() => switchUnits('metric')}
					>
						Meters (m)
					</button>
				</div>
			</div>

			<div class="calc-grid">
				<div class="calc-panel">
					<div class="field-group">
						<label class="field-label" for="printer-preset">3D Printer Build Plate</label>
						<select id="printer-preset" bind:value={selectedPrinterId} class="field-select">
							{#each PRINTER_PRESETS as p}
								<option value={p.id}>{p.name} ({p.note})</option>
							{/each}
						</select>
					</div>

					<div class="dim-row">
						<label class="field-group">
							<span class="field-label">Building Width ({unitMode === 'imperial' ? 'ft' : 'm'})</span>
							<input
								type="number"
								min="4"
								max="300"
								step={unitMode === 'imperial' ? 1 : 0.5}
								bind:value={widthInput}
								class="field-input mono"
							/>
						</label>
						<label class="field-group">
							<span class="field-label">Building Depth ({unitMode === 'imperial' ? 'ft' : 'm'})</span>
							<input
								type="number"
								min="4"
								max="300"
								step={unitMode === 'imperial' ? 1 : 0.5}
								bind:value={depthInput}
								class="field-input mono"
							/>
						</label>
					</div>

					<div class="dim-row">
						<label class="field-group">
							<span class="field-label">Ceiling Height ({unitMode === 'imperial' ? 'ft' : 'm'})</span>
							<input
								type="number"
								min="2"
								max="24"
								step={unitMode === 'imperial' ? 0.5 : 0.1}
								bind:value={ceilingInput}
								class="field-input mono"
							/>
						</label>
						<label class="field-group">
							<span class="field-label">Stories</span>
							<select bind:value={stories} class="field-select mono">
								<option value={1}>1 Story</option>
								<option value={2}>2 Stories</option>
								<option value={3}>3 Stories</option>
							</select>
						</label>
					</div>

					<div class="field-group">
						<span class="field-label">Architectural Scale</span>
						<div class="seg-group" role="radiogroup" aria-label="Architectural scale">
							{#each SCALES as sc}
								<button
									type="button"
									role="radio"
									aria-checked={scaleDenom === sc}
									class="seg-btn mono"
									class:active={scaleDenom === sc}
									onclick={() => (scaleDenom = sc)}
								>
									1:{sc}
								</button>
							{/each}
						</div>
					</div>

					<div class="dim-row">
						<div class="field-group">
							<span class="field-label">Nozzle Diameter</span>
							<div class="seg-group" role="radiogroup" aria-label="Nozzle diameter">
								{#each NOZZLES as nz}
									<button
										type="button"
										role="radio"
										aria-checked={nozzleMm === nz}
										class="seg-btn mono"
										class:active={nozzleMm === nz}
										onclick={() => (nozzleMm = nz)}
									>
										{nz} mm
									</button>
								{/each}
							</div>
						</div>

						<div class="field-group">
							<span class="field-label">Multi-Story Mode</span>
							<div class="seg-group" role="radiogroup" aria-label="Multi-story print layout">
								<button
									type="button"
									role="radio"
									aria-checked={printLayout === 'split'}
									class="seg-btn"
									class:active={printLayout === 'split'}
									onclick={() => (printLayout = 'split')}
								>
									Split by Floor
								</button>
								<button
									type="button"
									role="radio"
									aria-checked={printLayout === 'stacked'}
									class="seg-btn"
									class:active={printLayout === 'stacked'}
									onclick={() => (printLayout = 'stacked')}
								>
									Stacked Solid
								</button>
							</div>
						</div>
					</div>

					{#if !calc.fitsBed && calc.recommendedScale !== null}
						<div class="autofit-bar">
							<span>
								At <strong class="mono">1:{scaleDenom}</strong> this footprint exceeds the
								<strong class="mono">{printer.bedX} × {printer.bedY} mm</strong> plate.
							</span>
							<button
								type="button"
								class="btn btn-primary autofit-btn"
								onclick={() => {
									if (calc.recommendedScale) scaleDenom = calc.recommendedScale;
								}}
							>
								Switch to 1:{calc.recommendedScale}
							</button>
						</div>
					{/if}
				</div>

				<div class="diagram-panel">
					<div class="diagram-head">
						<span class="diagram-title">{printer.name} Build Plate</span>
						<span class="status-pill mono" class:ok={calc.fitsBed} class:warn={!calc.fitsBed}>
							{#if calc.fitsNormal}
								FITS BED
							{:else if calc.rotatedForFit}
								FITS ROTATED 90°
							{:else}
								EXCEEDS BED
							{/if}
						</span>
					</div>

					<div class="svg-wrap">
						<svg
							viewBox="0 0 {svgLayout.canvasW} {svgLayout.canvasH}"
							class="bed-svg"
							role="img"
							aria-label="Printer build plate fit diagram showing {Math.round(calc.drawW)} by {Math.round(calc.drawD)} mm floor plan on {printer.bedX} by {printer.bedY} mm bed"
						>
							<!-- Printer bed outline -->
							<rect
								x={svgLayout.bedX0}
								y={svgLayout.bedY0}
								width={svgLayout.bedWpx}
								height={svgLayout.bedHpx}
								fill="#F7F7F5"
								stroke="#111418"
								stroke-width="1.5"
							/>

							<!-- 20mm build plate grid -->
							{#each svgLayout.gridLinesX as gx}
								<line
									x1={gx}
									y1={svgLayout.bedY0}
									x2={gx}
									y2={svgLayout.bedY0 + svgLayout.bedHpx}
									stroke="#E5E7EB"
									stroke-width="0.75"
								/>
							{/each}
							{#each svgLayout.gridLinesY as gy}
								<line
									x1={svgLayout.bedX0}
									y1={gy}
									x2={svgLayout.bedX0 + svgLayout.bedWpx}
									y2={gy}
									stroke="#E5E7EB"
									stroke-width="0.75"
								/>
							{/each}

							<!-- Scaled floor plan footprint -->
							<rect
								x={svgLayout.modelX0}
								y={svgLayout.modelY0}
								width={svgLayout.modelWpx}
								height={svgLayout.modelHpx}
								fill={calc.fitsBed ? 'rgba(29, 78, 216, 0.12)' : 'rgba(180, 83, 9, 0.14)'}
								stroke={calc.fitsBed ? '#1D4ED8' : '#B45309'}
								stroke-width="2"
								stroke-dasharray={calc.fitsBed ? 'none' : '6 4'}
							/>

							<!-- Schematic interior partition lines inside model footprint -->
							<line
								x1={svgLayout.modelX0 + svgLayout.modelWpx * 0.56}
								y1={svgLayout.modelY0}
								x2={svgLayout.modelX0 + svgLayout.modelWpx * 0.56}
								y2={svgLayout.modelY0 + svgLayout.modelHpx}
								stroke={calc.fitsBed ? '#1D4ED8' : '#B45309'}
								stroke-width="1"
								opacity="0.55"
							/>
							<line
								x1={svgLayout.modelX0 + svgLayout.modelWpx * 0.56}
								y1={svgLayout.modelY0 + svgLayout.modelHpx * 0.52}
								x2={svgLayout.modelX0 + svgLayout.modelWpx}
								y2={svgLayout.modelY0 + svgLayout.modelHpx * 0.52}
								stroke={calc.fitsBed ? '#1D4ED8' : '#B45309'}
								stroke-width="1"
								opacity="0.55"
							/>

							<!-- Center footprint dimension readout -->
							<text
								x={svgLayout.canvasW / 2}
								y={svgLayout.canvasH / 2 - 4}
								text-anchor="middle"
								class="svg-label-main"
								fill="#111418"
							>
								{Math.round(calc.drawW)} × {Math.round(calc.drawD)} mm
							</text>
							<text
								x={svgLayout.canvasW / 2}
								y={svgLayout.canvasH / 2 + 13}
								text-anchor="middle"
								class="svg-label-sub"
								fill="#525B66"
							>
								Scale 1:{scaleDenom} · Z = {calc.modelZ.toFixed(1)} mm
							</text>

							<!-- Bed X dimension label (bottom) -->
							<text
								x={svgLayout.bedX0 + svgLayout.bedWpx / 2}
								y={svgLayout.bedY0 + svgLayout.bedHpx + 18}
								text-anchor="middle"
								class="svg-label-bed"
								fill="#525B66"
							>
								Bed X: {printer.bedX} mm
							</text>

							<!-- Bed Y dimension label (top-left) -->
							<text
								x={svgLayout.bedX0}
								y={svgLayout.bedY0 - 8}
								text-anchor="start"
								class="svg-label-bed"
								fill="#525B66"
							>
								Bed Y: {printer.bedY} mm · Origin (0, 0)
							</text>
						</svg>
					</div>

					<div class="diagram-foot mono">
						<span>X clearance: {calc.marginX >= 0 ? `+${Math.round(calc.marginX)}` : Math.round(calc.marginX)} mm</span>
						<span>Y clearance: {calc.marginY >= 0 ? `+${Math.round(calc.marginY)}` : Math.round(calc.marginY)} mm</span>
						<span>Z height: {calc.modelZ.toFixed(1)} / {printer.bedZ} mm</span>
					</div>
				</div>
			</div>

			<div class="metrics-grid">
				<div class="metric-card">
					<div class="metric-label">Physical Model Size</div>
					<div class="metric-val mono">
						{Math.round(calc.modelX)} × {Math.round(calc.modelY)} × {calc.modelZ.toFixed(1)} mm
					</div>
					<div class="metric-note">
						Includes {BASEPLATE_MM} mm solid bed-aligned baseplate ({printLayout === 'split'
							? `per floor, ${calc.floorCount} ${calc.floorCount === 1 ? 'plate' : 'plates'}`
							: `${calc.floorCount}-story stacked`}).
					</div>
				</div>

				<div class="metric-card">
					<div class="metric-label">FDM Nozzle Wall Check ({nozzleMm} mm)</div>
					<div class="metric-val mono">
						{calc.effectiveInteriorWallMm.toFixed(2)} mm min wall
					</div>
					<div class="metric-note">
						{#if calc.autoThickened}
							Raw 4.5" wall ({calc.rawInteriorWallMm.toFixed(2)} mm) auto-clamped to
							{calc.minPrintableWallMm.toFixed(1)} mm for clean 3-line perimeters.
						{:else}
							Raw 4.5" wall ({calc.rawInteriorWallMm.toFixed(2)} mm) exceeds the
							{calc.minPrintableWallMm.toFixed(1)} mm minimum without thickening.
						{/if}
					</div>
				</div>

				<div class="metric-card">
					<div class="metric-label">Estimated PLA Filament</div>
					<div class="metric-val mono">
						{calc.totalGrams} g
						{#if calc.floorCount > 1}
							<span class="metric-sub">({calc.gramsPerFloor} g / floor)</span>
						{/if}
					</div>
					<div class="metric-note">
						Estimated at 15% gyroid infill, 2 walls, 1.24 g/cm³ PLA density.
					</div>
				</div>

				<div class="metric-card">
					<div class="metric-label">Estimated Print Time</div>
					<div class="metric-val mono">
						{formatDuration(calc.totalHours)}
						{#if calc.floorCount > 1}
							<span class="metric-sub">({formatDuration(calc.hoursPerFloor)} / floor)</span>
						{/if}
					</div>
					<div class="metric-note">
						Typical modern FDM speed with {nozzleMm} mm nozzle at 0.20 mm layer height.
					</div>
				</div>
			</div>
		</section>

		<section class="section">
			<h2>Split-by-Floor Multi-Story Printing</h2>
			<p class="section-sub">
				Printing a two-story or three-story house as one fused block traps support material inside
				first-floor rooms and hides the interior layout. TrueDraft CAD exports each story as a
				separate bed-aligned binary <span class="mono">.STL</span> so floors print flat and stack
				like a real architectural study model.
			</p>
			<div class="spec-grid">
				<div class="spec-card">
					<div class="mono spec-tag">z = 0.0 mm Bed Alignment</div>
					<h3>Zero Interior Supports</h3>
					<p>
						Each floor sits flat on the build plate with a 1.6 mm solid room slab baseplate. Every
						doorway and window aperture bridges cleanly without tree supports inside rooms.
					</p>
				</div>
				<div class="spec-card">
					<div class="mono spec-tag">Shared XY Origin</div>
					<h3>Lift-Off Floor Stacking</h3>
					<p>
						All exported floor <span class="mono">.STL</span> files share the exact same
						horizontal origin so upper stories sit flush on top of lower exterior walls during
						client reviews and remodel walkthroughs.
					</p>
				</div>
				<div class="spec-card">
					<div class="mono spec-tag">&gt;= 1.2 mm Wall Enforcement</div>
					<h3>No Vanishing Partitions</h3>
					<p>
						Interior drywall partitions that shrink below 1.2 mm at 1:150 or 1:200 are expanded in
						world geometry prior to extrusion so Bambu Studio and PrusaSlicer keep every room crisp.
					</p>
				</div>
			</div>
		</section>

		<section class="section">
			<h2>Recommended Slicer Settings</h2>
			<p class="section-sub">
				TrueDraft binary <span class="mono">.STL</span> files use right-handed Z-up millimeter
				coordinates and open directly at true physical scale in every major FDM slicer.
			</p>
			<div class="table-scroll">
				<table class="spec-table">
					<thead>
						<tr>
							<th>Slicer</th>
							<th>Popular Printers</th>
							<th>Recommended Architectural Model Profile</th>
						</tr>
					</thead>
					<tbody>
						{#each slicerTable as row}
							<tr>
								<td class="cell-strong">{row.slicer}</td>
								<td>{row.printers}</td>
								<td>{row.settings}</td>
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
						<h2>One-Time Export Pricing. Zero Subscription.</h2>
						<p class="section-sub">
							Draft, trace 1 floor plan, and inspect in 3D free. Unlock watertight
							<span class="mono">.STL</span>, <span class="mono">.OBJ</span>,
							<span class="mono">.DXF</span>, and Scaled PDF exports once, backed by
							<a href="/refunds" class="inline-link">14-day easy refunds</a> and
							<a href="/open-source" class="inline-link">GNU AGPL-3.0 open-source code</a>.
						</p>
					</div>
					<a href="/studio?view=split" class="btn btn-primary">Launch CAD Studio</a>
				</div>
				<div class="tier-row">
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Single Project Pack</span>
							<span class="mono tier-price">$9</span>
						</div>
						<p>
							One-time payment. Active-floor binary .STL (1:50 to 1:200), 3D .OBJ, AutoCAD .DXF,
							Scaled Blueprint PDF, 4K PNG, SVG, CSV, and 5 AI traces.
						</p>
					</div>
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Pro Lifetime</span>
							<span class="mono tier-price">$29</span>
						</div>
						<p>
							Unlimited projects forever, Stacked &amp; Split-by-Floor multi-story .STL exports,
							multi-sheet PDF packets, 25 AI traces, and custom title block.
						</p>
					</div>
					<div class="tier-box">
						<div class="tier-top">
							<span class="tier-name">Studio Team</span>
							<span class="mono tier-price">$79</span>
						</div>
						<p>
							5 team seats, 500 AI traces, Split-by-Floor .STL and commercial blueprint deliverables
							for architecture and remodeling studios.
						</p>
					</div>
				</div>
			</div>
		</section>

		<section class="section">
			<h2>Frequently Asked Questions</h2>
			<div class="faq-list">
				{#each faqs as item}
					<div class="faq-item">
						<h3>{item.q}</h3>
						<p>{item.a}</p>
					</div>
				{/each}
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
		font-size: clamp(28px, 4vw, 40px);
		margin-bottom: 14px;
	}

	h2 {
		font-size: 21px;
		margin-bottom: 10px;
	}

	h3 {
		font-size: 16px;
		margin: 0 0 8px;
	}

	.lead {
		font-size: 16px;
		line-height: 1.6;
		color: var(--td-ink-secondary);
		margin: 0 0 22px;
	}

	.actions {
		display: flex;
		gap: 12px;
		flex-wrap: wrap;
	}

	.section {
		padding-top: 40px;
	}

	.section-sub {
		font-size: 14.5px;
		color: var(--td-ink-secondary);
		margin: 0 0 20px;
		max-width: 720px;
		line-height: 1.55;
	}

	.calc-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.unit-toggle {
		display: inline-flex;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: var(--td-surface);
		flex-shrink: 0;
	}

	.unit-btn {
		border: none;
		border-right: 1px solid var(--td-line);
		background: transparent;
		color: var(--td-ink-secondary);
		font-size: 12px;
		font-weight: 600;
		padding: 7px 12px;
		cursor: pointer;
	}

	.unit-btn:last-child {
		border-right: none;
	}

	.unit-btn.active {
		background: var(--td-accent);
		color: #ffffff;
	}

	.calc-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
		gap: 16px;
		align-items: stretch;
	}

	.calc-panel,
	.diagram-panel {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 20px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.field-group {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.field-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.field-input,
	.field-select {
		width: 100%;
		padding: 8px 10px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-bg);
		color: var(--td-ink);
		font-size: 13.5px;
	}

	.dim-row {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}

	.seg-group {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 1fr;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: var(--td-bg);
	}

	.seg-btn {
		border: none;
		border-right: 1px solid var(--td-line);
		background: transparent;
		color: var(--td-ink-secondary);
		font-size: 12px;
		font-weight: 600;
		padding: 8px 6px;
		cursor: pointer;
		white-space: nowrap;
	}

	.seg-btn:last-child {
		border-right: none;
	}

	.seg-btn.active {
		background: var(--td-accent);
		color: #ffffff;
	}

	.autofit-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding: 10px 12px;
		border: 1px solid #f59e0b;
		background: #fffbeb;
		border-radius: var(--radius-sm);
		font-size: 12.5px;
		color: #92400e;
	}

	.autofit-btn {
		padding: 6px 12px;
		font-size: 12px;
	}

	.diagram-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		flex-wrap: wrap;
	}

	.diagram-title {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 15px;
		color: var(--td-ink);
	}

	.status-pill {
		font-size: 11px;
		font-weight: 700;
		padding: 3px 8px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--td-line);
	}

	.status-pill.ok {
		background: #f0fdf4;
		border-color: #bbf7d0;
		color: #166534;
	}

	.status-pill.warn {
		background: #fffbeb;
		border-color: #fde68a;
		color: #b45309;
	}

	.svg-wrap {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #ffffff;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 8px;
	}

	.bed-svg {
		width: 100%;
		max-width: 420px;
		height: auto;
		display: block;
	}

	.svg-label-main {
		font-family: var(--font-mono);
		font-size: 12.5px;
		font-weight: 700;
	}

	.svg-label-sub {
		font-family: var(--font-mono);
		font-size: 10.5px;
	}

	.svg-label-bed {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
	}

	.diagram-foot {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
		font-size: 11.5px;
		color: var(--td-ink-secondary);
		padding-top: 4px;
		border-top: 1px solid var(--td-line);
	}

	.metrics-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 12px;
		margin-top: 16px;
	}

	.metric-card {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 16px;
	}

	.metric-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink-secondary);
		margin-bottom: 6px;
	}

	.metric-val {
		font-size: 17px;
		font-weight: 700;
		color: var(--td-ink);
		margin-bottom: 6px;
	}

	.metric-sub {
		font-size: 12px;
		font-weight: 500;
		color: var(--td-ink-secondary);
	}

	.metric-note {
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--td-ink-secondary);
	}

	.spec-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 14px;
	}

	.spec-card {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 18px;
	}

	.spec-tag {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-accent);
		margin-bottom: 6px;
	}

	.spec-card p {
		margin: 0;
		font-size: 13.5px;
		line-height: 1.55;
		color: var(--td-ink-secondary);
	}

	.table-scroll {
		overflow-x: auto;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
	}

	.spec-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13.5px;
	}

	.spec-table th,
	.spec-table td {
		text-align: left;
		padding: 12px 14px;
		border-bottom: 1px solid var(--td-line);
		vertical-align: top;
	}

	.spec-table thead th {
		background: var(--td-bg);
		font-weight: 600;
		color: var(--td-ink);
		font-size: 12.5px;
	}

	.spec-table tbody tr:last-child td {
		border-bottom: none;
	}

	.cell-strong {
		font-weight: 600;
		color: var(--td-ink);
		white-space: nowrap;
	}

	.pricing-strip {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 24px;
	}

	.pricing-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 18px;
		flex-wrap: wrap;
		margin-bottom: 16px;
	}

	.pricing-head .section-sub {
		margin-bottom: 0;
	}

	.inline-link {
		color: var(--td-accent);
		font-weight: 500;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.tier-row {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
	}

	.tier-box {
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 14px;
	}

	.tier-top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 6px;
	}

	.tier-name {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 15px;
	}

	.tier-price {
		font-weight: 700;
		color: var(--td-accent);
		font-size: 15px;
	}

	.tier-box p {
		margin: 0;
		font-size: 13px;
		line-height: 1.5;
		color: var(--td-ink-secondary);
	}

	.faq-list {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 14px;
	}

	.faq-item {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		padding: 18px;
	}

	.faq-item p {
		margin: 0;
		font-size: 13.5px;
		line-height: 1.55;
		color: var(--td-ink-secondary);
	}

	.cross-links {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}

	.cross-link {
		display: inline-flex;
		align-items: center;
		padding: 9px 14px;
		font-size: 13.5px;
		font-weight: 600;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		color: var(--td-ink);
		text-decoration: none;
	}

	.cross-link:hover {
		border-color: var(--td-accent);
		color: var(--td-accent);
	}

	@media (max-width: 960px) {
		.calc-grid,
		.metrics-grid,
		.spec-grid,
		.tier-row,
		.faq-list {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 560px) {
		.dim-row {
			grid-template-columns: 1fr;
		}
	}
</style>
