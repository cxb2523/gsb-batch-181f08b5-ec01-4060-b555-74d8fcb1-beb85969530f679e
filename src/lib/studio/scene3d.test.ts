import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { computePlan } from '../cad/geometry.js';
import { addFloorLevel, syncPlanLevels } from '../cad/levels.js';
import { createBlankPlan } from '../cad/templates.js';
import type { FloorMaterial, FloorPlan, Wall } from '../cad/types.js';
import {
	disposeObject3D,
	FloorTextureCache,
	rebuildPlanScene
} from './scene3d.js';

// ==================== Test fixtures ====================

function wall(id: string, x1: number, y1: number, x2: number, y2: number, exterior = true): Wall {
	return {
		id,
		x1,
		y1,
		x2,
		y2,
		thickness: exterior ? 0.1524 : 0.1143,
		height: 2.7432,
		exterior,
		material: 'drywall'
	};
}

/** A closed 8x6 rectangular shell with an interior partition. */
function makePlan(): FloorPlan {
	const plan = createBlankPlan('Scene Test Plan');
	plan.walls = [
		wall('w1', 0, 0, 8, 0),
		wall('w2', 8, 0, 8, 6),
		wall('w3', 8, 6, 0, 6),
		wall('w4', 0, 6, 0, 0),
		wall('w5', 4, 0, 4, 6, false)
	];
	plan.openings = [
		{
			id: 'op_d1',
			wallId: 'w1',
			kind: 'door_single',
			t: 0.25,
			width: 0.9,
			height: 2.05,
			sillHeight: 0,
			swingDir: 1,
			swingSide: 1,
			tag: 'D1'
		},
		{
			id: 'op_w1',
			wallId: 'w2',
			kind: 'window_double',
			t: 0.5,
			width: 1.2,
			height: 1.2,
			sillHeight: 0.9,
			swingDir: 1,
			swingSide: 1,
			tag: 'W1'
		}
	];
	plan.fixtures = [
		{
			id: 'fx1',
			symbolId: 'sofa_3seat',
			x: 2,
			y: 3,
			rotationDeg: 0,
			width: 2.2,
			depth: 0.95,
			height: 0.85
		}
	];
	return syncPlanLevels(plan);
}

function makeTwoLevelPlan(): FloorPlan {
	const base = makePlan();
	let stacked = addFloorLevel(base, { position: 'above', copyExteriorWalls: true });
	// Make sure the active level (the new top floor) has at least one fixture
	// so current-vs-all scope differences are observable.
	stacked = {
		...stacked,
		fixtures: [
			{
				id: 'fx_l2',
				symbolId: 'table_dining',
				x: 4,
				y: 3,
				rotationDeg: 0,
				width: 1.8,
				depth: 0.9,
				height: 0.75
			}
		]
	};
	return syncPlanLevels(stacked);
}

/**
 * Installs spies on the three resource prototypes and returns counters plus
 * a cleanup function. Spies wrap the real implementations so Three's internal
 * state stays consistent.
 */
function installDisposeCounters() {
	const geoSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
	const matSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
	const texSpy = vi.spyOn(THREE.Texture.prototype, 'dispose');
	return {
		geo: geoSpy,
		mat: matSpy,
		tex: texSpy,
		reset() {
			geoSpy.mockClear();
			matSpy.mockClear();
			texSpy.mockClear();
		},
		restore() {
			geoSpy.mockRestore();
			matSpy.mockRestore();
			texSpy.mockRestore();
		}
	};
}

function countMeshes(group: THREE.Group): number {
	let n = 0;
	group.traverse((o) => {
		if ((o as THREE.Mesh).isMesh) n += 1;
	});
	return n;
}

/** Direct child level groups created by rebuildPlanScene (one per rendered level). */
function levelGroups(group: THREE.Group): THREE.Group[] {
	return group.children.filter((c): c is THREE.Group => c instanceof THREE.Group);
}

function makeTextureFactory() {
	const created: THREE.CanvasTexture[] = [];
	return {
		created,
		factory: (mat: FloorMaterial): THREE.CanvasTexture => {
			// Bypass document/canvas entirely: CanvasTexture only needs an image-like object.
			const tex = new THREE.CanvasTexture({} as HTMLCanvasElement);
			tex.name = `tex_${mat}`;
			created.push(tex);
			return tex;
		}
	};
}

// ==================== Tests ====================

describe('scene3d GPU resource disposal', () => {
	it('disposeObject3D releases geometry, materials and material textures and detaches from parent', () => {
		const counters = installDisposeCounters();
		try {
			const parent = new THREE.Group();
			const texture = new THREE.Texture({});
			const material = new THREE.MeshStandardMaterial({ map: texture });
			const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
			parent.add(mesh);

			disposeObject3D(parent);

			expect(counters.geo).toHaveBeenCalledTimes(1);
			expect(counters.mat).toHaveBeenCalledTimes(1);
			expect(counters.tex).toHaveBeenCalledTimes(1);
			// The container root stays (callers reuse it across rebuilds) but
			// its whole subtree is detached.
			expect(parent.children).toHaveLength(0);
			expect(mesh.parent).toBeNull();
		} finally {
			counters.restore();
		}
	});

	it('never disposes textures protected by the floor texture cache', () => {
		const counters = installDisposeCounters();
		try {
			const { factory } = makeTextureFactory();
			const cache = new FloorTextureCache(factory);
			const shared = cache.get('hardwood');

			const parent = new THREE.Group();
			const mesh = new THREE.Mesh(
				new THREE.BoxGeometry(1, 1, 1),
				new THREE.MeshStandardMaterial({ map: shared })
			);
			parent.add(mesh);

			disposeObject3D(parent, cache.textures());

			expect(counters.geo).toHaveBeenCalledTimes(1);
			expect(counters.mat).toHaveBeenCalledTimes(1);
			expect(counters.tex).not.toHaveBeenCalled();
			// Cache still owns the texture and hands back the same instance.
			expect(cache.get('hardwood')).toBe(shared);
		} finally {
			counters.restore();
		}
	});

	it('repeated rebuilds release every old geometry and material without leaking', () => {
		const counters = installDisposeCounters();
		try {
			const { factory } = makeTextureFactory();
			const cache = new FloorTextureCache(factory);
			const plan = makePlan();
			const computed = computePlan(plan);
			const group = new THREE.Group();

			rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: false, textures: cache });
			const firstBuildGeos = counters.geo.mock.calls.length;
			const firstBuildMats = counters.mat.mock.calls.length;
			expect(firstBuildGeos).toBe(0);
			expect(firstBuildMats).toBe(0);
			const meshesAfterFirst = countMeshes(group);
			expect(meshesAfterFirst).toBeGreaterThan(0);

			// Simulate the wall-editing loop: many rebuilds on the same group.
			for (let i = 0; i < 6; i++) {
				counters.reset();
				rebuildPlanScene(group, {
					plan,
					computed,
					scope: 'current',
					cutaway: i % 2 === 0,
					textures: cache
				});
				// Every geometry from the previous subtree must have been disposed.
				expect(counters.geo.mock.calls.length).toBeGreaterThanOrEqual(meshesAfterFirst);
				// Materials are shared within a wall, so their count is <= mesh
				// count, but must still be a non-trivial fraction of the subtree.
				expect(counters.mat.mock.calls.length).toBeGreaterThan(0);
				expect(counters.mat.mock.calls.length).toBeLessThanOrEqual(meshesAfterFirst);
			}

			// The live subtree always contains the same structural mesh count.
			expect(countMeshes(group)).toBe(meshesAfterFirst);
			// Only one subtree's worth of objects is reachable.
			expect(group.children).toHaveLength(1);
		} finally {
			counters.restore();
		}
	});
});

describe('FloorTextureCache lifecycle', () => {
	it('reuses one texture per material across rebuilds', () => {
		const { factory, created } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makePlan();
		const computed = computePlan(plan);
		const group = new THREE.Group();

		rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: false, textures: cache });
		const sizeAfterFirst = cache.size;
		expect(sizeAfterFirst).toBeGreaterThan(0);
		expect(created).toHaveLength(sizeAfterFirst);

		rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: true, textures: cache });
		// No new textures were created on the second rebuild.
		expect(created).toHaveLength(sizeAfterFirst);
		expect(cache.size).toBe(sizeAfterFirst);
	});

	it('disposes all textures on unload and regenerates them on remount', () => {
		const counters = installDisposeCounters();
		try {
			const { factory, created } = makeTextureFactory();
			const cache = new FloorTextureCache(factory);
			const plan = makePlan();
			const computed = computePlan(plan);
			const group = new THREE.Group();

			rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: false, textures: cache });
			const firstGeneration = created.slice();
			expect(firstGeneration.length).toBeGreaterThan(0);
			expect(cache.size).toBe(firstGeneration.length);

			// Unmount: tear down scene objects then the cache itself.
			counters.reset();
			disposeObject3D(group, cache.textures());
			cache.dispose();
			expect(counters.tex).toHaveBeenCalledTimes(firstGeneration.length);
			expect(cache.size).toBe(0);

			// Remount with a fresh group + cache of the same class.
			const remountedGroup = new THREE.Group();
			const remountedCache = new FloorTextureCache(factory);
			rebuildPlanScene(remountedGroup, {
				plan,
				computed,
				scope: 'current',
				cutaway: false,
				textures: remountedCache
			});
			expect(remountedCache.size).toBe(firstGeneration.length);
			expect(countMeshes(remountedGroup)).toBeGreaterThan(0);
			// All remount textures are new instances; nothing was reused after dispose.
			const secondGeneration = created.slice(firstGeneration.length);
			expect(secondGeneration).toHaveLength(firstGeneration.length);
			for (const tex of secondGeneration) {
				expect(firstGeneration).not.toContain(tex);
			}
		} finally {
			counters.restore();
		}
	});
});

describe('story scope and floor data consistency', () => {
	it('current-floor scope renders exactly one level group at zero elevation', () => {
		const { factory } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makeTwoLevelPlan();
		const computed = computePlan(plan);
		const group = new THREE.Group();

		rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: false, textures: cache });

		const levels = levelGroups(group);
		expect(levels).toHaveLength(1);
		expect(levels[0].position.y).toBe(0);

		// Regression guard for "Current Floor still stacks other floors' walls":
		// add a third, completely empty level, then switch the active level to
		// every floor in turn. A single level group at zero elevation must be
		// the only output, and an empty active floor must render zero walls.
		const withEmptyTop = syncPlanLevels({
			...plan,
			levels: [
				...plan.levels!,
				{
					id: 'level_3',
					name: 'Empty Attic',
					elevationM: 9,
					slabThicknessM: 0.2,
					ceilingHeightM: 2.5,
					walls: [],
					openings: [],
					fixtures: [],
					rooms: [],
					dimensions: [],
					annotations: [],
					underlay: null
				}
			],
			activeLevelId: 'level_3',
			walls: [],
			openings: [],
			fixtures: [],
			rooms: [],
			dimensions: [],
			annotations: []
		});

		const ordered = withEmptyTop.levels!.slice().sort((a, b) => a.elevationM - b.elevationM);
		for (const level of ordered) {
			const switched = { ...withEmptyTop, activeLevelId: level.id };
			rebuildPlanScene(group, {
				plan: switched,
				computed: computePlan(switched),
				scope: 'current',
				cutaway: false,
				textures: cache
			});
			expect(levelGroups(group)).toHaveLength(1);
			expect(levelGroups(group)[0].position.y).toBe(0);
			if (level.walls.length === 0) {
				let wallMeshes = 0;
				group.traverse((o) => {
					const mesh = o as THREE.Mesh;
					if (mesh.isMesh && mesh.material instanceof THREE.MeshStandardMaterial) {
						const hex = mesh.material.color.getHex();
						if (hex === 0xe9ecef || hex === 0xf4f5f7) wallMeshes += 1;
					}
				});
				expect(wallMeshes).toBe(0);
			}
		}
	});

	it('all-floors scope renders one group per level stacked by elevationM with inter-story slabs', () => {
		const { factory } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makeTwoLevelPlan();
		const computed = computePlan(plan);
		const group = new THREE.Group();

		rebuildPlanScene(group, { plan, computed, scope: 'all', cutaway: false, textures: cache });

		const levels = levelGroups(group);
		expect(levels).toHaveLength(2);
		const elevations = plan
			.levels!.slice()
			.sort((a, b) => a.elevationM - b.elevationM)
			.map((l) => l.elevationM);
		expect(levels.map((g) => g.position.y)).toEqual(elevations);
		expect(levels[0].position.y).toBeLessThan(levels[1].position.y);

		// Upper level carries an inter-story under-slab: at least one mesh
		// must sit below the level's local floor plane (negative local Y).
		const hasUnderSlab = (g: THREE.Group): boolean => {
			let found = false;
			g.traverse((o) => {
				const mesh = o as THREE.Mesh;
				if (mesh.isMesh && mesh.position.y < -0.05) found = true;
			});
			return found;
		};
		expect(hasUnderSlab(levels[0])).toBe(false);
		expect(hasUnderSlab(levels[1])).toBe(true);
	});

	it('switching scope from all to current disposes the other floors and vice versa', () => {
		const counters = installDisposeCounters();
		try {
			const { factory } = makeTextureFactory();
			const cache = new FloorTextureCache(factory);
			const plan = makeTwoLevelPlan();
			const computed = computePlan(plan);
			const group = new THREE.Group();

			rebuildPlanScene(group, { plan, computed, scope: 'all', cutaway: false, textures: cache });
			expect(levelGroups(group)).toHaveLength(2);
			const allFloorMeshes = countMeshes(group);

			counters.reset();
			rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: false, textures: cache });
			// Everything from the stacked subtree was disposed first.
			expect(counters.geo.mock.calls.length).toBeGreaterThanOrEqual(allFloorMeshes);
			expect(levelGroups(group)).toHaveLength(1);
			const currentMeshes = countMeshes(group);
			expect(currentMeshes).toBeLessThan(allFloorMeshes);

			counters.reset();
			rebuildPlanScene(group, { plan, computed, scope: 'all', cutaway: false, textures: cache });
			expect(counters.geo.mock.calls.length).toBeGreaterThanOrEqual(currentMeshes);
			expect(levelGroups(group)).toHaveLength(2);
		} finally {
			counters.restore();
		}
	});
});

describe('layer visibility gating', () => {
	it('walls layer off removes wall meshes but keeps floors', () => {
		const { factory } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makePlan();
		const computed = computePlan(plan);
		const group = new THREE.Group();

		rebuildPlanScene(group, { plan, computed, scope: 'current', cutaway: false, textures: cache });
		const withWalls = countMeshes(group);

		const hidden = { ...plan, layers: { ...plan.layers, walls: false } };
		rebuildPlanScene(group, {
			plan: hidden,
			computed: computePlan(hidden),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		const withoutWalls = countMeshes(group);
		expect(withoutWalls).toBeLessThan(withWalls);

		// Room finish meshes (textured) remain.
		let texturedMeshes = 0;
		group.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (mesh.isMesh && mesh.material instanceof THREE.MeshStandardMaterial && mesh.material.map) {
				texturedMeshes += 1;
			}
		});
		expect(texturedMeshes).toBeGreaterThan(0);
	});

	it('openings layer off keeps solid walls without door/window leaf meshes', () => {
		const { factory } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makePlan();
		const group = new THREE.Group();

		rebuildPlanScene(group, {
			plan,
			computed: computePlan(plan),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		const withOpenings = countMeshes(group);

		const hidden = { ...plan, layers: { ...plan.layers, openings: false } };
		rebuildPlanScene(group, {
			plan: hidden,
			computed: computePlan(hidden),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		// Hiding openings removes door leaves, glass and frame parts, so the
		// subtree gets strictly simpler.
		expect(countMeshes(group)).toBeLessThan(withOpenings);
	});

	it('fixtures layer off removes furniture meshes', () => {
		const { factory } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makePlan();
		expect(plan.fixtures.length).toBeGreaterThan(0);
		const group = new THREE.Group();

		rebuildPlanScene(group, {
			plan,
			computed: computePlan(plan),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		const withFixtures = countMeshes(group);

		const hidden = { ...plan, layers: { ...plan.layers, fixtures: false } };
		rebuildPlanScene(group, {
			plan: hidden,
			computed: computePlan(hidden),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		expect(countMeshes(group)).toBeLessThan(withFixtures);
	});

	it('rooms layer off removes textured floor finish meshes', () => {
		const { factory } = makeTextureFactory();
		const cache = new FloorTextureCache(factory);
		const plan = makePlan();
		const group = new THREE.Group();

		rebuildPlanScene(group, {
			plan,
			computed: computePlan(plan),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		const countTextured = () => {
			let n = 0;
			group.traverse((o) => {
				const mesh = o as THREE.Mesh;
				if (mesh.isMesh && mesh.material instanceof THREE.MeshStandardMaterial && mesh.material.map) {
					n += 1;
				}
			});
			return n;
		};
		expect(countTextured()).toBeGreaterThan(0);

		const hidden = { ...plan, layers: { ...plan.layers, rooms: false } };
		rebuildPlanScene(group, {
			plan: hidden,
			computed: computePlan(hidden),
			scope: 'current',
			cutaway: false,
			textures: cache
		});
		expect(countTextured()).toBe(0);
	});
});
