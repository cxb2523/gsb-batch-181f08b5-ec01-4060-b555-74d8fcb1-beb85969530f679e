<script lang="ts">
	import {
		parseDxfToFloorPlan,
		type DxfImportResult,
		type DxfUnitOverride
	} from '#lib/cad/dxfImport.js';
	import type { StudioStore } from './store.svelte.js';

	interface Props {
		store: StudioStore;
		open: boolean;
		onClose: () => void;
		onImported?: (result: DxfImportResult) => void;
	}

	let { store, open, onClose, onImported }: Props = $props();

	let unitOverride = $state<DxfUnitOverride>('auto');
	let rawDxfText = $state<string | null>(null);
	let fileName = $state<string>('');
	let preview = $state<DxfImportResult | null>(null);
	let errorMsg = $state<string | null>(null);
	let dragOver = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);

	const MAX_DXF_BYTES = 12 * 1024 * 1024;

	function clearState(): void {
		rawDxfText = null;
		fileName = '';
		preview = null;
		errorMsg = null;
		dragOver = false;
		unitOverride = 'auto';
	}

	function handleClose(): void {
		clearState();
		onClose();
	}

	$effect(() => {
		if (!open) {
			clearState();
		}
	});

	function runParse(text: string, name: string, unit: DxfUnitOverride): void {
		errorMsg = null;
		preview = null;
		try {
			const cleanName = name.replace(/\.dxf$/i, '').trim() || 'Imported DXF Plan';
			preview = parseDxfToFloorPlan(text, { name: cleanName, unitOverride: unit });
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Unable to parse that DXF file.';
		}
	}

	async function handleFile(file: File): Promise<void> {
		errorMsg = null;
		preview = null;
		rawDxfText = null;
		fileName = '';
		if (file.size > MAX_DXF_BYTES) {
			errorMsg = 'DXF file exceeds the 12 MB browser limit.';
			return;
		}
		try {
			const text = await file.text();
			if (text.startsWith('AutoCAD Binary DXF')) {
				errorMsg =
					'Binary DXF files are not supported yet. Save or export as ASCII DXF (R12–2018) and try again.';
				return;
			}
			rawDxfText = text;
			fileName = file.name;
			runParse(text, file.name, unitOverride);
		} catch {
			errorMsg = 'Failed to read the selected file.';
		}
	}

	function handleFileInput(e: Event): void {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file) void handleFile(file);
		input.value = '';
	}

	function handleDrop(e: DragEvent): void {
		e.preventDefault();
		dragOver = false;
		const file = e.dataTransfer?.files?.[0];
		if (file) void handleFile(file);
	}

	function handleUnitChange(next: DxfUnitOverride): void {
		unitOverride = next;
		if (rawDxfText) {
			runParse(rawDxfText, fileName, next);
		}
	}

	function confirmImport(): void {
		if (!preview) return;
		const imported = preview;
		store.loadPlan(imported.plan);
		store.trackFunnel('dxf_import', {
			walls: imported.stats.wallCount,
			rooms: imported.stats.roomCount,
			unit: imported.stats.detectedUnit
		});
		store.showToast(
			`Imported ${imported.stats.wallCount} walls (${imported.stats.detectedUnit}) from ${fileName || 'DXF'}.`,
			'success'
		);
		clearState();
		onClose();
		onImported?.(imported);
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (open && e.key === 'Escape') handleClose();
	}}
/>

{#if open}
	<div
		class="modal-backdrop"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) handleClose();
		}}
	>
		<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="dxf-modal-title">
			<div class="modal-head">
				<div>
					<h2 id="dxf-modal-title">Import AutoCAD .DXF Floor Plan</h2>
					<p class="modal-sub">
						Load ASCII DXF (R12–R2018) walls and room labels directly in your browser. Files stay
						local on your device.
					</p>
				</div>
				<button type="button" class="close-btn" aria-label="Close modal" onclick={handleClose}>
					×
				</button>
			</div>

			<div class="modal-body">
				<input
					bind:this={fileInput}
					type="file"
					accept=".dxf,application/dxf,text/plain"
					class="sr-input"
					onchange={handleFileInput}
				/>

				<button
					type="button"
					class="dropzone"
					class:dragover={dragOver}
					onclick={() => fileInput?.click()}
					ondragover={(e) => {
						e.preventDefault();
						dragOver = true;
					}}
					ondragleave={() => (dragOver = false)}
					ondrop={handleDrop}
				>
					{#if fileName}
						<div class="drop-title mono">{fileName}</div>
						<div class="drop-hint">Click or drop another .dxf file to replace</div>
					{:else}
						<div class="drop-title">Drop an ASCII .DXF file here, or click to browse</div>
						<div class="drop-hint">
							Reads LINE, LWPOLYLINE, POLYLINE wall shells, and TEXT / MTEXT room labels.
						</div>
					{/if}
				</button>

				<div class="unit-row">
					<label for="dxf-unit-select" class="field-label">Drawing Units</label>
					<select
						id="dxf-unit-select"
						class="unit-select"
						value={unitOverride}
						onchange={(e) => handleUnitChange(e.currentTarget.value as DxfUnitOverride)}
					>
						<option value="auto">Auto-detect ($INSUNITS / span)</option>
						<option value="inches">Inches (in)</option>
						<option value="feet">Feet (ft)</option>
						<option value="mm">Millimeters (mm)</option>
						<option value="cm">Centimeters (cm)</option>
						<option value="meters">Meters (m)</option>
					</select>
				</div>

				{#if errorMsg}
					<div class="error-box" role="alert">{errorMsg}</div>
				{/if}

				{#if preview}
					<div class="stats-grid mono">
						<div class="stat-cell">
							<span class="stat-label">Walls</span>
							<span class="stat-val">{preview.stats.wallCount}</span>
						</div>
						<div class="stat-cell">
							<span class="stat-label">Rooms</span>
							<span class="stat-val">{preview.stats.roomCount}</span>
						</div>
						<div class="stat-cell">
							<span class="stat-label">Units</span>
							<span class="stat-val">{preview.stats.detectedUnit}</span>
						</div>
						<div class="stat-cell">
							<span class="stat-label">Wall Pairs Collapsed</span>
							<span class="stat-val">{preview.stats.collapsedPairs}</span>
						</div>
					</div>
				{/if}
			</div>

			<div class="modal-foot">
				<button type="button" class="btn" onclick={handleClose}>Cancel</button>
				<button type="button" class="btn btn-primary" disabled={!preview} onclick={confirmImport}>
					Load Floor Plan into Studio
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.sr-input {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}

	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(17, 20, 24, 0.54);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 20px;
	}

	.modal-card {
		width: 100%;
		max-width: 520px;
		background: var(--td-surface);
		border: 1px solid var(--td-line-strong);
		box-shadow: 0 20px 44px rgba(17, 20, 24, 0.22);
		display: flex;
		flex-direction: column;
	}

	.modal-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		padding: 18px 20px 14px;
		border-bottom: 1px solid var(--td-line);
	}

	.modal-head h2 {
		font-size: 17px;
		margin: 0 0 4px;
	}

	.modal-sub {
		margin: 0;
		font-size: 13px;
		color: var(--td-ink-secondary);
		line-height: 1.45;
	}

	.close-btn {
		background: transparent;
		border: 1px solid var(--td-line);
		color: var(--td-ink-secondary);
		width: 28px;
		height: 28px;
		font-size: 18px;
		line-height: 1;
		cursor: pointer;
		flex-shrink: 0;
	}

	.close-btn:hover {
		color: var(--td-ink);
		border-color: var(--td-line-strong);
	}

	.modal-body {
		padding: 18px 20px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.dropzone {
		width: 100%;
		padding: 24px 16px;
		background: var(--td-bg);
		border: 1px dashed var(--td-line-strong);
		text-align: center;
		cursor: pointer;
		transition: border-color 0.12s ease, background 0.12s ease;
	}

	.dropzone:hover,
	.dropzone.dragover {
		border-color: var(--td-accent);
		background: #f0f5ff;
	}

	.drop-title {
		font-size: 14px;
		font-weight: 600;
		color: var(--td-ink);
		margin-bottom: 4px;
	}

	.drop-hint {
		font-size: 12.5px;
		color: var(--td-ink-secondary);
	}

	.unit-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.field-label {
		font-size: 13px;
		font-weight: 500;
		color: var(--td-ink);
	}

	.unit-select {
		height: 34px;
		padding: 0 10px;
		border: 1px solid var(--td-line-strong);
		background: var(--td-surface);
		color: var(--td-ink);
		font-size: 13px;
		min-width: 220px;
	}

	.error-box {
		padding: 10px 12px;
		border: 1px solid #fecaca;
		background: #fef2f2;
		color: #991b1b;
		font-size: 13px;
		line-height: 1.45;
	}

	.stats-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		border: 1px solid var(--td-line);
		background: var(--td-bg);
	}

	.stat-cell {
		padding: 10px 12px;
		border-right: 1px solid var(--td-line);
		border-bottom: 1px solid var(--td-line);
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-size: 12px;
	}

	.stat-cell:nth-child(2n) {
		border-right: none;
	}

	.stat-cell:nth-last-child(-n + 2) {
		border-bottom: none;
	}

	.stat-label {
		color: var(--td-ink-secondary);
	}

	.stat-val {
		font-weight: 600;
		color: var(--td-ink);
	}

	.modal-foot {
		padding: 14px 20px;
		border-top: 1px solid var(--td-line);
		display: flex;
		justify-content: flex-end;
		gap: 10px;
		background: var(--td-bg);
	}
</style>
