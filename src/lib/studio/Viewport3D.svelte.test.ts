// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import * as THREE from 'three';
import { computePlan } from '../cad/geometry.js';
import { syncPlanLevels } from '../cad/levels.js';
import { createBlankPlan } from '../cad/templates.js';
import type { FloorMaterial } from '../cad/types.js';
import type { StudioStore } from './store.svelte.js';
import Viewport3D, { type RendererHandle } from './Viewport3D.svelte';

// Headless environment: drive the render loop manually instead of relying on
// requestAnimationFrame, which never fires under node/happy-dom.
let rafQueue: FrameRequestCallback[] = [];
let rafHandle = 0;

beforeEach(() => {
	rafQueue = [];
	rafHandle = 0;
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
		rafQueue.push(cb);
		return ++rafHandle;
	});
	vi.stubGlobal('cancelAnimationFrame', vi.fn());
	// ResizeObserver is not implemented in happy-dom.
	class ResizeObserverStub {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	}
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Pumps the render loop the same number of times a live RAF would have. */
function pumpFrames(count: number): void {
	for (let i = 0; i < count; i++) {
		const queued = rafQueue.splice(0);
		for (const cb of queued) cb(performance.now() + 16 * (i + 1));
	}
}

/** Flushes Svelte rune effects, then runs any queued RAF frames. */
async function flush(): Promise<void> {
	await tick();
	pumpFrames(1);
}

function createHeadlessRenderer(): RendererHandle {
	const calls = { render: 0, dispose: 0, setSize: 0 };
	const canvas = document.createElement('canvas');
	canvas.remove = vi.fn(canvas.remove.bind(canvas));
	const handle = {
		domElement: canvas,
		render: () => {
			calls.render += 1;
		},
		setPixelRatio: vi.fn(),
		setSize: () => {
			calls.setSize += 1;
		},
		getPixelRatio: () => 1,
		getSize: (target: THREE.Vector2) => target.set(300, 300),
		dispose: () => {
			calls.dispose += 1;
		},
		shadowMap: { enabled: false, type: THREE.PCFSoftShadowMap },
		toneMapping: THREE.ACESFilmicToneMapping,
		toneMappingExposure: 1,
		capabilities: { maxTextureSize: 4096 },
		__calls: calls
	};
	return handle as unknown as RendererHandle & { __calls: typeof calls };
}

function makeStore(): StudioStore {
	const plan = syncPlanLevels(createBlankPlan('Component Test Plan'));
	plan.walls = [
		{
			id: 'w1',
			x1: 0,
			y1: 0,
			x2: 6,
			y2: 0,
			thickness: 0.1524,
			height: 2.7432,
			exterior: true,
			material: 'drywall'
		},
		{
			id: 'w2',
			x1: 6,
			y1: 0,
			x2: 6,
			y2: 5,
			thickness: 0.1524,
			height: 2.7432,
			exterior: true,
			material: 'drywall'
		},
		{
			id: 'w3',
			x1: 6,
			y1: 5,
			x2: 0,
			y2: 5,
			thickness: 0.1524,
			height: 2.7432,
			exterior: true,
			material: 'drywall'
		},
		{
			id: 'w4',
			x1: 0,
			y1: 5,
			x2: 0,
			y2: 0,
			thickness: 0.1524,
			height: 2.7432,
			exterior: true,
			material: 'drywall'
		}
	];
	const synced = syncPlanLevels(plan);
	// Wrap the mutable fields in runes so the component's $effect actually
	// re-runs when the test "edits" the plan.
	const state = $state({
		plan: synced,
		computed: computePlan(synced)
	});
	return {
		get plan() {
			return state.plan;
		},
		set plan(value) {
			state.plan = value;
		},
		get computed() {
			return state.computed;
		},
		set computed(value) {
			state.computed = value;
		},
		levels: synced.levels!,
		activeLevel: synced.levels![0],
		isMultiLevel: false
	} as unknown as StudioStore;
}

function makeTextureFactory() {
	const created: THREE.CanvasTexture[] = [];
	return {
		created,
		factory: (mat: FloorMaterial): THREE.CanvasTexture => {
			// happy-dom has no 2D canvas implementation, so bypass it entirely.
			const tex = new THREE.CanvasTexture({} as HTMLCanvasElement);
			tex.name = `tex_${mat}`;
			created.push(tex);
			return tex;
		}
	};
}

function mountViewport(target: HTMLElement, store: StudioStore) {
	const renderer = createHeadlessRenderer();
	const { factory } = makeTextureFactory();
	const component = mount(Viewport3D, {
		target,
		props: {
			store,
			createRenderer: () => renderer,
			createFloorTexture: factory
		}
	});
	return { component, renderer };
}

describe('Viewport3D component lifecycle', () => {
	it('mounts, builds meshes and disposes everything (renderer, geometries, materials, textures) on unmount', async () => {
		const geoSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
		const matSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
		const texSpy = vi.spyOn(THREE.Texture.prototype, 'dispose');

		const target = document.createElement('div');
		const store = makeStore();
		const { component, renderer } = mountViewport(target, store);
		await flush();

		// The renderer canvas was attached to the container.
		expect(target.contains(renderer.domElement)).toBe(true);
		// Something was rendered on mount.
		expect((renderer as unknown as { __calls: { render: number } }).__calls.render).toBeGreaterThan(0);

		unmount(component);

		// Unmount released GL resources of every built mesh plus the scene frame.
		expect(geoSpy.mock.calls.length).toBeGreaterThan(0);
		expect(matSpy.mock.calls.length).toBeGreaterThan(0);
		// Procedural floor textures are disposed through FloorTextureCache.dispose.
		expect(texSpy.mock.calls.length).toBeGreaterThan(0);
		// Renderer itself was disposed and its canvas detached.
		expect((renderer as unknown as { __calls: { dispose: number } }).__calls.dispose).toBe(1);
		expect(renderer.domElement.remove).toHaveBeenCalledTimes(1);

		geoSpy.mockRestore();
		matSpy.mockRestore();
		texSpy.mockRestore();
	});

	it('rebuilds release the previous subtree resources while the component stays mounted', async () => {
		const geoSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
		const texSpy = vi.spyOn(THREE.Texture.prototype, 'dispose');

		const target = document.createElement('div');
		const store = makeStore();
		const { component } = mountViewport(target, store);
		await flush();

		// Trigger several reactive rebuilds by replacing the plan reference.
		for (let i = 0; i < 4; i++) {
			geoSpy.mockClear();
			const edited = syncPlanLevels({
				...store.plan,
				walls: store.plan.walls.map((w) => ({ ...w, height: 2.5 + i * 0.1 }))
			});
			store.plan = edited;
			store.computed = computePlan(edited);
			await flush();
			// Each reactive rebuild must have torn the previous subtree down.
			expect(geoSpy.mock.calls.length).toBeGreaterThan(0);
		}

		// Floor textures survive rebuilds: only the unmount may dispose them.
		expect(texSpy).not.toHaveBeenCalled();

		unmount(component);
		// After unmount the cached textures are finally released.
		expect(texSpy.mock.calls.length).toBeGreaterThan(0);

		geoSpy.mockRestore();
		texSpy.mockRestore();
	});

	it('can be unmounted and remounted cleanly with a fresh texture cache', async () => {
		const texSpy = vi.spyOn(THREE.Texture.prototype, 'dispose');

		const target = document.createElement('div');
		const store = makeStore();

		const first = mountViewport(target, store);
		await flush();
		unmount(first.component);
		const disposedAfterFirst = texSpy.mock.calls.length;
		expect(disposedAfterFirst).toBeGreaterThan(0);
		expect(first.renderer.domElement.remove).toHaveBeenCalledTimes(1);

		// Remount into the same container: new renderer, new cache, new meshes.
		texSpy.mockClear();
		const second = mountViewport(target, store);
		await flush();
		expect(target.contains(second.renderer.domElement)).toBe(true);
		expect(
			(second.renderer as unknown as { __calls: { render: number } }).__calls.render
		).toBeGreaterThan(0);
		unmount(second.component);
		expect(texSpy.mock.calls.length).toBe(disposedAfterFirst);

		texSpy.mockRestore();
	});
});
