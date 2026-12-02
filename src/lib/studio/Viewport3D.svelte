<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import * as THREE from 'three';
	import type { StudioStore } from './store.svelte.js';
	import {
		createFloorTexture,
		disposeObject3D,
		FloorTextureCache,
		rebuildPlanScene,
		type StoryScope
	} from './scene3d.js';

	interface Props {
		store: StudioStore;
		onOpenExportModal?: () => void;
		/**
		 * Injection points for tests: supply a headless renderer and/or a
		 * texture factory instead of creating real WebGL / 2D canvas contexts.
		 */
		createRenderer?: (container: HTMLElement) => RendererHandle;
		createFloorTexture?: (mat: import('#lib/cad/types.js').FloorMaterial) => THREE.CanvasTexture;
	}

	export interface RendererHandle {
		domElement: HTMLCanvasElement;
		render: (scene: THREE.Scene, camera: THREE.Camera) => void;
		setPixelRatio: (ratio: number) => void;
		setSize: (w: number, h: number, updateStyle?: boolean) => void;
		getPixelRatio: () => number;
		getSize: (target: THREE.Vector2) => THREE.Vector2;
		dispose: () => void;
		shadowMap: { enabled: boolean; type: THREE.ShadowMapType };
		toneMapping: number;
		toneMappingExposure: number;
		capabilities: { maxTextureSize: number };
	}

	let { store, onOpenExportModal, createRenderer, createFloorTexture: textureFactory }: Props =
		$props();

	type CameraMode = 'cutaway' | 'full' | 'walkthrough';

	let containerEl = $state<HTMLDivElement | null>(null);
	let mode = $state<CameraMode>('cutaway');
	let storyScope = $state<StoryScope>('all');

	let renderer: RendererHandle | null = null;
	let scene: THREE.Scene | null = null;
	let camera: THREE.PerspectiveCamera | null = null;
	let planGroup: THREE.Group | null = null;
	let rafId = 0;

	// Cached procedural floor textures. One cache per mounted viewport:
	// textures are shared across rebuilds while mounted, released on unmount,
	// and lazily regenerated if the component is mounted again. The factory is
	// an injection seam (tests only), so read it without tracking reactivity.
	const floorTextures = new FloorTextureCache(untrack(() => textureFactory) ?? createFloorTexture);

	// Orbit controller state
	let orbitTarget = new THREE.Vector3(0, 0.5, 0);
	let orbitTheta = Math.PI * 0.25;
	let orbitPhi = Math.PI * 0.3;
	let orbitRadius = 18;
	let targetTheta = orbitTheta;
	let targetPhi = orbitPhi;
	let targetRadius = orbitRadius;
	let targetCenter = orbitTarget.clone();

	// Walkthrough controller state
	let walkPos = new THREE.Vector3(0, 1.68, 0);
	let walkYaw = 0;
	let walkPitch = -0.05;
	const keysHeld = new Set<string>();

	// Pointer state
	let dragMode: 'none' | 'orbit' | 'pan' | 'look' = 'none';
	let lastPointer = { x: 0, y: 0 };

	// ==================== SCENE REBUILD ====================

	function rebuildScene(): void {
		if (!planGroup || !scene) return;
		// rebuildPlanScene first disposes every geometry/material owned by the
		// previous subtree (shared floor textures stay with the cache), then
		// rebuilds meshes from the current plan/scope/layer state.
		rebuildPlanScene(planGroup, {
			plan: store.plan,
			computed: store.computed,
			scope: storyScope,
			cutaway: mode === 'cutaway',
			textures: floorTextures
		});
	}

	// ==================== CAMERA HELPERS ====================

	function fitCameraToPlan(): void {
		let minX = store.computed.bounds.minX;
		let maxX = store.computed.bounds.maxX;
		let minZ = store.computed.bounds.minY;
		let maxZ = store.computed.bounds.maxY;
		let centerY = 0.5;
		let stackedHeight = 0;
		if (storyScope === 'all' && store.isMultiLevel) {
			let minElev = Infinity;
			let maxTop = -Infinity;
			let uMinX = Infinity;
			let uMaxX = -Infinity;
			let uMinZ = Infinity;
			let uMaxZ = -Infinity;
			for (const lvl of store.levels) {
				minElev = Math.min(minElev, lvl.elevationM);
				maxTop = Math.max(maxTop, lvl.elevationM + lvl.ceilingHeightM);
				for (const w of lvl.walls) {
					uMinX = Math.min(uMinX, w.x1, w.x2);
					uMaxX = Math.max(uMaxX, w.x1, w.x2);
					uMinZ = Math.min(uMinZ, w.y1, w.y2);
					uMaxZ = Math.max(uMaxZ, w.y1, w.y2);
				}
			}
			if (Number.isFinite(uMinX) && Number.isFinite(uMaxX)) {
				minX = uMinX;
				maxX = uMaxX;
				minZ = uMinZ;
				maxZ = uMaxZ;
			}
			if (Number.isFinite(minElev) && Number.isFinite(maxTop)) {
				stackedHeight = Math.max(0, maxTop - minElev);
				centerY = minElev + stackedHeight * 0.45;
			}
		}
		const bw = Math.max(1, maxX - minX);
		const bd = Math.max(1, maxZ - minZ);
		const cx = (minX + maxX) / 2;
		const cz = (minZ + maxZ) / 2;
		const span = Math.max(6, Math.hypot(bw, bd, stackedHeight * 1.2));
		targetCenter.set(cx, centerY, cz);
		targetTheta = Math.PI * 0.25;
		targetPhi = Math.PI * 0.3;
		targetRadius = span * 1.15;
	}

	function resetIsoView(): void {
		fitCameraToPlan();
		if (mode === 'walkthrough') {
			mode = 'cutaway';
		}
	}

	function setStoryScope(next: StoryScope): void {
		if (storyScope === next) return;
		storyScope = next;
		if (mode === 'walkthrough') {
			const baseElev = next === 'all' && store.isMultiLevel ? store.activeLevel.elevationM : 0;
			walkPos.y = baseElev + 1.68;
		} else {
			fitCameraToPlan();
		}
	}

	function setCameraMode(next: CameraMode): void {
		mode = next;
		if (next === 'walkthrough') {
			const firstRoom = store.computed.rooms[0];
			const b = store.computed.bounds;
			const baseElev = storyScope === 'all' && store.isMultiLevel ? store.activeLevel.elevationM : 0;
			walkPos.set(
				firstRoom ? firstRoom.centroid.x : b.centerX,
				baseElev + 1.68,
				firstRoom ? firstRoom.centroid.y : b.centerY
			);
			walkYaw = 0;
			walkPitch = -0.04;
		}
	}

	export function captureSnapshot(
		widthPx = 3840,
		heightPx = 2160,
		watermarked = false
	): string {
		if (!renderer || !scene || !camera) return '';
		const prevSize = new THREE.Vector2();
		renderer.getSize(prevSize);
		const prevDpr = renderer.getPixelRatio();
		const prevAspect = camera.aspect;

		// Clamp snapshot dimensions for WebGL max texture limits
		const maxDim = Math.min(renderer.capabilities.maxTextureSize || 4096, 3840);
		const scale = Math.min(1, maxDim / Math.max(widthPx, heightPx));
		const rw = Math.round(widthPx * scale);
		const rh = Math.round(heightPx * scale);

		renderer.setPixelRatio(1);
		renderer.setSize(rw, rh, false);
		camera.aspect = rw / rh;
		camera.updateProjectionMatrix();
		renderer.render(scene, camera);

		const out = document.createElement('canvas');
		out.width = rw;
		out.height = rh;
		const ctx = out.getContext('2d');
		if (ctx) {
			ctx.drawImage(renderer.domElement, 0, 0, rw, rh);
			if (watermarked) {
				ctx.save();
				ctx.translate(rw / 2, rh / 2);
				ctx.rotate(-Math.PI / 6);
				const fs = Math.max(28, Math.round(Math.min(rw, rh) * 0.042));
				ctx.font = `700 ${fs}px "Space Grotesk", "Inter", sans-serif`;
				ctx.fillStyle = 'rgba(180, 83, 9, 0.16)';
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				for (let y = -rh; y <= rh; y += fs * 5) {
					for (let x = -rw; x <= rw; x += fs * 14) {
						ctx.fillText('TRUEDRAFT CAD · 3D PREVIEW', x, y);
					}
				}
				ctx.restore();
			}
		}

		// Restore live viewport
		renderer.setPixelRatio(prevDpr);
		renderer.setSize(prevSize.x, prevSize.y, false);
		camera.aspect = prevAspect;
		camera.updateProjectionMatrix();
		renderer.render(scene, camera);

		return out.toDataURL('image/png');
	}

	// ==================== POINTER & KEYBOARD CONTROLS ====================

	function onPointerDown(e: PointerEvent): void {
		lastPointer = { x: e.clientX, y: e.clientY };
		if (mode === 'walkthrough') {
			dragMode = 'look';
		} else if (e.button === 2 || e.shiftKey) {
			dragMode = 'pan';
		} else {
			dragMode = 'orbit';
		}
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function onPointerMove(e: PointerEvent): void {
		if (dragMode === 'none') return;
		const dx = e.clientX - lastPointer.x;
		const dy = e.clientY - lastPointer.y;
		lastPointer = { x: e.clientX, y: e.clientY };

		if (dragMode === 'look') {
			walkYaw -= dx * 0.0045;
			walkPitch = Math.max(-1.1, Math.min(1.1, walkPitch - dy * 0.0045));
		} else if (dragMode === 'orbit') {
			targetTheta -= dx * 0.007;
			targetPhi = Math.max(0.14, Math.min(Math.PI * 0.48, targetPhi - dy * 0.006));
		} else if (dragMode === 'pan' && camera) {
			const panSpeed = targetRadius * 0.0014;
			const forward = new THREE.Vector3();
			camera.getWorldDirection(forward);
			forward.y = 0;
			forward.normalize();
			const right = new THREE.Vector3().crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();
			targetCenter.addScaledVector(right, -dx * panSpeed);
			targetCenter.addScaledVector(forward, dy * panSpeed);
		}
	}

	function onPointerUp(e: PointerEvent): void {
		dragMode = 'none';
		const el = e.currentTarget as HTMLElement;
		if (el.hasPointerCapture(e.pointerId)) {
			el.releasePointerCapture(e.pointerId);
		}
	}

	function onWheel(e: WheelEvent): void {
		e.preventDefault();
		if (mode === 'walkthrough') {
			const dir = new THREE.Vector3(-Math.sin(walkYaw), 0, -Math.cos(walkYaw));
			walkPos.addScaledVector(dir, e.deltaY < 0 ? 0.6 : -0.6);
		} else {
			const factor = e.deltaY > 0 ? 1.1 : 0.91;
			targetRadius = Math.max(3, Math.min(85, targetRadius * factor));
		}
	}

	function onKeyDown(e: KeyboardEvent): void {
		if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
			return;
		}
		keysHeld.add(e.key.toLowerCase());
	}

	function onKeyUp(e: KeyboardEvent): void {
		keysHeld.delete(e.key.toLowerCase());
	}

	// ==================== LIFECYCLE ====================

	function createDefaultRenderer(container: HTMLElement): THREE.WebGLRenderer {
		const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
		const w = Math.max(200, container.clientWidth);
		const h = Math.max(200, container.clientHeight);
		r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		r.setSize(w, h);
		r.shadowMap.enabled = true;
		r.shadowMap.type = THREE.PCFSoftShadowMap;
		r.toneMapping = THREE.ACESFilmicToneMapping;
		r.toneMappingExposure = 1.05;
		return r;
	}

	onMount(() => {
		if (!containerEl) return;

		scene = new THREE.Scene();
		scene.background = new THREE.Color('#EDF1F5');
		scene.fog = new THREE.Fog('#EDF1F5', 45, 115);

		const w = Math.max(200, containerEl.clientWidth);
		const h = Math.max(200, containerEl.clientHeight);
		camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 200);

		renderer = createRenderer
			? createRenderer(containerEl)
			: createDefaultRenderer(containerEl);
		containerEl.appendChild(renderer.domElement);

		// Studio daylight lighting
		const hemi = new THREE.HemisphereLight(0xf8fafc, 0xd8dde4, 0.95);
		scene.add(hemi);

		const sun = new THREE.DirectionalLight(0xfff8ee, 1.18);
		sun.position.set(18, 28, 16);
		sun.castShadow = true;
		sun.shadow.mapSize.set(2048, 2048);
		sun.shadow.camera.near = 2;
		sun.shadow.camera.far = 90;
		const d = 24;
		sun.shadow.camera.left = -d;
		sun.shadow.camera.right = d;
		sun.shadow.camera.top = d;
		sun.shadow.camera.bottom = -d;
		sun.shadow.bias = -0.0005;
		scene.add(sun);

		const fill = new THREE.DirectionalLight(0xdbeafe, 0.35);
		fill.position.set(-14, 12, -16);
		scene.add(fill);

		// Ground plane & subtle architectural grid
		const ground = new THREE.Mesh(
			new THREE.PlaneGeometry(160, 160),
			new THREE.MeshStandardMaterial({ color: '#E4E7EC', roughness: 0.95 })
		);
		ground.rotation.x = -Math.PI / 2;
		ground.position.y = -0.005;
		ground.receiveShadow = true;
		scene.add(ground);

		const grid = new THREE.GridHelper(80, 80, 0xcbd2dc, 0xd8dde4);
		grid.position.y = 0.001;
		scene.add(grid);

		planGroup = new THREE.Group();
		scene.add(planGroup);

		resetIsoView();
		orbitTheta = targetTheta;
		orbitPhi = targetPhi;
		orbitRadius = targetRadius;
		orbitTarget.copy(targetCenter);
		rebuildScene();

		const ro = new ResizeObserver((entries) => {
			if (!renderer || !camera) return;
			for (const entry of entries) {
				const nw = Math.max(100, Math.floor(entry.contentRect.width));
				const nh = Math.max(100, Math.floor(entry.contentRect.height));
				camera.aspect = nw / nh;
				camera.updateProjectionMatrix();
				renderer.setSize(nw, nh);
			}
		});
		ro.observe(containerEl);

		const el = containerEl;
		el.addEventListener('wheel', onWheel, { passive: false });
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);

		let lastTime = performance.now();
		const animate = (now: number) => {
			rafId = requestAnimationFrame(animate);
			const dt = Math.min(0.05, (now - lastTime) / 1000);
			lastTime = now;

			if (!camera || !renderer || !scene) return;

			if (mode === 'walkthrough') {
				const speed = 3.2 * dt;
				const forward = new THREE.Vector3(-Math.sin(walkYaw), 0, -Math.cos(walkYaw));
				const right = new THREE.Vector3(Math.cos(walkYaw), 0, -Math.sin(walkYaw));
				if (keysHeld.has('w') || keysHeld.has('arrowup')) walkPos.addScaledVector(forward, speed);
				if (keysHeld.has('s') || keysHeld.has('arrowdown')) walkPos.addScaledVector(forward, -speed);
				if (keysHeld.has('d') || keysHeld.has('arrowright')) walkPos.addScaledVector(right, speed);
				if (keysHeld.has('a') || keysHeld.has('arrowleft')) walkPos.addScaledVector(right, -speed);

				camera.position.copy(walkPos);
				const lookTarget = new THREE.Vector3(
					walkPos.x - Math.sin(walkYaw) * Math.cos(walkPitch),
					walkPos.y + Math.sin(walkPitch),
					walkPos.z - Math.cos(walkYaw) * Math.cos(walkPitch)
				);
				camera.lookAt(lookTarget);
			} else {
				const damp = 1 - Math.exp(-10 * dt);
				orbitTheta += (targetTheta - orbitTheta) * damp;
				orbitPhi += (targetPhi - orbitPhi) * damp;
				orbitRadius += (targetRadius - orbitRadius) * damp;
				orbitTarget.lerp(targetCenter, damp);

				camera.position.set(
					orbitTarget.x + orbitRadius * Math.sin(orbitPhi) * Math.sin(orbitTheta),
					orbitTarget.y + orbitRadius * Math.cos(orbitPhi),
					orbitTarget.z + orbitRadius * Math.sin(orbitPhi) * Math.cos(orbitTheta)
				);
				camera.lookAt(orbitTarget);
			}

			renderer.render(scene, camera);
		};
		rafId = requestAnimationFrame(animate);

		return () => {
			cancelAnimationFrame(rafId);
			ro.disconnect();
			el.removeEventListener('wheel', onWheel);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);

			// Release the whole plan subtree (geometries + materials; shared
			// floor textures are released by the cache below), then the cache
			// itself, lighting/ground resources, and finally the GL context.
			if (planGroup) {
				disposeObject3D(planGroup);
				planGroup = null;
			}
			floorTextures.dispose();
			if (scene) {
				disposeSceneFrame(scene);
				scene = null;
			}
			if (renderer) {
				renderer.dispose();
				renderer.domElement.remove();
				renderer = null;
			}
			camera = null;
		};
	});

	function disposeSceneFrame(root: THREE.Scene): void {
		// Ground, lights and grid live outside planGroup and are only torn down
		// on unmount, never on a rebuild.
		for (const child of [...root.children]) {
			disposeObject3D(child);
		}
	}

	// Rebuild 3D geometry whenever plan, computed rooms, camera mode, or story scope changes
	$effect(() => {
		const _p = store.plan;
		const _c = store.computed;
		const _m = mode;
		const _s = storyScope;
		void [_p, _c, _m, _s];
		rebuildScene();
		if (mode === 'walkthrough') {
			const baseElev = storyScope === 'all' && store.isMultiLevel ? store.activeLevel.elevationM : 0;
			walkPos.y = baseElev + 1.68;
		}
	});
</script>

<div
	class="viewport-3d"
	bind:this={containerEl}
	role="application"
	aria-label="3D Architectural Viewport"
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	oncontextmenu={(e) => e.preventDefault()}
>
	<div
		class="hud-top-right"
		role="toolbar"
		aria-label="3D view controls"
		tabindex="-1"
		onpointerdown={(e) => e.stopPropagation()}
	>
		<div class="mode-group">
			<button
				type="button"
				class:active={mode === 'cutaway'}
				onclick={() => setCameraMode('cutaway')}
			>
				Cutaway
			</button>
			<button
				type="button"
				class:active={mode === 'full'}
				onclick={() => setCameraMode('full')}
			>
				Full Walls
			</button>
			<button
				type="button"
				class:active={mode === 'walkthrough'}
				onclick={() => setCameraMode('walkthrough')}
			>
				Walkthrough (WASD)
			</button>
		</div>
		{#if store.isMultiLevel}
			<div class="mode-group" role="group" aria-label="3D story scope">
				<button
					type="button"
					class:active={storyScope === 'all'}
					onclick={() => setStoryScope('all')}
				>
					All Floors ({store.levels.length})
				</button>
				<button
					type="button"
					class:active={storyScope === 'current'}
					onclick={() => setStoryScope('current')}
				>
					Current Floor
				</button>
			</div>
		{/if}
		<button type="button" class="reset-btn" onclick={resetIsoView} title="Reset isometric camera">
			Iso Reset
		</button>
		{#if onOpenExportModal}
			<button
				type="button"
				class="export-cta-btn"
				onclick={onOpenExportModal}
				title={store.license.licensed ? 'Export 4K 3D render' : 'Save 4K render or Blueprint PDF'}
			>
				{store.license.licensed ? 'Save 4K PNG' : 'Save 4K / Blueprint →'}
			</button>
		{/if}
	</div>

	<div class="hud-bottom-left">
		{#if mode === 'walkthrough'}
			WASD / Arrows to walk · Drag to look around
		{:else}
			Drag to orbit · Right-drag or Shift+drag to pan · Scroll to zoom
		{/if}
	</div>
</div>

<style>
	.viewport-3d {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
		overscroll-behavior: none;
		background: #edf1f5;
		user-select: none;
		touch-action: none;
	}

	.hud-top-right {
		position: absolute;
		top: 12px;
		right: 12px;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 8px;
		z-index: 10;
	}

	.mode-group {
		display: flex;
		background: rgba(255, 255, 255, 0.94);
		border: 1px solid #dcdfe4;
		border-radius: 4px;
		overflow: hidden;
	}

	.mode-group button,
	.reset-btn {
		appearance: none;
		border: none;
		background: transparent;
		color: #111418;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11.5px;
		font-weight: 500;
		padding: 6px 10px;
		cursor: pointer;
	}

	.mode-group button + button {
		border-left: 1px solid #dcdfe4;
	}

	.mode-group button:hover,
	.reset-btn:hover {
		background: #f0f4ff;
		color: #1d4ed8;
	}

	.mode-group button.active {
		background: #1d4ed8;
		color: #ffffff;
	}

	.reset-btn {
		background: rgba(255, 255, 255, 0.94);
		border: 1px solid #dcdfe4;
		border-radius: 4px;
	}

	.export-cta-btn {
		appearance: none;
		background: #1d4ed8;
		border: 1px solid #1d4ed8;
		border-radius: 4px;
		color: #ffffff;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11.5px;
		font-weight: 600;
		padding: 6px 11px;
		cursor: pointer;
		white-space: nowrap;
		transition: background 120ms ease, border-color 120ms ease;
	}

	.export-cta-btn:hover {
		background: #1e40af;
		border-color: #1e40af;
	}

	.hud-bottom-left {
		position: absolute;
		left: 12px;
		bottom: 10px;
		padding: 4px 10px;
		background: rgba(255, 255, 255, 0.92);
		border: 1px solid #dcdfe4;
		border-radius: 4px;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 11px;
		color: #525b66;
		pointer-events: none;
	}
</style>
