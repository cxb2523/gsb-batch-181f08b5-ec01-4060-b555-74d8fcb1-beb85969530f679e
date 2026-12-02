import { jsPDF } from 'jspdf';
import type {
	ArchitecturalScale,
	ComputedPlan,
	FloorPlan,
	Point2D,
	SheetSize,
	Wall
} from '#lib/cad/types.js';
import {
	formatArea,
	formatLength,
	metersToFeet,
	sqMetersToSqFeet
} from '#lib/cad/units.js';
import { getSymbolById } from '#lib/cad/symbols.js';
import {
	isDoorKind,
	isWindowKind,
	openingWorldGeometry,
	wallLength
} from '#lib/cad/geometry.js';
import {
	computeAllLevels,
	computeCombinedBuildingTakeoff,
	getPlanLevels
} from '#lib/cad/levels.js';

export interface PdfExportOptions {
	watermarked?: boolean;
	includeScheduleSheet?: boolean;
	fitToSheet?: boolean;
	sheetSize?: SheetSize;
	scale?: ArchitecturalScale;
	allLevels?: boolean;
}

const DISCLAIMER_TEXT =
	'Conceptual floor plan for planning & visualization. Verify dimensions on site. Permit submission may require a licensed architect or engineer stamp.';

interface SheetSpec {
	widthIn: number;
	heightIn: number;
	label: string;
	marginIn: number;
	titleBlockW: number;
	fontScale: number;
}

const SHEET_SPECS: Record<SheetSize, SheetSpec> = {
	letter: {
		widthIn: 11,
		heightIn: 8.5,
		label: 'Letter',
		marginIn: 0.3,
		titleBlockW: 2.05,
		fontScale: 1.0
	},
	tabloid: {
		widthIn: 17,
		heightIn: 11,
		label: 'Tabloid 11×17',
		marginIn: 0.4,
		titleBlockW: 2.55,
		fontScale: 1.18
	},
	arch_d: {
		widthIn: 36,
		heightIn: 24,
		label: 'Arch D 24×36',
		marginIn: 0.55,
		titleBlockW: 3.8,
		fontScale: 1.65
	}
};

interface ScaleDef {
	scale: ArchitecturalScale;
	inPerMeter: number;
	label: string;
	family: 'imperial' | 'metric';
}

const SCALE_TABLE: Record<ArchitecturalScale, ScaleDef> = {
	'1/4"=1\'': {
		scale: '1/4"=1\'',
		inPerMeter: 0.25 / 0.3048,
		label: '1/4" = 1\'-0"',
		family: 'imperial'
	},
	'3/16"=1\'': {
		scale: '3/16"=1\'',
		inPerMeter: 0.1875 / 0.3048,
		label: '3/16" = 1\'-0"',
		family: 'imperial'
	},
	'1/8"=1\'': {
		scale: '1/8"=1\'',
		inPerMeter: 0.125 / 0.3048,
		label: '1/8" = 1\'-0"',
		family: 'imperial'
	},
	'1:50': {
		scale: '1:50',
		inPerMeter: 1000 / 50 / 25.4,
		label: '1:50',
		family: 'metric'
	},
	'1:100': {
		scale: '1:100',
		inPerMeter: 1000 / 100 / 25.4,
		label: '1:100',
		family: 'metric'
	}
};

const IMPERIAL_STEPDOWN: ArchitecturalScale[] = ['1/4"=1\'', '3/16"=1\'', '1/8"=1\''];
const METRIC_STEPDOWN: ArchitecturalScale[] = ['1:50', '1:100'];

function safeNum(n: number): number {
	return Number.isFinite(n) ? n : 0;
}

function hexToRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
	if (!hex) return fallback;
	const clean = hex.replace('#', '').trim();
	if (clean.length === 6) {
		const r = parseInt(clean.slice(0, 2), 16);
		const g = parseInt(clean.slice(2, 4), 16);
		const b = parseInt(clean.slice(4, 6), 16);
		if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
			return [r, g, b];
		}
	}
	return fallback;
}

/** Blend a room color strongly toward white so PDF floor fills stay subtle & clean */
function tintTowardWhite(rgb: [number, number, number], strength = 0.22): [number, number, number] {
	return [
		Math.round(255 - (255 - rgb[0]) * strength),
		Math.round(255 - (255 - rgb[1]) * strength),
		Math.round(255 - (255 - rgb[2]) * strength)
	];
}

function drawPolygon(
	pdf: jsPDF,
	pts: Point2D[],
	style: 'F' | 'S' | 'FD'
): void {
	if (pts.length < 3) return;
	const segs: [number, number][] = [];
	for (let i = 1; i < pts.length; i++) {
		segs.push([safeNum(pts[i].x - pts[i - 1].x), safeNum(pts[i].y - pts[i - 1].y)]);
	}
	pdf.lines(segs, safeNum(pts[0].x), safeNum(pts[0].y), [1, 1], style, true);
}

function drawFrameAndTitleBlock(
	pdf: jsPDF,
	spec: SheetSpec,
	plan: FloorPlan,
	computed: ComputedPlan,
	sheetNumber: string,
	sheetTitle: string,
	actualScaleLabel: string
): { vpX: number; vpY: number; vpW: number; vpH: number } {
	const W = spec.widthIn;
	const H = spec.heightIn;
	const m = spec.marginIn;
	const gap = 0.055;
	const fs = spec.fontScale;

	// Outer & inner double-line architectural frame
	pdf.setDrawColor(17, 20, 24);
	pdf.setLineWidth(0.022);
	pdf.rect(m, m, W - m * 2, H - m * 2, 'S');
	pdf.setLineWidth(0.008);
	const fx = m + gap;
	const fy = m + gap;
	const fw = W - (m + gap) * 2;
	const fh = H - (m + gap) * 2;
	pdf.rect(fx, fy, fw, fh, 'S');

	// Right-hand title block
	const tbW = spec.titleBlockW;
	const tbX = fx + fw - tbW;
	const tbY = fy;
	const tbH = fh;
	const pad = 0.14 * fs;
	const meta = plan.projectMeta;

	pdf.setFillColor(250, 251, 253);
	pdf.setDrawColor(17, 20, 24);
	pdf.setLineWidth(0.012);
	pdf.rect(tbX, tbY, tbW, tbH, 'FD');

	const hline = (y: number) => {
		pdf.setDrawColor(17, 20, 24);
		pdf.setLineWidth(0.008);
		pdf.line(tbX, y, tbX + tbW, y);
	};

	let curY = tbY;

	// Firm / Brand header bar
	const headerH = 0.62 * fs;
	pdf.setFillColor(17, 20, 24);
	pdf.rect(tbX, curY, tbW, headerH, 'F');
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(9.5 * fs);
	pdf.setTextColor(255, 255, 255);
	pdf.text((meta.firmName || 'TRUEDRAFT CAD').toUpperCase(), tbX + pad, curY + 0.27 * fs, {
		maxWidth: tbW - pad * 2
	});
	pdf.setFont('courier', 'normal');
	pdf.setFontSize(6.5 * fs);
	pdf.setTextColor(175, 184, 196);
	pdf.text(sheetTitle.toUpperCase(), tbX + pad, curY + 0.46 * fs, {
		maxWidth: tbW - pad * 2
	});
	curY += headerH;

	// Project Name & Address
	const projH = 1.05 * fs;
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6.2 * fs);
	pdf.setTextColor(107, 114, 128);
	pdf.text('PROJECT', tbX + pad, curY + 0.17 * fs);
	pdf.setFont('helvetica', 'bold');
	pdf.setFontSize(10 * fs);
	pdf.setTextColor(17, 20, 24);
	const nameLines = pdf.splitTextToSize(plan.name || 'Untitled Project', tbW - pad * 2) as string[];
	pdf.text(nameLines.slice(0, 2), tbX + pad, curY + 0.35 * fs);

	pdf.setFont('helvetica', 'normal');
	pdf.setFontSize(7.5 * fs);
	pdf.setTextColor(75, 85, 99);
	const addrLines = pdf.splitTextToSize(meta.address || 'Site Address TBD', tbW - pad * 2) as string[];
	pdf.text(addrLines.slice(0, 2), tbX + pad, curY + 0.72 * fs);
	curY += projH;
	hline(curY);

	// Client & Drawn By
	const emitRow = (label: string, val: string, rowH: number) => {
		pdf.setFont('courier', 'bold');
		pdf.setFontSize(6 * fs);
		pdf.setTextColor(107, 114, 128);
		pdf.text(label, tbX + pad, curY + 0.15 * fs);
		pdf.setFont('helvetica', 'bold');
		pdf.setFontSize(8 * fs);
		pdf.setTextColor(17, 20, 24);
		pdf.text(val || '—', tbX + pad, curY + 0.33 * fs, { maxWidth: tbW - pad * 2 });
		curY += rowH;
		hline(curY);
	};

	emitRow('CLIENT', meta.clientName || '—', 0.46 * fs);
	emitRow('DRAWN BY', meta.drawnBy || 'TrueDraft CAD', 0.46 * fs);

	// Area Summary
	const areaH = 0.76 * fs;
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6 * fs);
	pdf.setTextColor(107, 114, 128);
	pdf.text('AREA SUMMARY', tbX + pad, curY + 0.15 * fs);
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(7.8 * fs);
	pdf.setTextColor(17, 20, 24);
	pdf.text(`NET:   ${formatArea(computed.takeoff.totalNetAreaSqM, plan.units)}`, tbX + pad, curY + 0.34 * fs);
	pdf.setFont('courier', 'normal');
	pdf.setFontSize(7.2 * fs);
	pdf.setTextColor(75, 85, 99);
	pdf.text(`GROSS: ${formatArea(computed.takeoff.totalGrossAreaSqM, plan.units)}`, tbX + pad, curY + 0.5 * fs);
	pdf.setFontSize(6.5 * fs);
	pdf.text(
		`${computed.takeoff.roomCount} RMS · ${computed.takeoff.doorCount} DOORS · ${computed.takeoff.windowCount} WIN`,
		tbX + pad,
		curY + 0.65 * fs
	);
	curY += areaH;
	hline(curY);

	// Scale
	emitRow('SCALE', actualScaleLabel, 0.48 * fs);

	// Date & Revision 2-column row
	const metaRowH = 0.46 * fs;
	const midX = tbX + tbW * 0.56;
	pdf.setDrawColor(17, 20, 24);
	pdf.setLineWidth(0.008);
	pdf.line(midX, curY, midX, curY + metaRowH);

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6 * fs);
	pdf.setTextColor(107, 114, 128);
	pdf.text('DATE', tbX + pad, curY + 0.15 * fs);
	pdf.text('REV', midX + pad * 0.6, curY + 0.15 * fs);

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(7.5 * fs);
	pdf.setTextColor(17, 20, 24);
	pdf.text(meta.date || new Date().toISOString().slice(0, 10), tbX + pad, curY + 0.33 * fs);
	pdf.text(meta.revision || 'A', midX + pad * 0.6, curY + 0.33 * fs);
	curY += metaRowH;
	hline(curY);

	// Disclaimer above Sheet Number box
	const sheetBoxH = 0.76 * fs;
	const discH = 0.92 * fs;
	const discY = tbY + tbH - sheetBoxH - discH;
	if (discY > curY + 0.1) {
		hline(discY);
		pdf.setFont('helvetica', 'normal');
		pdf.setFontSize(5.8 * fs);
		pdf.setTextColor(107, 114, 128);
		const discLines = pdf.splitTextToSize(DISCLAIMER_TEXT, tbW - pad * 2) as string[];
		pdf.text(discLines.slice(0, 6), tbX + pad, discY + 0.16 * fs);
	}

	// Sheet Number Box at bottom
	const sheetBoxY = tbY + tbH - sheetBoxH;
	hline(sheetBoxY);
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6.5 * fs);
	pdf.setTextColor(107, 114, 128);
	pdf.text('SHEET', tbX + pad, sheetBoxY + 0.19 * fs);

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(22 * fs);
	pdf.setTextColor(17, 20, 24);
	pdf.text(sheetNumber, tbX + tbW - pad, sheetBoxY + 0.56 * fs, { align: 'right' });

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6.8 * fs);
	pdf.setTextColor(55, 65, 81);
	pdf.text(sheetTitle.toUpperCase(), tbX + pad, sheetBoxY + 0.56 * fs);

	return { vpX: fx, vpY: fy, vpW: fw - tbW, vpH: fh };
}

function drawWatermark(pdf: jsPDF, vpX: number, vpY: number, vpW: number, vpH: number, fontScale: number): void {
	pdf.saveGraphicsState();
	// Try to set low opacity if GState is available; fall back to light gray text
	try {
		const gStateCtor = (pdf as unknown as { GState?: new (opts: { opacity: number }) => unknown }).GState;
		if (gStateCtor) {
			pdf.setGState(new gStateCtor({ opacity: 0.14 }));
			pdf.setTextColor(17, 20, 24);
		} else {
			pdf.setTextColor(215, 219, 224);
		}
	} catch {
		pdf.setTextColor(215, 219, 224);
	}

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(13 * fontScale);
	const wm = 'TRUEDRAFT PREVIEW — UNLOCK AT TRUEDRAFTCAD.COM';
	const stepX = 4.2 * fontScale;
	const stepY = 2.0 * fontScale;
	for (let y = vpY + 1.0; y < vpY + vpH - 0.3; y += stepY) {
		for (let x = vpX + 0.4; x < vpX + vpW - 0.8; x += stepX) {
			pdf.text(wm, x, y, { angle: 30 });
		}
	}
	pdf.restoreGraphicsState();
}

function resolveScale(
	requested: ArchitecturalScale,
	fitToSheet: boolean,
	planW: number,
	planH: number,
	availW: number,
	availH: number,
	sheetLabel: string
): { inPerMeter: number; actualScaleLabel: string; scaleFitted: boolean } {
	const safePlanW = Math.max(0.5, safeNum(planW));
	const safePlanH = Math.max(0.5, safeNum(planH));
	const maxFitInPerM = Math.min(availW / safePlanW, availH / safePlanH);

	if (fitToSheet) {
		return {
			inPerMeter: maxFitInPerM,
			actualScaleLabel: `NTS (Fitted to ${sheetLabel})`,
			scaleFitted: true
		};
	}

	const reqDef = SCALE_TABLE[requested] ?? SCALE_TABLE['1/4"=1\''];
	if (safePlanW * reqDef.inPerMeter <= availW + 1e-4 && safePlanH * reqDef.inPerMeter <= availH + 1e-4) {
		return {
			inPerMeter: reqDef.inPerMeter,
			actualScaleLabel: reqDef.label,
			scaleFitted: false
		};
	}

	// Step down through smaller standard architectural scales in the same unit family
	const ladder = reqDef.family === 'imperial' ? IMPERIAL_STEPDOWN : METRIC_STEPDOWN;
	for (const candidate of ladder) {
		const def = SCALE_TABLE[candidate];
		if (def.inPerMeter >= reqDef.inPerMeter) continue;
		if (safePlanW * def.inPerMeter <= availW + 1e-4 && safePlanH * def.inPerMeter <= availH + 1e-4) {
			return {
				inPerMeter: def.inPerMeter,
				actualScaleLabel: `${def.label} (Auto-fitted to ${sheetLabel})`,
				scaleFitted: true
			};
		}
	}

	return {
		inPerMeter: maxFitInPerM,
		actualScaleLabel: `NTS (Auto-fitted to ${sheetLabel})`,
		scaleFitted: true
	};
}

function drawScheduleTable(
	pdf: jsPDF,
	x: number,
	y: number,
	width: number,
	title: string,
	headers: string[],
	colFractions: number[],
	rows: string[][],
	fontScale: number
): number {
	const headerBarH = 0.24 * fontScale;
	const colHeaderH = 0.21 * fontScale;
	const rowH = 0.195 * fontScale;
	const padX = 0.06 * fontScale;

	// Section title bar
	pdf.setFillColor(17, 20, 24);
	pdf.rect(x, y, width, headerBarH, 'F');
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(7.5 * fontScale);
	pdf.setTextColor(255, 255, 255);
	pdf.text(title.toUpperCase(), x + padX, y + headerBarH * 0.67);

	let curY = y + headerBarH;

	// Column headers
	pdf.setFillColor(238, 241, 245);
	pdf.setDrawColor(180, 188, 198);
	pdf.setLineWidth(0.006);
	pdf.rect(x, curY, width, colHeaderH, 'FD');

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6.6 * fontScale);
	pdf.setTextColor(31, 41, 55);

	let cx = x;
	for (let i = 0; i < headers.length; i++) {
		const cw = width * colFractions[i];
		pdf.text(headers[i].toUpperCase(), cx + padX, curY + colHeaderH * 0.68, {
			maxWidth: cw - padX * 1.5
		});
		cx += cw;
	}
	curY += colHeaderH;

	// Rows
	const effectiveRows = rows.length > 0 ? rows : [headers.map((_, idx) => (idx === 0 ? 'None' : '—'))];
	pdf.setFont('helvetica', 'normal');
	pdf.setFontSize(6.8 * fontScale);

	for (let r = 0; r < effectiveRows.length; r++) {
		const isTotal = effectiveRows[r][0]?.toUpperCase().startsWith('TOTAL');
		if (isTotal) {
			pdf.setFillColor(243, 244, 246);
			pdf.rect(x, curY, width, rowH, 'F');
			pdf.setFont('helvetica', 'bold');
		} else if (r % 2 === 1) {
			pdf.setFillColor(250, 251, 252);
			pdf.rect(x, curY, width, rowH, 'F');
			pdf.setFont('helvetica', 'normal');
		} else {
			pdf.setFont('helvetica', 'normal');
		}

		pdf.setDrawColor(215, 220, 226);
		pdf.setLineWidth(0.005);
		pdf.line(x, curY + rowH, x + width, curY + rowH);

		pdf.setTextColor(17, 20, 24);
		let rx = x;
		for (let i = 0; i < headers.length; i++) {
			const cw = width * colFractions[i];
			const cell = effectiveRows[r][i] ?? '';
			pdf.text(cell, rx + padX, curY + rowH * 0.68, { maxWidth: cw - padX * 1.5 });
			rx += cw;
		}
		curY += rowH;
	}

	// Outer table border
	pdf.setDrawColor(17, 20, 24);
	pdf.setLineWidth(0.008);
	pdf.rect(x, y, width, curY - y, 'S');

	return curY;
}

function drawFloorPlanSheet(
	pdf: jsPDF,
	spec: SheetSpec,
	plan: FloorPlan,
	computed: ComputedPlan,
	sheetNumber: string,
	sheetTitle: string,
	inPerMeter: number,
	actualScaleLabel: string,
	watermarked: boolean,
	padX: number,
	padTop: number,
	availW: number,
	availH: number
): void {
	const fs = spec.fontScale;
	const vp = drawFrameAndTitleBlock(
		pdf,
		spec,
		plan,
		computed,
		sheetNumber,
		sheetTitle,
		actualScaleLabel
	);

	const drawnW = safeNum(computed.bounds.width) * inPerMeter;
	const drawnH = safeNum(computed.bounds.height) * inPerMeter;
	const originX = vp.vpX + padX + (availW - drawnW) / 2 - computed.bounds.minX * inPerMeter;
	const originY = vp.vpY + padTop + (availH - drawnH) / 2 - computed.bounds.minY * inPerMeter;

	const px = (x: number) => originX + safeNum(x) * inPerMeter;
	const py = (y: number) => originY + safeNum(y) * inPerMeter;

	// 1. Subtle room floor shading
	for (const room of computed.rooms) {
		if (room.polygon.length < 3) continue;
		const rgb = tintTowardWhite(hexToRgb(room.fillColor, [242, 245, 249]), 0.25);
		pdf.setFillColor(rgb[0], rgb[1], rgb[2]);
		drawPolygon(
			pdf,
			room.polygon.map((p) => ({ x: px(p.x), y: py(p.y) })),
			'F'
		);
	}

	// 2. Rotated fixture linework
	for (const fix of plan.fixtures) {
		const rad = (safeNum(fix.rotationDeg) * Math.PI) / 180;
		const cos = Math.cos(rad);
		const sin = Math.sin(rad);
		const hw = safeNum(fix.width) / 2;
		const hd = safeNum(fix.depth) / 2;
		const rot = (lx: number, ly: number): Point2D => ({
			x: px(fix.x + lx * cos - ly * sin),
			y: py(fix.y + lx * sin + ly * cos)
		});

		const corners = [rot(-hw, -hd), rot(hw, -hd), rot(hw, hd), rot(-hw, hd)];
		pdf.setFillColor(255, 255, 255);
		pdf.setDrawColor(107, 114, 128);
		pdf.setLineWidth(0.007);
		drawPolygon(pdf, corners, 'FD');

		// Subtle front-edge architectural indicator line
		const f1 = rot(-hw * 0.78, -hd * 0.7);
		const f2 = rot(hw * 0.78, -hd * 0.7);
		pdf.setDrawColor(156, 163, 175);
		pdf.setLineWidth(0.005);
		pdf.line(f1.x, f1.y, f2.x, f2.y);

		const sym = getSymbolById(fix.symbolId);
		const label = fix.label || sym?.name || '';
		if (label && Math.min(fix.width, fix.depth) * inPerMeter >= 0.22) {
			pdf.setFont('helvetica', 'normal');
			pdf.setFontSize(Math.min(6 * fs, Math.max(4.2, Math.min(fix.width, fix.depth) * inPerMeter * 14)));
			pdf.setTextColor(107, 114, 128);
			pdf.text(label, px(fix.x), py(fix.y), { align: 'center', baseline: 'middle' });
		}
	}

	// 3. Mitered walls with dark architectural poche
	const wallMap = new Map<string, Wall>();
	for (const w of plan.walls) wallMap.set(w.id, w);

	if (computed.wallPolygons.length > 0) {
		for (const wp of computed.wallPolygons) {
			if (wp.exterior) {
				pdf.setFillColor(31, 41, 55);
				pdf.setLineWidth(0.011);
			} else {
				pdf.setFillColor(107, 114, 128);
				pdf.setLineWidth(0.008);
			}
			pdf.setDrawColor(17, 20, 24);
			drawPolygon(
				pdf,
				wp.corners.map((p) => ({ x: px(p.x), y: py(p.y) })),
				'FD'
			);
		}
	} else {
		for (const w of plan.walls) {
			const len = wallLength(w);
			if (len < 1e-4) continue;
			const nx = -(w.y2 - w.y1) / len;
			const ny = (w.x2 - w.x1) / len;
			const ht = w.thickness / 2;
			pdf.setFillColor(w.exterior ? 31 : 107, w.exterior ? 41 : 114, w.exterior ? 55 : 128);
			pdf.setDrawColor(17, 20, 24);
			pdf.setLineWidth(0.009);
			drawPolygon(
				pdf,
				[
					{ x: px(w.x1 + nx * ht), y: py(w.y1 + ny * ht) },
					{ x: px(w.x2 + nx * ht), y: py(w.y2 + ny * ht) },
					{ x: px(w.x2 - nx * ht), y: py(w.y2 - ny * ht) },
					{ x: px(w.x1 - nx * ht), y: py(w.y1 - ny * ht) }
				],
				'FD'
			);
		}
	}

	// 4. Doors & Windows (white cutouts, jambs, vector swing arcs, glazing, tags)
	const doorTagMap = new Map<string, string>();
	for (const item of computed.takeoff.doorSchedule) doorTagMap.set(item.openingId, item.tag);
	const windowTagMap = new Map<string, string>();
	for (const item of computed.takeoff.windowSchedule) windowTagMap.set(item.openingId, item.tag);

	let doorFallback = 1;
	let winFallback = 1;

	for (const op of plan.openings) {
		const wall = wallMap.get(op.wallId);
		if (!wall) continue;
		const geom = openingWorldGeometry(wall, op);
		const ht = wall.thickness / 2;
		const cutHt = ht + 0.014;

		// White cutout clearing the wall fill
		pdf.setFillColor(255, 255, 255);
		drawPolygon(
			pdf,
			[
				{ x: px(geom.start.x + geom.normal.x * cutHt), y: py(geom.start.y + geom.normal.y * cutHt) },
				{ x: px(geom.end.x + geom.normal.x * cutHt), y: py(geom.end.y + geom.normal.y * cutHt) },
				{ x: px(geom.end.x - geom.normal.x * cutHt), y: py(geom.end.y - geom.normal.y * cutHt) },
				{ x: px(geom.start.x - geom.normal.x * cutHt), y: py(geom.start.y - geom.normal.y * cutHt) }
			],
			'F'
		);

		// Crisp jamb lines
		pdf.setDrawColor(17, 20, 24);
		pdf.setLineWidth(0.011);
		pdf.line(
			px(geom.start.x - geom.normal.x * ht),
			py(geom.start.y - geom.normal.y * ht),
			px(geom.start.x + geom.normal.x * ht),
			py(geom.start.y + geom.normal.y * ht)
		);
		pdf.line(
			px(geom.end.x - geom.normal.x * ht),
			py(geom.end.y - geom.normal.y * ht),
			px(geom.end.x + geom.normal.x * ht),
			py(geom.end.y + geom.normal.y * ht)
		);

		if (isDoorKind(op.kind)) {
			const tag = op.tag || doorTagMap.get(op.id) || `D${doorFallback++}`;
			const snx = geom.normal.x * op.swingSide;
			const sny = geom.normal.y * op.swingSide;

			const drawDoorSwing = (hinge: Point2D, latch: Point2D, radiusM: number) => {
				const openTip: Point2D = {
					x: hinge.x + snx * radiusM,
					y: hinge.y + sny * radiusM
				};

				// Dashed 16-segment vector quarter-circle arc
				const a0 = Math.atan2(latch.y - hinge.y, latch.x - hinge.x);
				const a1 = Math.atan2(openTip.y - hinge.y, openTip.x - hinge.x);
				let delta = a1 - a0;
				while (delta > Math.PI) delta -= Math.PI * 2;
				while (delta < -Math.PI) delta += Math.PI * 2;

				const steps = 16;
				pdf.setDrawColor(75, 85, 99);
				pdf.setLineWidth(0.007);
				pdf.setLineDashPattern([0.035, 0.025], 0);
				for (let s = 0; s < steps; s++) {
					const t0 = a0 + (delta * s) / steps;
					const t1 = a0 + (delta * (s + 1)) / steps;
					pdf.line(
						px(hinge.x + Math.cos(t0) * radiusM),
						py(hinge.y + Math.sin(t0) * radiusM),
						px(hinge.x + Math.cos(t1) * radiusM),
						py(hinge.y + Math.sin(t1) * radiusM)
					);
				}
				pdf.setLineDashPattern([], 0);

				// Crisp solid door leaf
				pdf.setDrawColor(17, 20, 24);
				pdf.setLineWidth(0.017);
				pdf.line(px(hinge.x), py(hinge.y), px(openTip.x), py(openTip.y));
			};

			if (op.kind === 'door_double') {
				const hw = geom.clampedWidth / 2;
				drawDoorSwing(geom.start, geom.center, hw);
				drawDoorSwing(geom.end, geom.center, hw);
			} else if (op.kind === 'door_sliding') {
				const off = ht * 0.35;
				const ux = Math.cos(geom.angleRad);
				const uy = Math.sin(geom.angleRad);
				const ov = geom.clampedWidth * 0.08;
				pdf.setDrawColor(17, 20, 24);
				pdf.setLineWidth(0.014);
				pdf.line(
					px(geom.start.x + geom.normal.x * off),
					py(geom.start.y + geom.normal.y * off),
					px(geom.center.x + ux * ov + geom.normal.x * off),
					py(geom.center.y + uy * ov + geom.normal.y * off)
				);
				pdf.line(
					px(geom.center.x - ux * ov - geom.normal.x * off),
					py(geom.center.y - uy * ov - geom.normal.y * off),
					px(geom.end.x - geom.normal.x * off),
					py(geom.end.y - geom.normal.y * off)
				);
			} else if (op.kind === 'door_pocket') {
				pdf.setDrawColor(17, 20, 24);
				pdf.setLineWidth(0.013);
				pdf.line(px(geom.start.x), py(geom.start.y), px(geom.end.x), py(geom.end.y));
			} else if (op.kind === 'door_bifold') {
				const hinge = op.swingDir === 1 ? geom.start : geom.end;
				const latch = op.swingDir === 1 ? geom.end : geom.start;
				const peak: Point2D = {
					x: (hinge.x + latch.x) / 2 + snx * geom.clampedWidth * 0.35,
					y: (hinge.y + latch.y) / 2 + sny * geom.clampedWidth * 0.35
				};
				pdf.setDrawColor(17, 20, 24);
				pdf.setLineWidth(0.014);
				pdf.line(px(hinge.x), py(hinge.y), px(peak.x), py(peak.y));
				pdf.line(px(peak.x), py(peak.y), px(latch.x), py(latch.y));
			} else if (op.kind === 'opening_arch') {
				pdf.setDrawColor(107, 114, 128);
				pdf.setLineWidth(0.007);
				pdf.setLineDashPattern([0.03, 0.02], 0);
				pdf.line(
					px(geom.start.x + geom.normal.x * ht),
					py(geom.start.y + geom.normal.y * ht),
					px(geom.end.x + geom.normal.x * ht),
					py(geom.end.y + geom.normal.y * ht)
				);
				pdf.line(
					px(geom.start.x - geom.normal.x * ht),
					py(geom.start.y - geom.normal.y * ht),
					px(geom.end.x - geom.normal.x * ht),
					py(geom.end.y - geom.normal.y * ht)
				);
				pdf.setLineDashPattern([], 0);
			} else {
				const hinge = op.swingDir === 1 ? geom.start : geom.end;
				const latch = op.swingDir === 1 ? geom.end : geom.start;
				drawDoorSwing(hinge, latch, geom.clampedWidth);
			}

			// Circular Door Tag (D1)
			const tagR = 0.08 * fs;
			const tagDistIn = ht * inPerMeter + tagR + 0.06 * fs;
			const tcx = px(geom.center.x) + snx * tagDistIn;
			const tcy = py(geom.center.y) + sny * tagDistIn;
			pdf.setFillColor(255, 255, 255);
			pdf.setDrawColor(17, 20, 24);
			pdf.setLineWidth(0.008);
			pdf.circle(tcx, tcy, tagR, 'FD');
			pdf.setFont('courier', 'bold');
			pdf.setFontSize(5.5 * fs);
			pdf.setTextColor(17, 20, 24);
			pdf.text(tag, tcx, tcy, { align: 'center', baseline: 'middle' });
		} else if (isWindowKind(op.kind)) {
			const tag = op.tag || windowTagMap.get(op.id) || `W${winFallback++}`;
			// Outer sill / header lines
			pdf.setDrawColor(17, 20, 24);
			pdf.setLineWidth(0.008);
			pdf.line(
				px(geom.start.x + geom.normal.x * ht),
				py(geom.start.y + geom.normal.y * ht),
				px(geom.end.x + geom.normal.x * ht),
				py(geom.end.y + geom.normal.y * ht)
			);
			pdf.line(
				px(geom.start.x - geom.normal.x * ht),
				py(geom.start.y - geom.normal.y * ht),
				px(geom.end.x - geom.normal.x * ht),
				py(geom.end.y - geom.normal.y * ht)
			);
			// Double glazing center lines
			const gOff = ht * 0.28;
			pdf.setDrawColor(29, 78, 216);
			pdf.setLineWidth(0.01);
			pdf.line(
				px(geom.start.x + geom.normal.x * gOff),
				py(geom.start.y + geom.normal.y * gOff),
				px(geom.end.x + geom.normal.x * gOff),
				py(geom.end.y + geom.normal.y * gOff)
			);
			pdf.line(
				px(geom.start.x - geom.normal.x * gOff),
				py(geom.start.y - geom.normal.y * gOff),
				px(geom.end.x - geom.normal.x * gOff),
				py(geom.end.y - geom.normal.y * gOff)
			);

			// Hexagonal Window Tag (W1)
			const dotOut =
				(geom.center.x - computed.bounds.centerX) * geom.normal.x +
				(geom.center.y - computed.bounds.centerY) * geom.normal.y;
			const outSign = dotOut >= 0 ? 1 : -1;
			const hexR = 0.085 * fs;
			const tagDistIn = ht * inPerMeter + hexR + 0.06 * fs;
			const tcx = px(geom.center.x) + geom.normal.x * outSign * tagDistIn;
			const tcy = py(geom.center.y) + geom.normal.y * outSign * tagDistIn;

			const hexPts: Point2D[] = [];
			for (let i = 0; i < 6; i++) {
				const a = (i * 60 - 30) * (Math.PI / 180);
				hexPts.push({ x: tcx + Math.cos(a) * hexR, y: tcy + Math.sin(a) * hexR });
			}
			pdf.setFillColor(255, 255, 255);
			pdf.setDrawColor(29, 78, 216);
			pdf.setLineWidth(0.008);
			drawPolygon(pdf, hexPts, 'FD');

			pdf.setFont('courier', 'bold');
			pdf.setFontSize(5.2 * fs);
			pdf.setTextColor(29, 78, 216);
			pdf.text(tag, tcx, tcy, { align: 'center', baseline: 'middle' });
		}
	}

	// 5. Centered Room Names & Formatted Areas
	for (const room of computed.rooms) {
		const rcx = px(room.centroid.x);
		const rcy = py(room.centroid.y);
		pdf.setFont('courier', 'bold');
		pdf.setFontSize(7.5 * fs);
		pdf.setTextColor(17, 20, 24);
		pdf.text(room.name.toUpperCase(), rcx, rcy - 0.045 * fs, { align: 'center', baseline: 'middle' });

		pdf.setFont('courier', 'normal');
		pdf.setFontSize(6.5 * fs);
		pdf.setTextColor(75, 85, 99);
		pdf.text(formatArea(room.areaSqM, plan.units), rcx, rcy + 0.075 * fs, {
			align: 'center',
			baseline: 'middle'
		});
	}

	// 6. Exterior Dimension Chains & Custom Dimensions
	const drawPdfDimension = (
		p1: Point2D,
		p2: Point2D,
		offsetIn: number,
		label: string,
		rgb: [number, number, number] = [55, 65, 81]
	) => {
		const x1 = px(p1.x);
		const y1 = py(p1.y);
		const x2 = px(p2.x);
		const y2 = py(p2.y);
		const dx = x2 - x1;
		const dy = y2 - y1;
		const lenIn = Math.hypot(dx, dy);
		if (lenIn < 0.12) return;
		const ux = dx / lenIn;
		const uy = dy / lenIn;
		const nx = -uy;
		const ny = ux;
		const sign = offsetIn >= 0 ? 1 : -1;

		const d1x = x1 + nx * offsetIn;
		const d1y = y1 + ny * offsetIn;
		const d2x = x2 + nx * offsetIn;
		const d2y = y2 + ny * offsetIn;

		pdf.setDrawColor(rgb[0], rgb[1], rgb[2]);
		pdf.setLineWidth(0.0055);
		// Extension lines
		pdf.line(x1 + nx * sign * 0.04, y1 + ny * sign * 0.04, d1x + nx * sign * 0.06, d1y + ny * sign * 0.06);
		pdf.line(x2 + nx * sign * 0.04, y2 + ny * sign * 0.04, d2x + nx * sign * 0.06, d2y + ny * sign * 0.06);
		// Dimension line
		pdf.setLineWidth(0.007);
		pdf.line(d1x, d1y, d2x, d2y);

		// 45-degree architectural tick slashes
		const tick = 0.042 * fs;
		const txv = (ux + nx) * Math.SQRT1_2 * tick;
		const tyv = (uy + ny) * Math.SQRT1_2 * tick;
		pdf.setLineWidth(0.012);
		pdf.line(d1x - txv, d1y - tyv, d1x + txv, d1y + tyv);
		pdf.line(d2x - txv, d2y - tyv, d2x + txv, d2y + tyv);

		// Dimension label (jsPDF angle is CCW degrees)
		let angleDeg = -Math.atan2(uy, ux) * (180 / Math.PI);
		if (angleDeg > 90) angleDeg -= 180;
		if (angleDeg < -90) angleDeg += 180;

		const mx = (d1x + d2x) / 2 + nx * sign * 0.075 * fs;
		const my = (d1y + d2y) / 2 + ny * sign * 0.075 * fs;
		pdf.setFont('courier', 'bold');
		pdf.setFontSize(6.2 * fs);
		pdf.setTextColor(rgb[0], rgb[1], rgb[2]);
		pdf.text(label, mx, my, { align: 'center', baseline: 'middle', angle: angleDeg });
	};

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
		const offsetIn = side * ((wall.thickness / 2) * inPerMeter + 0.22 * fs);
		drawPdfDimension(
			{ x: wall.x1, y: wall.y1 },
			{ x: wall.x2, y: wall.y2 },
			offsetIn,
			formatLength(len, plan.units)
		);
	}

	if (plan.walls.length > 0) {
		const b = computed.bounds;
		drawPdfDimension(
			{ x: b.minX, y: b.minY },
			{ x: b.maxX, y: b.minY },
			-0.44 * fs,
			formatLength(b.width, plan.units),
			[17, 20, 24]
		);
		drawPdfDimension(
			{ x: b.minX, y: b.maxY },
			{ x: b.minX, y: b.minY },
			-0.44 * fs,
			formatLength(b.height, plan.units),
			[17, 20, 24]
		);
	}

	for (const dim of plan.dimensions) {
		const len = Math.hypot(dim.x2 - dim.x1, dim.y2 - dim.y1);
		if (len < 1e-4) continue;
		drawPdfDimension(
			{ x: dim.x1, y: dim.y1 },
			{ x: dim.x2, y: dim.y2 },
			(dim.offset || 0.4) * inPerMeter,
			dim.label || formatLength(len, plan.units),
			[29, 78, 216]
		);
	}

	// 7. Text Annotations
	for (const ann of plan.annotations) {
		pdf.setFont('helvetica', 'bold');
		pdf.setFontSize(Math.max(6, 7.5 * fs * safeNum(ann.fontSize || 1)));
		pdf.setTextColor(17, 20, 24);
		pdf.text(ann.text, px(ann.x), py(ann.y), {
			align: 'center',
			baseline: 'middle',
			angle: -safeNum(ann.rotationDeg)
		});
	}

	// 8. Graphic Scale Bar (calibrated to exact inPerMeter)
	const barX = vp.vpX + 0.28 * fs;
	const barY = vp.vpY + vp.vpH - 0.36 * fs;
	const isImp = plan.units === 'imperial';
	const unitMeters = isImp ? 0.3048 : 1;
	const candidates = isImp ? [1, 2, 4, 8, 10, 20] : [1, 2, 5, 10];
	let barUnits = candidates[0];
	for (const c of candidates) {
		if (c * unitMeters * inPerMeter <= 2.2 * fs) {
			barUnits = c;
		}
	}
	const barTotalIn = Math.max(0.45 * fs, barUnits * unitMeters * inPerMeter);
	const segIn = barTotalIn / 4;
	const barH = 0.065 * fs;
	const unitSuffix = isImp ? "'" : 'm';

	pdf.setFont('courier', 'bold');
	pdf.setFontSize(6.2 * fs);
	pdf.setTextColor(55, 65, 81);
	pdf.text(`GRAPHIC SCALE · ${actualScaleLabel}`, barX, barY - 0.06 * fs);

	pdf.setDrawColor(17, 20, 24);
	pdf.setLineWidth(0.008);
	for (let i = 0; i < 4; i++) {
		if (i % 2 === 0) {
			pdf.setFillColor(17, 20, 24);
			pdf.rect(barX + i * segIn, barY, segIn, barH, 'FD');
		} else {
			pdf.setFillColor(255, 255, 255);
			pdf.rect(barX + i * segIn, barY, segIn, barH, 'FD');
		}
	}
	pdf.setFont('courier', 'normal');
	pdf.setFontSize(6 * fs);
	pdf.text('0', barX, barY + barH + 0.11 * fs);
	pdf.text(`${Number((barUnits / 2).toFixed(1))}${unitSuffix}`, barX + barTotalIn / 2, barY + barH + 0.11 * fs, {
		align: 'center'
	});
	pdf.text(`${barUnits}${unitSuffix}`, barX + barTotalIn, barY + barH + 0.11 * fs, {
		align: 'center'
	});

	// 9. Vector North Arrow (bottom-right of viewport)
	const naX = vp.vpX + vp.vpW - 0.42 * fs;
	const naY = vp.vpY + vp.vpH - 0.42 * fs;
	const naR = 0.17 * fs;
	const nRad = (safeNum(plan.projectMeta.northAngleDeg) * Math.PI) / 180;
	const nCos = Math.cos(nRad);
	const nSin = Math.sin(nRad);
	const nRot = (lx: number, ly: number): Point2D => ({
		x: naX + lx * nCos - ly * nSin,
		y: naY + lx * nSin + ly * nCos
	});

	pdf.setFillColor(255, 255, 255);
	pdf.setDrawColor(17, 20, 24);
	pdf.setLineWidth(0.009);
	pdf.circle(naX, naY, naR, 'FD');

	// Right dark half of north arrow
	pdf.setFillColor(17, 20, 24);
	drawPolygon(
		pdf,
		[nRot(0, -naR * 0.88), nRot(naR * 0.28, naR * 0.14), nRot(0, -naR * 0.1)],
		'F'
	);
	// Left white half
	pdf.setFillColor(255, 255, 255);
	drawPolygon(
		pdf,
		[nRot(0, -naR * 0.88), nRot(-naR * 0.28, naR * 0.14), nRot(0, -naR * 0.1)],
		'FD'
	);
	const tailTop = nRot(0, naR * 0.14);
	const tailBot = nRot(0, naR * 0.78);
	pdf.line(tailTop.x, tailTop.y, tailBot.x, tailBot.y);

	const nLabelPos = nRot(0, -naR - 0.08 * fs);
	pdf.setFont('courier', 'bold');
	pdf.setFontSize(7.5 * fs);
	pdf.setTextColor(17, 20, 24);
	pdf.text('N', nLabelPos.x, nLabelPos.y, { align: 'center', baseline: 'middle' });

	if (watermarked) {
		drawWatermark(pdf, vp.vpX, vp.vpY, vp.vpW, vp.vpH, fs);
	}
}

/**
 * Compile a TrueDraft FloorPlan and ComputedPlan into a pure-vector, true-to-scale architectural PDF.
 */
export function compilePlanToPdf(
	plan: FloorPlan,
	computed: ComputedPlan,
	opts: PdfExportOptions = {}
): { pdf: jsPDF; actualScaleLabel: string; scaleFitted: boolean } {
	const sheetSize = opts.sheetSize ?? plan.sheetSize;
	const reqScale = opts.scale ?? plan.scale;
	const fitToSheet = opts.fitToSheet === true;
	const includeScheduleSheet = opts.includeScheduleSheet !== false;
	const watermarked = opts.watermarked === true;
	const spec = SHEET_SPECS[sheetSize];
	const fs = spec.fontScale;
	const isImp = plan.units === 'imperial';

	const pdf = new jsPDF({
		orientation: 'landscape',
		unit: 'in',
		format: [spec.widthIn, spec.heightIn],
		compress: true
	});

	// Compute viewport geometry to determine exact scale fit
	const gap = 0.055;
	const vpW = spec.widthIn - (spec.marginIn + gap) * 2 - spec.titleBlockW;
	const vpH = spec.heightIn - (spec.marginIn + gap) * 2;
	const padX = 0.68 * fs;
	const padTop = 0.68 * fs;
	const padBottom = 0.88 * fs;
	const availW = Math.max(1.5, vpW - padX * 2);
	const availH = Math.max(1.5, vpH - padTop - padBottom);

	const planLevels = getPlanLevels(plan);
	const isMultiLevel = opts.allLevels === true && planLevels.length > 1;

	if (isMultiLevel) {
		const entries = computeAllLevels(plan);
		const maxW = Math.max(...entries.map((e) => safeNum(e.computed.bounds.width)), 0.1);
		const maxH = Math.max(...entries.map((e) => safeNum(e.computed.bounds.height)), 0.1);
		const { inPerMeter, actualScaleLabel, scaleFitted } = resolveScale(
			reqScale,
			fitToSheet,
			maxW,
			maxH,
			availW,
			availH,
			spec.label
		);

		entries.forEach((entry, idx) => {
			if (idx > 0) {
				pdf.addPage([spec.widthIn, spec.heightIn], 'landscape');
			}
			const sheetNo = `A1.${idx + 1}`;
			const sheetTitle = `FLOOR PLAN — ${entry.level.name.toUpperCase()}`;
			drawFloorPlanSheet(
				pdf,
				spec,
				entry.floorPlan,
				entry.computed,
				sheetNo,
				sheetTitle,
				inPerMeter,
				actualScaleLabel,
				watermarked,
				padX,
				padTop,
				availW,
				availH
			);
		});

		if (includeScheduleSheet) {
			const combined = computeCombinedBuildingTakeoff(entries);
			const combinedComputed: ComputedPlan = {
				...computed,
				takeoff: {
					...computed.takeoff,
					totalNetAreaSqM: combined.floorAreaSqM,
					totalGrossAreaSqM: combined.grossAreaSqM,
					exteriorWallLengthM: combined.exteriorWallLengthM,
					interiorWallLengthM: combined.interiorWallLengthM,
					totalWallLengthM: combined.totalWallLengthM,
					drywallAreaSqM: combined.drywallAreaSqM,
					drywallSheets4x8: combined.drywallSheets4x8,
					paintGallonsTwoCoats: combined.paintGallons2Coats,
					baseboardLengthM: combined.baseboardLinearM,
					flooringSqMWithWaste: combined.flooringSqMWith10PctWaste,
					roomCount: combined.roomCount,
					doorCount: combined.doorCount,
					windowCount: combined.windowCount,
					fixtureCount: combined.fixtureCount
				}
			};

			pdf.addPage([spec.widthIn, spec.heightIn], 'landscape');
			const vp2 = drawFrameAndTitleBlock(
				pdf,
				spec,
				plan,
				combinedComputed,
				'A2.0',
				'BUILDING SCHEDULES & TAKEOFF',
				'N.T.S.'
			);

			const tPad = 0.26 * fs;
			const colGap = 0.26 * fs;
			const leftW = (vp2.vpW - tPad * 2 - colGap) * 0.52;
			const rightW = vp2.vpW - tPad * 2 - colGap - leftW;
			const leftX = vp2.vpX + tPad;
			const rightX = leftX + leftW + colGap;

			const titleY = vp2.vpY + tPad;
			pdf.setFont('courier', 'bold');
			pdf.setFontSize(11 * fs);
			pdf.setTextColor(17, 20, 24);
			pdf.text('MULTI-STORY AREA, SCHEDULES & MATERIAL TAKEOFF', leftX, titleY + 0.12 * fs);
			pdf.setFont('helvetica', 'normal');
			pdf.setFontSize(7 * fs);
			pdf.setTextColor(107, 114, 128);
			pdf.text(
				`Project: ${plan.name || 'Untitled Project'}  ·  ${entries.length} Stories  ·  Units: ${isImp ? 'Imperial (ft / sq ft)' : 'Metric (m / m²)'}`,
				leftX,
				titleY + 0.28 * fs
			);

			const tablesTopY = titleY + 0.44 * fs;

			// Table 1 (Left Top): Per-Level Area Breakdown
			const levelRows: string[][] = combined.levels.map((lvl) => [
				lvl.levelName,
				formatLength(lvl.elevationM, plan.units),
				`${lvl.roomCount}`,
				formatArea(lvl.areaSqM, plan.units)
			]);
			levelRows.push([
				'TOTAL BUILDING NET AREA',
				`${entries.length} Levels`,
				`${combined.roomCount}`,
				formatArea(combined.floorAreaSqM, plan.units)
			]);
			levelRows.push([
				'TOTAL BUILDING GROSS',
				'Incl. Walls',
				'—',
				formatArea(combined.grossAreaSqM, plan.units)
			]);

			let leftCurY = drawScheduleTable(
				pdf,
				leftX,
				tablesTopY,
				leftW,
				'1. Building Area Summary by Level',
				['Floor Level', 'Elevation', 'Rooms', 'Net Area'],
				[0.42, 0.2, 0.14, 0.24],
				levelRows,
				fs
			);

			// Table 4 (Left Bottom): Combined Construction Material Takeoff
			leftCurY += 0.24 * fs;
			const lenUnit = isImp ? 'LF' : 'm';
			const areaUnit = isImp ? 'sq ft' : 'm²';
			const fmtQtyLen = (m: number) =>
				isImp ? `${metersToFeet(m).toFixed(1)} ${lenUnit}` : `${m.toFixed(1)} ${lenUnit}`;
			const fmtQtyArea = (sqm: number) =>
				isImp ? `${Math.round(sqMetersToSqFeet(sqm)).toLocaleString()} ${areaUnit}` : `${sqm.toFixed(1)} ${areaUnit}`;

			const takeoffRows: string[][] = [
				['Exterior Walls', fmtQtyLen(combined.exteriorWallLengthM), 'All levels structural framing'],
				['Interior Partitions', fmtQtyLen(combined.interiorWallLengthM), 'All levels interior stud walls'],
				['4×8 Drywall Sheets', `${combined.drywallSheets4x8} sheets`, 'Combined + 10% cutting waste'],
				['Interior Paint (2 Coats)', `${combined.paintGallons2Coats} gal`, 'Est. 350 sq ft / gal per coat'],
				['Baseboard Trim', fmtQtyLen(combined.baseboardLinearM), 'All room perimeters less doors'],
				['Flooring Material', fmtQtyArea(combined.flooringSqMWith10PctWaste), 'Combined + 10% waste allowance']
			];

			drawScheduleTable(
				pdf,
				leftX,
				leftCurY,
				leftW,
				'4. Combined Building Material Takeoff',
				['Material Item', 'Estimated Qty', 'Basis / Notes'],
				[0.34, 0.24, 0.42],
				takeoffRows,
				fs
			);

			// Table 2 (Right Top): Combined Door Schedule
			const doorRows: string[][] = [];
			for (const entry of entries) {
				for (const d of entry.computed.takeoff.doorSchedule) {
					doorRows.push([
						entry.level.name.split('·')[0].trim(),
						d.tag,
						d.typeLabel,
						formatLength(d.widthM, plan.units, 'fine'),
						formatLength(d.heightM, plan.units, 'fine')
					]);
				}
			}

			let rightCurY = drawScheduleTable(
				pdf,
				rightX,
				tablesTopY,
				rightW,
				'2. Combined Door Schedule',
				['Level', 'Tag', 'Type', 'Width', 'Height'],
				[0.18, 0.12, 0.34, 0.18, 0.18],
				doorRows,
				fs
			);

			// Table 3 (Right Bottom): Combined Window Schedule
			rightCurY += 0.24 * fs;
			const winRows: string[][] = [];
			for (const entry of entries) {
				for (const w of entry.computed.takeoff.windowSchedule) {
					winRows.push([
						entry.level.name.split('·')[0].trim(),
						w.tag,
						w.typeLabel,
						formatLength(w.widthM, plan.units, 'fine'),
						formatLength(w.heightM, plan.units, 'fine'),
						formatLength(w.sillHeightM, plan.units, 'fine')
					]);
				}
			}

			drawScheduleTable(
				pdf,
				rightX,
				rightCurY,
				rightW,
				'3. Combined Window Schedule',
				['Level', 'Tag', 'Type', 'W', 'H', 'Sill'],
				[0.18, 0.1, 0.27, 0.15, 0.15, 0.15],
				winRows,
				fs
			);

			if (watermarked) {
				drawWatermark(pdf, vp2.vpX, vp2.vpY, vp2.vpW, vp2.vpH, fs);
			}
		}

		return { pdf, actualScaleLabel, scaleFitted };
	}

	// ==================== SINGLE-FLOOR MODE (EXISTING BEHAVIOR) ====================
	const { inPerMeter, actualScaleLabel, scaleFitted } = resolveScale(
		reqScale,
		fitToSheet,
		computed.bounds.width,
		computed.bounds.height,
		availW,
		availH,
		spec.label
	);

	// ==================== SHEET 1: A1.0 — FLOOR PLAN ====================
	drawFloorPlanSheet(
		pdf,
		spec,
		plan,
		computed,
		plan.projectMeta.sheetNumber || 'A1.0',
		'FLOOR PLAN',
		inPerMeter,
		actualScaleLabel,
		watermarked,
		padX,
		padTop,
		availW,
		availH
	);

	// ==================== SHEET 2: A2.0 — AREA, SCHEDULES & MATERIAL TAKEOFF ====================
	if (includeScheduleSheet) {
		pdf.addPage([spec.widthIn, spec.heightIn], 'landscape');
		const vp2 = drawFrameAndTitleBlock(
			pdf,
			spec,
			plan,
			computed,
			'A2.0',
			'SCHEDULES & TAKEOFF',
			'N.T.S.'
		);

		const tPad = 0.26 * fs;
		const colGap = 0.26 * fs;
		const leftW = (vp2.vpW - tPad * 2 - colGap) * 0.52;
		const rightW = vp2.vpW - tPad * 2 - colGap - leftW;
		const leftX = vp2.vpX + tPad;
		const rightX = leftX + leftW + colGap;

		// Sheet 2 Header Banner
		const titleY = vp2.vpY + tPad;
		pdf.setFont('courier', 'bold');
		pdf.setFontSize(11 * fs);
		pdf.setTextColor(17, 20, 24);
		pdf.text('AREA, SCHEDULES & MATERIAL TAKEOFF', leftX, titleY + 0.12 * fs);
		pdf.setFont('helvetica', 'normal');
		pdf.setFontSize(7 * fs);
		pdf.setTextColor(107, 114, 128);
		pdf.text(
			`Project: ${plan.name || 'Untitled Project'}  ·  Units: ${plan.units === 'imperial' ? 'Imperial (ft / sq ft)' : 'Metric (m / m²)'}`,
			leftX,
			titleY + 0.28 * fs
		);

		const tablesTopY = titleY + 0.44 * fs;
		const tk = computed.takeoff;

		// Table 1 (Left Top): Room Area & Perimeter Schedule
		const roomRows: string[][] = computed.rooms.map((r) => [
			r.name,
			r.floorMaterial.charAt(0).toUpperCase() + r.floorMaterial.slice(1),
			formatArea(r.areaSqM, plan.units),
			formatLength(r.perimeterM, plan.units)
		]);
		roomRows.push([
			'TOTAL NET FLOOR AREA',
			`${computed.rooms.length} Rooms`,
			formatArea(tk.totalNetAreaSqM, plan.units),
			'—'
		]);
		roomRows.push([
			'TOTAL GROSS FOOTPRINT',
			'Incl. Walls',
			formatArea(tk.totalGrossAreaSqM, plan.units),
			'—'
		]);

		let leftCurY = drawScheduleTable(
			pdf,
			leftX,
			tablesTopY,
			leftW,
			'1. Room Area & Perimeter Schedule',
			['Room Name', 'Floor Finish', 'Area', 'Perimeter'],
			[0.38, 0.22, 0.2, 0.2],
			roomRows,
			fs
		);

		// Table 4 (Left Bottom): Construction Material Takeoff Estimate
		leftCurY += 0.24 * fs;
		const lenUnit = isImp ? 'LF' : 'm';
		const areaUnit = isImp ? 'sq ft' : 'm²';
		const fmtQtyLen = (m: number) =>
			isImp ? `${metersToFeet(m).toFixed(1)} ${lenUnit}` : `${m.toFixed(1)} ${lenUnit}`;
		const fmtQtyArea = (sqm: number) =>
			isImp ? `${Math.round(sqMetersToSqFeet(sqm)).toLocaleString()} ${areaUnit}` : `${sqm.toFixed(1)} ${areaUnit}`;

		const takeoffRows: string[][] = [
			['Exterior Walls', fmtQtyLen(tk.exteriorWallLengthM), 'Perimeter structural framing'],
			['Interior Partitions', fmtQtyLen(tk.interiorWallLengthM), 'Interior framing & stud walls'],
			['4×8 Drywall Sheets', `${tk.drywallSheets4x8} sheets`, 'Includes 10% cutting waste'],
			['Interior Paint (2 Coats)', `${tk.paintGallonsTwoCoats} gal`, 'Est. 350 sq ft / gal per coat'],
			['Baseboard Trim', fmtQtyLen(tk.baseboardLengthM), 'Room perimeters less door widths'],
			['Flooring Material', fmtQtyArea(tk.flooringSqMWithWaste), 'Includes 10% waste allowance']
		];

		drawScheduleTable(
			pdf,
			leftX,
			leftCurY,
			leftW,
			'4. Construction Material Takeoff Estimate',
			['Material Item', 'Estimated Qty', 'Basis / Notes'],
			[0.34, 0.24, 0.42],
			takeoffRows,
			fs
		);

		// Table 2 (Right Top): Door Schedule
		const doorRows: string[][] = tk.doorSchedule.map((d) => [
			d.tag,
			d.typeLabel,
			formatLength(d.widthM, plan.units, 'fine'),
			formatLength(d.heightM, plan.units, 'fine')
		]);

		let rightCurY = drawScheduleTable(
			pdf,
			rightX,
			tablesTopY,
			rightW,
			'2. Door Schedule',
			['Tag', 'Type', 'Width', 'Height'],
			[0.14, 0.42, 0.22, 0.22],
			doorRows,
			fs
		);

		// Table 3 (Right Bottom): Window Schedule
		rightCurY += 0.24 * fs;
		const winRows: string[][] = tk.windowSchedule.map((w) => [
			w.tag,
			w.typeLabel,
			formatLength(w.widthM, plan.units, 'fine'),
			formatLength(w.heightM, plan.units, 'fine'),
			formatLength(w.sillHeightM, plan.units, 'fine')
		]);

		drawScheduleTable(
			pdf,
			rightX,
			rightCurY,
			rightW,
			'3. Window Schedule',
			['Tag', 'Type', 'Width', 'Height', 'Sill'],
			[0.12, 0.34, 0.18, 0.18, 0.18],
			winRows,
			fs
		);

		if (watermarked) {
			drawWatermark(pdf, vp2.vpX, vp2.vpY, vp2.vpW, vp2.vpH, fs);
		}
	}

	return { pdf, actualScaleLabel, scaleFitted };
}

/**
 * Trigger a browser download for a Blob or string payload.
 */
export function downloadBlob(
	content: Blob | string,
	filename: string,
	mime = 'application/octet-stream'
): void {
	if (typeof document === 'undefined' || typeof URL === 'undefined') return;
	const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.style.display = 'none';
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
