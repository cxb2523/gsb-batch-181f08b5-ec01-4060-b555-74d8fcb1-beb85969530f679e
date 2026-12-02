<script lang="ts">
	import type { ArchitecturalScale, SheetSize } from '#lib/cad/types.js';
	import { formatArea, formatLength } from '#lib/cad/units.js';
	import { compilePlanToSvg } from '#lib/exporters/svg.js';
	import type { StudioStore } from './store.svelte.js';

	interface Props {
		store: StudioStore;
		onOpenExportModal: () => void;
	}

	let { store, onOpenExportModal }: Props = $props();

	let activeSheet = $state<'a1' | 'a2'>('a1');

	const SHEET_OPTIONS: Array<{ value: SheetSize; label: string; ratio: string }> = [
		{ value: 'letter', label: 'Letter 8.5×11', ratio: '11 / 8.5' },
		{ value: 'tabloid', label: 'Tabloid 11×17', ratio: '17 / 11' },
		{ value: 'arch_d', label: 'Arch D 24×36', ratio: '36 / 24' }
	];

	const SCALE_OPTIONS: ArchitecturalScale[] = ['1/4"=1\'', '3/16"=1\'', '1/8"=1\'', '1:50', '1:100'];

	let isUnlocked = $derived(store.isProjectUnlocked('pdf'));

	let sheetAspect = $derived(
		SHEET_OPTIONS.find((s) => s.value === store.plan.sheetSize)?.ratio ?? '17 / 11'
	);

	let svgMarkup = $derived.by(() => {
		if (activeSheet !== 'a1') return '';
		return compilePlanToSvg(store.plan, store.computed, {
			watermarked: !isUnlocked,
			includeTitleBlock: true,
			sheetSize: store.plan.sheetSize,
			scale: store.plan.scale
		});
	});

	let takeoff = $derived(store.computed.takeoff);
</script>

<div class="blueprint-shell">
	{#if !isUnlocked}
			<div class="unlock-banner">
					<span class="unlock-copy">
						<strong>Watermarked Blueprint Preview</strong> · Unlock clean true-to-scale PDF, AutoCAD .DXF, 3D .OBJ &amp; 4K PNG ($9 one-time)
					</span>
				<button type="button" class="cobalt-btn" onclick={onOpenExportModal}>
					Download Clean Blueprint
				</button>
			</div>
	{/if}

	<div class="blueprint-toolbar">
		<div class="toolbar-group">
			<div class="segmented">
				<button
					type="button"
					class:active={activeSheet === 'a1'}
					onclick={() => (activeSheet = 'a1')}
				>
					Sheet A1.0 · Floor Plan
				</button>
				<button
					type="button"
					class:active={activeSheet === 'a2'}
					onclick={() => (activeSheet = 'a2')}
				>
					Sheet A2.0 · Room &amp; Material Takeoff
				</button>
			</div>
		</div>

		<div class="toolbar-group">
			<label class="ctrl-label">
				<span>Sheet</span>
				<select
					value={store.plan.sheetSize}
					onchange={(e) =>
						store.setPlanSettings({ sheetSize: (e.currentTarget.value as SheetSize) })}
				>
					{#each SHEET_OPTIONS as opt}
						<option value={opt.value}>{opt.label}</option>
					{/each}
				</select>
			</label>

			<label class="ctrl-label">
				<span>Scale</span>
				<select
					value={store.plan.scale}
					onchange={(e) =>
						store.setPlanSettings({ scale: (e.currentTarget.value as ArchitecturalScale) })}
				>
					{#each SCALE_OPTIONS as sc}
						<option value={sc}>{sc}</option>
					{/each}
				</select>
			</label>

			{#if isUnlocked}
				<button type="button" class="cobalt-btn" onclick={onOpenExportModal}>
					Download Blueprint
				</button>
			{/if}
		</div>
	</div>

	<div class="sheet-stage">
		{#if activeSheet === 'a1'}
			<div class="sheet-card a1-card" style:aspect-ratio={sheetAspect}>
				{@html svgMarkup}
			</div>
		{:else}
			<div class="sheet-card a2-card">
				{#if !isUnlocked}
					<div class="a2-watermark" aria-hidden="true">TRUEDRAFT CAD · PREVIEW</div>
				{/if}

				<div class="a2-frame">
					<header class="a2-header">
						<div>
							<h2 class="a2-title">{store.plan.name}</h2>
							<p class="a2-sub">
								{store.plan.projectMeta.address || 'Project Site'} · Scale {store.plan.scale} ·
								{store.plan.projectMeta.date || new Date().toISOString().slice(0, 10)}
							</p>
						</div>
						<div class="a2-sheet-box">
							<span class="sheet-label">SHEET</span>
							<span class="sheet-num">A2.0</span>
						</div>
					</header>

					<section class="a2-metrics">
						<div class="metric-cell">
							<span class="m-label">Net Floor Area</span>
							<span class="m-val">{formatArea(takeoff.totalNetAreaSqM, store.plan.units)}</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Gross Area</span>
							<span class="m-val">{formatArea(takeoff.totalGrossAreaSqM, store.plan.units)}</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Exterior Walls</span>
							<span class="m-val">{formatLength(takeoff.exteriorWallLengthM, store.plan.units)}</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Interior Walls</span>
							<span class="m-val">{formatLength(takeoff.interiorWallLengthM, store.plan.units)}</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Drywall (4×8 Sheets)</span>
							<span class="m-val">{takeoff.drywallSheets4x8} sheets</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Paint (2 Coats)</span>
							<span class="m-val">{takeoff.paintGallonsTwoCoats} gal</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Baseboard Trim</span>
							<span class="m-val">{formatLength(takeoff.baseboardLengthM, store.plan.units)}</span>
						</div>
						<div class="metric-cell">
							<span class="m-label">Flooring (+10% Waste)</span>
							<span class="m-val">{formatArea(takeoff.flooringSqMWithWaste, store.plan.units)}</span>
						</div>
					</section>

					<div class="a2-tables">
						<section class="sched-block">
							<h3>Room Area &amp; Perimeter Schedule</h3>
							<table>
								<thead>
									<tr>
										<th>Room Name</th>
										<th>Finish</th>
										<th class="num">Area</th>
										<th class="num">Perimeter</th>
									</tr>
								</thead>
								<tbody>
									{#if store.computed.rooms.length === 0}
										<tr>
											<td colspan="4" class="empty">Draw closed walls to auto-detect rooms.</td>
										</tr>
									{:else}
										{#each store.computed.rooms as room}
											<tr>
												<td class="strong">{room.name}</td>
												<td class="cap">{room.floorMaterial}</td>
												<td class="num mono">{formatArea(room.areaSqM, store.plan.units)}</td>
												<td class="num mono">{formatLength(room.perimeterM, store.plan.units)}</td>
											</tr>
										{/each}
									{/if}
								</tbody>
							</table>
						</section>

						<div class="a2-split-cols">
							<section class="sched-block">
								<h3>Door Schedule ({takeoff.doorSchedule.length})</h3>
								<table>
									<thead>
										<tr>
											<th>Tag</th>
											<th>Type</th>
											<th class="num">Width</th>
											<th class="num">Height</th>
										</tr>
									</thead>
									<tbody>
										{#if takeoff.doorSchedule.length === 0}
											<tr>
												<td colspan="4" class="empty">No doors placed.</td>
											</tr>
										{:else}
											{#each takeoff.doorSchedule as item}
												<tr>
													<td class="mono strong">{item.tag}</td>
													<td>{item.typeLabel}</td>
													<td class="num mono">{formatLength(item.widthM, store.plan.units)}</td>
													<td class="num mono">{formatLength(item.heightM, store.plan.units)}</td>
												</tr>
											{/each}
										{/if}
									</tbody>
								</table>
							</section>

							<section class="sched-block">
								<h3>Window Schedule ({takeoff.windowSchedule.length})</h3>
								<table>
									<thead>
										<tr>
											<th>Tag</th>
											<th>Type</th>
											<th class="num">Width</th>
											<th class="num">Height</th>
											<th class="num">Sill</th>
										</tr>
									</thead>
									<tbody>
										{#if takeoff.windowSchedule.length === 0}
											<tr>
												<td colspan="5" class="empty">No windows placed.</td>
											</tr>
										{:else}
											{#each takeoff.windowSchedule as item}
												<tr>
													<td class="mono strong">{item.tag}</td>
													<td>{item.typeLabel}</td>
													<td class="num mono">{formatLength(item.widthM, store.plan.units)}</td>
													<td class="num mono">{formatLength(item.heightM, store.plan.units)}</td>
													<td class="num mono">{formatLength(item.sillHeightM, store.plan.units)}</td>
												</tr>
											{/each}
										{/if}
									</tbody>
								</table>
							</section>
						</div>
					</div>

					<footer class="a2-footer">
						<span>
							{store.plan.projectMeta.firmName || 'TrueDraft CAD'} · Drawn by
							{store.plan.projectMeta.drawnBy || 'Designer'}
						</span>
						<span>Conceptual drafting estimates only; verify dimensions on site prior to construction.</span>
					</footer>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.blueprint-shell {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		background: #e6e9ee;
		overflow: hidden;
	}

	.unlock-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 16px;
		background: #fffbeb;
		border-bottom: 1px solid #f5d08a;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 12px;
		color: #78350f;
	}

	.unlock-copy strong {
		color: #b45309;
		font-weight: 600;
	}

	.blueprint-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
		padding: 8px 16px;
		background: #ffffff;
		border-bottom: 1px solid #dcdfe4;
	}

	.toolbar-group {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.segmented {
		display: flex;
		border: 1px solid #dcdfe4;
		border-radius: 4px;
		overflow: hidden;
	}

	.segmented button {
		appearance: none;
		border: none;
		background: #ffffff;
		color: #525b66;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 12px;
		font-weight: 500;
		padding: 6px 12px;
		cursor: pointer;
	}

	.segmented button + button {
		border-left: 1px solid #dcdfe4;
	}

	.segmented button.active {
		background: #111418;
		color: #ffffff;
	}

	.ctrl-label {
		display: flex;
		align-items: center;
		gap: 6px;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11.5px;
		color: #525b66;
	}

	.ctrl-label select {
		font-family: 'JetBrains Mono', monospace;
		font-size: 11.5px;
		color: #111418;
		background: #f7f7f5;
		border: 1px solid #dcdfe4;
		border-radius: 4px;
		padding: 4px 8px;
		outline: none;
	}

	.ctrl-label select:focus {
		border-color: #1d4ed8;
	}

	.cobalt-btn {
		appearance: none;
		border: 1px solid #1d4ed8;
		background: #1d4ed8;
		color: #ffffff;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 12px;
		font-weight: 600;
		padding: 6px 13px;
		border-radius: 4px;
		cursor: pointer;
		white-space: nowrap;
	}

	.cobalt-btn:hover {
		background: #1e40af;
		border-color: #1e40af;
	}

	.sheet-stage {
		flex: 1;
		overflow: auto;
		padding: 24px;
		display: flex;
		justify-content: center;
		align-items: flex-start;
	}

	.sheet-card {
		background: #ffffff;
		border: 1px solid #cfd5de;
		box-shadow: 0 8px 28px rgba(17, 20, 24, 0.1);
		width: 100%;
		max-width: 1120px;
		position: relative;
	}

	.a1-card {
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
	}

	.a1-card :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.a2-card {
		padding: 24px;
		font-family: 'Inter', system-ui, sans-serif;
		color: #111418;
		overflow: hidden;
	}

	.a2-watermark {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: 'Space Grotesk', sans-serif;
		font-size: 42px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: rgba(180, 83, 9, 0.11);
		transform: rotate(-24deg);
		pointer-events: none;
		user-select: none;
		z-index: 1;
	}

	.a2-frame {
		border: 1.5px solid #111418;
		padding: 20px;
		display: flex;
		flex-direction: column;
		gap: 18px;
		position: relative;
		z-index: 2;
	}

	.a2-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1.5px solid #111418;
		padding-bottom: 12px;
	}

	.a2-title {
		margin: 0;
		font-family: 'Space Grotesk', sans-serif;
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.025em;
	}

	.a2-sub {
		margin: 4px 0 0;
		font-family: 'JetBrains Mono', monospace;
		font-size: 11px;
		color: #525b66;
	}

	.a2-sheet-box {
		border: 1.5px solid #111418;
		padding: 6px 14px;
		text-align: center;
		display: flex;
		flex-direction: column;
	}

	.sheet-label {
		font-family: 'JetBrains Mono', monospace;
		font-size: 9px;
		color: #525b66;
		letter-spacing: 0.08em;
	}

	.sheet-num {
		font-family: 'Space Grotesk', sans-serif;
		font-size: 18px;
		font-weight: 700;
	}

	.a2-metrics {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		border: 1px solid #dcdfe4;
	}

	.metric-cell {
		padding: 10px 12px;
		border-right: 1px solid #dcdfe4;
		border-bottom: 1px solid #dcdfe4;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.metric-cell:nth-child(4n) {
		border-right: none;
	}

	.m-label {
		font-size: 10.5px;
		color: #525b66;
	}

	.m-val {
		font-family: 'JetBrains Mono', monospace;
		font-size: 13.5px;
		font-weight: 600;
		color: #111418;
	}

	.a2-tables {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.a2-split-cols {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
	}

	.sched-block h3 {
		margin: 0 0 8px;
		font-family: 'Space Grotesk', sans-serif;
		font-size: 13px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: #111418;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 12px;
		border: 1px solid #dcdfe4;
	}

	th,
	td {
		padding: 6px 9px;
		border-bottom: 1px solid #e8ebf0;
		text-align: left;
	}

	th {
		background: #f7f7f5;
		font-weight: 600;
		font-size: 11px;
		color: #525b66;
	}

	.num {
		text-align: right;
	}

	.mono {
		font-family: 'JetBrains Mono', monospace;
		font-size: 11.5px;
	}

	.strong {
		font-weight: 600;
	}

	.cap {
		text-transform: capitalize;
	}

	.empty {
		text-align: center;
		color: #6b7280;
		font-style: italic;
		padding: 12px;
	}

	.a2-footer {
		display: flex;
		justify-content: space-between;
		align-items: center;
		border-top: 1px solid #dcdfe4;
		padding-top: 10px;
		font-size: 10.5px;
		color: #525b66;
	}

	@media (max-width: 820px) {
		.a2-metrics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.a2-split-cols {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 640px) {
		.sheet-stage {
			padding: 10px;
		}

		.a2-card {
			padding: 10px;
		}

		.a2-frame {
			padding: 12px;
			gap: 12px;
		}

		.a2-header {
			flex-direction: column;
			align-items: flex-start;
			gap: 8px;
		}

		.a2-title {
			font-size: 16px;
		}

		.a2-metrics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.metric-cell:nth-child(2n) {
			border-right: none;
		}

		.a2-split-cols {
			grid-template-columns: 1fr;
		}

		.sched-block {
			overflow-x: auto;
		}

		.a2-footer {
			flex-direction: column;
			align-items: flex-start;
			gap: 4px;
		}
	}
</style>
