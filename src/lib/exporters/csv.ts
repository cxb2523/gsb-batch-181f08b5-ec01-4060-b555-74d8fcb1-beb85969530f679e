import type { ComputedPlan, FloorPlan } from '#lib/cad/types.js';
import {
	computeAllLevels,
	computeCombinedBuildingTakeoff,
	getPlanLevels
} from '#lib/cad/levels.js';
import {
	formatArea,
	formatLength,
	metersToFeet,
	sqMetersToSqFeet
} from '#lib/cad/units.js';

export interface CsvExportOptions {
	allLevels?: boolean;
}

function csvCell(value: string | number | undefined | null): string {
	const str = value == null ? '' : String(value);
	if (/[",\r\n]/.test(str)) {
		return `"${str.replace(/"/g, '""')}"`;
	}
	return str;
}

function row(cells: (string | number | undefined | null)[]): string {
	return cells.map(csvCell).join(',');
}

/**
 * Compile a TrueDraft FloorPlan and ComputedPlan into an Excel-friendly CSV schedule & material takeoff report.
 */
export function compileTakeoffToCsv(
	plan: FloorPlan,
	computed: ComputedPlan,
	opts?: CsvExportOptions
): string {
	const meta = plan.projectMeta;
	const isImp = plan.units === 'imperial';
	const lenUnit = isImp ? 'LF' : 'm';
	const areaUnit = isImp ? 'sq ft' : 'm²';
	const fmtLenQty = (m: number) => (isImp ? metersToFeet(m).toFixed(1) : m.toFixed(2));
	const fmtAreaQty = (sqm: number) =>
		isImp ? Math.round(sqMetersToSqFeet(sqm)).toString() : sqm.toFixed(2);

	const planLevels = getPlanLevels(plan);
	const isMultiLevel = opts?.allLevels === true && planLevels.length > 1;

	if (isMultiLevel) {
		const entries = computeAllLevels(plan);
		const combined = computeCombinedBuildingTakeoff(entries);
		const lines: string[] = [];

		// 1. Project Summary
		lines.push(row(['PROJECT SUMMARY']));
		lines.push(row(['Field', 'Value']));
		lines.push(row(['Project Name', plan.name || 'Untitled Project']));
		lines.push(row(['Address', meta.address || '']));
		lines.push(row(['Client', meta.clientName || '']));
		lines.push(row(['Firm', meta.firmName || '']));
		lines.push(row(['Drawn By', meta.drawnBy || '']));
		lines.push(row(['Date', meta.date || '']));
		lines.push(row(['Sheet', meta.sheetNumber || 'A1.0']));
		lines.push(row(['Revision', meta.revision || 'A']));
		lines.push(row(['Scale', plan.scale]));
		lines.push(row(['Units', isImp ? 'Imperial' : 'Metric']));
		lines.push(row(['Stories / Levels', entries.length]));
		lines.push(row(['Total Net Area', formatArea(combined.floorAreaSqM, plan.units)]));
		lines.push(row(['Total Gross Area', formatArea(combined.grossAreaSqM, plan.units)]));
		lines.push(row(['Room Count', combined.roomCount]));
		lines.push(row(['Door Count', combined.doorCount]));
		lines.push(row(['Window Count', combined.windowCount]));
		lines.push(row(['Fixture Count', combined.fixtureCount]));
		lines.push('');

		// 2. Per-Level Summary
		lines.push(row(['LEVEL SUMMARY']));
		lines.push(row(['Level', 'Elevation', 'Rooms', `Net Area (${areaUnit})`, 'Formatted Area', 'Doors', 'Windows']));
		for (const lvl of combined.levels) {
			lines.push(
				row([
					lvl.levelName,
					formatLength(lvl.elevationM, plan.units),
					lvl.roomCount,
					fmtAreaQty(lvl.areaSqM),
					formatArea(lvl.areaSqM, plan.units),
					lvl.doorCount,
					lvl.windowCount
				])
			);
		}
		lines.push('');

		// 3. Per-Level Room Schedule
		lines.push(row(['ROOM SCHEDULE']));
		lines.push(
			row([
				'Level',
				'Room Name',
				'Floor Finish',
				`Area (${areaUnit})`,
				'Formatted Area',
				`Perimeter (${lenUnit})`,
				'Formatted Perimeter'
			])
		);
		for (const entry of entries) {
			for (const r of entry.computed.rooms) {
				lines.push(
					row([
						entry.level.name,
						r.name,
						r.floorMaterial,
						fmtAreaQty(r.areaSqM),
						formatArea(r.areaSqM, plan.units),
						fmtLenQty(r.perimeterM),
						formatLength(r.perimeterM, plan.units)
					])
				);
			}
		}
		lines.push(
			row([
				'ALL LEVELS',
				'TOTAL NET FLOOR AREA',
				'',
				fmtAreaQty(combined.floorAreaSqM),
				formatArea(combined.floorAreaSqM, plan.units),
				'',
				''
			])
		);
		lines.push(
			row([
				'ALL LEVELS',
				'TOTAL GROSS FOOTPRINT',
				'',
				fmtAreaQty(combined.grossAreaSqM),
				formatArea(combined.grossAreaSqM, plan.units),
				'',
				''
			])
		);
		lines.push('');

		// 4. Combined Door Schedule
		lines.push(row(['DOOR SCHEDULE']));
		lines.push(row(['Level', 'Tag', 'Type', 'Width', 'Height']));
		for (const entry of entries) {
			for (const d of entry.computed.takeoff.doorSchedule) {
				lines.push(
					row([
						entry.level.name,
						d.tag,
						d.typeLabel,
						formatLength(d.widthM, plan.units, 'fine'),
						formatLength(d.heightM, plan.units, 'fine')
					])
				);
			}
		}
		lines.push('');

		// 5. Combined Window Schedule
		lines.push(row(['WINDOW SCHEDULE']));
		lines.push(row(['Level', 'Tag', 'Type', 'Width', 'Height', 'Sill Height']));
		for (const entry of entries) {
			for (const w of entry.computed.takeoff.windowSchedule) {
				lines.push(
					row([
						entry.level.name,
						w.tag,
						w.typeLabel,
						formatLength(w.widthM, plan.units, 'fine'),
						formatLength(w.heightM, plan.units, 'fine'),
						formatLength(w.sillHeightM, plan.units, 'fine')
					])
				);
			}
		}
		lines.push('');

		// 6. Combined Multi-Story Material Takeoff Estimate
		lines.push(row(['MATERIAL TAKEOFF ESTIMATE']));
		lines.push(row(['Item', 'Quantity', 'Unit', 'Notes']));
		lines.push(row(['Exterior Walls', fmtLenQty(combined.exteriorWallLengthM), lenUnit, 'Combined perimeter structural wall length']));
		lines.push(row(['Interior Walls', fmtLenQty(combined.interiorWallLengthM), lenUnit, 'Combined interior partition wall length']));
		lines.push(row(['Total Walls', fmtLenQty(combined.totalWallLengthM), lenUnit, 'Combined exterior + interior wall length']));
		lines.push(row(['Drywall Area', fmtAreaQty(combined.drywallAreaSqM), areaUnit, 'Combined net interior wall face area']));
		lines.push(row(['4x8 Drywall Sheets', combined.drywallSheets4x8, 'sheets', 'Combined includes 10% cutting waste']));
		lines.push(row(['Interior Paint (2 Coats)', combined.paintGallons2Coats, 'gallons', 'Estimated at 350 sq ft / gal per coat']));
		lines.push(row(['Baseboard Trim', fmtLenQty(combined.baseboardLinearM), lenUnit, 'Combined room perimeters minus door openings']));
		lines.push(row(['Flooring Material', fmtAreaQty(combined.flooringSqMWith10PctWaste), areaUnit, 'Combined includes 10% waste allowance']));

		return lines.join('\r\n') + '\r\n';
	}

	const tk = computed.takeoff;
	const lines: string[] = [];

	// 1. Project Summary
	lines.push(row(['PROJECT SUMMARY']));
	lines.push(row(['Field', 'Value']));
	lines.push(row(['Project Name', plan.name || 'Untitled Project']));
	lines.push(row(['Address', meta.address || '']));
	lines.push(row(['Client', meta.clientName || '']));
	lines.push(row(['Firm', meta.firmName || '']));
	lines.push(row(['Drawn By', meta.drawnBy || '']));
	lines.push(row(['Date', meta.date || '']));
	lines.push(row(['Sheet', meta.sheetNumber || 'A1.0']));
	lines.push(row(['Revision', meta.revision || 'A']));
	lines.push(row(['Scale', plan.scale]));
	lines.push(row(['Units', isImp ? 'Imperial' : 'Metric']));
	lines.push(row(['Total Net Area', formatArea(tk.totalNetAreaSqM, plan.units)]));
	lines.push(row(['Total Gross Area', formatArea(tk.totalGrossAreaSqM, plan.units)]));
	lines.push(row(['Room Count', tk.roomCount]));
	lines.push(row(['Door Count', tk.doorCount]));
	lines.push(row(['Window Count', tk.windowCount]));
	lines.push(row(['Fixture Count', tk.fixtureCount]));
	lines.push('');

	// 2. Room Schedule
	lines.push(row(['ROOM SCHEDULE']));
	lines.push(row(['Room Name', 'Floor Finish', `Area (${areaUnit})`, 'Formatted Area', `Perimeter (${lenUnit})`, 'Formatted Perimeter']));
	for (const r of computed.rooms) {
		lines.push(
			row([
				r.name,
				r.floorMaterial,
				fmtAreaQty(r.areaSqM),
				formatArea(r.areaSqM, plan.units),
				fmtLenQty(r.perimeterM),
				formatLength(r.perimeterM, plan.units)
			])
		);
	}
	lines.push(
		row([
			'TOTAL NET FLOOR AREA',
			'',
			fmtAreaQty(tk.totalNetAreaSqM),
			formatArea(tk.totalNetAreaSqM, plan.units),
			'',
			''
		])
	);
	lines.push(
		row([
			'TOTAL GROSS FOOTPRINT',
			'',
			fmtAreaQty(tk.totalGrossAreaSqM),
			formatArea(tk.totalGrossAreaSqM, plan.units),
			'',
			''
		])
	);
	lines.push('');

	// 3. Door Schedule
	lines.push(row(['DOOR SCHEDULE']));
	lines.push(row(['Tag', 'Type', 'Width', 'Height']));
	for (const d of tk.doorSchedule) {
		lines.push(
			row([
				d.tag,
				d.typeLabel,
				formatLength(d.widthM, plan.units, 'fine'),
				formatLength(d.heightM, plan.units, 'fine')
			])
		);
	}
	lines.push('');

	// 4. Window Schedule
	lines.push(row(['WINDOW SCHEDULE']));
	lines.push(row(['Tag', 'Type', 'Width', 'Height', 'Sill Height']));
	for (const w of tk.windowSchedule) {
		lines.push(
			row([
				w.tag,
				w.typeLabel,
				formatLength(w.widthM, plan.units, 'fine'),
				formatLength(w.heightM, plan.units, 'fine'),
				formatLength(w.sillHeightM, plan.units, 'fine')
			])
		);
	}
	lines.push('');

	// 5. Material Takeoff Estimate
	lines.push(row(['MATERIAL TAKEOFF ESTIMATE']));
	lines.push(row(['Item', 'Quantity', 'Unit', 'Notes']));
	lines.push(row(['Exterior Walls', fmtLenQty(tk.exteriorWallLengthM), lenUnit, 'Perimeter structural wall length']));
	lines.push(row(['Interior Walls', fmtLenQty(tk.interiorWallLengthM), lenUnit, 'Interior partition wall length']));
	lines.push(row(['Total Walls', fmtLenQty(tk.totalWallLengthM), lenUnit, 'Combined exterior + interior wall length']));
	lines.push(row(['Drywall Area', fmtAreaQty(tk.drywallAreaSqM), areaUnit, 'Net interior wall face area']));
	lines.push(row(['4x8 Drywall Sheets', tk.drywallSheets4x8, 'sheets', 'Includes 10% cutting waste']));
	lines.push(row(['Interior Paint (2 Coats)', tk.paintGallonsTwoCoats, 'gallons', 'Estimated at 350 sq ft / gal per coat']));
	lines.push(row(['Baseboard Trim', fmtLenQty(tk.baseboardLengthM), lenUnit, 'Room perimeters minus door openings']));
	lines.push(row(['Flooring Material', fmtAreaQty(tk.flooringSqMWithWaste), areaUnit, 'Includes 10% waste allowance']));

	return lines.join('\r\n') + '\r\n';
}
