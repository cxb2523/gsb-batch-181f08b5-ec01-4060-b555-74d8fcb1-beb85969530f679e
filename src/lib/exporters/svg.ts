import type {
	ArchitecturalScale,
	ComputedPlan,
	FloorPlan,
	Opening,
	Point2D,
	SheetSize,
	Wall
} from '#lib/cad/types.js';
import { formatArea, formatLength } from '#lib/cad/units.js';
import { getSymbolById } from '#lib/cad/symbols.js';
import {
	isDoorKind,
	isWindowKind,
	openingWorldGeometry,
	wallLength
} from '#lib/cad/geometry.js';

export interface SvgExportOptions {
	watermarked?: boolean;
	includeTitleBlock?: boolean;
	sheetSize?: SheetSize;
	scale?: ArchitecturalScale;
	widthPx?: number;
	heightPx?: number;
}

const DISCLAIMER_TEXT =
	'Conceptual floor plan for planning & visualization. Verify dimensions on site. Permit submission may require a licensed architect or engineer stamp.';

function safeNum(n: number): number {
	return Number.isFinite(n) ? n : 0;
}

function f(n: number): string {
	const v = safeNum(n);
	return (Math.abs(v) < 1e-6 ? 0 : v).toFixed(2);
}

function escapeXml(str: string): string {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function defaultDimensionsForSheet(sheet: SheetSize): { width: number; height: number } {
	switch (sheet) {
		case 'letter':
			return { width: 1320, height: 1020 }; // 11 x 8.5
		case 'tabloid':
			return { width: 1530, height: 990 }; // 17 x 11
		case 'arch_d':
			return { width: 1620, height: 1080 }; // 36 x 24
	}
}

function formatScaleLabel(scale: ArchitecturalScale): string {
	switch (scale) {
		case '1/4"=1\'':
			return '1/4" = 1\'-0"';
		case '3/16"=1\'':
			return '3/16" = 1\'-0"';
		case '1/8"=1\'':
			return '1/8" = 1\'-0"';
		case '1:50':
			return '1:50';
		case '1:100':
			return '1:100';
	}
}

function wrapLines(text: string, maxChars: number): string[] {
	const words = text.trim().split(/\s+/);
	const lines: string[] = [];
	let current = '';
	for (const w of words) {
		if (!current) {
			current = w;
		} else if (current.length + 1 + w.length <= maxChars) {
			current += ' ' + w;
		} else {
			lines.push(current);
			current = w;
		}
	}
	if (current) lines.push(current);
	return lines;
}

function hexPolygonPoints(cx: number, cy: number, r: number): string {
	const pts: string[] = [];
	for (let i = 0; i < 6; i++) {
		const a = (i * 60 - 30) * (Math.PI / 180);
		pts.push(`${f(cx + Math.cos(a) * r)},${f(cy + Math.sin(a) * r)}`);
	}
	return pts.join(' ');
}

/**
 * Compile a TrueDraft FloorPlan and ComputedPlan into a publication-grade Architectural Blueprint SVG.
 */
export function compilePlanToSvg(
	plan: FloorPlan,
	computed: ComputedPlan,
	opts: SvgExportOptions = {}
): string {
	const sheetSize = opts.sheetSize ?? plan.sheetSize;
	const scale = opts.scale ?? plan.scale;
	const includeTitleBlock = opts.includeTitleBlock !== false;
	const watermarked = opts.watermarked === true;

	const defaults = defaultDimensionsForSheet(sheetSize);
	const W = Math.max(480, Math.round(safeNum(opts.widthPx ?? defaults.width)));
	const H = Math.max(360, Math.round(safeNum(opts.heightPx ?? defaults.height)));

	const outerMargin = 20;
	const innerGap = 5;
	const frameX = outerMargin + innerGap;
	const frameY = outerMargin + innerGap;
	const frameW = W - (outerMargin + innerGap) * 2;
	const frameH = H - (outerMargin + innerGap) * 2;

	const titleBlockW = includeTitleBlock ? Math.max(210, Math.min(270, Math.round(frameW * 0.185))) : 0;
	const vpX = frameX;
	const vpY = frameY;
	const vpW = frameW - titleBlockW;
	const vpH = frameH;

	// Compute world-to-SVG transform with breathing room for exterior dimension chains & scale bar
	const planW = Math.max(1, safeNum(computed.bounds.width));
	const planH = Math.max(1, safeNum(computed.bounds.height));
	const padLeft = 86;
	const padRight = 86;
	const padTop = 86;
	const padBottom = 104; // space for scale bar + north arrow
	const availW = Math.max(120, vpW - padLeft - padRight);
	const availH = Math.max(120, vpH - padTop - padBottom);
	const pxPerM = Math.min(availW / planW, availH / planH);

	const drawnW = planW * pxPerM;
	const drawnH = planH * pxPerM;
	const originX = vpX + padLeft + (availW - drawnW) / 2 - computed.bounds.minX * pxPerM;
	const originY = vpY + padTop + (availH - drawnH) / 2 - computed.bounds.minY * pxPerM;

	const sx = (x: number) => originX + safeNum(x) * pxPerM;
	const sy = (y: number) => originY + safeNum(y) * pxPerM;

	const out: string[] = [];
	out.push(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">`
	);
	out.push(`<defs>`);
	out.push(
		`  <clipPath id="td-viewport-clip"><rect x="${f(vpX + 1)}" y="${f(vpY + 1)}" width="${f(vpW - 2)}" height="${f(vpH - 2)}" /></clipPath>`
	);
	out.push(`</defs>`);

	// 1. Clean white architectural sheet
	out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF" />`);

	// 2. Crisp double-line architectural frame
	out.push(
		`<rect x="${outerMargin}" y="${outerMargin}" width="${W - outerMargin * 2}" height="${H - outerMargin * 2}" fill="none" stroke="#111418" stroke-width="2.2" />`
	);
	out.push(
		`<rect x="${frameX}" y="${frameY}" width="${frameW}" height="${frameH}" fill="none" stroke="#111418" stroke-width="0.9" />`
	);

	// Subtle architectural border grid ticks along drawing frame
	out.push(`<g stroke="#9CA3AF" stroke-width="0.7">`);
	const tickStep = Math.max(60, Math.round(vpW / 12));
	for (let x = vpX + tickStep; x < vpX + vpW - 10; x += tickStep) {
		out.push(`<line x1="${f(x)}" y1="${f(vpY)}" x2="${f(x)}" y2="${f(vpY + 6)}" />`);
		out.push(`<line x1="${f(x)}" y1="${f(vpY + vpH)}" x2="${f(x)}" y2="${f(vpY + vpH - 6)}" />`);
	}
	for (let y = vpY + tickStep; y < vpY + vpH - 10; y += tickStep) {
		out.push(`<line x1="${f(vpX)}" y1="${f(y)}" x2="${f(vpX + 6)}" y2="${f(y)}" />`);
		out.push(`<line x1="${f(vpX + vpW)}" y1="${f(y)}" x2="${f(vpX + vpW - 6)}" y2="${f(y)}" />`);
	}
	out.push(`</g>`);

	// ==================== DRAWING VIEWPORT ====================
	out.push(`<g clip-path="url(#td-viewport-clip)">`);

	// Subtle faint architectural grid inside plan area
	const gridStepM = plan.units === 'imperial' ? 0.3048 * 4 : 1.0; // 4 ft or 1 m
	const gridStepPx = gridStepM * pxPerM;
	if (gridStepPx >= 18) {
		out.push(`<g stroke="#F1F3F5" stroke-width="0.6">`);
		const startGx = Math.floor((vpX - originX) / gridStepPx) * gridStepPx + originX;
		for (let x = startGx; x <= vpX + vpW; x += gridStepPx) {
			out.push(`<line x1="${f(x)}" y1="${f(vpY)}" x2="${f(x)}" y2="${f(vpY + vpH)}" />`);
		}
		const startGy = Math.floor((vpY - originY) / gridStepPx) * gridStepPx + originY;
		for (let y = startGy; y <= vpY + vpH; y += gridStepPx) {
			out.push(`<line x1="${f(vpX)}" y1="${f(y)}" x2="${f(vpX + vpW)}" y2="${f(y)}" />`);
		}
		out.push(`</g>`);
	}

	// 3. Room floor tints
	out.push(`<g id="layer-rooms">`);
	for (const room of computed.rooms) {
		if (room.polygon.length < 3) continue;
		const pts = room.polygon.map((p) => `${f(sx(p.x))},${f(sy(p.y))}`).join(' ');
		const fill = room.fillColor || '#F7F8FA';
		out.push(`<polygon points="${pts}" fill="${escapeXml(fill)}" fill-opacity="0.45" stroke="none" />`);
	}
	out.push(`</g>`);

	// 4. Fixtures (rendered under walls/doors for crisp architectural overlap)
	out.push(`<g id="layer-fixtures">`);
	for (const fix of plan.fixtures) {
		const cx = sx(fix.x);
		const cy = sy(fix.y);
		const wPx = Math.max(4, safeNum(fix.width) * pxPerM);
		const dPx = Math.max(4, safeNum(fix.depth) * pxPerM);
		const sym = getSymbolById(fix.symbolId);

		out.push(
			`<g transform="translate(${f(cx)},${f(cy)}) rotate(${f(fix.rotationDeg)})">`
		);
		if (sym?.svgPath) {
			out.push(
				`  <g transform="translate(${f(-wPx / 2)},${f(-dPx / 2)}) scale(${f(wPx / 100)},${f(dPx / 100)})" fill="#FFFFFF" stroke="#4B5563" stroke-width="2.2" vector-effect="non-scaling-stroke">`
			);
			out.push(`    ${sym.svgPath}`);
			out.push(`  </g>`);
		} else {
			out.push(
				`  <rect x="${f(-wPx / 2)}" y="${f(-dPx / 2)}" width="${f(wPx)}" height="${f(dPx)}" fill="#FFFFFF" stroke="#4B5563" stroke-width="1" />`
			);
			const lbl = fix.label || fix.symbolId;
			out.push(
				`  <text x="0" y="3" text-anchor="middle" font-size="${f(Math.min(9, Math.max(6, Math.min(wPx, dPx) * 0.25)))}" fill="#6B7280">${escapeXml(lbl)}</text>`
			);
		}
		out.push(`</g>`);
	}
	out.push(`</g>`);

	// 5. Mitered walls (dark poche fill + crisp black outlines)
	const wallMap = new Map<string, Wall>();
	for (const w of plan.walls) wallMap.set(w.id, w);

	out.push(`<g id="layer-walls">`);
	if (computed.wallPolygons.length > 0) {
		for (const wp of computed.wallPolygons) {
			const pts = wp.corners.map((p) => `${f(sx(p.x))},${f(sy(p.y))}`).join(' ');
			const fill = wp.exterior ? '#1F2937' : '#6B7280';
			out.push(
				`<polygon points="${pts}" fill="${fill}" stroke="#111418" stroke-width="${wp.exterior ? '1.3' : '0.95'}" stroke-linejoin="miter" />`
			);
		}
	} else {
		for (const w of plan.walls) {
			const len = wallLength(w);
			if (len < 1e-4) continue;
			const nx = -(w.y2 - w.y1) / len;
			const ny = (w.x2 - w.x1) / len;
			const ht = w.thickness / 2;
			const pts = [
				`${f(sx(w.x1 + nx * ht))},${f(sy(w.y1 + ny * ht))}`,
				`${f(sx(w.x2 + nx * ht))},${f(sy(w.y2 + ny * ht))}`,
				`${f(sx(w.x2 - nx * ht))},${f(sy(w.y2 - ny * ht))}`,
				`${f(sx(w.x1 - nx * ht))},${f(sy(w.y1 - ny * ht))}`
			].join(' ');
			out.push(
				`<polygon points="${pts}" fill="${w.exterior ? '#1F2937' : '#6B7280'}" stroke="#111418" stroke-width="1.1" />`
			);
		}
	}
	out.push(`</g>`);

	// 6. Openings: white wall cutouts + crisp jambs + doors (swings & circular D tags) + windows (glazing & hex W tags)
	const doorTagMap = new Map<string, string>();
	for (const item of computed.takeoff.doorSchedule) doorTagMap.set(item.openingId, item.tag);
	const windowTagMap = new Map<string, string>();
	for (const item of computed.takeoff.windowSchedule) windowTagMap.set(item.openingId, item.tag);

	out.push(`<g id="layer-openings">`);
	let doorIdx = 1;
	let winIdx = 1;

	for (const op of plan.openings) {
		const wall = wallMap.get(op.wallId);
		if (!wall) continue;
		const geom = openingWorldGeometry(wall, op);
		const ht = wall.thickness / 2;
		const cutHt = ht + 0.012; // slightly wider to cleanly erase wall stroke

		// White wall cutout polygon
		const cutPts = [
			`${f(sx(geom.start.x + geom.normal.x * cutHt))},${f(sy(geom.start.y + geom.normal.y * cutHt))}`,
			`${f(sx(geom.end.x + geom.normal.x * cutHt))},${f(sy(geom.end.y + geom.normal.y * cutHt))}`,
			`${f(sx(geom.end.x - geom.normal.x * cutHt))},${f(sy(geom.end.y - geom.normal.y * cutHt))}`,
			`${f(sx(geom.start.x - geom.normal.x * cutHt))},${f(sy(geom.start.y - geom.normal.y * cutHt))}`
		].join(' ');
		out.push(`<polygon points="${cutPts}" fill="#FFFFFF" stroke="none" />`);

		// Crisp jamb lines
		out.push(
			`<line x1="${f(sx(geom.start.x - geom.normal.x * ht))}" y1="${f(sy(geom.start.y - geom.normal.y * ht))}" x2="${f(sx(geom.start.x + geom.normal.x * ht))}" y2="${f(sy(geom.start.y + geom.normal.y * ht))}" stroke="#111418" stroke-width="1.3" />`
		);
		out.push(
			`<line x1="${f(sx(geom.end.x - geom.normal.x * ht))}" y1="${f(sy(geom.end.y - geom.normal.y * ht))}" x2="${f(sx(geom.end.x + geom.normal.x * ht))}" y2="${f(sy(geom.end.y + geom.normal.y * ht))}" stroke="#111418" stroke-width="1.3" />`
		);

		if (isDoorKind(op.kind)) {
			const tag = op.tag || doorTagMap.get(op.id) || `D${doorIdx++}`;
			const snx = geom.normal.x * op.swingSide;
			const sny = geom.normal.y * op.swingSide;

			const drawSwing = (hinge: Point2D, latch: Point2D, rMeters: number) => {
				const openTip: Point2D = {
					x: hinge.x + snx * rMeters,
					y: hinge.y + sny * rMeters
				};
				const rPx = rMeters * pxPerM;
				const cross =
					(latch.x - hinge.x) * (openTip.y - hinge.y) -
					(latch.y - hinge.y) * (openTip.x - hinge.x);
				const sweepFlag = cross >= 0 ? 1 : 0;

				// Dashed quarter-circle swing arc
				out.push(
					`<path d="M ${f(sx(latch.x))} ${f(sy(latch.y))} A ${f(rPx)} ${f(rPx)} 0 0 ${sweepFlag} ${f(sx(openTip.x))} ${f(sy(openTip.y))}" fill="none" stroke="#4B5563" stroke-width="0.9" stroke-dasharray="3.5,2.5" />`
				);
				// Crisp door leaf
				out.push(
					`<line x1="${f(sx(hinge.x))}" y1="${f(sy(hinge.y))}" x2="${f(sx(openTip.x))}" y2="${f(sy(openTip.y))}" stroke="#111418" stroke-width="2.1" stroke-linecap="round" />`
				);
			};

			if (op.kind === 'door_double') {
				const hw = geom.clampedWidth / 2;
				drawSwing(geom.start, geom.center, hw);
				drawSwing(geom.end, geom.center, hw);
			} else if (op.kind === 'door_sliding') {
				const off = ht * 0.35;
				const ux = Math.cos(geom.angleRad);
				const uy = Math.sin(geom.angleRad);
				const ov = geom.clampedWidth * 0.08;
				out.push(
					`<line x1="${f(sx(geom.start.x + geom.normal.x * off))}" y1="${f(sy(geom.start.y + geom.normal.y * off))}" x2="${f(sx(geom.center.x + ux * ov + geom.normal.x * off))}" y2="${f(sy(geom.center.y + uy * ov + geom.normal.y * off))}" stroke="#111418" stroke-width="1.8" />`
				);
				out.push(
					`<line x1="${f(sx(geom.center.x - ux * ov - geom.normal.x * off))}" y1="${f(sy(geom.center.y - uy * ov - geom.normal.y * off))}" x2="${f(sx(geom.end.x - geom.normal.x * off))}" y2="${f(sy(geom.end.y - geom.normal.y * off))}" stroke="#111418" stroke-width="1.8" />`
				);
			} else if (op.kind === 'door_pocket') {
				const ux = Math.cos(geom.angleRad);
				const uy = Math.sin(geom.angleRad);
				const dir = op.swingDir;
				const pStart = dir === 1 ? geom.start : geom.end;
				const pEnd: Point2D = {
					x: pStart.x - ux * dir * geom.clampedWidth * 0.85,
					y: pStart.y - uy * dir * geom.clampedWidth * 0.85
				};
				out.push(
					`<line x1="${f(sx(geom.start.x))}" y1="${f(sy(geom.start.y))}" x2="${f(sx(geom.end.x))}" y2="${f(sy(geom.end.y))}" stroke="#111418" stroke-width="1.6" />`
				);
				out.push(
					`<line x1="${f(sx(pStart.x))}" y1="${f(sy(pStart.y))}" x2="${f(sx(pEnd.x))}" y2="${f(sy(pEnd.y))}" stroke="#4B5563" stroke-width="1" stroke-dasharray="3,2" />`
				);
			} else if (op.kind === 'door_bifold') {
				const hinge = op.swingDir === 1 ? geom.start : geom.end;
				const latch = op.swingDir === 1 ? geom.end : geom.start;
				const peak: Point2D = {
					x: (hinge.x + latch.x) / 2 + snx * geom.clampedWidth * 0.35,
					y: (hinge.y + latch.y) / 2 + sny * geom.clampedWidth * 0.35
				};
				out.push(
					`<polyline points="${f(sx(hinge.x))},${f(sy(hinge.y))} ${f(sx(peak.x))},${f(sy(peak.y))} ${f(sx(latch.x))},${f(sy(latch.y))}" fill="none" stroke="#111418" stroke-width="1.8" />`
				);
			} else if (op.kind === 'opening_arch') {
				out.push(
					`<line x1="${f(sx(geom.start.x + geom.normal.x * ht))}" y1="${f(sy(geom.start.y + geom.normal.y * ht))}" x2="${f(sx(geom.end.x + geom.normal.x * ht))}" y2="${f(sy(geom.end.y + geom.normal.y * ht))}" stroke="#6B7280" stroke-width="0.9" stroke-dasharray="3,2" />`
				);
				out.push(
					`<line x1="${f(sx(geom.start.x - geom.normal.x * ht))}" y1="${f(sy(geom.start.y - geom.normal.y * ht))}" x2="${f(sx(geom.end.x - geom.normal.x * ht))}" y2="${f(sy(geom.end.y - geom.normal.y * ht))}" stroke="#6B7280" stroke-width="0.9" stroke-dasharray="3,2" />`
				);
			} else {
				const hinge = op.swingDir === 1 ? geom.start : geom.end;
				const latch = op.swingDir === 1 ? geom.end : geom.start;
				drawSwing(hinge, latch, geom.clampedWidth);
			}

			// Circular Door Tag badge (D1)
			const tagDist = ht + Math.max(0.24, 15 / pxPerM);
			const tcx = sx(geom.center.x + snx * tagDist);
			const tcy = sy(geom.center.y + sny * tagDist);
			out.push(`<circle cx="${f(tcx)}" cy="${f(tcy)}" r="9" fill="#FFFFFF" stroke="#111418" stroke-width="0.95" />`);
			out.push(
				`<text x="${f(tcx)}" y="${f(tcy + 3)}" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#111418">${escapeXml(tag)}</text>`
			);
		} else if (isWindowKind(op.kind)) {
			const tag = op.tag || windowTagMap.get(op.id) || `W${winIdx++}`;
			// Outer sill / header lines
			out.push(
				`<line x1="${f(sx(geom.start.x + geom.normal.x * ht))}" y1="${f(sy(geom.start.y + geom.normal.y * ht))}" x2="${f(sx(geom.end.x + geom.normal.x * ht))}" y2="${f(sy(geom.end.y + geom.normal.y * ht))}" stroke="#111418" stroke-width="1" />`
			);
			out.push(
				`<line x1="${f(sx(geom.start.x - geom.normal.x * ht))}" y1="${f(sy(geom.start.y - geom.normal.y * ht))}" x2="${f(sx(geom.end.x - geom.normal.x * ht))}" y2="${f(sy(geom.end.y - geom.normal.y * ht))}" stroke="#111418" stroke-width="1" />`
			);
			// Double glazing center lines (architectural blue-slate)
			const gOff = ht * 0.28;
			out.push(
				`<line x1="${f(sx(geom.start.x + geom.normal.x * gOff))}" y1="${f(sy(geom.start.y + geom.normal.y * gOff))}" x2="${f(sx(geom.end.x + geom.normal.x * gOff))}" y2="${f(sy(geom.end.y + geom.normal.y * gOff))}" stroke="#1D4ED8" stroke-width="1.2" />`
			);
			out.push(
				`<line x1="${f(sx(geom.start.x - geom.normal.x * gOff))}" y1="${f(sy(geom.start.y - geom.normal.y * gOff))}" x2="${f(sx(geom.end.x - geom.normal.x * gOff))}" y2="${f(sy(geom.end.y - geom.normal.y * gOff))}" stroke="#1D4ED8" stroke-width="1.2" />`
			);
			if (
				op.kind === 'window_double' ||
				op.kind === 'window_casement' ||
				op.kind === 'window_bay'
			) {
				out.push(
					`<line x1="${f(sx(geom.center.x - geom.normal.x * ht))}" y1="${f(sy(geom.center.y - geom.normal.y * ht))}" x2="${f(sx(geom.center.x + geom.normal.x * ht))}" y2="${f(sy(geom.center.y + geom.normal.y * ht))}" stroke="#111418" stroke-width="1" />`
				);
			}

			// Hexagonal Window Tag badge (W1) offset outward from plan center
			const dotOut =
				(geom.center.x - computed.bounds.centerX) * geom.normal.x +
				(geom.center.y - computed.bounds.centerY) * geom.normal.y;
			const outSign = dotOut >= 0 ? 1 : -1;
			const tagDist = ht + Math.max(0.24, 15 / pxPerM);
			const tcx = sx(geom.center.x + geom.normal.x * outSign * tagDist);
			const tcy = sy(geom.center.y + geom.normal.y * outSign * tagDist);
			out.push(
				`<polygon points="${hexPolygonPoints(tcx, tcy, 9.5)}" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="0.95" />`
			);
			out.push(
				`<text x="${f(tcx)}" y="${f(tcy + 2.8)}" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.2" font-weight="700" fill="#1D4ED8">${escapeXml(tag)}</text>`
			);
		}
	}
	out.push(`</g>`);

	// 7. Room labels & area badges
	out.push(`<g id="layer-room-labels">`);
	for (const room of computed.rooms) {
		const rcx = sx(room.centroid.x);
		const rcy = sy(room.centroid.y);
		const areaStr = formatArea(room.areaSqM, plan.units);
		out.push(
			`<text x="${f(rcx)}" y="${f(rcy - 4)}" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="11" font-weight="700" letter-spacing="0.06em" fill="#111418">${escapeXml(room.name.toUpperCase())}</text>`
		);
		out.push(
			`<text x="${f(rcx)}" y="${f(rcy + 11)}" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="500" fill="#4B5563">${escapeXml(areaStr)}</text>`
		);
	}
	out.push(`</g>`);

	// 8. Exterior overall + per-wall dimension chains & custom dimensions
	const emitSvgDimension = (
		p1: Point2D,
		p2: Point2D,
		offsetPx: number,
		label: string,
		color = '#374151'
	) => {
		const x1 = sx(p1.x);
		const y1 = sy(p1.y);
		const x2 = sx(p2.x);
		const y2 = sy(p2.y);
		const dx = x2 - x1;
		const dy = y2 - y1;
		const lenPx = Math.hypot(dx, dy);
		if (lenPx < 10) return;
		const ux = dx / lenPx;
		const uy = dy / lenPx;
		const nx = -uy;
		const ny = ux;
		const sign = offsetPx >= 0 ? 1 : -1;

		const d1x = x1 + nx * offsetPx;
		const d1y = y1 + ny * offsetPx;
		const d2x = x2 + nx * offsetPx;
		const d2y = y2 + ny * offsetPx;

		// Extension lines
		out.push(
			`<line x1="${f(x1 + nx * sign * 5)}" y1="${f(y1 + ny * sign * 5)}" x2="${f(d1x + nx * sign * 6)}" y2="${f(d1y + ny * sign * 6)}" stroke="${color}" stroke-width="0.65" />`
		);
		out.push(
			`<line x1="${f(x2 + nx * sign * 5)}" y1="${f(y2 + ny * sign * 5)}" x2="${f(d2x + nx * sign * 6)}" y2="${f(d2y + ny * sign * 6)}" stroke="${color}" stroke-width="0.65" />`
		);
		// Dimension line
		out.push(
			`<line x1="${f(d1x)}" y1="${f(d1y)}" x2="${f(d2x)}" y2="${f(d2y)}" stroke="${color}" stroke-width="0.8" />`
		);
		// 45-degree architectural tick slashes
		const tick = 4.5;
		const txv = (ux + nx) * Math.SQRT1_2 * tick;
		const tyv = (uy + ny) * Math.SQRT1_2 * tick;
		out.push(
			`<line x1="${f(d1x - txv)}" y1="${f(d1y - tyv)}" x2="${f(d1x + txv)}" y2="${f(d1y + tyv)}" stroke="${color}" stroke-width="1.35" />`
		);
		out.push(
			`<line x1="${f(d2x - txv)}" y1="${f(d2y - tyv)}" x2="${f(d2x + txv)}" y2="${f(d2y + tyv)}" stroke="${color}" stroke-width="1.35" />`
		);

		let angleDeg = Math.atan2(uy, ux) * (180 / Math.PI);
		if (angleDeg > 90) angleDeg -= 180;
		if (angleDeg < -90) angleDeg += 180;

		const mx = (d1x + d2x) / 2;
		const my = (d1y + d2y) / 2;
		const txtW = Math.max(30, label.length * 5.6 + 8);
		out.push(
			`<g transform="translate(${f(mx)},${f(my)}) rotate(${f(angleDeg)})">`
		);
		out.push(
			`  <rect x="${f(-txtW / 2)}" y="-7" width="${f(txtW)}" height="12" fill="#FFFFFF" />`
		);
		out.push(
			`  <text x="0" y="2.5" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8.5" font-weight="600" fill="${color}">${escapeXml(label)}</text>`
		);
		out.push(`</g>`);
	};

	out.push(`<g id="layer-dimensions">`);
	// Per-wall exterior dimensions
	for (const wall of plan.walls) {
		if (!wall.exterior) continue;
		const len = wallLength(wall);
		if (len < 0.4) continue;
		const midX = (wall.x1 + wall.x2) / 2;
		const midY = (wall.y1 + wall.y2) / 2;
		const ux = (wall.x2 - wall.x1) / len;
		const uy = (wall.y2 - wall.y1) / len;
		const nx = -uy;
		const ny = ux;
		const dot =
			(midX - computed.bounds.centerX) * nx + (midY - computed.bounds.centerY) * ny;
		const side = dot >= 0 ? 1 : -1;
		const offPx = side * ((wall.thickness / 2) * pxPerM + 22);
		emitSvgDimension(
			{ x: wall.x1, y: wall.y1 },
			{ x: wall.x2, y: wall.y2 },
			offPx,
			formatLength(len, plan.units)
		);
	}

	// Overall bounding dimensions (top & left outer chains)
	if (plan.walls.length > 0) {
		const b = computed.bounds;
		emitSvgDimension(
			{ x: b.minX, y: b.minY },
			{ x: b.maxX, y: b.minY },
			-46,
			formatLength(b.width, plan.units),
			'#111418'
		);
		emitSvgDimension(
			{ x: b.minX, y: b.maxY },
			{ x: b.minX, y: b.minY },
			-46,
			formatLength(b.height, plan.units),
			'#111418'
		);
	}

	// Custom dimensions
	for (const dim of plan.dimensions) {
		const len = Math.hypot(dim.x2 - dim.x1, dim.y2 - dim.y1);
		if (len < 1e-4) continue;
		emitSvgDimension(
			{ x: dim.x1, y: dim.y1 },
			{ x: dim.x2, y: dim.y2 },
			(dim.offset || 0.4) * pxPerM,
			dim.label || formatLength(len, plan.units),
			'#1D4ED8'
		);
	}
	out.push(`</g>`);

	// 9. Text annotations
	out.push(`<g id="layer-annotations">`);
	for (const ann of plan.annotations) {
		const ax = sx(ann.x);
		const ay = sy(ann.y);
		const fs = Math.max(8, Math.min(24, 11 * safeNum(ann.fontSize || 1)));
		out.push(
			`<text x="${f(ax)}" y="${f(ay)}" transform="rotate(${f(ann.rotationDeg)},${f(ax)},${f(ay)})" text-anchor="middle" font-size="${f(fs)}" font-weight="600" fill="#111418">${escapeXml(ann.text)}</text>`
		);
	}
	out.push(`</g>`);

	// 10. Graphic Scale Bar (bottom-left of viewport)
	const barY = vpY + vpH - 36;
	const barX = vpX + 26;
	const isImp = plan.units === 'imperial';
	const unitMeters = isImp ? 0.3048 : 1; // 1 ft or 1 m
	const candidates = isImp ? [1, 2, 4, 8, 10, 20] : [1, 2, 5, 10];
	let barUnits = candidates[0];
	for (const c of candidates) {
		if (c * unitMeters * pxPerM <= 200) {
			barUnits = c;
		}
	}
	const barTotalPx = Math.max(40, barUnits * unitMeters * pxPerM);
	const segPx = barTotalPx / 4;
	const unitSuffix = isImp ? "'" : 'm';

	out.push(`<g id="scale-bar">`);
	out.push(
		`<text x="${f(barX)}" y="${f(barY - 8)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8.5" font-weight="700" fill="#374151">GRAPHIC SCALE (${escapeXml(formatScaleLabel(scale))})</text>`
	);
	for (let i = 0; i < 4; i++) {
		out.push(
			`<rect x="${f(barX + i * segPx)}" y="${f(barY)}" width="${f(segPx)}" height="6" fill="${i % 2 === 0 ? '#111418' : '#FFFFFF'}" stroke="#111418" stroke-width="0.9" />`
		);
	}
	out.push(
		`<text x="${f(barX)}" y="${f(barY + 17)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8" fill="#374151">0</text>`
	);
	out.push(
		`<text x="${f(barX + barTotalPx / 2)}" y="${f(barY + 17)}" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8" fill="#374151">${f(barUnits / 2).replace(/\.00$/, '')}${unitSuffix}</text>`
	);
	out.push(
		`<text x="${f(barX + barTotalPx)}" y="${f(barY + 17)}" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8" fill="#374151">${barUnits}${unitSuffix}</text>`
	);
	out.push(`</g>`);

	// 11. Crisp Vector North Arrow (bottom-right of viewport)
	const naX = vpX + vpW - 44;
	const naY = vpY + vpH - 44;
	const northDeg = safeNum(plan.projectMeta.northAngleDeg);
	out.push(`<g id="north-arrow" transform="translate(${f(naX)},${f(naY)}) rotate(${f(northDeg)})">`);
	out.push(`  <circle cx="0" cy="0" r="18" fill="#FFFFFF" stroke="#111418" stroke-width="1.1" />`);
	out.push(`  <polygon points="0,-16 5,2 0,-2" fill="#111418" />`);
	out.push(`  <polygon points="0,-16 -5,2 0,-2" fill="#FFFFFF" stroke="#111418" stroke-width="0.9" />`);
	out.push(`  <line x1="0" y1="2" x2="0" y2="14" stroke="#111418" stroke-width="0.9" />`);
	out.push(
		`  <text x="0" y="-21" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="700" fill="#111418">N</text>`
	);
	out.push(`</g>`);

	// 12. Optional Diagonal Watermark
	if (watermarked) {
		out.push(`<g id="watermark" opacity="0.14" pointer-events="none">`);
		const wmText = 'TRUEDRAFT PREVIEW — UNLOCK AT TRUEDRAFTCAD.COM';
		for (let wy = vpY - 100; wy < vpY + vpH + 200; wy += 170) {
			for (let wx = vpX - 160; wx < vpX + vpW + 200; wx += 460) {
				out.push(
					`  <text x="${f(wx)}" y="${f(wy)}" transform="rotate(-32,${f(wx)},${f(wy)})" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="16" font-weight="700" letter-spacing="0.08em" fill="#111418">${wmText}</text>`
				);
			}
		}
		out.push(`</g>`);
	}

	out.push(`</g>`); // end clipped viewport

	// ==================== RIGHT-HAND ARCHITECTURAL TITLE BLOCK ====================
	if (includeTitleBlock) {
		const tbX = frameX + vpW;
		const tbY = frameY;
		const tbW = titleBlockW;
		const tbH = frameH;
		const pad = 14;
		const meta = plan.projectMeta;

		out.push(`<g id="title-block">`);
		out.push(
			`<rect x="${f(tbX)}" y="${f(tbY)}" width="${f(tbW)}" height="${f(tbH)}" fill="#FAFBFD" stroke="#111418" stroke-width="1.2" />`
		);

		let curY = tbY;
		const divider = (y: number) => {
			out.push(
				`<line x1="${f(tbX)}" y1="${f(y)}" x2="${f(tbX + tbW)}" y2="${f(y)}" stroke="#111418" stroke-width="0.9" />`
			);
		};

		// Brand / Firm header
		out.push(`<rect x="${f(tbX)}" y="${f(curY)}" width="${f(tbW)}" height="66" fill="#111418" />`);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 28)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="13" font-weight="700" letter-spacing="0.08em" fill="#FFFFFF">${escapeXml((meta.firmName || 'TRUEDRAFT CAD').toUpperCase())}</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 46)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8.5" letter-spacing="0.06em" fill="#9CA3AF">ARCHITECTURAL FLOOR PLAN</text>`
		);
		curY += 66;

		// Project Name & Address
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 18)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8" font-weight="700" fill="#6B7280">PROJECT</text>`
		);
		const nameLines = wrapLines(plan.name || 'Untitled Project', 22).slice(0, 2);
		nameLines.forEach((line, idx) => {
			out.push(
				`<text x="${f(tbX + pad)}" y="${f(curY + 36 + idx * 17)}" font-size="13.5" font-weight="700" fill="#111418">${escapeXml(line)}</text>`
			);
		});
		const addrLines = wrapLines(meta.address || 'Site Address TBD', 28).slice(0, 2);
		addrLines.forEach((line, idx) => {
			out.push(
				`<text x="${f(tbX + pad)}" y="${f(curY + 74 + idx * 14)}" font-size="9.5" fill="#4B5563">${escapeXml(line)}</text>`
			);
		});
		curY += 110;
		divider(curY);

		// Client & Drawn By
		const emitField = (label: string, val: string, h: number) => {
			out.push(
				`<text x="${f(tbX + pad)}" y="${f(curY + 16)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#6B7280">${escapeXml(label)}</text>`
			);
			out.push(
				`<text x="${f(tbX + pad)}" y="${f(curY + 33)}" font-size="10.5" font-weight="600" fill="#111418">${escapeXml(val || '—')}</text>`
			);
			curY += h;
			divider(curY);
		};

		emitField('CLIENT', meta.clientName || '—', 46);
		emitField('DRAWN BY', meta.drawnBy || 'TrueDraft CAD', 46);

		// Area Summary block
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 16)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#6B7280">AREA SUMMARY</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 33)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="10" font-weight="700" fill="#111418">NET: ${escapeXml(formatArea(computed.takeoff.totalNetAreaSqM, plan.units))}</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 49)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" fill="#4B5563">GROSS: ${escapeXml(formatArea(computed.takeoff.totalGrossAreaSqM, plan.units))}</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 65)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8.5" fill="#4B5563">${computed.takeoff.roomCount} ROOMS · ${computed.takeoff.doorCount} DOORS · ${computed.takeoff.windowCount} WIN</text>`
		);
		curY += 78;
		divider(curY);

		// Scale / Date / Revision grid
		const halfW = tbW / 2;
		out.push(
			`<line x1="${f(tbX + halfW)}" y1="${f(curY)}" x2="${f(tbX + halfW)}" y2="${f(curY + 92)}" stroke="#111418" stroke-width="0.9" />`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 15)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#6B7280">SCALE</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 32)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="700" fill="#111418">${escapeXml(formatScaleLabel(scale))}</text>`
		);
		out.push(
			`<text x="${f(tbX + halfW + 10)}" y="${f(curY + 15)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#6B7280">DATE</text>`
		);
		out.push(
			`<text x="${f(tbX + halfW + 10)}" y="${f(curY + 32)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9" font-weight="600" fill="#111418">${escapeXml(meta.date || new Date().toISOString().slice(0, 10))}</text>`
		);
		curY += 46;
		divider(curY);

		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 15)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#6B7280">REVISION</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(curY + 32)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="10" font-weight="700" fill="#111418">${escapeXml(meta.revision || 'A')}</text>`
		);
		out.push(
			`<text x="${f(tbX + halfW + 10)}" y="${f(curY + 15)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="7.5" font-weight="700" fill="#6B7280">UNITS</text>`
		);
		out.push(
			`<text x="${f(tbX + halfW + 10)}" y="${f(curY + 32)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="600" fill="#111418">${plan.units === 'imperial' ? 'IMPERIAL' : 'METRIC'}</text>`
		);
		curY += 46;
		divider(curY);

		// Disclaimer anchored above sheet number box
		const sheetBoxH = 74;
		const discBoxY = tbY + tbH - sheetBoxH - 96;
		if (discBoxY > curY + 8) {
			divider(discBoxY);
			const discLines = wrapLines(DISCLAIMER_TEXT, 31);
			discLines.slice(0, 6).forEach((line, idx) => {
				out.push(
					`<text x="${f(tbX + pad)}" y="${f(discBoxY + 16 + idx * 12)}" font-size="7.6" fill="#6B7280">${escapeXml(line)}</text>`
				);
			});
		}

		// Sheet Number Box at bottom
		const sheetBoxY = tbY + tbH - sheetBoxH;
		divider(sheetBoxY);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(sheetBoxY + 18)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="8" font-weight="700" fill="#6B7280">SHEET</text>`
		);
		out.push(
			`<text x="${f(tbX + tbW - pad)}" y="${f(sheetBoxY + 54)}" text-anchor="end" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="28" font-weight="700" fill="#111418">${escapeXml(meta.sheetNumber || 'A1.0')}</text>`
		);
		out.push(
			`<text x="${f(tbX + pad)}" y="${f(sheetBoxY + 54)}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="700" fill="#374151">FLOOR PLAN</text>`
		);

		out.push(`</g>`);
	}

	out.push(`</svg>`);
	return out.join('\n');
}
