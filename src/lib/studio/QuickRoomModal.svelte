<script lang="ts">
	import { generateRoomBoxWalls } from '#lib/cad/geometry.js';
	import { formatArea, formatLength, parseLength } from '#lib/cad/units.js';
	import type { StudioStore } from './store.svelte.js';

	interface Props {
		store: StudioStore;
		open: boolean;
		onClose: () => void;
		onGenerated?: () => void;
	}

	let { store, open, onClose, onGenerated }: Props = $props();

	let shape = $state<'rectangle' | 'l_shape'>('rectangle');
	let widthInput = $state("18'-0\"");
	let depthInput = $state("14'-6\"");
	let cutWidthInput = $state("7'-0\"");
	let cutDepthInput = $state("6'-0\"");
	let exterior = $state(true);
	let replaceExisting = $state(false);
	let errorMsg = $state<string | null>(null);

	$effect(() => {
		if (open) {
			errorMsg = null;
			if (store.plan.units === 'metric') {
				if (widthInput.includes("'") || widthInput.includes('"')) widthInput = '5.5m';
				if (depthInput.includes("'") || depthInput.includes('"')) depthInput = '4.4m';
				if (cutWidthInput.includes("'") || cutWidthInput.includes('"')) cutWidthInput = '2.2m';
				if (cutDepthInput.includes("'") || cutDepthInput.includes('"')) cutDepthInput = '1.8m';
			} else {
				if (widthInput.endsWith('m')) widthInput = "18'-0\"";
				if (depthInput.endsWith('m')) depthInput = "14'-6\"";
				if (cutWidthInput.endsWith('m')) cutWidthInput = "7'-0\"";
				if (cutDepthInput.endsWith('m')) cutDepthInput = "6'-0\"";
			}
		}
	});

	let parsedWidth = $derived(parseLength(widthInput, store.plan.units));
	let parsedDepth = $derived(parseLength(depthInput, store.plan.units));
	let parsedCutW = $derived(parseLength(cutWidthInput, store.plan.units));
	let parsedCutD = $derived(parseLength(cutDepthInput, store.plan.units));

	let previewAreaSqM = $derived.by(() => {
		if (!parsedWidth || !parsedDepth || parsedWidth <= 0 || parsedDepth <= 0) return null;
		if (shape === 'rectangle') return parsedWidth * parsedDepth;
		const cw = parsedCutW && parsedCutW > 0 ? Math.min(parsedWidth - 0.3, parsedCutW) : parsedWidth * 0.4;
		const cd = parsedCutD && parsedCutD > 0 ? Math.min(parsedDepth - 0.3, parsedCutD) : parsedDepth * 0.4;
		return Math.max(0, parsedWidth * parsedDepth - cw * cd);
	});

	function handleSubmit(e: SubmitEvent): void {
		e.preventDefault();
		errorMsg = null;

		const w = parseLength(widthInput, store.plan.units);
		const d = parseLength(depthInput, store.plan.units);
		if (!w || w < 0.6 || w > 120) {
			errorMsg = 'Enter a valid room width (e.g. 18\'-0" or 5.5m).';
			return;
		}
		if (!d || d < 0.6 || d > 120) {
			errorMsg = 'Enter a valid room depth (e.g. 14\'-6" or 4.4m).';
			return;
		}

		let cw: number | undefined;
		let cd: number | undefined;
		if (shape === 'l_shape') {
			const parsedCw = parseLength(cutWidthInput, store.plan.units);
			const parsedCd = parseLength(cutDepthInput, store.plan.units);
			if (!parsedCw || parsedCw <= 0.3 || parsedCw >= w - 0.3) {
				errorMsg = 'Cutout width must be greater than 0 and smaller than room width.';
				return;
			}
			if (!parsedCd || parsedCd <= 0.3 || parsedCd >= d - 0.3) {
				errorMsg = 'Cutout depth must be greater than 0 and smaller than room depth.';
				return;
			}
			cw = parsedCw;
			cd = parsedCd;
		}

		let originX = 0;
		let originY = 0;
		if (!replaceExisting && store.plan.walls.length > 0) {
			const b = store.computed.bounds;
			originX = Number((b.maxX + 1.5).toFixed(3));
			originY = Number(b.minY.toFixed(3));
		}

		const walls = generateRoomBoxWalls({
			shape,
			widthM: w,
			depthM: d,
			cutWidthM: cw,
			cutDepthM: cd,
			originX,
			originY,
			exterior
		});

		store.addWallsBatch(walls, [], [], replaceExisting);
		store.showToast(
			`Generated ${shape === 'rectangle' ? 'rectangular' : 'L-shaped'} room (${formatLength(w, store.plan.units)} × ${formatLength(d, store.plan.units)})`,
			'success'
		);
		onGenerated?.();
		onClose();
	}

	function handleKeydown(e: KeyboardEvent): void {
		if (e.key === 'Escape' && open) {
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div class="modal-backdrop" role="presentation" onclick={onClose}>
		<div
			class="modal-card"
			role="dialog"
			aria-modal="true"
			aria-labelledby="quick-room-title"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
		>
			<div class="modal-header">
				<div>
					<h2 id="quick-room-title">Quick Room Generator</h2>
					<p class="modal-sub">Generate a watertight closed room perimeter at exact scale.</p>
				</div>
				<button type="button" class="icon-close" aria-label="Close" onclick={onClose}>
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
						<path d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
				</button>
			</div>

			<form class="modal-body" onsubmit={handleSubmit}>
				<div class="shape-grid">
					<button
						type="button"
						class="shape-btn"
						class:active={shape === 'rectangle'}
						onclick={() => (shape = 'rectangle')}
					>
						<svg width="40" height="28" viewBox="0 0 40 28" fill="none">
							<rect x="4" y="4" width="32" height="20" stroke="currentColor" stroke-width="2" fill="currentColor" fill-opacity="0.06" />
						</svg>
						<span>Rectangle</span>
					</button>
					<button
						type="button"
						class="shape-btn"
						class:active={shape === 'l_shape'}
						onclick={() => (shape = 'l_shape')}
					>
						<svg width="40" height="28" viewBox="0 0 40 28" fill="none">
							<path d="M4 4H24V13H36V24H4V4Z" stroke="currentColor" stroke-width="2" fill="currentColor" fill-opacity="0.06" />
						</svg>
						<span>L-Shaped Room</span>
					</button>
				</div>

				<div class="field-row">
					<label class="field">
						<span>Overall Width</span>
						<input
							type="text"
							class="mono"
							bind:value={widthInput}
							placeholder={store.plan.units === 'imperial' ? "18'-0\"" : '5.5m'}
						/>
						<small class="field-hint mono">
							{parsedWidth ? formatLength(parsedWidth, store.plan.units) : 'Invalid length'}
						</small>
					</label>

					<label class="field">
						<span>Overall Depth</span>
						<input
							type="text"
							class="mono"
							bind:value={depthInput}
							placeholder={store.plan.units === 'imperial' ? "14'-6\"" : '4.4m'}
						/>
						<small class="field-hint mono">
							{parsedDepth ? formatLength(parsedDepth, store.plan.units) : 'Invalid length'}
						</small>
					</label>
				</div>

				{#if shape === 'l_shape'}
					<div class="field-row">
						<label class="field">
							<span>Cutout Width</span>
							<input
								type="text"
								class="mono"
								bind:value={cutWidthInput}
								placeholder={store.plan.units === 'imperial' ? "7'-0\"" : '2.2m'}
							/>
							<small class="field-hint mono">
								{parsedCutW ? formatLength(parsedCutW, store.plan.units) : 'Invalid length'}
							</small>
						</label>

						<label class="field">
							<span>Cutout Depth</span>
							<input
								type="text"
								class="mono"
								bind:value={cutDepthInput}
								placeholder={store.plan.units === 'imperial' ? "6'-0\"" : '1.8m'}
							/>
							<small class="field-hint mono">
								{parsedCutD ? formatLength(parsedCutD, store.plan.units) : 'Invalid length'}
							</small>
						</label>
					</div>
				{/if}

				<div class="option-grid">
					<div class="option-group">
						<span class="group-label">Wall Type</span>
						<div class="seg-row">
							<button
								type="button"
								class="seg-btn"
								class:active={exterior}
								onclick={() => (exterior = true)}
							>
								Exterior (6")
							</button>
							<button
								type="button"
								class="seg-btn"
								class:active={!exterior}
								onclick={() => (exterior = false)}
							>
								Interior (4.5")
							</button>
						</div>
					</div>

					<div class="option-group">
						<span class="group-label">Placement</span>
						<div class="seg-row">
							<button
								type="button"
								class="seg-btn"
								class:active={!replaceExisting}
								onclick={() => (replaceExisting = false)}
							>
								Add To Plan
							</button>
							<button
								type="button"
								class="seg-btn"
								class:active={replaceExisting}
								onclick={() => (replaceExisting = true)}
							>
								Replace Plan
							</button>
						</div>
					</div>
				</div>

				<div class="preview-strip">
					<span class="preview-label">Estimated Interior Area</span>
					<span class="preview-val mono">
						{previewAreaSqM ? formatArea(previewAreaSqM, store.plan.units) : '—'}
					</span>
				</div>

				{#if errorMsg}
					<div class="error-box">{errorMsg}</div>
				{/if}

				<div class="modal-footer">
					<button type="button" class="btn btn-sm" onclick={onClose}>Cancel</button>
					<button type="submit" class="btn btn-primary btn-sm">
						{replaceExisting ? 'Replace Plan with Room' : 'Add Room to Plan'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 60;
		background: rgba(17, 20, 24, 0.45);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}

	.modal-card {
		width: 100%;
		max-width: 480px;
		background: var(--td-surface);
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		box-shadow: 0 20px 50px rgba(17, 20, 24, 0.16);
		overflow: hidden;
	}

	.modal-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 16px 20px;
		border-bottom: 1px solid var(--td-line);
	}

	.modal-header h2 {
		font-size: 16px;
		font-weight: 700;
		line-height: 1.25;
	}

	.modal-sub {
		margin: 3px 0 0;
		font-size: 12.5px;
		color: var(--td-ink-secondary);
	}

	.icon-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.icon-close:hover {
		color: var(--td-ink);
		border-color: var(--td-ink);
	}

	.modal-body {
		padding: 18px 20px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.shape-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
	}

	.shape-btn {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 14px 12px;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-md);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
	}

	.shape-btn:hover {
		border-color: var(--td-line-strong);
		color: var(--td-ink);
	}

	.shape-btn.active {
		border-color: var(--td-accent);
		background: var(--td-accent-soft);
		color: var(--td-accent);
	}

	.field-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink-secondary);
	}

	.field input {
		padding: 8px 10px;
		font-size: 13.5px;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
	}

	.field input:focus {
		outline: none;
		border-color: var(--td-accent);
	}

	.field-hint {
		font-size: 11px;
		font-weight: 400;
		color: var(--td-ink-muted);
	}

	.option-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}

	.option-group {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.group-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--td-ink-secondary);
	}

	.seg-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}

	.seg-btn {
		padding: 7px 6px;
		font-size: 12px;
		font-weight: 600;
		border: none;
		background: var(--td-surface);
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.seg-btn + .seg-btn {
		border-left: 1px solid var(--td-line-strong);
	}

	.seg-btn.active {
		background: var(--td-ink);
		color: #ffffff;
	}

	.preview-strip {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 10px 12px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
	}

	.preview-label {
		font-size: 12.5px;
		color: var(--td-ink-secondary);
	}

	.preview-val {
		font-size: 13.5px;
		font-weight: 700;
		color: var(--td-ink);
	}

	.error-box {
		padding: 9px 12px;
		font-size: 12.5px;
		color: var(--td-danger);
		background: var(--td-danger-soft);
		border: 1px solid #fecaca;
		border-radius: var(--radius-sm);
	}

	.modal-footer {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		padding-top: 4px;
	}
</style>
