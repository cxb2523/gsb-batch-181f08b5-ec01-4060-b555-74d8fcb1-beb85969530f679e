<script lang="ts">
	import {
		computePlan,
		isDoorKind,
		isWindowKind,
		openingWorldGeometry,
		wallLength
	} from '#lib/cad/geometry.js';
	import { getPlanLevels, levelToFloorPlan } from '#lib/cad/levels.js';
	import { getSymbolById } from '#lib/cad/symbols.js';
	import type { FloorPlan, Point2D, Wall } from '#lib/cad/types.js';
	import { formatArea, formatLength } from '#lib/cad/units.js';

	let {
		plan,
		levelId,
		width = 640,
		height = 400
	}: {
		plan: FloorPlan;
		levelId?: string;
		width?: number;
		height?: number;
	} = $props();

	function safeNum(n: number): number {
		return Number.isFinite(n) ? n : 0;
	}

	function f(n: number): string {
		const v = safeNum(n);
		return (Math.abs(v) < 1e-6 ? 0 : v).toFixed(2);
	}

	const view = $derived.by(() => {
		const levels = getPlanLevels(plan);
		const activeLevel =
			(levelId ? levels.find((l) => l.id === levelId) : undefined) ??
			levels.find((l) => l.id === plan.activeLevelId) ??
			levels[0];
		const levelPlan = levelToFloorPlan(plan, activeLevel);
		const computed = computePlan(levelPlan);

		const W = Math.max(320, Math.round(safeNum(width)));
		const H = Math.max(220, Math.round(safeNum(height)));

		// Architectural sheet frame margins
		const framePad = 10;
		const vpX = framePad;
		const vpY = framePad;
		const vpW = W - framePad * 2;
		const vpH = H - framePad * 2;

		// Extra top & left room for overall width x depth dimension chains
		const padTop = 44;
		const padLeft = 56;
		const padRight = 24;
		const padBottom = 24;

		const planW = Math.max(1, safeNum(computed.bounds.width));
		const planH = Math.max(1, safeNum(computed.bounds.height));
		const availW = Math.max(80, vpW - padLeft - padRight);
		const availH = Math.max(80, vpH - padTop - padBottom);
		const pxPerM = Math.min(availW / planW, availH / planH);

		const drawnW = planW * pxPerM;
		const drawnH = planH * pxPerM;
		const originX = vpX + padLeft + (availW - drawnW) / 2 - computed.bounds.minX * pxPerM;
		const originY = vpY + padTop + (availH - drawnH) / 2 - computed.bounds.minY * pxPerM;

		const sx = (x: number) => originX + safeNum(x) * pxPerM;
		const sy = (y: number) => originY + safeNum(y) * pxPerM;

		// Faint blueprint grid lines (4ft or 1m intervals)
		const gridStepM = levelPlan.units === 'imperial' ? 0.3048 * 4 : 1.0;
		const gridStepPx = gridStepM * pxPerM;
		const gridXs: number[] = [];
		const gridYs: number[] = [];
		if (gridStepPx >= 12) {
			const startGx = Math.floor((vpX - originX) / gridStepPx) * gridStepPx + originX;
			for (let x = startGx; x <= vpX + vpW; x += gridStepPx) {
				if (x > vpX + 1 && x < vpX + vpW - 1) gridXs.push(x);
			}
			const startGy = Math.floor((vpY - originY) / gridStepPx) * gridStepPx + originY;
			for (let y = startGy; y <= vpY + vpH; y += gridStepPx) {
				if (y > vpY + 1 && y < vpY + vpH - 1) gridYs.push(y);
			}
		}

		// Rooms with bounding box check so labels stay clean and readable
		const rooms = computed.rooms.map((room) => {
			let rMinX = Infinity;
			let rMaxX = -Infinity;
			let rMinY = Infinity;
			let rMaxY = -Infinity;
			for (const p of room.polygon) {
				if (p.x < rMinX) rMinX = p.x;
				if (p.x > rMaxX) rMaxX = p.x;
				if (p.y < rMinY) rMinY = p.y;
				if (p.y > rMaxY) rMaxY = p.y;
			}
			const boxW = Math.max(0, (rMaxX - rMinX) * pxPerM);
			const boxH = Math.max(0, (rMaxY - rMinY) * pxPerM);
			const showName = boxW >= 44 && boxH >= 24;
			const showArea = boxW >= 48 && boxH >= 34;
			const fontSize = Math.max(7.5, Math.min(10.5, boxW / 12));
			return {
				id: room.id,
				name: room.name,
				areaLabel: formatArea(room.areaSqM, levelPlan.units),
				points: room.polygon.map((p) => `${f(sx(p.x))},${f(sy(p.y))}`).join(' '),
				fill: room.fillColor || '#F7F8FA',
				cx: sx(room.centroid.x),
				cy: sy(room.centroid.y),
				showName,
				showArea,
				fontSize
			};
		});

		// Fixtures
		const fixtures = levelPlan.fixtures.map((fix) => {
			const sym = getSymbolById(fix.symbolId);
			const wPx = Math.max(4, safeNum(fix.width) * pxPerM);
			const dPx = Math.max(4, safeNum(fix.depth) * pxPerM);
			return {
				id: fix.id,
				cx: sx(fix.x),
				cy: sy(fix.y),
				rot: safeNum(fix.rotationDeg),
				wPx,
				dPx,
				svgPath: sym?.svgPath ?? null
			};
		});

		// Walls
		const wallMap = new Map<string, Wall>();
		for (const w of levelPlan.walls) wallMap.set(w.id, w);

		const walls =
			computed.wallPolygons.length > 0
				? computed.wallPolygons.map((wp) => ({
						id: wp.wallId,
						exterior: wp.exterior,
						points: wp.corners.map((p) => `${f(sx(p.x))},${f(sy(p.y))}`).join(' ')
					}))
				: levelPlan.walls
						.map((w) => {
							const len = wallLength(w);
							if (len < 1e-4) return null;
							const nx = -(w.y2 - w.y1) / len;
							const ny = (w.x2 - w.x1) / len;
							const ht = w.thickness / 2;
							return {
								id: w.id,
								exterior: w.exterior,
								points: [
									`${f(sx(w.x1 + nx * ht))},${f(sy(w.y1 + ny * ht))}`,
									`${f(sx(w.x2 + nx * ht))},${f(sy(w.y2 + ny * ht))}`,
									`${f(sx(w.x2 - nx * ht))},${f(sy(w.y2 - ny * ht))}`,
									`${f(sx(w.x1 - nx * ht))},${f(sy(w.y1 - ny * ht))}`
								].join(' ')
							};
						})
						.filter((item): item is NonNullable<typeof item> => item !== null);

		// Openings (cutouts, jambs, door swings, window glazing)
		type LineSeg = { x1: number; y1: number; x2: number; y2: number; stroke: string; width: number; dash?: string };
		type ArcSeg = { d: string; stroke: string; width: number; dash?: string };

		const openings = levelPlan.openings
			.map((op) => {
				const wall = wallMap.get(op.wallId);
				if (!wall) return null;
				const geom = openingWorldGeometry(wall, op);
				const ht = wall.thickness / 2;
				const cutHt = ht + 0.015;

				const cutPoints = [
					`${f(sx(geom.start.x + geom.normal.x * cutHt))},${f(sy(geom.start.y + geom.normal.y * cutHt))}`,
					`${f(sx(geom.end.x + geom.normal.x * cutHt))},${f(sy(geom.end.y + geom.normal.y * cutHt))}`,
					`${f(sx(geom.end.x - geom.normal.x * cutHt))},${f(sy(geom.end.y - geom.normal.y * cutHt))}`,
					`${f(sx(geom.start.x - geom.normal.x * cutHt))},${f(sy(geom.start.y - geom.normal.y * cutHt))}`
				].join(' ');

				const lines: LineSeg[] = [
					// Jambs
					{
						x1: sx(geom.start.x - geom.normal.x * ht),
						y1: sy(geom.start.y - geom.normal.y * ht),
						x2: sx(geom.start.x + geom.normal.x * ht),
						y2: sy(geom.start.y + geom.normal.y * ht),
						stroke: '#111418',
						width: 1.1
					},
					{
						x1: sx(geom.end.x - geom.normal.x * ht),
						y1: sy(geom.end.y - geom.normal.y * ht),
						x2: sx(geom.end.x + geom.normal.x * ht),
						y2: sy(geom.end.y + geom.normal.y * ht),
						stroke: '#111418',
						width: 1.1
					}
				];
				const arcs: ArcSeg[] = [];

				if (isDoorKind(op.kind)) {
					const snx = geom.normal.x * op.swingSide;
					const sny = geom.normal.y * op.swingSide;

					const addSwing = (hinge: Point2D, latch: Point2D, rMeters: number) => {
						const openTip: Point2D = {
							x: hinge.x + snx * rMeters,
							y: hinge.y + sny * rMeters
						};
						const rPx = rMeters * pxPerM;
						const cross =
							(latch.x - hinge.x) * (openTip.y - hinge.y) -
							(latch.y - hinge.y) * (openTip.x - hinge.x);
						const sweepFlag = cross >= 0 ? 1 : 0;
						arcs.push({
							d: `M ${f(sx(latch.x))} ${f(sy(latch.y))} A ${f(rPx)} ${f(rPx)} 0 0 ${sweepFlag} ${f(sx(openTip.x))} ${f(sy(openTip.y))}`,
							stroke: '#64748B',
							width: 0.8,
							dash: '2.5,2'
						});
						lines.push({
							x1: sx(hinge.x),
							y1: sy(hinge.y),
							x2: sx(openTip.x),
							y2: sy(openTip.y),
							stroke: '#111418',
							width: 1.5
						});
					};

					if (op.kind === 'door_double') {
						const hw = geom.clampedWidth / 2;
						addSwing(geom.start, geom.center, hw);
						addSwing(geom.end, geom.center, hw);
					} else if (op.kind === 'door_sliding') {
						const off = ht * 0.35;
						const ux = Math.cos(geom.angleRad);
						const uy = Math.sin(geom.angleRad);
						const ov = geom.clampedWidth * 0.08;
						lines.push({
							x1: sx(geom.start.x + geom.normal.x * off),
							y1: sy(geom.start.y + geom.normal.y * off),
							x2: sx(geom.center.x + ux * ov + geom.normal.x * off),
							y2: sy(geom.center.y + uy * ov + geom.normal.y * off),
							stroke: '#111418',
							width: 1.4
						});
						lines.push({
							x1: sx(geom.center.x - ux * ov - geom.normal.x * off),
							y1: sy(geom.center.y - uy * ov - geom.normal.y * off),
							x2: sx(geom.end.x - geom.normal.x * off),
							y2: sy(geom.end.y - geom.normal.y * off),
							stroke: '#111418',
							width: 1.4
						});
					} else if (op.kind === 'door_pocket') {
						const ux = Math.cos(geom.angleRad);
						const uy = Math.sin(geom.angleRad);
						const dir = op.swingDir;
						const pStart = dir === 1 ? geom.start : geom.end;
						const pEnd: Point2D = {
							x: pStart.x - ux * dir * geom.clampedWidth * 0.85,
							y: pStart.y - uy * dir * geom.clampedWidth * 0.85
						};
						lines.push({
							x1: sx(geom.start.x),
							y1: sy(geom.start.y),
							x2: sx(geom.end.x),
							y2: sy(geom.end.y),
							stroke: '#111418',
							width: 1.2
						});
						lines.push({
							x1: sx(pStart.x),
							y1: sy(pStart.y),
							x2: sx(pEnd.x),
							y2: sy(pEnd.y),
							stroke: '#64748B',
							width: 0.9,
							dash: '2.5,2'
						});
					} else if (op.kind === 'door_bifold') {
						const hinge = op.swingDir === 1 ? geom.start : geom.end;
						const latch = op.swingDir === 1 ? geom.end : geom.start;
						const peak: Point2D = {
							x: (hinge.x + latch.x) / 2 + snx * geom.clampedWidth * 0.35,
							y: (hinge.y + latch.y) / 2 + sny * geom.clampedWidth * 0.35
						};
						lines.push({
							x1: sx(hinge.x),
							y1: sy(hinge.y),
							x2: sx(peak.x),
							y2: sy(peak.y),
							stroke: '#111418',
							width: 1.2
						});
						lines.push({
							x1: sx(peak.x),
							y1: sy(peak.y),
							x2: sx(latch.x),
							y2: sy(latch.y),
							stroke: '#111418',
							width: 1.2
						});
					} else if (op.kind === 'opening_arch') {
						lines.push({
							x1: sx(geom.start.x),
							y1: sy(geom.start.y),
							x2: sx(geom.end.x),
							y2: sy(geom.end.y),
							stroke: '#64748B',
							width: 0.8,
							dash: '3,2'
						});
					} else {
						// door_single
						const hinge = op.swingDir === 1 ? geom.start : geom.end;
						const latch = op.swingDir === 1 ? geom.end : geom.start;
						addSwing(hinge, latch, geom.clampedWidth);
					}
				} else if (isWindowKind(op.kind)) {
					// Outer frame lines + cobalt-tinted glazing center pane
					const off = ht * 0.75;
					lines.push({
						x1: sx(geom.start.x + geom.normal.x * off),
						y1: sy(geom.start.y + geom.normal.y * off),
						x2: sx(geom.end.x + geom.normal.x * off),
						y2: sy(geom.end.y + geom.normal.y * off),
						stroke: '#111418',
						width: 0.9
					});
					lines.push({
						x1: sx(geom.start.x - geom.normal.x * off),
						y1: sy(geom.start.y - geom.normal.y * off),
						x2: sx(geom.end.x - geom.normal.x * off),
						y2: sy(geom.end.y - geom.normal.y * off),
						stroke: '#111418',
						width: 0.9
					});
					lines.push({
						x1: sx(geom.start.x),
						y1: sy(geom.start.y),
						x2: sx(geom.end.x),
						y2: sy(geom.end.y),
						stroke: '#1D4ED8',
						width: 1.4
					});
					// Center mullion tick for double/casement windows
					if (op.kind === 'window_double' || op.kind === 'window_casement') {
						lines.push({
							x1: sx(geom.center.x - geom.normal.x * off),
							y1: sy(geom.center.y - geom.normal.y * off),
							x2: sx(geom.center.x + geom.normal.x * off),
							y2: sy(geom.center.y + geom.normal.y * off),
							stroke: '#111418',
							width: 0.9
						});
					}
				}

				return { id: op.id, cutPoints, lines, arcs };
			})
			.filter((item): item is NonNullable<typeof item> => item !== null);

		// Overall exterior wall-centerline bounds (falls back to computed.bounds)
		let wMinX = Infinity;
		let wMaxX = -Infinity;
		let wMinY = Infinity;
		let wMaxY = -Infinity;
		for (const w of levelPlan.walls) {
			if (w.x1 < wMinX) wMinX = w.x1;
			if (w.x2 < wMinX) wMinX = w.x2;
			if (w.x1 > wMaxX) wMaxX = w.x1;
			if (w.x2 > wMaxX) wMaxX = w.x2;
			if (w.y1 < wMinY) wMinY = w.y1;
			if (w.y2 < wMinY) wMinY = w.y2;
			if (w.y1 > wMaxY) wMaxY = w.y1;
			if (w.y2 > wMaxY) wMaxY = w.y2;
		}
		const hasWallBounds = Number.isFinite(wMinX) && Number.isFinite(wMaxX) && wMaxX > wMinX && wMaxY > wMinY;
		const dimMinX = hasWallBounds ? wMinX : computed.bounds.minX;
		const dimMaxX = hasWallBounds ? wMaxX : computed.bounds.maxX;
		const dimMinY = hasWallBounds ? wMinY : computed.bounds.minY;
		const dimMaxY = hasWallBounds ? wMaxY : computed.bounds.maxY;

		// Overall top & left exterior dimension lines
		const minXpx = sx(dimMinX);
		const maxXpx = sx(dimMaxX);
		const minYpx = sy(dimMinY);
		const maxYpx = sy(dimMaxY);

		const topDimY = Math.max(vpY + 18, minYpx - 18);
		const leftDimX = Math.max(vpX + 24, minXpx - 18);

		const widthLabel = formatLength(dimMaxX - dimMinX, levelPlan.units);
		const heightLabel = formatLength(dimMaxY - dimMinY, levelPlan.units);

		const clipId = `td-tpl-clip-${plan.id}-${activeLevel.id}`.replace(/[^a-zA-Z0-9_-]/g, '_');

		return {
			W,
			H,
			vpX,
			vpY,
			vpW,
			vpH,
			clipId,
			gridXs,
			gridYs,
			rooms,
			fixtures,
			walls,
			openings,
			dim: {
				minXpx,
				maxXpx,
				minYpx,
				maxYpx,
				topDimY,
				leftDimX,
				widthLabel,
				heightLabel
			}
		};
	});
</script>

<svg
	class="td-preview-svg"
	viewBox="0 0 {view.W} {view.H}"
	role="img"
	aria-label="{plan.name} architectural floor plan preview"
>
	<defs>
		<clipPath id={view.clipId}>
			<rect x={view.vpX + 1} y={view.vpY + 1} width={view.vpW - 2} height={view.vpH - 2} />
		</clipPath>
	</defs>

	<!-- Architectural sheet background & hairline border -->
	<rect x="0" y="0" width={view.W} height={view.H} fill="#FFFFFF" />
	<rect
		x={view.vpX}
		y={view.vpY}
		width={view.vpW}
		height={view.vpH}
		fill="#FFFFFF"
		stroke="#DADDE2"
		stroke-width="1"
	/>

	<g clip-path="url(#{view.clipId})">
		<!-- Faint architectural blueprint grid -->
		<g stroke="#EFF2F6" stroke-width="0.75">
			{#each view.gridXs as gx}
				<line x1={f(gx)} y1={view.vpY} x2={f(gx)} y2={view.vpY + view.vpH} />
			{/each}
			{#each view.gridYs as gy}
				<line x1={view.vpX} y1={f(gy)} x2={view.vpX + view.vpW} y2={f(gy)} />
			{/each}
		</g>

		<!-- Room floor fills -->
		<g>
			{#each view.rooms as room (room.id)}
				<polygon points={room.points} fill={room.fill} fill-opacity="0.38" stroke="none" />
			{/each}
		</g>

		<!-- Fixtures & furniture footprints -->
		<g class="td-fixture-svg">
			{#each view.fixtures as fix (fix.id)}
				<g transform="translate({f(fix.cx)},{f(fix.cy)}) rotate({f(fix.rot)})">
					{#if fix.svgPath}
						<g
							transform="translate({f(-fix.wPx / 2)},{f(-fix.dPx / 2)}) scale({f(fix.wPx / 100)},{f(fix.dPx / 100)})"
							fill="#FFFFFF"
							stroke="#64748B"
							stroke-width="0.9"
						>
							{@html fix.svgPath}
						</g>
					{:else}
						<rect
							x={f(-fix.wPx / 2)}
							y={f(-fix.dPx / 2)}
							width={f(fix.wPx)}
							height={f(fix.dPx)}
							fill="#FFFFFF"
							stroke="#64748B"
							stroke-width="0.9"
						/>
					{/if}
				</g>
			{/each}
		</g>

		<!-- Exterior & interior walls with real thickness -->
		<g>
			{#each view.walls as wall (wall.id)}
				<polygon
					points={wall.points}
					fill={wall.exterior ? '#111418' : '#525B66'}
					stroke="#111418"
					stroke-width={wall.exterior ? '0.9' : '0.65'}
					stroke-linejoin="miter"
				/>
			{/each}
		</g>

		<!-- Openings: wall cutouts, door swings & window glazing -->
		<g>
			{#each view.openings as op (op.id)}
				<polygon points={op.cutPoints} fill="#FFFFFF" stroke="none" />
				{#each op.arcs as arc}
					<path
						d={arc.d}
						fill="none"
						stroke={arc.stroke}
						stroke-width={arc.width}
						stroke-dasharray={arc.dash}
					/>
				{/each}
				{#each op.lines as ln}
					<line
						x1={f(ln.x1)}
						y1={f(ln.y1)}
						x2={f(ln.x2)}
						y2={f(ln.y2)}
						stroke={ln.stroke}
						stroke-width={ln.width}
						stroke-dasharray={ln.dash}
						stroke-linecap="round"
					/>
				{/each}
			{/each}
		</g>

		<!-- Room names & computed areas -->
		<g class="td-room-labels">
			{#each view.rooms as room (room.id)}
				{#if room.showName}
					<text
						x={f(room.cx)}
						y={f(room.showArea ? room.cy - 2 : room.cy + 3)}
						text-anchor="middle"
						font-size={f(room.fontSize)}
						font-weight="600"
						fill="#111418"
						paint-order="stroke"
						stroke="#FFFFFF"
						stroke-width="2.5"
						stroke-linejoin="round"
					>
						{room.name}
					</text>
					{#if room.showArea}
						<text
							x={f(room.cx)}
							y={f(room.cy + room.fontSize + 1.5)}
							text-anchor="middle"
							font-size={f(Math.max(7, room.fontSize - 1.2))}
							class="td-svg-mono"
							fill="#4C5561"
							paint-order="stroke"
							stroke="#FFFFFF"
							stroke-width="2.5"
							stroke-linejoin="round"
						>
							{room.areaLabel}
						</text>
					{/if}
				{/if}
			{/each}
		</g>

		<!-- Overall exterior width & depth dimension lines -->
		<g class="td-dim-lines" stroke="#1D4ED8" stroke-width="0.9">
			<!-- Top horizontal overall width -->
			<line
				x1={f(view.dim.minXpx)}
				y1={f(view.dim.minYpx - 4)}
				x2={f(view.dim.minXpx)}
				y2={f(view.dim.topDimY - 4)}
				stroke="#94A3B8"
				stroke-width="0.7"
			/>
			<line
				x1={f(view.dim.maxXpx)}
				y1={f(view.dim.minYpx - 4)}
				x2={f(view.dim.maxXpx)}
				y2={f(view.dim.topDimY - 4)}
				stroke="#94A3B8"
				stroke-width="0.7"
			/>
			<line
				x1={f(view.dim.minXpx)}
				y1={f(view.dim.topDimY)}
				x2={f(view.dim.maxXpx)}
				y2={f(view.dim.topDimY)}
			/>
			<!-- Architectural 45° ticks -->
			<line
				x1={f(view.dim.minXpx - 3)}
				y1={f(view.dim.topDimY + 3)}
				x2={f(view.dim.minXpx + 3)}
				y2={f(view.dim.topDimY - 3)}
				stroke-width="1.2"
			/>
			<line
				x1={f(view.dim.maxXpx - 3)}
				y1={f(view.dim.topDimY + 3)}
				x2={f(view.dim.maxXpx + 3)}
				y2={f(view.dim.topDimY - 3)}
				stroke-width="1.2"
			/>
			<text
				x={f((view.dim.minXpx + view.dim.maxXpx) / 2)}
				y={f(view.dim.topDimY - 4.5)}
				text-anchor="middle"
				font-size="9.5"
				font-weight="600"
				stroke="none"
				fill="#1D4ED8"
				class="td-svg-mono"
			>
				{view.dim.widthLabel}
			</text>

			<!-- Left vertical overall depth -->
			<line
				x1={f(view.dim.minXpx - 4)}
				y1={f(view.dim.minYpx)}
				x2={f(view.dim.leftDimX - 4)}
				y2={f(view.dim.minYpx)}
				stroke="#94A3B8"
				stroke-width="0.7"
			/>
			<line
				x1={f(view.dim.minXpx - 4)}
				y1={f(view.dim.maxYpx)}
				x2={f(view.dim.leftDimX - 4)}
				y2={f(view.dim.maxYpx)}
				stroke="#94A3B8"
				stroke-width="0.7"
			/>
			<line
				x1={f(view.dim.leftDimX)}
				y1={f(view.dim.minYpx)}
				x2={f(view.dim.leftDimX)}
				y2={f(view.dim.maxYpx)}
			/>
			<line
				x1={f(view.dim.leftDimX - 3)}
				y1={f(view.dim.minYpx + 3)}
				x2={f(view.dim.leftDimX + 3)}
				y2={f(view.dim.minYpx - 3)}
				stroke-width="1.2"
			/>
			<line
				x1={f(view.dim.leftDimX - 3)}
				y1={f(view.dim.maxYpx + 3)}
				x2={f(view.dim.leftDimX + 3)}
				y2={f(view.dim.maxYpx - 3)}
				stroke-width="1.2"
			/>
			<text
				x={f(view.dim.leftDimX - 5)}
				y={f((view.dim.minYpx + view.dim.maxYpx) / 2)}
				text-anchor="middle"
				font-size="9.5"
				font-weight="600"
				stroke="none"
				fill="#1D4ED8"
				class="td-svg-mono"
				transform="rotate(-90 {f(view.dim.leftDimX - 5)} {f((view.dim.minYpx + view.dim.maxYpx) / 2)})"
			>
				{view.dim.heightLabel}
			</text>
		</g>
	</g>
</svg>

<style>
	.td-preview-svg {
		display: block;
		width: 100%;
		height: auto;
		font-family: var(--font-sans);
		user-select: none;
	}

	.td-svg-mono {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
	}

	.td-fixture-svg :global(*) {
		vector-effect: non-scaling-stroke;
	}
</style>
