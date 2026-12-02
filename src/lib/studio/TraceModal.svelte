<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
	import type { Opening, RoomOverride, Wall } from '#lib/cad/types.js';
	import { feetToMeters, metersToFeet, parseLength } from '#lib/cad/units.js';
	import { captureAttribution, getSessionId, trackBeginCheckout, trackEvent } from '#lib/analytics.js';
	import type { StudioStore } from './store.svelte.js';

	interface Props {
		store: StudioStore;
		open: boolean;
		onClose: () => void;
		onOpenExportModal: () => void;
		onTraced?: (info?: { wallCount: number; openingCount: number }) => void;
	}

	let { store, open, onClose, onOpenExportModal, onTraced }: Props = $props();

	let dragActive = $state(false);
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let imageDataUrl = $state<string | null>(null);
	let imageName = $state('');
	let imageWidthPx = $state(0);
	let imageHeightPx = $state(0);
	let widthInput = $state('36 ft');
	let replaceExisting = $state(true);
	let tracing = $state(false);
	const FREE_TRACE_EXHAUSTED_KEY = 'truedraft_free_trace_exhausted_at';
	const FREE_TRACE_WINDOW_MS = 24 * 60 * 60 * 1000;

	let checkoutBusyTier = $state<'single' | 'pro' | null>(null);
	let errorMsg = $state<string | null>(null);
	let errorBoxEl = $state<HTMLDivElement | null>(null);
	let quotaExceeded = $state(false);
	let freeTraceUsed = $state(false);

	function readFreeTraceUsed(): boolean {
		try {
			if (typeof localStorage === 'undefined') return false;
			const raw = localStorage.getItem(FREE_TRACE_EXHAUSTED_KEY);
			if (!raw) return false;
			const ts = Number.parseInt(raw, 10);
			if (!Number.isFinite(ts) || Date.now() - ts >= FREE_TRACE_WINDOW_MS) {
				localStorage.removeItem(FREE_TRACE_EXHAUSTED_KEY);
				return false;
			}
			return true;
		} catch {
			return false;
		}
	}

	function writeFreeTraceUsed(used: boolean): void {
		freeTraceUsed = used;
		try {
			if (typeof localStorage === 'undefined') return;
			if (used) {
				localStorage.setItem(FREE_TRACE_EXHAUSTED_KEY, String(Date.now()));
			} else {
				localStorage.removeItem(FREE_TRACE_EXHAUSTED_KEY);
			}
		} catch {
			// Ignore storage errors in private mode
		}
	}

	let pdfDoc: PDFDocumentProxy | null = null;
	let pdfLoadingTask: PDFDocumentLoadingTask | null = null;
	let pdfPageNum = $state(1);
	let pdfNumPages = $state(0);
	let pdfFileName = $state('');
	let pdfRendering = $state(false);
	let pdfRenderToken = 0;
	let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

	function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
		if (!pdfjsPromise) {
			pdfjsPromise = Promise.all([
				import('pdfjs-dist'),
				import('pdfjs-dist/build/pdf.worker.min.mjs?url')
			])
				.then(([pdfjs, workerMod]) => {
					pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
					return pdfjs;
				})
				.catch((err) => {
					pdfjsPromise = null;
					throw err;
				});
		}
		return pdfjsPromise;
	}

	function cleanupPdf(): void {
		pdfRenderToken += 1;
		const taskToDestroy = pdfLoadingTask ?? pdfDoc?.loadingTask ?? null;
		pdfDoc = null;
		pdfLoadingTask = null;
		if (taskToDestroy) {
			void taskToDestroy.destroy().catch(() => {});
		}
		pdfPageNum = 1;
		pdfNumPages = 0;
		pdfFileName = '';
		pdfRendering = false;
	}

	onDestroy(() => {
		cleanupPdf();
	});

	$effect(() => {
		if (open) {
			const units = store.plan.units;
			const isLicensed = store.license.licensed;
			untrack(() => {
				errorMsg = null;
				quotaExceeded = false;
				if (isLicensed) {
					writeFreeTraceUsed(false);
				} else {
					freeTraceUsed = readFreeTraceUsed();
				}
				if (units === 'metric' && widthInput.includes('ft')) {
					widthInput = '11 m';
				} else if (units === 'imperial' && widthInput.endsWith('m')) {
					widthInput = '36 ft';
				}
			});
		} else {
			cleanupPdf();
		}
	});

	let remainingAiTraces = $derived(
		store.license.licensed
			? Math.max(0, store.license.aiTracesLimit - store.license.aiTracesUsed)
			: null
	);

	function parseWidthMeters(): number {
		const parsed = parseLength(widthInput, store.plan.units);
		if (parsed && parsed >= 1 && parsed <= 200) return parsed;
		const num = Number.parseFloat(widthInput);
		if (Number.isFinite(num) && num >= 1 && num <= 200) {
			return store.plan.units === 'metric' ? num : feetToMeters(num);
		}
		return feetToMeters(36);
	}

	async function renderPdfPage(pageNum: number): Promise<void> {
		if (!pdfDoc) return;
		const token = ++pdfRenderToken;
		pdfRendering = true;
		errorMsg = null;

		try {
			const page = await pdfDoc.getPage(pageNum);
			if (token !== pdfRenderToken || !pdfDoc) {
				page.cleanup();
				return;
			}

			try {
				const baseViewport = page.getViewport({ scale: 1 });
				const maxW = 1600;
				const maxH = 2200;
				const scale = Math.max(0.5, Math.min(maxW / baseViewport.width, maxH / baseViewport.height, 4));
				const viewport = page.getViewport({ scale });

				const targetW = Math.max(1, Math.round(viewport.width));
				const targetH = Math.max(1, Math.round(viewport.height));

				const canvas = document.createElement('canvas');
				canvas.width = targetW;
				canvas.height = targetH;
				const ctx = canvas.getContext('2d');
				if (!ctx) throw new Error('Canvas 2D context unavailable.');

				ctx.fillStyle = '#FFFFFF';
				ctx.fillRect(0, 0, targetW, targetH);

				await page.render({ canvas, viewport, background: '#FFFFFF' }).promise;
				if (token !== pdfRenderToken) return;

				const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
				imageDataUrl = compressedUrl;
				imageName = pdfNumPages > 1 ? `${pdfFileName} · p.${pageNum}` : pdfFileName;
				imageWidthPx = targetW;
				imageHeightPx = targetH;
				pdfPageNum = pageNum;
			} finally {
				page.cleanup();
			}
		} catch (err) {
			if (token !== pdfRenderToken) return;
			errorMsg =
				err instanceof Error && err.message
					? err.message
					: 'Could not render this PDF page. Try taking a screenshot and pasting with Ctrl+V / ⌘V.';
		} finally {
			if (token === pdfRenderToken) {
				pdfRendering = false;
			}
		}
	}

	async function processImageFile(file: File): Promise<void> {
		errorMsg = null;
		quotaExceeded = false;

		const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
		if (isPdf) {
			cleanupPdf();
			pdfRendering = true;
			const token = ++pdfRenderToken;
			try {
				const [pdfjs, buffer] = await Promise.all([loadPdfJs(), file.arrayBuffer()]);
				if (token !== pdfRenderToken) return;

				const loadingTask = pdfjs.getDocument({
					data: new Uint8Array(buffer)
				});
				pdfLoadingTask = loadingTask;
				const doc = await loadingTask.promise;
				if (token !== pdfRenderToken) {
					void loadingTask.destroy().catch(() => {});
					return;
				}

				pdfDoc = doc;
				pdfNumPages = doc.numPages;
				pdfPageNum = 1;
				pdfFileName = file.name;
				await renderPdfPage(1);
			} catch (err) {
				if (token !== pdfRenderToken) return;
				cleanupPdf();
				const name = err instanceof Error ? err.name : '';
				trackEvent('ai_trace_upload_error', { meta: { reason: 'pdf_decode', error: name || 'unknown' } });
				if (name === 'PasswordException') {
					errorMsg =
						'This PDF is password-protected. Unlock it first, or take a screenshot and paste with Ctrl+V / ⌘V.';
				} else {
					errorMsg =
						'Could not read this PDF file (it may be encrypted or corrupted). Try taking a screenshot and pasting with Ctrl+V / ⌘V.';
				}
			}
			return;
		}

		const isImage =
			file.type.startsWith('image/') ||
			/\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name);
		if (!isImage) {
			trackEvent('ai_trace_upload_error', { meta: { reason: 'unsupported', type: file.type || 'unknown' } });
			errorMsg = 'Please upload or paste a PNG, JPEG, WebP, or PDF floor plan.';
			return;
		}

		cleanupPdf();

		let bitmapUrl: string | null = null;
		try {
			bitmapUrl = URL.createObjectURL(file);
			const img = new Image();
			await new Promise<void>((resolve, reject) => {
				img.onload = () => resolve();
				img.onerror = () =>
					reject(new Error('Could not decode this image format. Try taking a screenshot and pasting with Ctrl+V / ⌘V.'));
				img.src = bitmapUrl!;
			});

			const maxW = 1600;
			const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
			const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
			const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

			const canvas = document.createElement('canvas');
			canvas.width = targetW;
			canvas.height = targetH;
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas 2D context unavailable.');
			ctx.fillStyle = '#FFFFFF';
			ctx.fillRect(0, 0, targetW, targetH);
			ctx.drawImage(img, 0, 0, targetW, targetH);

			const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
			imageDataUrl = compressedUrl;
			imageName = file.name;
			imageWidthPx = targetW;
			imageHeightPx = targetH;
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Failed to load image.';
		} finally {
			if (bitmapUrl) URL.revokeObjectURL(bitmapUrl);
		}
	}

	function handleFileChange(e: Event): void {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file) void processImageFile(file);
		input.value = '';
	}

	function handleDrop(e: DragEvent): void {
		e.preventDefault();
		dragActive = false;
		const file = e.dataTransfer?.files?.[0];
		if (file) void processImageFile(file);
	}

	async function handleAiTrace(): Promise<void> {
		if (!imageDataUrl || tracing) return;
		tracing = true;
		errorMsg = null;
		quotaExceeded = false;

		const widthM = parseWidthMeters();
		const widthFeet = Number(metersToFeet(widthM).toFixed(2));
		const aspectRatio = imageHeightPx > 0 ? imageWidthPx / imageHeightPx : 4 / 3;

		try {
			const headers: Record<string, string> = { 'content-type': 'application/json' };
			if (store.licenseKey) {
				headers['x-license-key'] = store.licenseKey;
			}

			const res = await fetch('/api/trace', {
				method: 'POST',
				credentials: 'include',
				headers,
				body: JSON.stringify({
					imageDataUrl,
					widthFeet,
					aspectRatio
				})
			});

			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				code?: string;
				walls?: Wall[];
				openings?: Opening[];
					rooms?: RoomOverride[];
					imageWidthMeters?: number;
					remainingTraces?: number;
				};

					if (res.status === 402 || data.code === 'QUOTA_EXCEEDED') {
						quotaExceeded = true;
						if (!store.license.licensed) writeFreeTraceUsed(true);
						errorMsg = data.error || 'Daily free AI trace limit reached (2/2). Unlock 5 or 25 AI traces + clean blueprint exports (one-time payment):';
						trackEvent('ai_trace_quota_hit', { tier: store.license.tier, meta: { planId: store.plan.id } });
						requestAnimationFrame(() => errorBoxEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
						return;
					}

			if (!res.ok || !data.ok || !Array.isArray(data.walls)) {
				errorMsg = data.error || 'Could not trace walls from this image. Try placing it as a scale underlay instead.';
				return;
			}

				const walls = data.walls;
				if (walls.length < 2) {
					errorMsg =
						'No clear floor plan walls were detected in that image. Try cropping closer or placing it as a scale underlay below.';
					return;
				}
				const openings = Array.isArray(data.openings) ? data.openings : [];
			const rooms = Array.isArray(data.rooms) ? data.rooms : [];

			store.addWallsBatch(walls, openings, rooms, replaceExisting);

				// Align uploaded image pixel-for-pixel behind traced walls (wall coords live in [0..imageWidthMeters])
				const fullImgW =
					typeof data.imageWidthMeters === 'number' && data.imageWidthMeters > 0
						? data.imageWidthMeters
						: widthM;
				const mpp = imageWidthPx > 0 ? fullImgW / imageWidthPx : widthM / 1200;

				store.setUnderlay({
					dataUrl: imageDataUrl,
					name: imageName || 'traced-plan.jpg',
					widthPx: imageWidthPx || 1200,
					heightPx: imageHeightPx || 900,
					metersPerPixel: mpp,
					offsetX: 0,
					offsetY: 0,
					opacity: 0.28,
					visible: true,
					locked: true
				});

				store.trackFunnel('ai_trace', { wallCount: walls.length, openingCount: openings.length });
				if (!store.license.licensed && (data.remainingTraces ?? 0) <= 0) writeFreeTraceUsed(true);
				void store.refreshLicense();

				store.showToast(
					`Traced ${walls.length} walls and ${openings.length} openings. Inspect in 3D or click Download Blueprint when ready.`,
					'success',
					5200
				);
				onTraced?.({ wallCount: walls.length, openingCount: openings.length });
				onClose();
		} catch {
			errorMsg = 'Network error while tracing image. Please try again.';
		} finally {
			tracing = false;
		}
	}

	function handlePlaceUnderlay(): void {
		if (!imageDataUrl) return;
		const widthM = parseWidthMeters();
		const mpp = imageWidthPx > 0 ? widthM / imageWidthPx : 0.01;

		store.setUnderlay({
			dataUrl: imageDataUrl,
			name: imageName || 'floor-plan-underlay.jpg',
			widthPx: imageWidthPx || 1200,
			heightPx: imageHeightPx || 900,
			metersPerPixel: mpp,
			offsetX: 0,
			offsetY: 0,
			opacity: 0.55,
			visible: true,
			locked: false
		});

		store.setTool('calibrate');
		store.showToast(
			'Click two ends of any known wall on your image to calibrate true scale.',
			'info',
			5200
		);
		onTraced?.();
		onClose();
	}

			async function startTraceCheckout(tier: 'single' | 'pro', priceUsd: number): Promise<void> {
				if (checkoutBusyTier) return;
				checkoutBusyTier = tier;
				store.persistNow();
				try {
					const utm = captureAttribution();
					trackBeginCheckout(tier, priceUsd);
					trackEvent('checkout_start', {
						tier,
						valueCents: priceUsd * 100,
						meta: { source: 'trace_modal', planId: store.plan.id }
					});
					const res = await fetch('/api/checkout', {
						method: 'POST',
						credentials: 'include',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({
							tier,
							projectId: store.plan.id,
							utm: {
								source: utm.utm_source,
								medium: utm.utm_medium,
								campaign: utm.utm_campaign,
								term: utm.utm_term,
								gclid: utm.gclid,
								landingPath: utm.landing_path,
								sessionId: getSessionId()
							}
						})
					});
				const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
				if (!res.ok || !data.url) {
					errorMsg = data.error || 'Could not start Stripe checkout. Please try again.';
					checkoutBusyTier = null;
					return;
				}
				window.location.href = data.url;
			} catch {
				errorMsg = 'Network error starting checkout. Please try again.';
				checkoutBusyTier = null;
			}
		}

		function handlePaste(e: ClipboardEvent): void {
			if (!open || tracing) return;
			const items = e.clipboardData?.items;
			if (!items) return;
			for (const item of items) {
				if (item.type.startsWith('image/')) {
					const file = item.getAsFile();
					if (file) {
						e.preventDefault();
						trackEvent('ai_trace_paste', { meta: { type: file.type } });
						void processImageFile(file);
						store.showToast('Pasted floor plan screenshot from clipboard.', 'info', 2600);
					}
					return;
				}
			}
		}

		function handleKeydown(e: KeyboardEvent): void {
			if (e.key === 'Escape' && open && !tracing) {
				onClose();
			}
		}
	</script>

	<svelte:window onkeydown={handleKeydown} onpaste={handlePaste} />

{#if open}
	<div class="modal-backdrop" role="presentation" onclick={() => !tracing && onClose()}>
		<div
			class="modal-card"
			role="dialog"
			aria-modal="true"
			aria-labelledby="trace-modal-title"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
		>
			<div class="modal-header">
				<div>
					<h2 id="trace-modal-title">Trace Sketch, Photo, or PDF Plan</h2>
					<p class="modal-sub">
						Upload a hand sketch, blueprint photo, screenshot, or PDF floor plan to auto-trace CAD walls or place as a calibrated underlay.
					</p>
				</div>
				<button
					type="button"
					class="icon-close"
					aria-label="Close"
					disabled={tracing}
					onclick={onClose}
				>
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
						<path d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
					</svg>
				</button>
			</div>

			<div class="modal-body">
					{#if !store.license.licensed && freeTraceUsed && !quotaExceeded}
						<div class="free-used-banner">
								<div class="free-used-copy">
									<strong>Daily free AI traces used (2/2)</strong>: Unlock 25 AI traces + unlimited clean PDF, AutoCAD .DXF &amp; 3D .OBJ exports ($29 lifetime) or 5 traces ($9 once). Manual scale underlay remains free below.
								</div>
							<div class="quota-checkout-row">
								<button
									type="button"
									class="btn btn-primary btn-sm"
									disabled={checkoutBusyTier !== null}
									onclick={() => startTraceCheckout('pro', 29)}
								>
									{checkoutBusyTier === 'pro' ? 'Redirecting…' : 'Pro Lifetime · 25 Traces ($29)'}
								</button>
								<button
									type="button"
									class="btn btn-sm"
									disabled={checkoutBusyTier !== null}
									onclick={() => startTraceCheckout('single', 9)}
								>
									{checkoutBusyTier === 'single' ? 'Redirecting…' : 'Single Project · 5 Traces ($9)'}
								</button>
							</div>
						</div>
					{/if}
					<input
						bind:this={fileInputEl}
						type="file"
						accept="image/*,.pdf,application/pdf"
						class="sr-input"
						onchange={handleFileChange}
					/>

				{#if !imageDataUrl}
					<div
						class="dropzone"
						class:active={dragActive}
						role="button"
						tabindex="0"
						onclick={() => !pdfRendering && fileInputEl?.click()}
						onkeydown={(e) => !pdfRendering && (e.key === 'Enter' || e.key === ' ') && fileInputEl?.click()}
						ondragover={(e) => {
							e.preventDefault();
							dragActive = true;
						}}
						ondragleave={() => (dragActive = false)}
						ondrop={handleDrop}
					>
						<svg width="32" height="32" viewBox="0 0 32 32" fill="none">
							<rect x="4" y="6" width="24" height="20" rx="2" stroke="currentColor" stroke-width="1.5" />
							<path d="M10 21L14.5 16L18 19.5L21 16.5L24 21" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
							<circle cx="11.5" cy="11.5" r="1.75" fill="currentColor" />
						</svg>
						{#if pdfRendering}
							<div class="drop-title">Rendering PDF floor plan…</div>
							<div class="drop-hint">Converting sheet to high-resolution drafting image locally in your browser</div>
						{:else}
							<div class="drop-title">Drop, browse, or paste (Ctrl+V / ⌘V) a floor plan</div>
							<div class="drop-hint">Sketches, photos, screenshots &amp; PDF floor plans (PNG, JPG, WebP, PDF · Ctrl+V / ⌘V)</div>
						{/if}
					</div>
				{:else}
					<div class="preview-frame">
						{#if pdfNumPages > 1}
							<div class="pdf-pager">
								<span class="pdf-pager-label mono">
									Page {pdfPageNum} of {pdfNumPages}{#if pdfRendering} · Rendering…{/if}
								</span>
								<div class="pdf-pager-actions">
									<button
										type="button"
										class="pager-btn"
										disabled={tracing || pdfRendering || pdfPageNum <= 1}
										onclick={() => void renderPdfPage(pdfPageNum - 1)}
									>
										Prev
									</button>
									<button
										type="button"
										class="pager-btn"
										disabled={tracing || pdfRendering || pdfPageNum >= pdfNumPages}
										onclick={() => void renderPdfPage(pdfPageNum + 1)}
									>
										Next
									</button>
								</div>
							</div>
						{/if}
						<img src={imageDataUrl} alt="Uploaded floor plan preview" />
						<div class="preview-bar">
							<span class="mono">{imageName} ({imageWidthPx}×{imageHeightPx}px)</span>
							<button
								type="button"
								class="link-btn"
								disabled={tracing || pdfRendering}
								onclick={() => fileInputEl?.click()}
							>
								Change File
							</button>
						</div>
					</div>
				{/if}

				<div class="controls-row">
					<label class="field">
						<span>Approximate Plan Width</span>
						<input
							type="text"
							class="mono"
							bind:value={widthInput}
							disabled={tracing}
							placeholder={store.plan.units === 'metric' ? '11 m' : '36 ft'}
						/>
						<small class="field-hint">Used to scale walls accurately (you can recalibrate anytime).</small>
					</label>

					<div class="field">
						<span>Target Plan</span>
						<div class="seg-row">
							<button
								type="button"
								class="seg-btn"
								class:active={replaceExisting}
								disabled={tracing}
								onclick={() => (replaceExisting = true)}
							>
								Replace Plan
							</button>
							<button
								type="button"
								class="seg-btn"
								class:active={!replaceExisting}
								disabled={tracing}
								onclick={() => (replaceExisting = false)}
							>
								Add To Plan
							</button>
						</div>
							<small class="field-hint">
								{#if remainingAiTraces !== null}
									{remainingAiTraces} AI {remainingAiTraces === 1 ? 'trace' : 'traces'} left on your license
								{:else if freeTraceUsed}
									Daily free AI traces used (0/2 left today) · Manual scale underlay is free &amp; unlimited
								{:else}
									2 free AI traces/day included · Unlimited manual underlay
								{/if}
							</small>
					</div>
				</div>

					{#if errorMsg}
						<div class="error-box" bind:this={errorBoxEl}>
							<div>{errorMsg}</div>
							{#if quotaExceeded}
								<div class="quota-checkout-row">
										<button
											type="button"
											class="btn btn-primary btn-sm"
											disabled={checkoutBusyTier !== null}
											onclick={() => startTraceCheckout('pro', 29)}
										>
											{checkoutBusyTier === 'pro' ? 'Redirecting…' : 'Pro Lifetime · Unlimited + 25 Traces ($29)'}
										</button>
										<button
											type="button"
											class="btn btn-sm"
											disabled={checkoutBusyTier !== null}
											onclick={() => startTraceCheckout('single', 9)}
										>
											{checkoutBusyTier === 'single' ? 'Redirecting…' : 'Single Project · 5 Traces + PDF/DXF ($9)'}
										</button>
								</div>
								<div class="quota-note">One-time payment via Stripe · 14-day money-back guarantee · Or use Place as Scale Underlay (free, unlimited).</div>
							{/if}
						</div>
					{/if}

					<div class="actions-stack">
						{#if !quotaExceeded}
							<button
								type="button"
								class="btn btn-primary action-btn"
								disabled={!imageDataUrl || tracing || pdfRendering}
								onclick={handleAiTrace}
							>
								<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
									<path d="M2.5 13.5V4.5L8 2L13.5 4.5V13.5H2.5Z" stroke="currentColor" stroke-width="1.4" />
									<path d="M2.5 8.5H9.5V13.5" stroke="currentColor" stroke-width="1.4" />
								</svg>
								<span>{tracing ? 'Tracing Walls & Openings…' : 'AI Auto-Trace to Editable CAD Walls'}</span>
							</button>
						{/if}

						<button
							type="button"
							class="btn action-btn"
							disabled={!imageDataUrl || tracing || pdfRendering}
							onclick={handlePlaceUnderlay}
						>
						<svg width="16" height="16" viewBox="0 0 16 16" fill="none">
							<path d="M2 12L14 12M4 10V12M8 9V12M12 10V12" stroke="currentColor" stroke-width="1.4" stroke-linecap="square" />
							<rect x="3" y="3" width="10" height="5" stroke="currentColor" stroke-width="1.4" />
						</svg>
						<span>Place as Scale Underlay (Free, Unlimited)</span>
					</button>
				</div>
			</div>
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
		max-width: 580px;
		max-height: 92dvh;
		overflow-y: auto;
		background: var(--td-surface);
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		box-shadow: 0 20px 50px rgba(17, 20, 24, 0.16);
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
		flex-shrink: 0;
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink-secondary);
		cursor: pointer;
	}

	.icon-close:hover:not(:disabled) {
		color: var(--td-ink);
		border-color: var(--td-ink);
	}

	.modal-body {
		padding: 18px 20px 20px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.sr-input {
		display: none;
	}

	.dropzone {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 34px 20px;
		border: 1.5px dashed var(--td-line-strong);
		border-radius: var(--radius-md);
		background: var(--td-bg);
		color: var(--td-ink-secondary);
		text-align: center;
		cursor: pointer;
		transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
	}

	.dropzone:hover,
	.dropzone.active {
		border-color: var(--td-accent);
		background: var(--td-accent-soft);
		color: var(--td-accent);
	}

	.drop-title {
		font-size: 13.5px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.drop-hint {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	.preview-frame {
		border: 1px solid var(--td-line);
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: var(--td-bg);
	}

	.pdf-pager {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 10px;
		border-bottom: 1px solid var(--td-line);
		background: var(--td-surface);
	}

	.pdf-pager-label {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--td-ink);
	}

	.pdf-pager-actions {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.pager-btn {
		padding: 3px 9px;
		font-size: 11.5px;
		font-weight: 600;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		background: var(--td-surface);
		color: var(--td-ink);
		cursor: pointer;
	}

	.pager-btn:hover:not(:disabled) {
		border-color: var(--td-accent);
		color: var(--td-accent);
		background: var(--td-accent-soft);
	}

	.pager-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.preview-frame img {
		display: block;
		width: 100%;
		max-height: 230px;
		object-fit: contain;
		background: #ffffff;
	}

	.preview-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 7px 10px;
		border-top: 1px solid var(--td-line);
		font-size: 11.5px;
		color: var(--td-ink-secondary);
	}

	.link-btn {
		border: none;
		background: none;
		padding: 0;
		color: var(--td-accent);
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}

	.link-btn:hover {
		text-decoration: underline;
	}

	.controls-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}

	@media (max-width: 520px) {
		.controls-row {
			grid-template-columns: 1fr;
		}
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

	.seg-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}

	.seg-btn {
		padding: 8px 6px;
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

	.free-used-banner {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 10px 12px;
		font-size: 12px;
		line-height: 1.45;
		color: var(--td-ink);
		background: var(--td-accent-soft);
		border: 1px solid #bfdbfe;
		border-radius: var(--radius-sm);
	}

	.error-box {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		padding: 10px 12px;
		font-size: 12.5px;
		color: var(--td-danger);
		background: var(--td-danger-soft);
		border: 1px solid #fecaca;
		border-radius: var(--radius-sm);
	}

		.quota-checkout-row {
			display: flex;
			flex-wrap: wrap;
			gap: 8px;
			width: 100%;
		}

		.quota-note {
			font-size: 11px;
			color: var(--td-ink-secondary);
		}

	.actions-stack {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 2px;
	}

	.action-btn {
		width: 100%;
		padding: 11px 16px;
	}
</style>
