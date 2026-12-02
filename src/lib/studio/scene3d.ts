import * as THREE from 'three';
import { computeAllLevels, DEFAULT_SLAB_THICKNESS_M, getPlanLevels } from '#lib/cad/levels.js';
import { isDoorKind, wallAngle, wallLength } from '#lib/cad/geometry.js';
import { getSymbolById } from '#lib/cad/symbols.js';
import type {
	ComputedPlan,
	FloorMaterial,
	FloorPlan,
	Fixture,
	Opening,
	Wall
} from '#lib/cad/types.js';

export type StoryScope = 'all' | 'current';

export interface BuildSceneOptions {
	plan: FloorPlan;
	computed: ComputedPlan;
	scope: StoryScope;
	cutaway: boolean;
	textures: FloorTextureCache;
}

/**
 * Depth-first disposal of every GPU resource owned by an object subtree.
 *
 * Removing an Object3D from its parent only detaches it from the scene graph;
 * the driver keeps the underlying buffers, programs and textures alive until
 * their `.dispose()` runs. This walks the whole subtree and releases:
 *  - every BufferGeometry
 *  - every Material (including multi-material arrays)
 *  - every texture referenced by a material (map, normalMap, roughnessMap, ...)
 * and detaches the subtree from its parent so the objects can be GC'd.
 *
 * Shared textures are reference counted through `FloorTextureCache`, so floor
 * textures are intentionally NOT disposed here when listed in
 * `protectedTextures` — the cache owns their life cycle and disposes them on
 * viewport unmount.
 */
export function disposeObject3D(
	root: THREE.Object3D,
	protectedTextures: ReadonlySet<THREE.Texture> | null = null
): void {
	const disposedGeometries = new Set<THREE.BufferGeometry>();
	const disposedMaterials = new Set<THREE.Material>();
	const disposedTextures = new Set<THREE.Texture>();

	const disposeTexture = (texture: THREE.Texture | null | undefined): void => {
		if (!texture || disposedTextures.has(texture)) return;
		if (protectedTextures && protectedTextures.has(texture)) return;
		disposedTextures.add(texture);
		texture.dispose();
	};

	const disposeMaterial = (material: THREE.Material): void => {
		if (disposedMaterials.has(material)) return;
		disposedMaterials.add(material);
		// Release every texture slot wired onto this material.
		const anyMat = material as unknown as Record<string, unknown>;
		for (const key of Object.keys(anyMat)) {
			const value = anyMat[key];
			if (value instanceof THREE.Texture) {
				disposeTexture(value);
			}
		}
		material.dispose();
	};

	root.traverse((obj) => {
		const mesh = obj as THREE.Mesh;
		if (mesh.geometry !== undefined && !disposedGeometries.has(mesh.geometry)) {
			disposedGeometries.add(mesh.geometry);
			mesh.geometry.dispose();
		}
		if (mesh.material !== undefined) {
			const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
			for (const material of materials) {
				if (material) disposeMaterial(material);
			}
		}
	});

	// Detach the whole subtree from the scene graph so nothing keeps
	// referencing it. Clearing children (rather than removing the root from
	// its own parent) lets callers reuse the same container group across
	// rebuilds while guaranteeing the old Object3D instances are unreachable.
	for (const child of [...root.children]) {
		root.remove(child);
	}
}

/**
 * Reference-counted cache of procedural floor finish textures.
 *
 * Textures are created lazily per FloorMaterial and shared by every room mesh
 * across every level while the viewport is alive. Rebuilds must NOT dispose
 * them (the materials referencing them do, but the cache suppresses disposal
 * of textures it still owns via `releaseTexture`); the whole cache is disposed
 * when the viewport unmounts. A fresh cache on remount regenerates everything
 * on demand, so remounting always renders correctly.
 */
export class FloorTextureCache {
	readonly #textures = new Map<FloorMaterial, THREE.CanvasTexture>();
	readonly #factory: (mat: FloorMaterial) => THREE.CanvasTexture;

	constructor(factory?: (mat: FloorMaterial) => THREE.CanvasTexture) {
		this.#factory = factory ?? createFloorTexture;
	}

	get(mat: FloorMaterial): THREE.CanvasTexture {
		const cached = this.#textures.get(mat);
		if (cached) return cached;
		const tex = this.#factory(mat);
		this.#textures.set(mat, tex);
		return tex;
	}

	get size(): number {
		return this.#textures.size;
	}

	has(mat: FloorMaterial): boolean {
		return this.#textures.has(mat);
	}

	/** Snapshot of the textures currently owned by the cache. */
	textures(): Set<THREE.Texture> {
		return new Set(this.#textures.values());
	}

	/**
	 * Disposes every cached texture and empties the cache. Subsequent `get`
	 * calls regenerate textures, so the cache stays usable after disposal
	 * (this is what makes unmount -> remount work).
	 */
	dispose(): void {
		for (const tex of this.#textures.values()) {
			tex.dispose();
		}
		this.#textures.clear();
	}
}

// ==================== PROCEDURAL FLOOR TEXTURES ====================

export function createFloorTexture(mat: FloorMaterial): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = 256;
	canvas.height = 256;
	const ctx = canvas.getContext('2d')!;

	if (mat === 'hardwood') {
		ctx.fillStyle = '#D9BE9B';
		ctx.fillRect(0, 0, 256, 256);
		const plankH = 32;
		for (let row = 0; row < 8; row++) {
			const shade = row % 2 === 0 ? '#D4B791' : '#DFC6A6';
			ctx.fillStyle = shade;
			ctx.fillRect(0, row * plankH, 256, plankH - 1);
			ctx.strokeStyle = 'rgba(110, 78, 46, 0.22)';
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(0, row * plankH + 0.5);
			ctx.lineTo(256, row * plankH + 0.5);
			const jointX = ((row * 97) % 200) + 28;
			ctx.moveTo(jointX, row * plankH);
			ctx.lineTo(jointX, (row + 1) * plankH);
			ctx.stroke();
		}
	} else if (mat === 'tile') {
		ctx.fillStyle = '#E6ECF2';
		ctx.fillRect(0, 0, 256, 256);
		ctx.strokeStyle = '#C4CED9';
		ctx.lineWidth = 2;
		const step = 64;
		for (let i = 0; i <= 256; i += step) {
			ctx.beginPath();
			ctx.moveTo(i, 0);
			ctx.lineTo(i, 256);
			ctx.moveTo(0, i);
			ctx.lineTo(256, i);
			ctx.stroke();
		}
	} else if (mat === 'carpet') {
		ctx.fillStyle = '#E2DFDA';
		ctx.fillRect(0, 0, 256, 256);
		ctx.fillStyle = 'rgba(130, 125, 118, 0.08)';
		for (let y = 0; y < 256; y += 4) {
			for (let x = (y % 8) / 2; x < 256; x += 8) {
				ctx.fillRect(x, y, 3, 2);
			}
		}
	} else if (mat === 'stone') {
		ctx.fillStyle = '#D5D1C8';
		ctx.fillRect(0, 0, 256, 256);
		ctx.strokeStyle = '#B8B3A8';
		ctx.lineWidth = 2;
		ctx.strokeRect(2, 2, 124, 124);
		ctx.strokeRect(130, 2, 124, 124);
		ctx.strokeRect(2, 130, 124, 124);
		ctx.strokeRect(130, 130, 124, 124);
	} else if (mat === 'grass') {
		ctx.fillStyle = '#C8D9BD';
		ctx.fillRect(0, 0, 256, 256);
		ctx.fillStyle = 'rgba(85, 125, 70, 0.1)';
		for (let i = 0; i < 180; i++) {
			ctx.fillRect((i * 53) % 256, (i * 97) % 256, 2, 6);
		}
	} else {
		// concrete
		ctx.fillStyle = '#D6D9DE';
		ctx.fillRect(0, 0, 256, 256);
		ctx.fillStyle = 'rgba(90, 96, 106, 0.06)';
		for (let i = 0; i < 120; i++) {
			ctx.fillRect((i * 67) % 256, (i * 43) % 256, 8, 8);
		}
	}

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.repeat.set(0.5, 0.5);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

// ==================== SCENE (RE)BUILD ====================

/**
 * Replaces the contents of `targetGroup` with the meshes described by the
 * current plan. Every resource owned by the previous subtree is disposed
 * before the new one is built — callers never need to dispose separately on
 * a plain rebuild. Floor textures remain owned by the shared cache.
 */
export function rebuildPlanScene(targetGroup: THREE.Group, opts: BuildSceneOptions): void {
	// Floor textures outlive individual rebuilds (the cache owns them), so
	// protect them from being disposed while the old subtree is torn down.
	disposeObject3D(targetGroup, opts.textures.textures());

	if (opts.scope === 'all' && getPlanLevels(opts.plan).length > 1) {
		const entries = computeAllLevels(opts.plan);
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i];
			const isTopmost = i === entries.length - 1;
			buildLevelMeshes(targetGroup, entry.floorPlan, entry.computed, {
				yOffset: entry.level.elevationM,
				cutaway: opts.cutaway && isTopmost,
				addUnderSlab: i > 0,
				slabThicknessM: entry.level.slabThicknessM || DEFAULT_SLAB_THICKNESS_M,
				textures: opts.textures
			});
		}
	} else {
		buildLevelMeshes(targetGroup, opts.plan, opts.computed, {
			yOffset: 0,
			cutaway: opts.cutaway,
			addUnderSlab: false,
			slabThicknessM: DEFAULT_SLAB_THICKNESS_M,
			textures: opts.textures
		});
	}
}

interface LevelBuildOptions {
	yOffset: number;
	cutaway: boolean;
	addUnderSlab: boolean;
	slabThicknessM: number;
	textures: FloorTextureCache;
}

function buildLevelMeshes(
	targetGroup: THREE.Group,
	floorPlan: FloorPlan,
	floorComputed: ComputedPlan,
	opts: LevelBuildOptions
): void {
	const levelGroup = new THREE.Group();
	levelGroup.position.y = opts.yOffset;

	// 0. Inter-story structural deck slab beneath upper floors
	if (opts.addUnderSlab && opts.slabThicknessM > 0.01) {
		const slabH = opts.slabThicknessM;
		const slabTopMat = new THREE.MeshStandardMaterial({
			color: 0xcbd5e1,
			roughness: 0.85,
			metalness: 0.04
		});
		const slabEdgeMat = new THREE.MeshStandardMaterial({
			color: 0x94a3b8,
			roughness: 0.72,
			metalness: 0.08
		});

		if (floorComputed.rooms.length > 0) {
			for (const room of floorComputed.rooms) {
				if (room.polygon.length < 3) continue;
				const shape = new THREE.Shape();
				shape.moveTo(room.polygon[0].x, -room.polygon[0].y);
				for (let i = 1; i < room.polygon.length; i++) {
					shape.lineTo(room.polygon[i].x, -room.polygon[i].y);
				}
				shape.closePath();

				const geom = new THREE.ExtrudeGeometry(shape, {
					depth: slabH,
					bevelEnabled: false
				});
				geom.rotateX(-Math.PI / 2);
				const mesh = new THREE.Mesh(geom, [slabTopMat, slabEdgeMat]);
				mesh.position.y = -slabH;
				mesh.castShadow = true;
				mesh.receiveShadow = true;
				levelGroup.add(mesh);
			}
		} else if (floorPlan.walls.length > 0) {
			let minX = Infinity;
			let maxX = -Infinity;
			let minY = Infinity;
			let maxY = -Infinity;
			for (const w of floorPlan.walls) {
				minX = Math.min(minX, w.x1, w.x2);
				maxX = Math.max(maxX, w.x1, w.x2);
				minY = Math.min(minY, w.y1, w.y2);
				maxY = Math.max(maxY, w.y1, w.y2);
			}
			const bw = maxX - minX;
			const bd = maxY - minY;
			if (bw > 0.1 && bd > 0.1) {
				const geom = new THREE.BoxGeometry(bw, slabH, bd);
				const mesh = new THREE.Mesh(geom, [
					slabEdgeMat,
					slabEdgeMat,
					slabTopMat,
					slabTopMat,
					slabEdgeMat,
					slabEdgeMat
				]);
				mesh.position.set((minX + maxX) / 2, -slabH / 2, (minY + maxY) / 2);
				mesh.castShadow = true;
				mesh.receiveShadow = true;
				levelGroup.add(mesh);
			}
		}
	}

	// 1. Floor finish surfaces for detected rooms
	if (floorPlan.layers.rooms) {
		for (const room of floorComputed.rooms) {
			if (room.polygon.length < 3) continue;
			const shape = new THREE.Shape();
			// Map world (x, y) to Shape (x, -y) so rotateX(-PI/2) lands at (x, 0, y)
			shape.moveTo(room.polygon[0].x, -room.polygon[0].y);
			for (let i = 1; i < room.polygon.length; i++) {
				shape.lineTo(room.polygon[i].x, -room.polygon[i].y);
			}
			shape.closePath();

			const geom = new THREE.ShapeGeometry(shape);
			geom.rotateX(-Math.PI / 2);
			const mat = new THREE.MeshStandardMaterial({
				map: opts.textures.get(room.floorMaterial),
				roughness: room.floorMaterial === 'tile' ? 0.42 : 0.78,
				metalness: 0.04
			});
			const mesh = new THREE.Mesh(geom, mat);
			mesh.position.y = 0.01;
			mesh.receiveShadow = true;
			levelGroup.add(mesh);
		}
	}

	// 2. Walls with real openings (doors & windows)
	if (floorPlan.layers.walls) {
		for (const wall of floorPlan.walls) {
			buildWallWithOpenings(
				levelGroup,
				wall,
				floorPlan.openings,
				opts.cutaway,
				floorPlan.layers.openings
			);
		}
	}

	// 3. Procedural 3D fixtures
	if (floorPlan.layers.fixtures) {
		for (const fx of floorPlan.fixtures) {
			const fxGroup = buildFixtureMesh(fx, opts.cutaway);
			if (fxGroup) levelGroup.add(fxGroup);
		}
	}

	targetGroup.add(levelGroup);
}

function buildWallWithOpenings(
	parent: THREE.Group,
	wall: Wall,
	allOpenings: Opening[],
	isCutaway: boolean,
	showOpenings = true
): void {
	const len = wallLength(wall);
	if (len < 0.02) return;
	const ang = wallAngle(wall);
	const wallH = isCutaway ? wall.height * 0.52 : wall.height;

	const wallGroup = new THREE.Group();
	wallGroup.position.set(wall.x1, 0, wall.y1);
	wallGroup.rotation.y = -ang;

	const wallColor = wall.exterior ? 0xe9ecef : 0xf4f5f7;
	const wallMat = new THREE.MeshStandardMaterial({
		color: wallColor,
		roughness: 0.88,
		metalness: 0.02
	});
	const capMat = new THREE.MeshStandardMaterial({
		color: wall.exterior ? 0x1c222b : 0x525b66,
		roughness: 0.7
	});
	const glassMat = new THREE.MeshStandardMaterial({
		color: 0x93c5fd,
		transparent: true,
		opacity: 0.36,
		roughness: 0.12,
		metalness: 0.15
	});
	const frameMat = new THREE.MeshStandardMaterial({
		color: 0x2b333d,
		roughness: 0.55
	});
	const doorMat = new THREE.MeshStandardMaterial({
		color: 0xb08968,
		roughness: 0.65
	});

	const addWallBox = (startX: number, endX: number, bottomY: number, topY: number) => {
		const w = endX - startX;
		const h = topY - bottomY;
		if (w <= 0.01 || h <= 0.01) return;
		const geom = new THREE.BoxGeometry(w, h, wall.thickness);
		const mesh = new THREE.Mesh(geom, wallMat);
		mesh.position.set(startX + w / 2, bottomY + h / 2, 0);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		wallGroup.add(mesh);

		// Clean dark architectural top cap when in cutaway mode
		if (isCutaway && Math.abs(topY - wallH) < 0.02) {
			const capGeom = new THREE.BoxGeometry(w, 0.025, wall.thickness + 0.004);
			const cap = new THREE.Mesh(capGeom, capMat);
			cap.position.set(startX + w / 2, topY + 0.012, 0);
			wallGroup.add(cap);
		}
	};

	const hostOpenings = showOpenings
		? allOpenings
			.filter((o) => o.wallId === wall.id)
			.map((o) => {
				const center = o.t * len;
				const s = Math.max(0.02, center - o.width / 2);
				const e = Math.min(len - 0.02, center + o.width / 2);
				return { op: o, s, e };
			})
			.filter((x) => x.e - x.s > 0.05)
			.sort((a, b) => a.s - b.s)
		: [];

	let cursor = 0;
	for (const item of hostOpenings) {
		const { op, s, e } = item;
		if (s > cursor) {
			addWallBox(cursor, s, 0, wallH);
		}

		const opW = e - s;
		const sillY = Math.min(wallH, Math.max(0, op.sillHeight));
		const topY = Math.min(wallH, op.sillHeight + op.height);

		// Sill below window
		if (sillY > 0.02) {
			addWallBox(s, e, 0, sillY);
		}
		// Header lintel above opening
		if (topY < wallH - 0.02) {
			addWallBox(s, e, topY, wallH);
		}

		if (isDoorKind(op.kind)) {
			const doorH = Math.max(0.1, topY - 0.01);
			if (op.kind === 'door_single') {
				const pivot = new THREE.Group();
				const hingeX = op.swingDir === 1 ? s : e;
				pivot.position.set(hingeX, 0, op.swingSide * (wall.thickness / 2));
				// Swing ajar 32 degrees
				pivot.rotation.y = op.swingDir * op.swingSide * (-0.56);
				const leafGeom = new THREE.BoxGeometry(opW, doorH, 0.042);
				const leaf = new THREE.Mesh(leafGeom, doorMat);
				leaf.position.set(op.swingDir === 1 ? opW / 2 : -opW / 2, doorH / 2, 0);
				leaf.castShadow = true;
				pivot.add(leaf);
				wallGroup.add(pivot);
			} else if (op.kind === 'door_double') {
				const halfW = opW / 2 - 0.01;
				for (const side of [-1, 1] as const) {
					const pivot = new THREE.Group();
					pivot.position.set(side === -1 ? s : e, 0, op.swingSide * (wall.thickness / 2));
					pivot.rotation.y = -side * op.swingSide * (-0.52);
					const leaf = new THREE.Mesh(new THREE.BoxGeometry(halfW, doorH, 0.04), doorMat);
					leaf.position.set(side === -1 ? halfW / 2 : -halfW / 2, doorH / 2, 0);
					leaf.castShadow = true;
					pivot.add(leaf);
					wallGroup.add(pivot);
				}
			} else if (op.kind === 'door_sliding') {
				const p1 = new THREE.Mesh(
					new THREE.BoxGeometry(opW * 0.54, doorH, 0.03),
					glassMat
				);
				p1.position.set(s + opW * 0.27, doorH / 2, -0.02);
				const p2 = new THREE.Mesh(
					new THREE.BoxGeometry(opW * 0.54, doorH, 0.03),
					glassMat
				);
				p2.position.set(e - opW * 0.27, doorH / 2, 0.02);
				wallGroup.add(p1, p2);
			}
		} else {
			// Window frame + translucent glass + mullions
			const winH = topY - sillY;
			if (winH > 0.05) {
				const midX = (s + e) / 2;
				const midY = (sillY + topY) / 2;

				// Sill ledge
				const sill = new THREE.Mesh(
					new THREE.BoxGeometry(opW + 0.04, 0.04, wall.thickness + 0.05),
					frameMat
				);
				sill.position.set(midX, sillY + 0.02, 0);
				wallGroup.add(sill);

				// Top frame bar
				const topBar = new THREE.Mesh(
					new THREE.BoxGeometry(opW, 0.04, wall.thickness * 0.6),
					frameMat
				);
				topBar.position.set(midX, topY - 0.02, 0);
				wallGroup.add(topBar);

				// Glass pane
				const glass = new THREE.Mesh(
					new THREE.BoxGeometry(opW - 0.04, winH - 0.06, 0.02),
					glassMat
				);
				glass.position.set(midX, midY, 0);
				wallGroup.add(glass);

				// Center mullion for double/casement
				if (op.kind === 'window_double' || op.kind === 'window_casement') {
					const mullion = new THREE.Mesh(
						new THREE.BoxGeometry(0.04, winH, 0.045),
						frameMat
					);
					mullion.position.set(midX, midY, 0);
					wallGroup.add(mullion);
				}
			}
		}

		cursor = Math.max(cursor, e);
	}

	if (cursor < len) {
		addWallBox(cursor, len, 0, wallH);
	}

	parent.add(wallGroup);
}

function buildFixtureMesh(fx: Fixture, isCutaway = false): THREE.Group | null {
	const sym = getSymbolById(fx.symbolId);
	// Skip 2D ceiling/electrical schematic markers in 3D cutaway so they do not float in mid-air
	if (sym?.category === 'Electrical & MEP' && (isCutaway || fx.symbolId.startsWith('elec_'))) {
		return null;
	}
	const kind = sym?.meshKind ?? 'box';
	const baseColor = fx.color || sym?.color3d || '#CBD5E1';
	const w = fx.width;
	const d = fx.depth;
	const h = fx.height;
	const elev = fx.elevation ?? 0;

	const group = new THREE.Group();
	group.position.set(fx.x, elev, fx.y);
	group.rotation.y = (-fx.rotationDeg * Math.PI) / 180;

	const box = (
		bw: number,
		bh: number,
		bd: number,
		x: number,
		y: number,
		z: number,
		color: string | number,
		opts?: { roughness?: number; metalness?: number; opacity?: number }
	) => {
		const mat = new THREE.MeshStandardMaterial({
			color,
			roughness: opts?.roughness ?? 0.72,
			metalness: opts?.metalness ?? 0.05,
			transparent: opts?.opacity !== undefined,
			opacity: opts?.opacity ?? 1
		});
		const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
		m.position.set(x, y, z);
		m.castShadow = true;
		m.receiveShadow = true;
		group.add(m);
		return m;
	};

	switch (kind) {
		case 'bed': {
			// Frame + mattress + headboard + 2 pillows
			box(w, 0.22, d, 0, 0.11, 0, '#7C5E44');
			box(w * 0.94, 0.24, d * 0.94, 0, 0.34, 0.02, '#F1F5F9');
			box(w * 0.96, 0.1, d * 0.62, 0, 0.44, d * 0.14, baseColor);
			box(w, h * 0.95, 0.09, 0, (h * 0.95) / 2, -d / 2 + 0.045, '#6B4F37');
			const pw = Math.min(0.55, w * 0.38);
			box(pw, 0.12, 0.32, -w * 0.24, 0.5, -d / 2 + 0.28, '#FFFFFF');
			box(pw, 0.12, 0.32, w * 0.24, 0.5, -d / 2 + 0.28, '#FFFFFF');
			break;
		}
		case 'sofa': {
			box(w, 0.36, d, 0, 0.18, 0, baseColor);
			box(w, h * 0.72, d * 0.24, 0, h * 0.36 + 0.12, -d / 2 + d * 0.12, baseColor);
			box(0.16, h * 0.56, d, -w / 2 + 0.08, h * 0.28 + 0.06, 0, baseColor);
			box(0.16, h * 0.56, d, w / 2 - 0.08, h * 0.28 + 0.06, 0, baseColor);
			// Seat cushion seam
			box(w - 0.36, 0.12, d * 0.7, 0, 0.41, d * 0.08, '#E2E8F0');
			break;
		}
		case 'chair': {
			box(w * 0.85, 0.08, d * 0.85, 0, 0.44, 0, baseColor);
			box(w * 0.85, h * 0.5, 0.07, 0, 0.44 + h * 0.25, -d * 0.4, baseColor);
			const legOffX = w * 0.36;
			const legOffZ = d * 0.36;
			for (const sx of [-1, 1]) {
				for (const sz of [-1, 1]) {
					box(0.05, 0.42, 0.05, sx * legOffX, 0.21, sz * legOffZ, '#5C4634');
				}
			}
			break;
		}
		case 'table_rect':
		case 'desk': {
			box(w, 0.06, d, 0, h - 0.03, 0, baseColor);
			const lx = w / 2 - 0.06;
			const lz = d / 2 - 0.06;
			for (const sx of [-1, 1]) {
				for (const sz of [-1, 1]) {
					box(0.06, h - 0.06, 0.06, sx * lx, (h - 0.06) / 2, sz * lz, '#4B5563');
				}
			}
			break;
		}
		case 'table_round': {
			const topMat = new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.6 });
			const top = new THREE.Mesh(
				new THREE.CylinderGeometry(w / 2, w / 2, 0.06, 24),
				topMat
			);
			top.position.set(0, h - 0.03, 0);
			top.castShadow = true;
			top.receiveShadow = true;
			group.add(top);

			const pedMat = new THREE.MeshStandardMaterial({ color: '#4B5563', roughness: 0.5 });
			const ped = new THREE.Mesh(
				new THREE.CylinderGeometry(0.07, 0.22, h - 0.06, 16),
				pedMat
			);
			ped.position.set(0, (h - 0.06) / 2, 0);
			ped.castShadow = true;
			group.add(ped);
			break;
		}
		case 'counter':
		case 'vanity':
		case 'sink': {
			box(w, h - 0.05, d * 0.96, 0, (h - 0.05) / 2, 0, '#E2E8F0');
			box(w + 0.02, 0.05, d, 0, h - 0.025, 0, '#F8FAFC', { roughness: 0.35 });
			if (kind === 'vanity' || kind === 'sink') {
				box(w * 0.45, 0.03, d * 0.55, 0, h + 0.005, 0, '#CBD5E1', {
					metalness: 0.4,
					roughness: 0.3
				});
			}
			break;
		}
		case 'stove': {
			box(w, h, d, 0, h / 2, 0, '#94A3B8', { metalness: 0.55, roughness: 0.35 });
			box(w, 0.14, 0.06, 0, h + 0.07, -d / 2 + 0.03, '#64748B', { metalness: 0.5 });
			const burnerMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.4 });
			for (const bx of [-w * 0.24, w * 0.24]) {
				for (const bz of [-d * 0.2, d * 0.2]) {
					const b = new THREE.Mesh(
						new THREE.CylinderGeometry(0.09, 0.09, 0.02, 16),
						burnerMat
					);
					b.position.set(bx, h + 0.01, bz);
					group.add(b);
				}
			}
			break;
		}
		case 'fridge': {
			box(w, h, d, 0, h / 2, 0, '#CBD5E1', { metalness: 0.45, roughness: 0.32 });
			// Split seam & handles
			box(w + 0.01, 0.015, 0.02, 0, h * 0.68, d / 2, '#475569');
			box(0.025, h * 0.22, 0.04, -w * 0.36, h * 0.82, d / 2 + 0.02, '#475569', {
				metalness: 0.6
			});
			box(0.025, h * 0.35, 0.04, -w * 0.36, h * 0.45, d / 2 + 0.02, '#475569', {
				metalness: 0.6
			});
			break;
		}
		case 'toilet': {
			box(w * 0.85, 0.42, d * 0.3, 0, 0.56, -d / 2 + d * 0.16, '#FFFFFF', {
				roughness: 0.25
			});
			const bowlMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.25 });
			const bowl = new THREE.Mesh(
				new THREE.CylinderGeometry(w * 0.42, w * 0.3, 0.4, 18),
				bowlMat
			);
			bowl.position.set(0, 0.2, d * 0.12);
			bowl.castShadow = true;
			group.add(bowl);
			break;
		}
		case 'tub': {
			box(w, h, d, 0, h / 2, 0, '#FFFFFF', { roughness: 0.28 });
			box(w - 0.16, h * 0.4, d - 0.16, 0, h - 0.08, 0, '#E2E8F0', { roughness: 0.35 });
			break;
		}
		case 'shower': {
			box(w, 0.08, d, 0, 0.04, 0, '#F1F5F9', { roughness: 0.4 });
			box(w, h, 0.03, 0, h / 2, d / 2 - 0.015, '#93C5FD', {
				opacity: 0.32,
				roughness: 0.1
			});
			box(0.03, h, d, w / 2 - 0.015, h / 2, 0, '#93C5FD', {
				opacity: 0.32,
				roughness: 0.1
			});
			break;
		}
		case 'stairs': {
			const maxStairH = isCutaway ? Math.min(h, 1.32) : Math.min(h, 2.6);
			const steps = Math.max(6, Math.min(14, Math.round(d / 0.28)));
			const stepD = d / steps;
			const stepH = maxStairH / steps;
			for (let i = 0; i < steps; i++) {
				const sh = stepH * (i + 1);
				box(w, sh, stepD - 0.01, 0, sh / 2, -d / 2 + stepD * (i + 0.5), '#C4A484');
			}
			break;
		}
		case 'car': {
			box(w * 0.94, 0.55, d * 0.94, 0, 0.52, 0, '#64748B', {
				metalness: 0.35,
				roughness: 0.4
			});
			box(w * 0.82, 0.48, d * 0.5, 0, 1.0, -d * 0.05, '#94A3B8', {
				metalness: 0.3,
				roughness: 0.3
			});
			const wheelMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.8 });
			for (const wx of [-w * 0.45, w * 0.45]) {
				for (const wz of [-d * 0.3, d * 0.3]) {
					const wh = new THREE.Mesh(
						new THREE.CylinderGeometry(0.32, 0.32, 0.2, 16),
						wheelMat
					);
					wh.rotation.z = Math.PI / 2;
					wh.position.set(wx, 0.32, wz);
					group.add(wh);
				}
			}
			break;
		}
		case 'plant': {
			const pot = new THREE.Mesh(
				new THREE.CylinderGeometry(w * 0.36, w * 0.25, 0.38, 14),
				new THREE.MeshStandardMaterial({ color: '#B45309', roughness: 0.8 })
			);
			pot.position.set(0, 0.19, 0);
			pot.castShadow = true;
			group.add(pot);

			const leafMat = new THREE.MeshStandardMaterial({ color: '#4D7C0F', roughness: 0.75 });
			const r = Math.min(w, d) * 0.42;
			const f1 = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), leafMat);
			f1.position.set(0, 0.58, 0);
			f1.castShadow = true;
			const f2 = new THREE.Mesh(new THREE.SphereGeometry(r * 0.72, 12, 10), leafMat);
			f2.position.set(r * 0.3, 0.78, -r * 0.2);
			group.add(f1, f2);
			break;
		}
		case 'column': {
			const col = new THREE.Mesh(
				new THREE.CylinderGeometry(w / 2, w / 2, h, 20),
				new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.65 })
			);
			col.position.set(0, h / 2, 0);
			col.castShadow = true;
			group.add(col);
			break;
		}
		default: {
			box(w, h, d, 0, h / 2, 0, baseColor);
			break;
		}
	}

	return group;
}
