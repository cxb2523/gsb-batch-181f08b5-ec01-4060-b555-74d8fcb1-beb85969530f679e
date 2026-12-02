<script lang="ts">
	import { onMount } from 'svelte';
	import * as THREE from 'three';
		import type {
			ComputedPlan,
			FloorMaterial,
			FloorPlan,
			Fixture,
			Opening,
			Wall
		} from '#lib/cad/types.js';
		import { computeAllLevels, DEFAULT_SLAB_THICKNESS_M } from '#lib/cad/levels.js';
		import { getSymbolById } from '#lib/cad/symbols.js';
		import { isDoorKind, wallAngle, wallLength } from '#lib/cad/geometry.js';
		import type { StudioStore } from './store.svelte.js';

		interface Props {
			store: StudioStore;
			onOpenExportModal?: () => void;
		}

		let { store, onOpenExportModal }: Props = $props();

		type CameraMode = 'cutaway' | 'full' | 'walkthrough';
		type StoryScope = 'all' | 'current';

		let containerEl = $state<HTMLDivElement | null>(null);
		let mode = $state<CameraMode>('cutaway');
		let storyScope = $state<StoryScope>('all');

	let renderer: THREE.WebGLRenderer | null = null;
	let scene: THREE.Scene | null = null;
	let camera: THREE.PerspectiveCamera | null = null;
	let planGroup: THREE.Group | null = null;
	let rafId = 0;

	// Cached procedural floor textures
	const floorTextures = new Map<FloorMaterial, THREE.CanvasTexture>();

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

	// ==================== PROCEDURAL FLOOR TEXTURES ====================

	function getFloorTexture(mat: FloorMaterial): THREE.CanvasTexture {
		const cached = floorTextures.get(mat);
		if (cached) return cached;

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
		floorTextures.set(mat, tex);
		return tex;
	}

	// ==================== SCENE DISPOSAL & REBUILD ====================

	function disposeGroup(group: THREE.Group): void {
		while (group.children.length > 0) {
			const child = group.children[0];
			group.remove(child);
			child.traverse((obj) => {
				if (obj instanceof THREE.Mesh) {
					obj.geometry.dispose();
					if (Array.isArray(obj.material)) {
						for (const m of obj.material) m.dispose();
					} else if (obj.material) {
						obj.material.dispose();
					}
				}
			});
		}
	}

		function buildLevelMeshes(
			targetGroup: THREE.Group,
			floorPlan: FloorPlan,
			floorComputed: ComputedPlan,
			opts: {
				yOffset: number;
				cutaway: boolean;
				addUnderSlab: boolean;
				slabThicknessM: number;
			}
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
						const mesh = new THREE.Mesh(geom, [slabTopMat.clone(), slabEdgeMat.clone()]);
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
							slabEdgeMat.clone(),
							slabEdgeMat.clone(),
							slabTopMat.clone(),
							slabTopMat.clone(),
							slabEdgeMat.clone(),
							slabEdgeMat.clone()
						]);
						mesh.position.set((minX + maxX) / 2, -slabH / 2, (minY + maxY) / 2);
						mesh.castShadow = true;
						mesh.receiveShadow = true;
						levelGroup.add(mesh);
					}
				}

				slabTopMat.dispose();
				slabEdgeMat.dispose();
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
						map: getFloorTexture(room.floorMaterial),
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

			function rebuildScene(): void {
				if (!planGroup) return;
				disposeGroup(planGroup);

				if (storyScope === 'all' && store.isMultiLevel) {
					const entries = computeAllLevels(store.plan);
					for (let i = 0; i < entries.length; i++) {
						const entry = entries[i];
						const isTopmost = i === entries.length - 1;
						buildLevelMeshes(planGroup, entry.floorPlan, entry.computed, {
							yOffset: entry.level.elevationM,
							cutaway: mode === 'cutaway' && isTopmost,
							addUnderSlab: i > 0,
							slabThicknessM: entry.level.slabThicknessM || DEFAULT_SLAB_THICKNESS_M
						});
					}
				} else {
				buildLevelMeshes(planGroup, store.plan, store.computed, {
					yOffset: 0,
					cutaway: mode === 'cutaway',
					addUnderSlab: false,
					slabThicknessM: store.activeLevel.slabThicknessM || DEFAULT_SLAB_THICKNESS_M
				});
			}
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
			const mesh = new THREE.Mesh(geom, wallMat.clone());
			mesh.position.set(startX + w / 2, bottomY + h / 2, 0);
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			wallGroup.add(mesh);

			// Clean dark architectural top cap when in cutaway mode
			if (isCutaway && Math.abs(topY - wallH) < 0.02) {
				const capGeom = new THREE.BoxGeometry(w, 0.025, wall.thickness + 0.004);
				const cap = new THREE.Mesh(capGeom, capMat.clone());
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
					const leaf = new THREE.Mesh(leafGeom, doorMat.clone());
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
						const leaf = new THREE.Mesh(
							new THREE.BoxGeometry(halfW, doorH, 0.04),
							doorMat.clone()
						);
						leaf.position.set(side === -1 ? halfW / 2 : -halfW / 2, doorH / 2, 0);
						leaf.castShadow = true;
						pivot.add(leaf);
						wallGroup.add(pivot);
					}
				} else if (op.kind === 'door_sliding') {
					const p1 = new THREE.Mesh(
						new THREE.BoxGeometry(opW * 0.54, doorH, 0.03),
						glassMat.clone()
					);
					p1.position.set(s + opW * 0.27, doorH / 2, -0.02);
					const p2 = new THREE.Mesh(
						new THREE.BoxGeometry(opW * 0.54, doorH, 0.03),
						glassMat.clone()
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
						frameMat.clone()
					);
					sill.position.set(midX, sillY + 0.02, 0);
					wallGroup.add(sill);

					// Top frame bar
					const topBar = new THREE.Mesh(
						new THREE.BoxGeometry(opW, 0.04, wall.thickness * 0.6),
						frameMat.clone()
					);
					topBar.position.set(midX, topY - 0.02, 0);
					wallGroup.add(topBar);

					// Glass pane
					const glass = new THREE.Mesh(
						new THREE.BoxGeometry(opW - 0.04, winH - 0.06, 0.02),
						glassMat.clone()
					);
					glass.position.set(midX, midY, 0);
					wallGroup.add(glass);

					// Center mullion for double/casement
					if (op.kind === 'window_double' || op.kind === 'window_casement') {
						const mullion = new THREE.Mesh(
							new THREE.BoxGeometry(0.04, winH, 0.045),
							frameMat.clone()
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

		wallMat.dispose();
		capMat.dispose();
		glassMat.dispose();
		frameMat.dispose();
		doorMat.dispose();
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
							burnerMat.clone()
						);
						b.position.set(bx, h + 0.01, bz);
						group.add(b);
					}
				}
				burnerMat.dispose();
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
							wheelMat.clone()
						);
						wh.rotation.z = Math.PI / 2;
						wh.position.set(wx, 0.32, wz);
						group.add(wh);
					}
				}
				wheelMat.dispose();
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
				const f2 = new THREE.Mesh(new THREE.SphereGeometry(r * 0.72, 12, 10), leafMat.clone());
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

	onMount(() => {
		if (!containerEl) return;

		scene = new THREE.Scene();
		scene.background = new THREE.Color('#EDF1F5');
		scene.fog = new THREE.Fog('#EDF1F5', 45, 115);

		const w = Math.max(200, containerEl.clientWidth);
		const h = Math.max(200, containerEl.clientHeight);
		camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 200);

		renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		renderer.setSize(w, h);
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFSoftShadowMap;
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		renderer.toneMappingExposure = 1.05;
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
			if (planGroup) disposeGroup(planGroup);
			for (const tex of floorTextures.values()) tex.dispose();
			floorTextures.clear();
			if (renderer) {
				renderer.dispose();
				renderer.domElement.remove();
			}
		};
	});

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
