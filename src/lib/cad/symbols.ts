import type { ArchitecturalSymbol, SymbolCategory } from './types';

const IN = 0.0254; // meters per inch

export const SYMBOL_CATEGORIES: SymbolCategory[] = [
	'Kitchen',
	'Bath',
	'Living',
	'Bedroom',
	'Dining & Office',
	'Structural & Stairs',
	'Garage & Outdoor',
	'Electrical & MEP'
];

// --- 2D Canvas Drawing Helpers (local space centered at 0,0, -w/2..w/2 x -d/2..d/2) ---

function roundedRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number
): void {
	const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
	ctx.beginPath();
	ctx.moveTo(x + radius, y);
	ctx.lineTo(x + w - radius, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
	ctx.lineTo(x + w, y + h - radius);
	ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
	ctx.lineTo(x + radius, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
	ctx.lineTo(x, y + radius);
	ctx.quadraticCurveTo(x, y, x + radius, y);
	ctx.closePath();
	ctx.stroke();
}

function drawCircle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
	ctx.beginPath();
	ctx.arc(cx, cy, Math.max(0.005, r), 0, Math.PI * 2);
	ctx.stroke();
}

function drawEllipse(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	rx: number,
	ry: number
): void {
	ctx.beginPath();
	ctx.ellipse(cx, cy, Math.max(0.005, rx), Math.max(0.005, ry), 0, 0, Math.PI * 2);
	ctx.stroke();
}

function drawLine(
	ctx: CanvasRenderingContext2D,
	x1: number,
	y1: number,
	x2: number,
	y2: number
): void {
	ctx.beginPath();
	ctx.moveTo(x1, y1);
	ctx.lineTo(x2, y2);
	ctx.stroke();
}

function drawSink(ctx: CanvasRenderingContext2D, w: number, d: number, basins: 1 | 2): void {
	roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.08);
	const padX = w * 0.08;
	const padTop = d * 0.22;
	const padBot = d * 0.1;
	const basinH = d - padTop - padBot;

	if (basins === 1) {
		const bw = w - padX * 2;
		roundedRect(ctx, -bw / 2, -d / 2 + padTop, bw, basinH, Math.min(bw, basinH) * 0.12);
		drawCircle(ctx, 0, -d / 2 + padTop + basinH * 0.5, Math.min(w, d) * 0.05);
	} else {
		const gap = w * 0.05;
		const bw = (w - padX * 2 - gap) / 2;
		roundedRect(ctx, -w / 2 + padX, -d / 2 + padTop, bw, basinH, Math.min(bw, basinH) * 0.12);
		roundedRect(ctx, gap / 2, -d / 2 + padTop, bw, basinH, Math.min(bw, basinH) * 0.12);
		drawCircle(ctx, -w / 2 + padX + bw / 2, -d / 2 + padTop + basinH * 0.5, Math.min(w, d) * 0.045);
		drawCircle(ctx, gap / 2 + bw / 2, -d / 2 + padTop + basinH * 0.5, Math.min(w, d) * 0.045);
	}
	// Faucet spout
	drawCircle(ctx, 0, -d / 2 + padTop * 0.45, Math.min(w, d) * 0.04);
	drawLine(ctx, 0, -d / 2 + padTop * 0.45, 0, -d / 2 + padTop * 1.15);
}

function drawRange(ctx: CanvasRenderingContext2D, w: number, d: number, burners: 4 | 6): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	// Back control strip
	drawLine(ctx, -w / 2, -d / 2 + d * 0.14, w / 2, -d / 2 + d * 0.14);
	// Front oven handle
	drawLine(ctx, -w * 0.36, d / 2 + d * 0.05, w * 0.36, d / 2 + d * 0.05);
	drawLine(ctx, -w * 0.36, d / 2, -w * 0.36, d / 2 + d * 0.05);
	drawLine(ctx, w * 0.36, d / 2, w * 0.36, d / 2 + d * 0.05);

	const cols = burners === 6 ? 3 : 2;
	const rows = 2;
	const usableH = d * 0.86;
	const startY = -d / 2 + d * 0.14;
	const rOuter = Math.min(w / (cols * 2.5), usableH / (rows * 2.5));

	for (let c = 0; c < cols; c++) {
		const cx = -w / 2 + ((c + 0.5) * w) / cols;
		for (let r = 0; r < rows; r++) {
			const cy = startY + ((r + 0.5) * usableH) / rows;
			const scale = (c + r) % 2 === 0 ? 1 : 0.82;
			drawCircle(ctx, cx, cy, rOuter * scale);
			drawCircle(ctx, cx, cy, rOuter * scale * 0.45);
		}
	}
}

function drawFridge(ctx: CanvasRenderingContext2D, w: number, d: number, frenchDoor: boolean): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	const doorY = d / 2 - d * 0.14;
	drawLine(ctx, -w / 2, doorY, w / 2, doorY);
	if (frenchDoor) {
		drawLine(ctx, 0, doorY, 0, d / 2);
		drawLine(ctx, -w * 0.08, d / 2 + d * 0.04, -w * 0.02, d / 2 + d * 0.04);
		drawLine(ctx, w * 0.02, d / 2 + d * 0.04, w * 0.08, d / 2 + d * 0.04);
	} else {
		drawLine(ctx, w * 0.25, d / 2 + d * 0.04, w * 0.42, d / 2 + d * 0.04);
	}
	// Subtle diagonal cross inside body
	drawLine(ctx, -w / 2, -d / 2, w / 2, doorY);
	drawLine(ctx, w / 2, -d / 2, -w / 2, doorY);
}

function drawDishwasher(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	drawLine(ctx, -w * 0.35, d / 2 + d * 0.04, w * 0.35, d / 2 + d * 0.04);
	ctx.save();
	ctx.setLineDash([Math.min(w, d) * 0.08, Math.min(w, d) * 0.06]);
	drawLine(ctx, -w / 2, -d / 2, w / 2, d / 2);
	drawLine(ctx, w / 2, -d / 2, -w / 2, d / 2);
	ctx.restore();
}

function drawIsland(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	// Seating overhang line
	ctx.save();
	ctx.setLineDash([Math.min(w, d) * 0.08, Math.min(w, d) * 0.06]);
	drawLine(ctx, -w / 2, d * 0.2, w / 2, d * 0.2);
	ctx.restore();
	// Base cabinet bays
	drawLine(ctx, -w / 6, -d / 2, -w / 6, d * 0.2);
	drawLine(ctx, w / 6, -d / 2, w / 6, d * 0.2);
}

function drawBaseCabinet(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	drawLine(ctx, -w / 2, -d / 2 + d * 0.1, w / 2, -d / 2 + d * 0.1);
	drawLine(ctx, 0, -d / 2 + d * 0.1, 0, d / 2);
}

function drawCornerCabinet(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const armW = w * 0.65;
	const armD = d * 0.65;
	ctx.beginPath();
	ctx.moveTo(-w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2 + armD);
	ctx.lineTo(-w / 2 + armW, d / 2);
	ctx.lineTo(-w / 2, d / 2);
	ctx.closePath();
	ctx.stroke();
	// Lazy Susan circle
	drawCircle(ctx, -w * 0.08, -d * 0.08, Math.min(w, d) * 0.24);
}

function drawPantryCabinet(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	drawLine(ctx, -w / 2, d * 0.35, w / 2, d * 0.35);
	drawLine(ctx, 0, d * 0.35, 0, d / 2);
	drawLine(ctx, -w / 2, -d / 2, w / 2, d * 0.35);
}

function drawToilet(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const tankH = d * 0.28;
	roundedRect(ctx, -w * 0.48, -d / 2, w * 0.96, tankH, Math.min(w, d) * 0.06);
	const bowlCy = -d / 2 + tankH + (d - tankH) * 0.5;
	const bowlRx = w * 0.42;
	const bowlRy = (d - tankH) * 0.48;
	drawEllipse(ctx, 0, bowlCy, bowlRx, bowlRy);
	drawEllipse(ctx, 0, bowlCy + bowlRy * 0.06, bowlRx * 0.65, bowlRy * 0.66);
}

function drawVanity(ctx: CanvasRenderingContext2D, w: number, d: number, sinks: 1 | 2): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	const rx = sinks === 1 ? Math.min(w * 0.28, d * 0.34) : Math.min(w * 0.16, d * 0.32);
	const ry = d * 0.3;
	const cy = d * 0.06;
	const centers = sinks === 1 ? [0] : [-w * 0.25, w * 0.25];
	for (const cx of centers) {
		drawEllipse(ctx, cx, cy, rx, ry);
		drawCircle(ctx, cx, cy, Math.min(rx, ry) * 0.16);
		drawLine(ctx, cx, -d * 0.4, cx, cy - ry * 0.7);
	}
}

function drawPedestalSink(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.beginPath();
	ctx.moveTo(-w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2);
	ctx.lineTo(w / 2, 0);
	ctx.quadraticCurveTo(w / 2, d / 2, 0, d / 2);
	ctx.quadraticCurveTo(-w / 2, d / 2, -w / 2, 0);
	ctx.closePath();
	ctx.stroke();
	drawEllipse(ctx, 0, d * 0.05, w * 0.36, d * 0.3);
	drawCircle(ctx, 0, d * 0.05, Math.min(w, d) * 0.05);
	drawLine(ctx, 0, -d * 0.42, 0, -d * 0.16);
}

function drawBathtub(ctx: CanvasRenderingContext2D, w: number, d: number, freestanding: boolean): void {
	if (freestanding) {
		roundedRect(ctx, -w / 2, -d / 2, w, d, d * 0.46);
		roundedRect(ctx, -w * 0.42, -d * 0.38, w * 0.84, d * 0.76, d * 0.36);
		drawCircle(ctx, 0, 0, Math.min(w, d) * 0.045);
	} else {
		ctx.strokeRect(-w / 2, -d / 2, w, d);
		roundedRect(ctx, -w * 0.43, -d * 0.38, w * 0.86, d * 0.76, d * 0.28);
		drawCircle(ctx, -w * 0.3, 0, Math.min(w, d) * 0.045);
		drawLine(ctx, -w * 0.48, 0, -w * 0.38, 0);
	}
}

function drawShower(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	const pad = Math.min(w, d) * 0.06;
	ctx.strokeRect(-w / 2 + pad, -d / 2 + pad, w - pad * 2, d - pad * 2);
	drawLine(ctx, -w / 2 + pad, -d / 2 + pad, w / 2 - pad, d / 2 - pad);
	drawLine(ctx, w / 2 - pad, -d / 2 + pad, -w / 2 + pad, d / 2 - pad);
	drawCircle(ctx, 0, 0, Math.min(w, d) * 0.065);
}

function drawSofa(ctx: CanvasRenderingContext2D, w: number, d: number, seats: 1 | 2 | 3): void {
	const arm = Math.min(w * 0.12, d * 0.22);
	const back = d * 0.24;
	roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.08);
	// Back cushion line
	drawLine(ctx, -w / 2 + arm, -d / 2 + back, w / 2 - arm, -d / 2 + back);
	// Left & right arms
	drawLine(ctx, -w / 2 + arm, -d / 2, -w / 2 + arm, d / 2);
	drawLine(ctx, w / 2 - arm, -d / 2, w / 2 - arm, d / 2);
	// Seat cushion dividers
	const innerW = w - arm * 2;
	for (let i = 1; i < seats; i++) {
		const x = -w / 2 + arm + (innerW * i) / seats;
		drawLine(ctx, x, -d / 2 + back, x, d / 2);
	}
}

function drawSectionalL(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const seatD = d * 0.42;
	const chaiseW = w * 0.36;
	const back = seatD * 0.24;
	ctx.beginPath();
	ctx.moveTo(-w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2);
	ctx.lineTo(w / 2, d / 2);
	ctx.lineTo(w / 2 - chaiseW, d / 2);
	ctx.lineTo(w / 2 - chaiseW, -d / 2 + seatD);
	ctx.lineTo(-w / 2, -d / 2 + seatD);
	ctx.closePath();
	ctx.stroke();
	// Backrest lines
	drawLine(ctx, -w / 2, -d / 2 + back, w / 2 - back, -d / 2 + back);
	drawLine(ctx, w / 2 - back, -d / 2 + back, w / 2 - back, d / 2);
	// Cushion divisions
	drawLine(ctx, -w / 2 + (w - chaiseW) * 0.5, -d / 2 + back, -w / 2 + (w - chaiseW) * 0.5, -d / 2 + seatD);
	drawLine(ctx, w / 2 - chaiseW, -d / 2 + back, w / 2 - chaiseW, -d / 2 + seatD);
	drawLine(ctx, w / 2 - chaiseW, -d / 2 + seatD + (d - seatD) * 0.5, w / 2 - back, -d / 2 + seatD + (d - seatD) * 0.5);
}

function drawFireplace(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	// Hearth & firebox
	ctx.beginPath();
	ctx.moveTo(-w * 0.38, d / 2);
	ctx.lineTo(-w * 0.26, -d * 0.25);
	ctx.lineTo(w * 0.26, -d * 0.25);
	ctx.lineTo(w * 0.38, d / 2);
	ctx.stroke();
	// Subtle flue circle
	drawCircle(ctx, 0, -d * 0.05, Math.min(w, d) * 0.14);
}

function drawBed(ctx: CanvasRenderingContext2D, w: number, d: number, pillows: 1 | 2): void {
	roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.03);
	// Headboard
	drawLine(ctx, -w / 2, -d / 2 + d * 0.05, w / 2, -d / 2 + d * 0.05);
	// Pillows
	const pY = -d / 2 + d * 0.09;
	const pH = d * 0.18;
	if (pillows === 1) {
		roundedRect(ctx, -w * 0.36, pY, w * 0.72, pH, pH * 0.2);
	} else {
		const pW = w * 0.4;
		roundedRect(ctx, -w * 0.45, pY, pW, pH, pH * 0.2);
		roundedRect(ctx, w * 0.05, pY, pW, pH, pH * 0.2);
	}
	// Folded blanket line
	const foldY = -d * 0.12;
	drawLine(ctx, -w / 2, foldY, w / 2, foldY);
	drawLine(ctx, -w / 2, foldY + d * 0.07, w / 2, foldY + d * 0.07);
}

function drawCrib(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	const pad = Math.min(w, d) * 0.1;
	ctx.strokeRect(-w / 2 + pad, -d / 2 + pad, w - pad * 2, d - pad * 2);
	for (let i = -3; i <= 3; i++) {
		const x = (i * (w - pad * 2)) / 8;
		drawLine(ctx, x, -d / 2, x, -d / 2 + pad);
		drawLine(ctx, x, d / 2 - pad, x, d / 2);
	}
}

function drawDiningTable(ctx: CanvasRenderingContext2D, w: number, d: number, seatsPerSide: number): void {
	roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.05);
	const chW = Math.min(w / (seatsPerSide * 1.6), 0.44);
	const chD = Math.min(d * 0.18, 0.16);
	for (let i = 0; i < seatsPerSide; i++) {
		const cx = -w / 2 + ((i + 0.5) * w) / seatsPerSide;
		ctx.strokeRect(cx - chW / 2, -d / 2 - chD, chW, chD);
		ctx.strokeRect(cx - chW / 2, d / 2, chW, chD);
	}
}

function drawRoundTable(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const r = Math.min(w, d) * 0.42;
	drawCircle(ctx, 0, 0, r);
	for (let i = 0; i < 4; i++) {
		const ang = (i * Math.PI) / 2;
		const cx = Math.cos(ang) * (r + r * 0.16);
		const cy = Math.sin(ang) * (r + r * 0.16);
		drawCircle(ctx, cx, cy, r * 0.15);
	}
}

function drawChair(ctx: CanvasRenderingContext2D, w: number, d: number, office: boolean): void {
	if (office) {
		roundedRect(ctx, -w * 0.36, -d * 0.32, w * 0.72, d * 0.68, w * 0.12);
		roundedRect(ctx, -w * 0.38, -d * 0.46, w * 0.76, d * 0.18, w * 0.08);
		// Armrests
		drawLine(ctx, -w * 0.42, -d * 0.25, -w * 0.42, d * 0.22);
		drawLine(ctx, w * 0.42, -d * 0.25, w * 0.42, d * 0.22);
	} else {
		roundedRect(ctx, -w * 0.45, -d * 0.45, w * 0.9, d * 0.9, Math.min(w, d) * 0.1);
		drawLine(ctx, -w * 0.45, -d * 0.25, w * 0.45, -d * 0.25);
	}
}

function drawDeskL(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const mainD = d * 0.46;
	const retW = w * 0.44;
	ctx.beginPath();
	ctx.moveTo(-w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2);
	ctx.lineTo(w / 2, d / 2);
	ctx.lineTo(w / 2 - retW, d / 2);
	ctx.lineTo(w / 2 - retW, -d / 2 + mainD);
	ctx.lineTo(-w / 2, -d / 2 + mainD);
	ctx.closePath();
	ctx.stroke();
	// Monitor / blotter rectangle
	ctx.strokeRect(-w * 0.28, -d / 2 + mainD * 0.18, w * 0.32, mainD * 0.45);
}

function drawStairsStraight(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	const treads = 12;
	for (let i = 1; i < treads; i++) {
		const y = -d / 2 + (d * i) / treads;
		drawLine(ctx, -w / 2, y, w / 2, y);
	}
	// Direction arrow (bottom to top)
	drawLine(ctx, 0, d * 0.38, 0, -d * 0.38);
	drawLine(ctx, -w * 0.18, -d * 0.28, 0, -d * 0.38);
	drawLine(ctx, w * 0.18, -d * 0.28, 0, -d * 0.38);
}

function drawStairsL(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const runW = w * 0.48;
	const runD = d * 0.44;
	ctx.beginPath();
	ctx.moveTo(-w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2);
	ctx.lineTo(w / 2, -d / 2 + runD);
	ctx.lineTo(-w / 2 + runW, -d / 2 + runD);
	ctx.lineTo(-w / 2 + runW, d / 2);
	ctx.lineTo(-w / 2, d / 2);
	ctx.closePath();
	ctx.stroke();
	// Landing divider
	drawLine(ctx, -w / 2, -d / 2 + runD, -w / 2 + runW, -d / 2 + runD);
	drawLine(ctx, -w / 2 + runW, -d / 2, -w / 2 + runW, -d / 2 + runD);
	// Lower vertical flight treads
	for (let i = 1; i <= 5; i++) {
		const y = -d / 2 + runD + ((d - runD) * i) / 6;
		drawLine(ctx, -w / 2, y, -w / 2 + runW, y);
	}
	// Upper horizontal flight treads
	for (let i = 1; i <= 4; i++) {
		const x = -w / 2 + runW + ((w - runW) * i) / 5;
		drawLine(ctx, x, -d / 2, x, -d / 2 + runD);
	}
	// L arrow
	const midX = -w / 2 + runW * 0.5;
	const midY = -d / 2 + runD * 0.5;
	drawLine(ctx, midX, d * 0.4, midX, midY);
	drawLine(ctx, midX, midY, w * 0.4, midY);
	drawLine(ctx, w * 0.32, midY - runD * 0.16, w * 0.4, midY);
	drawLine(ctx, w * 0.32, midY + runD * 0.16, w * 0.4, midY);
}

function drawStairsU(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	ctx.strokeRect(-w / 2, -d / 2, w, d);
	const landH = d * 0.34;
	drawLine(ctx, -w / 2, -d / 2 + landH, w / 2, -d / 2 + landH);
	drawLine(ctx, 0, -d / 2 + landH, 0, d / 2);
	for (let i = 1; i <= 6; i++) {
		const y = -d / 2 + landH + ((d - landH) * i) / 7;
		drawLine(ctx, -w / 2, y, 0, y);
		drawLine(ctx, 0, y, w / 2, y);
	}
	// U arrow
	drawLine(ctx, -w * 0.25, d * 0.4, -w * 0.25, -d / 2 + landH * 0.5);
	drawLine(ctx, -w * 0.25, -d / 2 + landH * 0.5, w * 0.25, -d / 2 + landH * 0.5);
	drawLine(ctx, w * 0.25, -d / 2 + landH * 0.5, w * 0.25, d * 0.4);
	drawLine(ctx, w * 0.15, d * 0.3, w * 0.25, d * 0.4);
	drawLine(ctx, w * 0.35, d * 0.3, w * 0.25, d * 0.4);
}

function drawStairsSpiral(ctx: CanvasRenderingContext2D, w: number, d: number): void {
	const r = Math.min(w, d) * 0.48;
	drawCircle(ctx, 0, 0, r);
	drawCircle(ctx, 0, 0, r * 0.14);
	const steps = 12;
	for (let i = 0; i < steps; i++) {
		const a = (i * Math.PI * 2) / steps;
		drawLine(ctx, Math.cos(a) * r * 0.14, Math.sin(a) * r * 0.14, Math.cos(a) * r, Math.sin(a) * r);
	}
	ctx.beginPath();
	ctx.arc(0, 0, r * 0.62, -Math.PI * 0.6, Math.PI * 0.9);
	ctx.stroke();
}

function drawCar(ctx: CanvasRenderingContext2D, w: number, d: number, suv: boolean): void {
	roundedRect(ctx, -w * 0.44, -d * 0.48, w * 0.88, d * 0.96, w * 0.18);
	// Windshield & rear window
	const wsTop = -d * 0.2;
	const wsBot = -d * 0.04;
	const rearTop = suv ? d * 0.28 : d * 0.18;
	const rearBot = suv ? d * 0.38 : d * 0.32;
	ctx.beginPath();
	ctx.moveTo(-w * 0.34, wsTop);
	ctx.lineTo(w * 0.34, wsTop);
	ctx.lineTo(w * 0.3, wsBot);
	ctx.lineTo(-w * 0.3, wsBot);
	ctx.closePath();
	ctx.stroke();

	ctx.beginPath();
	ctx.moveTo(-w * 0.3, rearTop);
	ctx.lineTo(w * 0.3, rearTop);
	ctx.lineTo(w * 0.34, rearBot);
	ctx.lineTo(-w * 0.34, rearBot);
	ctx.closePath();
	ctx.stroke();

	// Roof sides
	drawLine(ctx, -w * 0.3, wsBot, -w * 0.3, rearTop);
	drawLine(ctx, w * 0.3, wsBot, w * 0.3, rearTop);

	// Side mirrors
	ctx.strokeRect(-w * 0.5, -d * 0.14, w * 0.06, d * 0.04);
	ctx.strokeRect(w * 0.44, -d * 0.14, w * 0.06, d * 0.04);
}

function drawPlant(ctx: CanvasRenderingContext2D, w: number, d: number, tree: boolean): void {
	const r = Math.min(w, d) * 0.46;
	drawCircle(ctx, 0, 0, r);
	drawCircle(ctx, 0, 0, r * (tree ? 0.12 : 0.22));
	const petals = tree ? 8 : 6;
	for (let i = 0; i < petals; i++) {
		const a = (i * Math.PI * 2) / petals;
		drawLine(ctx, Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2, Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85);
	}
}

export const ARCHITECTURAL_SYMBOLS: ArchitecturalSymbol[] = [
	// ======================== KITCHEN (12) ========================
	{
		id: 'kitchen_sink_double',
		name: 'Double Kitchen Sink (33")',
		category: 'Kitchen',
		defaultWidth: 33 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 36 * IN,
		color3d: '#cbd5e1',
		meshKind: 'sink',
		draw2d: (ctx, w, d) => drawSink(ctx, w, d, 2),
		svgPath:
			'<rect x="4" y="8" width="92" height="84" rx="6" fill="none"/><rect x="10" y="24" width="37" height="60" rx="5" fill="none"/><rect x="53" y="24" width="37" height="60" rx="5" fill="none"/><circle cx="28" cy="54" r="4" fill="none"/><circle cx="72" cy="54" r="4" fill="none"/><circle cx="50" cy="15" r="3" fill="none"/><line x1="50" y1="15" x2="50" y2="28"/>'
	},
	{
		id: 'kitchen_sink_single',
		name: 'Single Kitchen Sink (24")',
		category: 'Kitchen',
		defaultWidth: 24 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 36 * IN,
		color3d: '#cbd5e1',
		meshKind: 'sink',
		draw2d: (ctx, w, d) => drawSink(ctx, w, d, 1),
		svgPath:
			'<rect x="6" y="8" width="88" height="84" rx="6" fill="none"/><rect x="14" y="24" width="72" height="60" rx="6" fill="none"/><circle cx="50" cy="54" r="4.5" fill="none"/><circle cx="50" cy="15" r="3" fill="none"/><line x1="50" y1="15" x2="50" y2="28"/>'
	},
	{
		id: 'range_30',
		name: '30" Range / Stove',
		category: 'Kitchen',
		defaultWidth: 30 * IN,
		defaultDepth: 27 * IN,
		defaultHeight: 36 * IN,
		color3d: '#94a3b8',
		meshKind: 'stove',
		draw2d: (ctx, w, d) => drawRange(ctx, w, d, 4),
		svgPath:
			'<rect x="6" y="6" width="88" height="84" fill="none"/><line x1="6" y1="18" x2="94" y2="18"/><circle cx="30" cy="38" r="11" fill="none"/><circle cx="70" cy="38" r="9" fill="none"/><circle cx="30" cy="70" r="9" fill="none"/><circle cx="70" cy="70" r="11" fill="none"/><line x1="20" y1="95" x2="80" y2="95"/>'
	},
	{
		id: 'range_36',
		name: '36" Pro Range (6-Burner)',
		category: 'Kitchen',
		defaultWidth: 36 * IN,
		defaultDepth: 28 * IN,
		defaultHeight: 36 * IN,
		color3d: '#64748b',
		meshKind: 'stove',
		draw2d: (ctx, w, d) => drawRange(ctx, w, d, 6),
		svgPath:
			'<rect x="4" y="6" width="92" height="84" fill="none"/><line x1="4" y1="18" x2="96" y2="18"/><circle cx="22" cy="38" r="9" fill="none"/><circle cx="50" cy="38" r="8" fill="none"/><circle cx="78" cy="38" r="9" fill="none"/><circle cx="22" cy="70" r="8" fill="none"/><circle cx="50" cy="70" r="9" fill="none"/><circle cx="78" cy="70" r="8" fill="none"/><line x1="18" y1="95" x2="82" y2="95"/>'
	},
	{
		id: 'fridge_36',
		name: '36" French Door Refrigerator',
		category: 'Kitchen',
		defaultWidth: 36 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 70 * IN,
		color3d: '#cbd5e1',
		meshKind: 'fridge',
		draw2d: (ctx, w, d) => drawFridge(ctx, w, d, true),
		svgPath:
			'<rect x="6" y="6" width="88" height="84" fill="none"/><line x1="6" y1="78" x2="94" y2="78"/><line x1="50" y1="78" x2="50" y2="90"/><line x1="6" y1="6" x2="94" y2="78"/><line x1="94" y1="6" x2="6" y2="78"/>'
	},
	{
		id: 'fridge_30',
		name: '30" Standard Refrigerator',
		category: 'Kitchen',
		defaultWidth: 30 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 68 * IN,
		color3d: '#cbd5e1',
		meshKind: 'fridge',
		draw2d: (ctx, w, d) => drawFridge(ctx, w, d, false),
		svgPath:
			'<rect x="10" y="6" width="80" height="84" fill="none"/><line x1="10" y1="78" x2="90" y2="78"/><line x1="64" y1="95" x2="84" y2="95"/><line x1="10" y1="6" x2="90" y2="78"/><line x1="90" y1="6" x2="10" y2="78"/>'
	},
	{
		id: 'dishwasher',
		name: '24" Dishwasher',
		category: 'Kitchen',
		defaultWidth: 24 * IN,
		defaultDepth: 24 * IN,
		defaultHeight: 34 * IN,
		color3d: '#cbd5e1',
		meshKind: 'counter',
		draw2d: (ctx, w, d) => drawDishwasher(ctx, w, d),
		svgPath:
			'<rect x="8" y="8" width="84" height="80" fill="none"/><line x1="8" y1="8" x2="92" y2="88" stroke-dasharray="6 4"/><line x1="92" y1="8" x2="8" y2="88" stroke-dasharray="6 4"/><line x1="22" y1="94" x2="78" y2="94"/>'
	},
	{
		id: 'island_6ft',
		name: "6' Kitchen Island",
		category: 'Kitchen',
		defaultWidth: 72 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 36 * IN,
		color3d: '#e2e8f0',
		meshKind: 'counter',
		draw2d: (ctx, w, d) => drawIsland(ctx, w, d),
		svgPath:
			'<rect x="4" y="20" width="92" height="60" fill="none"/><line x1="4" y1="62" x2="96" y2="62" stroke-dasharray="6 4"/><line x1="35" y1="20" x2="35" y2="62"/><line x1="65" y1="20" x2="65" y2="62"/>'
	},
	{
		id: 'island_8ft',
		name: "8' Kitchen Island",
		category: 'Kitchen',
		defaultWidth: 96 * IN,
		defaultDepth: 42 * IN,
		defaultHeight: 36 * IN,
		color3d: '#e2e8f0',
		meshKind: 'counter',
		draw2d: (ctx, w, d) => drawIsland(ctx, w, d),
		svgPath:
			'<rect x="2" y="22" width="96" height="56" fill="none"/><line x1="2" y1="60" x2="98" y2="60" stroke-dasharray="6 4"/><line x1="34" y1="22" x2="34" y2="60"/><line x1="66" y1="22" x2="66" y2="60"/>'
	},
	{
		id: 'cabinet_base_36',
		name: '36" Base Cabinet',
		category: 'Kitchen',
		defaultWidth: 36 * IN,
		defaultDepth: 24 * IN,
		defaultHeight: 36 * IN,
		color3d: '#f1f5f9',
		meshKind: 'counter',
		draw2d: (ctx, w, d) => drawBaseCabinet(ctx, w, d),
		svgPath:
			'<rect x="6" y="18" width="88" height="64" fill="none"/><line x1="6" y1="26" x2="94" y2="26"/><line x1="50" y1="26" x2="50" y2="82"/>'
	},
	{
		id: 'cabinet_corner',
		name: '36" Corner Base Cabinet',
		category: 'Kitchen',
		defaultWidth: 36 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 36 * IN,
		color3d: '#f1f5f9',
		meshKind: 'counter',
		draw2d: (ctx, w, d) => drawCornerCabinet(ctx, w, d),
		svgPath:
			'<path d="M8 8 H92 V64 L64 92 H8 Z" fill="none"/><circle cx="42" cy="42" r="20" fill="none"/>'
	},
	{
		id: 'pantry_cabinet',
		name: '30" Pantry Cabinet',
		category: 'Kitchen',
		defaultWidth: 30 * IN,
		defaultDepth: 24 * IN,
		defaultHeight: 84 * IN,
		color3d: '#e2e8f0',
		meshKind: 'box',
		draw2d: (ctx, w, d) => drawPantryCabinet(ctx, w, d),
		svgPath:
			'<rect x="10" y="12" width="80" height="76" fill="none"/><line x1="10" y1="74" x2="90" y2="74"/><line x1="50" y1="74" x2="50" y2="88"/><line x1="10" y1="12" x2="90" y2="74"/>'
	},

	// ======================== BATH (10) ========================
	{
		id: 'toilet',
		name: 'Toilet (Water Closet)',
		category: 'Bath',
		defaultWidth: 18 * IN,
		defaultDepth: 28 * IN,
		defaultHeight: 30 * IN,
		color3d: '#ffffff',
		meshKind: 'toilet',
		draw2d: (ctx, w, d) => drawToilet(ctx, w, d),
		svgPath:
			'<rect x="18" y="6" width="64" height="24" rx="4" fill="none"/><ellipse cx="50" cy="62" rx="28" ry="32" fill="none"/><ellipse cx="50" cy="64" rx="18" ry="21" fill="none"/>'
	},
	{
		id: 'vanity_single_36',
		name: '36" Single Bath Vanity',
		category: 'Bath',
		defaultWidth: 36 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 34 * IN,
		color3d: '#f8fafc',
		meshKind: 'vanity',
		draw2d: (ctx, w, d) => drawVanity(ctx, w, d, 1),
		svgPath:
			'<rect x="6" y="16" width="88" height="68" fill="none"/><ellipse cx="50" cy="54" rx="22" ry="20" fill="none"/><circle cx="50" cy="54" r="3" fill="none"/><line x1="50" y1="22" x2="50" y2="38"/>'
	},
	{
		id: 'vanity_double_60',
		name: '60" Double Bath Vanity',
		category: 'Bath',
		defaultWidth: 60 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 34 * IN,
		color3d: '#f8fafc',
		meshKind: 'vanity',
		draw2d: (ctx, w, d) => drawVanity(ctx, w, d, 2),
		svgPath:
			'<rect x="4" y="24" width="92" height="52" fill="none"/><ellipse cx="28" cy="52" rx="14" ry="15" fill="none"/><ellipse cx="72" cy="52" rx="14" ry="15" fill="none"/><circle cx="28" cy="52" r="2.5" fill="none"/><circle cx="72" cy="52" r="2.5" fill="none"/>'
	},
	{
		id: 'vanity_double_72',
		name: '72" Double Bath Vanity',
		category: 'Bath',
		defaultWidth: 72 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 34 * IN,
		color3d: '#f8fafc',
		meshKind: 'vanity',
		draw2d: (ctx, w, d) => drawVanity(ctx, w, d, 2),
		svgPath:
			'<rect x="2" y="26" width="96" height="48" fill="none"/><ellipse cx="26" cy="52" rx="14" ry="14" fill="none"/><ellipse cx="74" cy="52" rx="14" ry="14" fill="none"/><circle cx="26" cy="52" r="2.5" fill="none"/><circle cx="74" cy="52" r="2.5" fill="none"/>'
	},
	{
		id: 'pedestal_sink',
		name: 'Pedestal Sink',
		category: 'Bath',
		defaultWidth: 24 * IN,
		defaultDepth: 20 * IN,
		defaultHeight: 34 * IN,
		color3d: '#ffffff',
		meshKind: 'sink',
		draw2d: (ctx, w, d) => drawPedestalSink(ctx, w, d),
		svgPath:
			'<path d="M12 12 H88 V52 Q88 88 50 88 Q12 88 12 52 Z" fill="none"/><ellipse cx="50" cy="52" rx="26" ry="22" fill="none"/><circle cx="50" cy="52" r="3.5" fill="none"/>'
	},
	{
		id: 'bathtub_60',
		name: '60" Alcove Bathtub',
		category: 'Bath',
		defaultWidth: 60 * IN,
		defaultDepth: 32 * IN,
		defaultHeight: 20 * IN,
		color3d: '#ffffff',
		meshKind: 'tub',
		draw2d: (ctx, w, d) => drawBathtub(ctx, w, d, false),
		svgPath:
			'<rect x="4" y="20" width="92" height="60" fill="none"/><rect x="11" y="28" width="78" height="44" rx="18" fill="none"/><circle cx="24" cy="50" r="3.5" fill="none"/>'
	},
	{
		id: 'freestanding_tub',
		name: '66" Freestanding Soaking Tub',
		category: 'Bath',
		defaultWidth: 66 * IN,
		defaultDepth: 32 * IN,
		defaultHeight: 24 * IN,
		color3d: '#ffffff',
		meshKind: 'tub',
		draw2d: (ctx, w, d) => drawBathtub(ctx, w, d, true),
		svgPath:
			'<rect x="4" y="22" width="92" height="56" rx="26" fill="none"/><rect x="12" y="30" width="76" height="40" rx="18" fill="none"/><circle cx="50" cy="50" r="3.5" fill="none"/>'
	},
	{
		id: 'shower_36x36',
		name: '36"×36" Walk-In Shower',
		category: 'Bath',
		defaultWidth: 36 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 84 * IN,
		color3d: '#e0f2fe',
		meshKind: 'shower',
		draw2d: (ctx, w, d) => drawShower(ctx, w, d),
		svgPath:
			'<rect x="8" y="8" width="84" height="84" fill="none"/><rect x="14" y="14" width="72" height="72" fill="none"/><line x1="14" y1="14" x2="86" y2="86"/><line x1="86" y1="14" x2="14" y2="86"/><circle cx="50" cy="50" r="5" fill="none"/>'
	},
	{
		id: 'shower_60x36',
		name: '60"×36" Walk-In Shower',
		category: 'Bath',
		defaultWidth: 60 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 84 * IN,
		color3d: '#e0f2fe',
		meshKind: 'shower',
		draw2d: (ctx, w, d) => drawShower(ctx, w, d),
		svgPath:
			'<rect x="4" y="18" width="92" height="64" fill="none"/><rect x="10" y="24" width="80" height="52" fill="none"/><line x1="10" y1="24" x2="90" y2="76"/><line x1="90" y1="24" x2="10" y2="76"/><circle cx="50" cy="50" r="5" fill="none"/>'
	},
	{
		id: 'linen_tower',
		name: '24" Linen Tower',
		category: 'Bath',
		defaultWidth: 24 * IN,
		defaultDepth: 18 * IN,
		defaultHeight: 78 * IN,
		color3d: '#f1f5f9',
		meshKind: 'box',
		draw2d: (ctx, w, d) => drawPantryCabinet(ctx, w, d),
		svgPath:
			'<rect x="12" y="18" width="76" height="64" fill="none"/><line x1="12" y1="70" x2="88" y2="70"/><line x1="12" y1="18" x2="88" y2="70"/>'
	},

	// ======================== LIVING (10) ========================
	{
		id: 'sofa_3seat',
		name: '3-Seat Sofa (84")',
		category: 'Living',
		defaultWidth: 84 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 33 * IN,
		color3d: '#94a3b8',
		meshKind: 'sofa',
		draw2d: (ctx, w, d) => drawSofa(ctx, w, d, 3),
		svgPath:
			'<rect x="4" y="24" width="92" height="52" rx="6" fill="none"/><line x1="14" y1="38" x2="86" y2="38"/><line x1="14" y1="24" x2="14" y2="76"/><line x1="86" y1="24" x2="86" y2="76"/><line x1="38" y1="38" x2="38" y2="76"/><line x1="62" y1="38" x2="62" y2="76"/>'
	},
	{
		id: 'sofa_loveseat',
		name: 'Loveseat (60")',
		category: 'Living',
		defaultWidth: 60 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 33 * IN,
		color3d: '#94a3b8',
		meshKind: 'sofa',
		draw2d: (ctx, w, d) => drawSofa(ctx, w, d, 2),
		svgPath:
			'<rect x="8" y="20" width="84" height="60" rx="6" fill="none"/><line x1="18" y1="36" x2="82" y2="36"/><line x1="18" y1="20" x2="18" y2="80"/><line x1="82" y1="20" x2="82" y2="80"/><line x1="50" y1="36" x2="50" y2="80"/>'
	},
	{
		id: 'sofa_sectional_l',
		name: 'L-Shaped Sectional Sofa',
		category: 'Living',
		defaultWidth: 108 * IN,
		defaultDepth: 84 * IN,
		defaultHeight: 33 * IN,
		color3d: '#64748b',
		meshKind: 'sofa',
		draw2d: (ctx, w, d) => drawSectionalL(ctx, w, d),
		svgPath:
			'<path d="M6 12 H94 V88 H60 V48 H6 Z" fill="none"/><line x1="6" y1="22" x2="84" y2="22"/><line x1="84" y1="22" x2="84" y2="88"/><line x1="33" y1="22" x2="33" y2="48"/><line x1="60" y1="22" x2="60" y2="48"/><line x1="60" y1="68" x2="84" y2="68"/>'
	},
	{
		id: 'armchair',
		name: 'Lounge Armchair',
		category: 'Living',
		defaultWidth: 34 * IN,
		defaultDepth: 34 * IN,
		defaultHeight: 33 * IN,
		color3d: '#a8a29e',
		meshKind: 'sofa',
		draw2d: (ctx, w, d) => drawSofa(ctx, w, d, 1),
		svgPath:
			'<rect x="12" y="12" width="76" height="76" rx="8" fill="none"/><line x1="24" y1="30" x2="76" y2="30"/><line x1="24" y1="12" x2="24" y2="88"/><line x1="76" y1="12" x2="76" y2="88"/>'
	},
	{
		id: 'coffee_table',
		name: 'Coffee Table (48")',
		category: 'Living',
		defaultWidth: 48 * IN,
		defaultDepth: 26 * IN,
		defaultHeight: 18 * IN,
		color3d: '#b45309',
		meshKind: 'table_rect',
		draw2d: (ctx, w, d) => {
			roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.08);
			roundedRect(ctx, -w * 0.42, -d * 0.38, w * 0.84, d * 0.76, Math.min(w, d) * 0.04);
		},
		svgPath:
			'<rect x="6" y="22" width="88" height="56" rx="6" fill="none"/><rect x="14" y="30" width="72" height="40" rx="3" fill="none"/>'
	},
	{
		id: 'side_table',
		name: 'Side / End Table',
		category: 'Living',
		defaultWidth: 22 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 24 * IN,
		color3d: '#b45309',
		meshKind: 'table_rect',
		draw2d: (ctx, w, d) => {
			roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.1);
			drawCircle(ctx, 0, 0, Math.min(w, d) * 0.22);
		},
		svgPath: '<rect x="14" y="14" width="72" height="72" rx="8" fill="none"/><circle cx="50" cy="50" r="16" fill="none"/>'
	},
	{
		id: 'media_console',
		name: 'Media Console (72")',
		category: 'Living',
		defaultWidth: 72 * IN,
		defaultDepth: 18 * IN,
		defaultHeight: 24 * IN,
		color3d: '#78350f',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w * 0.4, -d * 0.15, w * 0.4, -d * 0.15);
			drawLine(ctx, -w * 0.18, -d * 0.15, -w * 0.18, d * 0.15);
			drawLine(ctx, w * 0.18, -d * 0.15, w * 0.18, d * 0.15);
		},
		svgPath:
			'<rect x="4" y="34" width="92" height="32" fill="none"/><line x1="14" y1="45" x2="86" y2="45"/><line x1="34" y1="45" x2="34" y2="56"/><line x1="66" y1="45" x2="66" y2="56"/>'
	},
	{
		id: 'fireplace',
		name: 'Fireplace & Hearth (60")',
		category: 'Living',
		defaultWidth: 60 * IN,
		defaultDepth: 24 * IN,
		defaultHeight: 48 * IN,
		color3d: '#78716c',
		meshKind: 'fireplace',
		draw2d: (ctx, w, d) => drawFireplace(ctx, w, d),
		svgPath:
			'<rect x="6" y="26" width="88" height="48" fill="none"/><path d="M18 74 L28 38 H72 L82 74" fill="none"/><circle cx="50" cy="50" r="8" fill="none"/>'
	},
	{
		id: 'bookshelf',
		name: 'Bookshelf (48")',
		category: 'Living',
		defaultWidth: 48 * IN,
		defaultDepth: 14 * IN,
		defaultHeight: 72 * IN,
		color3d: '#92400e',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w / 2, 0, w / 2, 0);
			drawLine(ctx, -w / 6, -d / 2, -w / 6, d / 2);
			drawLine(ctx, w / 6, -d / 2, w / 6, d / 2);
		},
		svgPath:
			'<rect x="6" y="34" width="88" height="32" fill="none"/><line x1="6" y1="50" x2="94" y2="50"/><line x1="36" y1="34" x2="36" y2="66"/><line x1="64" y1="34" x2="64" y2="66"/>'
	},
	{
		id: 'area_rug_8x10',
		name: "Area Rug (8'×10')",
		category: 'Living',
		defaultWidth: 120 * IN,
		defaultDepth: 96 * IN,
		defaultHeight: 0.02,
		color3d: '#d6d3d1',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.save();
			ctx.setLineDash([Math.min(w, d) * 0.04, Math.min(w, d) * 0.03]);
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			ctx.strokeRect(-w * 0.44, -d * 0.42, w * 0.88, d * 0.84);
			ctx.restore();
		},
		svgPath:
			'<rect x="6" y="14" width="88" height="72" fill="none" stroke-dasharray="6 4"/><rect x="14" y="22" width="72" height="56" fill="none" stroke-dasharray="4 4"/>'
	},

	// ======================== BEDROOM (8) ========================
	{
		id: 'bed_king',
		name: 'King Bed (76"×80")',
		category: 'Bedroom',
		defaultWidth: 76 * IN,
		defaultDepth: 80 * IN,
		defaultHeight: 26 * IN,
		color3d: '#e2e8f0',
		meshKind: 'bed',
		draw2d: (ctx, w, d) => drawBed(ctx, w, d, 2),
		svgPath:
			'<rect x="8" y="6" width="84" height="88" rx="3" fill="none"/><line x1="8" y1="12" x2="92" y2="12"/><rect x="14" y="16" width="32" height="16" rx="3" fill="none"/><rect x="54" y="16" width="32" height="16" rx="3" fill="none"/><line x1="8" y1="40" x2="92" y2="40"/><line x1="8" y1="47" x2="92" y2="47"/>'
	},
	{
		id: 'bed_queen',
		name: 'Queen Bed (60"×80")',
		category: 'Bedroom',
		defaultWidth: 60 * IN,
		defaultDepth: 80 * IN,
		defaultHeight: 26 * IN,
		color3d: '#e2e8f0',
		meshKind: 'bed',
		draw2d: (ctx, w, d) => drawBed(ctx, w, d, 2),
		svgPath:
			'<rect x="14" y="6" width="72" height="88" rx="3" fill="none"/><line x1="14" y1="12" x2="86" y2="12"/><rect x="20" y="16" width="26" height="15" rx="3" fill="none"/><rect x="54" y="16" width="26" height="15" rx="3" fill="none"/><line x1="14" y1="40" x2="86" y2="40"/><line x1="14" y1="47" x2="86" y2="47"/>'
	},
	{
		id: 'bed_full',
		name: 'Full / Double Bed (54"×75")',
		category: 'Bedroom',
		defaultWidth: 54 * IN,
		defaultDepth: 75 * IN,
		defaultHeight: 25 * IN,
		color3d: '#e2e8f0',
		meshKind: 'bed',
		draw2d: (ctx, w, d) => drawBed(ctx, w, d, 2),
		svgPath:
			'<rect x="16" y="8" width="68" height="84" rx="3" fill="none"/><line x1="16" y1="14" x2="84" y2="14"/><rect x="22" y="18" width="24" height="14" rx="3" fill="none"/><rect x="54" y="18" width="24" height="14" rx="3" fill="none"/><line x1="16" y1="42" x2="84" y2="42"/>'
	},
	{
		id: 'bed_twin',
		name: 'Twin Bed (38"×75")',
		category: 'Bedroom',
		defaultWidth: 38 * IN,
		defaultDepth: 75 * IN,
		defaultHeight: 24 * IN,
		color3d: '#e2e8f0',
		meshKind: 'bed',
		draw2d: (ctx, w, d) => drawBed(ctx, w, d, 1),
		svgPath:
			'<rect x="24" y="6" width="52" height="88" rx="3" fill="none"/><line x1="24" y1="12" x2="76" y2="12"/><rect x="30" y="16" width="40" height="15" rx="3" fill="none"/><line x1="24" y1="40" x2="76" y2="40"/><line x1="24" y1="47" x2="76" y2="47"/>'
	},
	{
		id: 'nightstand',
		name: 'Nightstand (22")',
		category: 'Bedroom',
		defaultWidth: 22 * IN,
		defaultDepth: 18 * IN,
		defaultHeight: 24 * IN,
		color3d: '#b45309',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w * 0.25, d * 0.32, w * 0.25, d * 0.32);
		},
		svgPath: '<rect x="14" y="20" width="72" height="60" fill="none"/><line x1="34" y1="70" x2="66" y2="70"/>'
	},
	{
		id: 'dresser_6drawer',
		name: '6-Drawer Dresser (60")',
		category: 'Bedroom',
		defaultWidth: 60 * IN,
		defaultDepth: 20 * IN,
		defaultHeight: 34 * IN,
		color3d: '#92400e',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, 0, -d / 2, 0, d / 2);
			drawLine(ctx, -w * 0.35, d * 0.36, -w * 0.15, d * 0.36);
			drawLine(ctx, w * 0.15, d * 0.36, w * 0.35, d * 0.36);
		},
		svgPath:
			'<rect x="6" y="30" width="88" height="40" fill="none"/><line x1="50" y1="30" x2="50" y2="70"/><line x1="20" y1="62" x2="36" y2="62"/><line x1="64" y1="62" x2="80" y2="62"/>'
	},
	{
		id: 'wardrobe',
		name: 'Wardrobe / Armoire (48")',
		category: 'Bedroom',
		defaultWidth: 48 * IN,
		defaultDepth: 24 * IN,
		defaultHeight: 80 * IN,
		color3d: '#78350f',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w / 2, 0, w / 2, 0);
			drawLine(ctx, 0, 0, 0, d / 2);
		},
		svgPath:
			'<rect x="8" y="22" width="84" height="56" fill="none"/><line x1="8" y1="50" x2="92" y2="50"/><line x1="50" y1="50" x2="50" y2="78"/>'
	},
	{
		id: 'crib',
		name: 'Baby Crib (54"×30")',
		category: 'Bedroom',
		defaultWidth: 54 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 40 * IN,
		color3d: '#f8fafc',
		meshKind: 'bed',
		draw2d: (ctx, w, d) => drawCrib(ctx, w, d),
		svgPath:
			'<rect x="6" y="20" width="88" height="60" fill="none"/><rect x="14" y="28" width="72" height="44" fill="none"/><line x1="30" y1="20" x2="30" y2="28"/><line x1="50" y1="20" x2="50" y2="28"/><line x1="70" y1="20" x2="70" y2="28"/>'
	},

	// ======================== DINING & OFFICE (9) ========================
	{
		id: 'dining_table_6',
		name: '6-Seat Dining Table (72")',
		category: 'Dining & Office',
		defaultWidth: 72 * IN,
		defaultDepth: 38 * IN,
		defaultHeight: 30 * IN,
		color3d: '#b45309',
		meshKind: 'table_rect',
		draw2d: (ctx, w, d) => drawDiningTable(ctx, w, d, 3),
		svgPath:
			'<rect x="8" y="26" width="84" height="48" rx="4" fill="none"/><rect x="16" y="14" width="16" height="10" fill="none"/><rect x="42" y="14" width="16" height="10" fill="none"/><rect x="68" y="14" width="16" height="10" fill="none"/><rect x="16" y="76" width="16" height="10" fill="none"/><rect x="42" y="76" width="16" height="10" fill="none"/><rect x="68" y="76" width="16" height="10" fill="none"/>'
	},
	{
		id: 'dining_table_8',
		name: '8-Seat Dining Table (96")',
		category: 'Dining & Office',
		defaultWidth: 96 * IN,
		defaultDepth: 42 * IN,
		defaultHeight: 30 * IN,
		color3d: '#b45309',
		meshKind: 'table_rect',
		draw2d: (ctx, w, d) => drawDiningTable(ctx, w, d, 4),
		svgPath:
			'<rect x="4" y="26" width="92" height="48" rx="4" fill="none"/><rect x="10" y="14" width="14" height="10" fill="none"/><rect x="32" y="14" width="14" height="10" fill="none"/><rect x="54" y="14" width="14" height="10" fill="none"/><rect x="76" y="14" width="14" height="10" fill="none"/><rect x="10" y="76" width="14" height="10" fill="none"/><rect x="32" y="76" width="14" height="10" fill="none"/><rect x="54" y="76" width="14" height="10" fill="none"/><rect x="76" y="76" width="14" height="10" fill="none"/>'
	},
	{
		id: 'dining_table_round',
		name: 'Round Dining Table (54")',
		category: 'Dining & Office',
		defaultWidth: 54 * IN,
		defaultDepth: 54 * IN,
		defaultHeight: 30 * IN,
		color3d: '#b45309',
		meshKind: 'table_round',
		draw2d: (ctx, w, d) => drawRoundTable(ctx, w, d),
		svgPath:
			'<circle cx="50" cy="50" r="32" fill="none"/><circle cx="50" cy="12" r="6" fill="none"/><circle cx="50" cy="88" r="6" fill="none"/><circle cx="12" cy="50" r="6" fill="none"/><circle cx="88" cy="50" r="6" fill="none"/>'
	},
	{
		id: 'dining_chair',
		name: 'Dining Chair',
		category: 'Dining & Office',
		defaultWidth: 19 * IN,
		defaultDepth: 20 * IN,
		defaultHeight: 34 * IN,
		color3d: '#92400e',
		meshKind: 'chair',
		draw2d: (ctx, w, d) => drawChair(ctx, w, d, false),
		svgPath: '<rect x="16" y="14" width="68" height="72" rx="8" fill="none"/><line x1="16" y1="30" x2="84" y2="30"/>'
	},
	{
		id: 'bar_stool',
		name: 'Counter / Bar Stool',
		category: 'Dining & Office',
		defaultWidth: 16 * IN,
		defaultDepth: 16 * IN,
		defaultHeight: 28 * IN,
		color3d: '#64748b',
		meshKind: 'chair',
		draw2d: (ctx, w, d) => {
			drawCircle(ctx, 0, 0, Math.min(w, d) * 0.44);
			drawCircle(ctx, 0, 0, Math.min(w, d) * 0.2);
		},
		svgPath: '<circle cx="50" cy="50" r="36" fill="none"/><circle cx="50" cy="50" r="14" fill="none"/>'
	},
	{
		id: 'desk_60',
		name: '60" Office Desk',
		category: 'Dining & Office',
		defaultWidth: 60 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 30 * IN,
		color3d: '#d97706',
		meshKind: 'desk',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			ctx.strokeRect(-w * 0.22, -d * 0.34, w * 0.44, d * 0.42);
		},
		svgPath: '<rect x="6" y="22" width="88" height="56" fill="none"/><rect x="28" y="30" width="44" height="24" fill="none"/>'
	},
	{
		id: 'desk_l_shape',
		name: 'L-Shaped Executive Desk',
		category: 'Dining & Office',
		defaultWidth: 66 * IN,
		defaultDepth: 60 * IN,
		defaultHeight: 30 * IN,
		color3d: '#b45309',
		meshKind: 'desk',
		draw2d: (ctx, w, d) => drawDeskL(ctx, w, d),
		svgPath: '<path d="M8 10 H92 V90 H54 V50 H8 Z" fill="none"/><rect x="20" y="18" width="30" height="18" fill="none"/>'
	},
	{
		id: 'office_chair',
		name: 'Ergonomic Office Chair',
		category: 'Dining & Office',
		defaultWidth: 26 * IN,
		defaultDepth: 26 * IN,
		defaultHeight: 40 * IN,
		color3d: '#334155',
		meshKind: 'chair',
		draw2d: (ctx, w, d) => drawChair(ctx, w, d, true),
		svgPath:
			'<rect x="18" y="24" width="64" height="58" rx="10" fill="none"/><rect x="16" y="12" width="68" height="16" rx="6" fill="none"/><line x1="12" y1="30" x2="12" y2="70"/><line x1="88" y1="30" x2="88" y2="70"/>'
	},
	{
		id: 'conference_table',
		name: "10' Conference Table",
		category: 'Dining & Office',
		defaultWidth: 120 * IN,
		defaultDepth: 48 * IN,
		defaultHeight: 30 * IN,
		color3d: '#78350f',
		meshKind: 'table_rect',
		draw2d: (ctx, w, d) => drawDiningTable(ctx, w, d, 4),
		svgPath:
			'<rect x="4" y="24" width="92" height="52" rx="12" fill="none"/><rect x="12" y="12" width="14" height="9" fill="none"/><rect x="34" y="12" width="14" height="9" fill="none"/><rect x="56" y="12" width="14" height="9" fill="none"/><rect x="76" y="12" width="14" height="9" fill="none"/><rect x="12" y="79" width="14" height="9" fill="none"/><rect x="34" y="79" width="14" height="9" fill="none"/><rect x="56" y="79" width="14" height="9" fill="none"/><rect x="76" y="79" width="14" height="9" fill="none"/>'
	},

	// ======================== STRUCTURAL & STAIRS (10) ========================
	{
		id: 'stairs_straight',
		name: 'Straight Staircase',
		category: 'Structural & Stairs',
		defaultWidth: 42 * IN,
		defaultDepth: 132 * IN,
		defaultHeight: 108 * IN,
		color3d: '#d6d3d1',
		meshKind: 'stairs',
		draw2d: (ctx, w, d) => drawStairsStraight(ctx, w, d),
		svgPath:
			'<rect x="28" y="4" width="44" height="92" fill="none"/><line x1="28" y1="16" x2="72" y2="16"/><line x1="28" y1="28" x2="72" y2="28"/><line x1="28" y1="40" x2="72" y2="40"/><line x1="28" y1="52" x2="72" y2="52"/><line x1="28" y1="64" x2="72" y2="64"/><line x1="28" y1="76" x2="72" y2="76"/><line x1="28" y1="88" x2="72" y2="88"/><path d="M50 86 V14 M42 24 L50 14 L58 24" fill="none"/>'
	},
	{
		id: 'stairs_l_turn',
		name: 'L-Turn Staircase',
		category: 'Structural & Stairs',
		defaultWidth: 84 * IN,
		defaultDepth: 96 * IN,
		defaultHeight: 108 * IN,
		color3d: '#d6d3d1',
		meshKind: 'stairs',
		draw2d: (ctx, w, d) => drawStairsL(ctx, w, d),
		svgPath:
			'<path d="M8 8 H92 V46 H48 V92 H8 Z" fill="none"/><line x1="8" y1="46" x2="48" y2="46"/><line x1="48" y1="8" x2="48" y2="46"/><line x1="8" y1="62" x2="48" y2="62"/><line x1="8" y1="78" x2="48" y2="78"/><line x1="64" y1="8" x2="64" y2="46"/><line x1="78" y1="8" x2="78" y2="46"/><path d="M28 84 V27 H84 M76 20 L84 27 L76 34" fill="none"/>'
	},
	{
		id: 'stairs_u_turn',
		name: 'U-Turn Staircase',
		category: 'Structural & Stairs',
		defaultWidth: 84 * IN,
		defaultDepth: 108 * IN,
		defaultHeight: 108 * IN,
		color3d: '#d6d3d1',
		meshKind: 'stairs',
		draw2d: (ctx, w, d) => drawStairsU(ctx, w, d),
		svgPath:
			'<rect x="10" y="6" width="80" height="88" fill="none"/><line x1="10" y1="36" x2="90" y2="36"/><line x1="50" y1="36" x2="50" y2="94"/><line x1="10" y1="50" x2="90" y2="50"/><line x1="10" y1="64" x2="90" y2="64"/><line x1="10" y1="78" x2="90" y2="78"/><path d="M30 86 V20 H70 V86 M64 78 L70 86 L76 78" fill="none"/>'
	},
	{
		id: 'stairs_spiral',
		name: 'Spiral Staircase (60")',
		category: 'Structural & Stairs',
		defaultWidth: 60 * IN,
		defaultDepth: 60 * IN,
		defaultHeight: 108 * IN,
		color3d: '#94a3b8',
		meshKind: 'stairs',
		draw2d: (ctx, w, d) => drawStairsSpiral(ctx, w, d),
		svgPath:
			'<circle cx="50" cy="50" r="42" fill="none"/><circle cx="50" cy="50" r="6" fill="none"/><line x1="50" y1="8" x2="50" y2="44"/><line x1="50" y1="56" x2="50" y2="92"/><line x1="8" y1="50" x2="44" y2="50"/><line x1="56" y1="50" x2="92" y2="50"/><line x1="20" y1="20" x2="46" y2="46"/><line x1="54" y1="54" x2="80" y2="80"/><line x1="80" y1="20" x2="54" y2="46"/><line x1="46" y1="54" x2="20" y2="80"/>'
	},
	{
		id: 'column_square',
		name: '12"×12" Structural Column',
		category: 'Structural & Stairs',
		defaultWidth: 12 * IN,
		defaultDepth: 12 * IN,
		defaultHeight: 108 * IN,
		color3d: '#64748b',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w / 2, -d / 2, w / 2, d / 2);
			drawLine(ctx, w / 2, -d / 2, -w / 2, d / 2);
		},
		svgPath:
			'<rect x="16" y="16" width="68" height="68" fill="none"/><line x1="16" y1="16" x2="84" y2="84"/><line x1="84" y1="16" x2="16" y2="84"/>'
	},
	{
		id: 'column_round',
		name: '14" Round Structural Column',
		category: 'Structural & Stairs',
		defaultWidth: 14 * IN,
		defaultDepth: 14 * IN,
		defaultHeight: 108 * IN,
		color3d: '#64748b',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.48;
			drawCircle(ctx, 0, 0, r);
			drawLine(ctx, -r, 0, r, 0);
			drawLine(ctx, 0, -r, 0, r);
		},
		svgPath:
			'<circle cx="50" cy="50" r="36" fill="none"/><line x1="14" y1="50" x2="86" y2="50"/><line x1="50" y1="14" x2="50" y2="86"/>'
	},
	{
		id: 'washer',
		name: 'Washing Machine (27")',
		category: 'Structural & Stairs',
		defaultWidth: 27 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 38 * IN,
		color3d: '#f8fafc',
		meshKind: 'washer',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w / 2, -d * 0.34, w / 2, -d * 0.34);
			drawCircle(ctx, 0, d * 0.08, Math.min(w, d) * 0.3);
			drawCircle(ctx, 0, d * 0.08, Math.min(w, d) * 0.14);
		},
		svgPath:
			'<rect x="10" y="8" width="80" height="84" fill="none"/><line x1="10" y1="22" x2="90" y2="22"/><circle cx="50" cy="56" r="24" fill="none"/><circle cx="50" cy="56" r="10" fill="none"/>'
	},
	{
		id: 'dryer',
		name: 'Clothes Dryer (27")',
		category: 'Structural & Stairs',
		defaultWidth: 27 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 38 * IN,
		color3d: '#f8fafc',
		meshKind: 'washer',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w / 2, -d * 0.34, w / 2, -d * 0.34);
			drawCircle(ctx, 0, d * 0.08, Math.min(w, d) * 0.28);
			drawLine(ctx, -w * 0.16, d * 0.08, w * 0.16, d * 0.08);
		},
		svgPath:
			'<rect x="10" y="8" width="80" height="84" fill="none"/><line x1="10" y1="22" x2="90" y2="22"/><circle cx="50" cy="56" r="22" fill="none"/><line x1="36" y1="56" x2="64" y2="56"/>'
	},
	{
		id: 'water_heater',
		name: 'Water Heater (24")',
		category: 'Structural & Stairs',
		defaultWidth: 24 * IN,
		defaultDepth: 24 * IN,
		defaultHeight: 60 * IN,
		color3d: '#94a3b8',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.46;
			drawCircle(ctx, 0, 0, r);
			drawCircle(ctx, 0, 0, r * 0.72);
			drawLine(ctx, -r * 0.5, -r * 0.5, r * 0.5, r * 0.5);
			drawLine(ctx, r * 0.5, -r * 0.5, -r * 0.5, r * 0.5);
		},
		svgPath:
			'<circle cx="50" cy="50" r="40" fill="none"/><circle cx="50" cy="50" r="28" fill="none"/><line x1="30" y1="30" x2="70" y2="70"/><line x1="70" y1="30" x2="30" y2="70"/>'
	},
	{
		id: 'hvac_unit',
		name: 'HVAC / Furnace Unit (30")',
		category: 'Structural & Stairs',
		defaultWidth: 30 * IN,
		defaultDepth: 30 * IN,
		defaultHeight: 42 * IN,
		color3d: '#94a3b8',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			const r = Math.min(w, d) * 0.36;
			drawCircle(ctx, 0, 0, r);
			drawLine(ctx, -r, 0, r, 0);
			drawLine(ctx, 0, -r, 0, r);
		},
		svgPath:
			'<rect x="10" y="10" width="80" height="80" fill="none"/><circle cx="50" cy="50" r="28" fill="none"/><line x1="22" y1="50" x2="78" y2="50"/><line x1="50" y1="22" x2="50" y2="78"/>'
	},

	// ======================== GARAGE & OUTDOOR (7) ========================
	{
		id: 'car_sedan',
		name: 'Sedan Car (Garage)',
		category: 'Garage & Outdoor',
		defaultWidth: 74 * IN,
		defaultDepth: 186 * IN,
		defaultHeight: 57 * IN,
		color3d: '#64748b',
		meshKind: 'car',
		draw2d: (ctx, w, d) => drawCar(ctx, w, d, false),
		svgPath:
			'<rect x="24" y="4" width="52" height="92" rx="12" fill="none"/><path d="M30 30 H70 L66 44 H34 Z" fill="none"/><path d="M34 64 H66 L70 78 H30 Z" fill="none"/><line x1="34" y1="44" x2="34" y2="64"/><line x1="66" y1="44" x2="66" y2="64"/>'
	},
	{
		id: 'car_suv',
		name: 'SUV / Crossover (Garage)',
		category: 'Garage & Outdoor',
		defaultWidth: 80 * IN,
		defaultDepth: 200 * IN,
		defaultHeight: 68 * IN,
		color3d: '#475569',
		meshKind: 'car',
		draw2d: (ctx, w, d) => drawCar(ctx, w, d, true),
		svgPath:
			'<rect x="22" y="4" width="56" height="92" rx="10" fill="none"/><path d="M28 28 H72 L68 42 H32 Z" fill="none"/><path d="M32 74 H68 L72 86 H28 Z" fill="none"/><line x1="32" y1="42" x2="32" y2="74"/><line x1="68" y1="42" x2="68" y2="74"/>'
	},
	{
		id: 'workbench',
		name: 'Garage Workbench (72")',
		category: 'Garage & Outdoor',
		defaultWidth: 72 * IN,
		defaultDepth: 28 * IN,
		defaultHeight: 36 * IN,
		color3d: '#92400e',
		meshKind: 'counter',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			drawLine(ctx, -w / 2, -d * 0.25, w / 2, -d * 0.25);
			ctx.strokeRect(w * 0.25, d / 2, w * 0.14, d * 0.14);
		},
		svgPath:
			'<rect x="6" y="26" width="88" height="44" fill="none"/><line x1="6" y1="38" x2="94" y2="38"/><rect x="70" y="70" width="14" height="10" fill="none"/>'
	},
	{
		id: 'patio_table',
		name: 'Patio Dining Table (60")',
		category: 'Garage & Outdoor',
		defaultWidth: 60 * IN,
		defaultDepth: 36 * IN,
		defaultHeight: 29 * IN,
		color3d: '#78716c',
		meshKind: 'table_rect',
		draw2d: (ctx, w, d) => {
			drawDiningTable(ctx, w, d, 2);
			drawCircle(ctx, 0, 0, Math.min(w, d) * 0.08);
		},
		svgPath:
			'<rect x="10" y="26" width="80" height="48" rx="6" fill="none"/><circle cx="50" cy="50" r="5" fill="none"/><rect x="22" y="14" width="18" height="9" fill="none"/><rect x="60" y="14" width="18" height="9" fill="none"/><rect x="22" y="77" width="18" height="9" fill="none"/><rect x="60" y="77" width="18" height="9" fill="none"/>'
	},
	{
		id: 'grill_station',
		name: 'Outdoor Grill Station (54")',
		category: 'Garage & Outdoor',
		defaultWidth: 54 * IN,
		defaultDepth: 26 * IN,
		defaultHeight: 38 * IN,
		color3d: '#475569',
		meshKind: 'stove',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			ctx.strokeRect(-w * 0.24, -d * 0.34, w * 0.48, d * 0.68);
			for (let i = -2; i <= 2; i++) {
				drawLine(ctx, i * w * 0.08, -d * 0.34, i * w * 0.08, d * 0.34);
			}
			drawCircle(ctx, w * 0.36, 0, Math.min(w, d) * 0.16);
		},
		svgPath:
			'<rect x="6" y="24" width="88" height="52" fill="none"/><rect x="26" y="32" width="44" height="36" fill="none"/><line x1="36" y1="32" x2="36" y2="68"/><line x1="48" y1="32" x2="48" y2="68"/><line x1="60" y1="32" x2="60" y2="68"/><circle cx="82" cy="50" r="8" fill="none"/>'
	},
	{
		id: 'potted_plant',
		name: 'Potted Indoor Plant',
		category: 'Garage & Outdoor',
		defaultWidth: 22 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 42 * IN,
		color3d: '#16a34a',
		meshKind: 'plant',
		draw2d: (ctx, w, d) => drawPlant(ctx, w, d, false),
		svgPath:
			'<circle cx="50" cy="50" r="38" fill="none"/><circle cx="50" cy="50" r="10" fill="none"/><line x1="50" y1="16" x2="50" y2="40"/><line x1="50" y1="60" x2="50" y2="84"/><line x1="16" y1="50" x2="40" y2="50"/><line x1="60" y1="50" x2="84" y2="50"/>'
	},
	{
		id: 'tree_canopy',
		name: "Landscape Tree Canopy (8')",
		category: 'Garage & Outdoor',
		defaultWidth: 96 * IN,
		defaultDepth: 96 * IN,
		defaultHeight: 168 * IN,
		color3d: '#15803d',
		meshKind: 'plant',
		draw2d: (ctx, w, d) => drawPlant(ctx, w, d, true),
		svgPath:
			'<circle cx="50" cy="50" r="42" fill="none"/><circle cx="50" cy="50" r="6" fill="none"/><line x1="50" y1="14" x2="50" y2="44"/><line x1="50" y1="56" x2="50" y2="86"/><line x1="14" y1="50" x2="44" y2="50"/><line x1="56" y1="50" x2="86" y2="50"/><line x1="24" y1="24" x2="46" y2="46"/><line x1="54" y1="54" x2="76" y2="76"/><line x1="76" y1="24" x2="54" y2="46"/><line x1="46" y1="54" x2="24" y2="76"/>'
	},

	// ======================== ELECTRICAL & MEP (10) ========================
	{
		id: 'elec_duplex_outlet',
		name: 'Duplex Outlet (120V)',
		category: 'Electrical & MEP',
		defaultWidth: 6 * IN,
		defaultDepth: 6 * IN,
		defaultHeight: 5 * IN,
		defaultElevation: 16 * IN,
		color3d: '#f8fafc',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.28;
			drawCircle(ctx, 0, 0, r);
			// Two parallel ANSI duplex receptacle prongs extending from circle
			drawLine(ctx, -r * 0.42, -r * 1.45, -r * 0.42, r * 1.45);
			drawLine(ctx, r * 0.42, -r * 1.45, r * 0.42, r * 1.45);
		},
		svgPath:
			'<circle cx="50" cy="50" r="24" fill="none"/><line x1="40" y1="16" x2="40" y2="84"/><line x1="60" y1="16" x2="60" y2="84"/>'
	},
	{
		id: 'elec_gfci_outlet',
		name: 'GFCI Outlet',
		category: 'Electrical & MEP',
		defaultWidth: 7 * IN,
		defaultDepth: 6 * IN,
		defaultHeight: 5 * IN,
		defaultElevation: 42 * IN,
		color3d: '#f8fafc',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.25;
			const cx = -w * 0.14;
			drawCircle(ctx, cx, 0, r);
			drawLine(ctx, cx - r * 0.42, -r * 1.4, cx - r * 0.42, r * 1.4);
			drawLine(ctx, cx + r * 0.42, -r * 1.4, cx + r * 0.42, r * 1.4);
			// Crisp vector 'G' mark to the right
			const gx = w * 0.26;
			const gr = r * 0.65;
			ctx.beginPath();
			ctx.arc(gx, 0, gr, -Math.PI * 0.25, Math.PI * 1.85, true);
			ctx.lineTo(gx + gr, 0);
			ctx.lineTo(gx + gr * 0.15, 0);
			ctx.stroke();
		},
		svgPath:
			'<circle cx="38" cy="50" r="20" fill="none"/><line x1="30" y1="22" x2="30" y2="78"/><line x1="46" y1="22" x2="46" y2="78"/><path d="M84 40 A13 13 0 1 0 86 52 H74" fill="none"/>'
	},
	{
		id: 'elec_switch',
		name: 'Wall Light Switch',
		category: 'Electrical & MEP',
		defaultWidth: 6 * IN,
		defaultDepth: 6 * IN,
		defaultHeight: 5 * IN,
		defaultElevation: 44 * IN,
		color3d: '#f8fafc',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			const s = Math.min(w, d) * 0.36;
			// Architectural 'S' switch symbol
			ctx.beginPath();
			ctx.moveTo(s * 0.55, -s * 0.65);
			ctx.bezierCurveTo(s * 0.55, -s * 1.1, -s * 0.6, -s * 1.05, -s * 0.55, -s * 0.42);
			ctx.bezierCurveTo(-s * 0.5, 0.05 * s, s * 0.55, -0.05 * s, s * 0.55, s * 0.45);
			ctx.bezierCurveTo(s * 0.55, s * 1.05, -s * 0.55, s * 1.1, -s * 0.6, s * 0.62);
			ctx.stroke();
			// Subtle vertical stem accent
			drawLine(ctx, 0, -s * 1.05, 0, s * 1.05);
		},
		svgPath:
			'<path d="M68 28 C68 14 32 14 32 34 C32 52 68 48 68 68 C68 86 32 86 32 72" fill="none"/><line x1="50" y1="12" x2="50" y2="88"/>'
	},
	{
		id: 'elec_recessed_light',
		name: 'Recessed Can Light',
		category: 'Electrical & MEP',
		defaultWidth: 8 * IN,
		defaultDepth: 8 * IN,
		defaultHeight: 2 * IN,
		defaultElevation: 2.7,
		color3d: '#fef08a',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.44;
			drawCircle(ctx, 0, 0, r);
			drawCircle(ctx, 0, 0, r * 0.62);
			drawLine(ctx, -r, 0, r, 0);
			drawLine(ctx, 0, -r, 0, r);
		},
		svgPath:
			'<circle cx="50" cy="50" r="38" fill="none"/><circle cx="50" cy="50" r="22" fill="none"/><line x1="12" y1="50" x2="88" y2="50"/><line x1="50" y1="12" x2="50" y2="88"/>'
	},
	{
		id: 'elec_ceiling_fan',
		name: 'Ceiling Fan (52")',
		category: 'Electrical & MEP',
		defaultWidth: 52 * IN,
		defaultDepth: 52 * IN,
		defaultHeight: 12 * IN,
		defaultElevation: 2.5,
		color3d: '#cbd5e1',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.46;
			const hub = r * 0.18;
			drawCircle(ctx, 0, 0, hub);
			// 4 swept blades
			for (let i = 0; i < 4; i++) {
				const a = (i * Math.PI) / 2 + Math.PI / 4;
				const ca = Math.cos(a);
				const sa = Math.sin(a);
				const px = -sa;
				const py = ca;
				const bw = r * 0.14;
				ctx.beginPath();
				ctx.moveTo(ca * hub + px * bw * 0.45, sa * hub + py * bw * 0.45);
				ctx.lineTo(ca * r + px * bw, sa * r + py * bw);
				ctx.lineTo(ca * r - px * bw, sa * r - py * bw);
				ctx.lineTo(ca * hub - px * bw * 0.45, sa * hub - py * bw * 0.45);
				ctx.closePath();
				ctx.stroke();
			}
		},
		svgPath:
			'<circle cx="50" cy="50" r="9" fill="none"/><path d="M56 44 L82 14 L90 22 L56 48 Z" fill="none"/><path d="M56 56 L86 82 L78 90 L52 56 Z" fill="none"/><path d="M44 56 L18 86 L10 78 L44 52 Z" fill="none"/><path d="M44 44 L14 18 L22 10 L48 44 Z" fill="none"/>'
	},
	{
		id: 'elec_smoke_detector',
		name: 'Smoke / CO Detector',
		category: 'Electrical & MEP',
		defaultWidth: 8 * IN,
		defaultDepth: 8 * IN,
		defaultHeight: 2 * IN,
		defaultElevation: 2.7,
		color3d: '#f8fafc',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.44;
			drawCircle(ctx, 0, 0, r);
			// Crisp vector 'S' on left half
			const h = r * 0.42;
			const sx = -r * 0.3;
			ctx.beginPath();
			ctx.moveTo(sx + h * 0.45, -h * 0.65);
			ctx.lineTo(sx - h * 0.35, -h * 0.65);
			ctx.lineTo(sx - h * 0.35, 0);
			ctx.lineTo(sx + h * 0.45, 0);
			ctx.lineTo(sx + h * 0.45, h * 0.65);
			ctx.lineTo(sx - h * 0.45, h * 0.65);
			ctx.stroke();
			// Crisp vector 'D' on right half
			const dx = r * 0.14;
			ctx.beginPath();
			ctx.moveTo(dx, -h * 0.65);
			ctx.lineTo(dx, h * 0.65);
			ctx.lineTo(dx + h * 0.42, h * 0.65);
			ctx.arc(dx + h * 0.42, 0, h * 0.65, Math.PI / 2, -Math.PI / 2, true);
			ctx.closePath();
			ctx.stroke();
		},
		svgPath:
			'<circle cx="50" cy="50" r="38" fill="none"/><path d="M44 38 H32 V50 H44 V62 H30" fill="none"/><path d="M54 38 V62 H62 A12 12 0 0 0 62 38 Z" fill="none"/>'
	},
	{
		id: 'elec_panel_200a',
		name: '200A Breaker Panel',
		category: 'Electrical & MEP',
		defaultWidth: 16 * IN,
		defaultDepth: 6 * IN,
		defaultHeight: 36 * IN,
		defaultElevation: 48 * IN,
		color3d: '#64748b',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			ctx.strokeRect(-w / 2, -d / 2, w, d);
			// Diagonal ANSI panelboard division + hatch lines in one half
			drawLine(ctx, -w / 2, -d / 2, w / 2, d / 2);
			for (let i = 1; i <= 5; i++) {
				const t = i / 6;
				const x = -w / 2 + w * t;
				const yDiag = -d / 2 + d * t;
				drawLine(ctx, x, yDiag, x, d / 2);
			}
		},
		svgPath:
			'<rect x="8" y="30" width="84" height="40" fill="none"/><line x1="8" y1="30" x2="92" y2="70"/><line x1="22" y1="37" x2="22" y2="70"/><line x1="36" y1="43" x2="36" y2="70"/><line x1="50" y1="50" x2="50" y2="70"/><line x1="64" y1="57" x2="64" y2="70"/><line x1="78" y1="63" x2="78" y2="70"/>'
	},
	{
		id: 'mep_water_heater',
		name: 'Water Heater (22")',
		category: 'Electrical & MEP',
		defaultWidth: 22 * IN,
		defaultDepth: 22 * IN,
		defaultHeight: 60 * IN,
		color3d: '#94a3b8',
		meshKind: 'column',
		draw2d: (ctx, w, d) => {
			const r = Math.min(w, d) * 0.46;
			drawCircle(ctx, 0, 0, r);
			drawCircle(ctx, 0, 0, r * 0.8);
			// Vector 'W' on left
			const h = r * 0.34;
			ctx.beginPath();
			ctx.moveTo(-r * 0.56, -h);
			ctx.lineTo(-r * 0.42, h);
			ctx.lineTo(-r * 0.28, -h * 0.2);
			ctx.lineTo(-r * 0.14, h);
			ctx.lineTo(0, -h);
			ctx.stroke();
			// Vector 'H' on right
			drawLine(ctx, r * 0.14, -h, r * 0.14, h);
			drawLine(ctx, r * 0.52, -h, r * 0.52, h);
			drawLine(ctx, r * 0.14, 0, r * 0.52, 0);
		},
		svgPath:
			'<circle cx="50" cy="50" r="40" fill="none"/><circle cx="50" cy="50" r="32" fill="none"/><polyline points="24,38 30,62 37,46 44,62 50,38" fill="none"/><line x1="58" y1="38" x2="58" y2="62"/><line x1="74" y1="38" x2="74" y2="62"/><line x1="58" y1="50" x2="74" y2="50"/>'
	},
	{
		id: 'mep_minisplit',
		name: 'Mini-Split AC Unit',
		category: 'Electrical & MEP',
		defaultWidth: 36 * IN,
		defaultDepth: 10 * IN,
		defaultHeight: 12 * IN,
		defaultElevation: 2.2,
		color3d: '#f1f5f9',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			roundedRect(ctx, -w / 2, -d / 2, w, d, Math.min(w, d) * 0.12);
			// Supply louver lines
			drawLine(ctx, -w * 0.42, d * 0.12, w * 0.42, d * 0.12);
			drawLine(ctx, -w * 0.42, d * 0.3, w * 0.42, d * 0.3);
			// Airflow directional ticks
			for (let i = -2; i <= 2; i++) {
				const x = i * w * 0.16;
				drawLine(ctx, x, -d * 0.25, x, -d * 0.05);
			}
		},
		svgPath:
			'<rect x="6" y="30" width="88" height="40" rx="5" fill="none"/><line x1="14" y1="54" x2="86" y2="54"/><line x1="14" y1="62" x2="86" y2="62"/><line x1="22" y1="38" x2="22" y2="46"/><line x1="36" y1="38" x2="36" y2="46"/><line x1="50" y1="38" x2="50" y2="46"/><line x1="64" y1="38" x2="64" y2="46"/><line x1="78" y1="38" x2="78" y2="46"/>'
	},
	{
		id: 'mep_floor_drain',
		name: 'Floor Drain',
		category: 'Electrical & MEP',
		defaultWidth: 8 * IN,
		defaultDepth: 8 * IN,
		defaultHeight: 1 * IN,
		color3d: '#64748b',
		meshKind: 'box',
		draw2d: (ctx, w, d) => {
			const s = Math.min(w, d) * 0.44;
			ctx.strokeRect(-s, -s, s * 2, s * 2);
			drawCircle(ctx, 0, 0, s * 0.72);
			// Grate FD cross
			drawLine(ctx, -s * 0.72, -s * 0.72, s * 0.72, s * 0.72);
			drawLine(ctx, s * 0.72, -s * 0.72, -s * 0.72, s * 0.72);
		},
		svgPath:
			'<rect x="14" y="14" width="72" height="72" fill="none"/><circle cx="50" cy="50" r="26" fill="none"/><line x1="28" y1="28" x2="72" y2="72"/><line x1="72" y1="28" x2="28" y2="72"/>'
	}
];

const SYMBOL_MAP = new Map<string, ArchitecturalSymbol>(
	ARCHITECTURAL_SYMBOLS.map((s) => [s.id, s])
);

export function getSymbolById(id: string): ArchitecturalSymbol | undefined {
	return SYMBOL_MAP.get(id);
}
