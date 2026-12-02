import { METERS_PER_FOOT, SQ_FEET_PER_SQ_METER, type UnitSystem } from './types';

export function metersToFeet(m: number): number {
	return m / METERS_PER_FOOT;
}

export function feetToMeters(ft: number): number {
	return ft * METERS_PER_FOOT;
}

export function sqMetersToSqFeet(sqm: number): number {
	return sqm * SQ_FEET_PER_SQ_METER;
}

function gcd(a: number, b: number): number {
	let x = Math.abs(a);
	let y = Math.abs(b);
	while (y !== 0) {
		const t = y;
		y = x % y;
		x = t;
	}
	return x || 1;
}

export function formatLength(
	meters: number,
	units: UnitSystem,
	precision: 'coarse' | 'fine' = 'coarse'
): string {
	if (!Number.isFinite(meters)) return units === 'imperial' ? '0"' : '0.00 m';
	const isNeg = meters < -1e-9;
	const absM = Math.abs(meters) < 1e-9 ? 0 : Math.abs(meters);
	const sign = isNeg ? '-' : '';

	if (units === 'metric') {
		if (absM > 0 && absM < 1) {
			const mm = Math.round(absM * 1000);
			if (mm < 1000) {
				return `${sign}${mm} mm`;
			}
		}
		const decimals = precision === 'fine' ? 3 : 2;
		return `${sign}${absM.toFixed(decimals)} m`;
	}

	// Imperial: feet and inches with 1/2" (coarse) or 1/4" (fine) fractions
	const denom = precision === 'fine' ? 4 : 2;
	const totalInches = (absM / METERS_PER_FOOT) * 12;
	const totalSteps = Math.round(totalInches * denom);
	const stepsPerFoot = 12 * denom;

	const feet = Math.floor(totalSteps / stepsPerFoot);
	const remSteps = totalSteps - feet * stepsPerFoot;
	const wholeInches = Math.floor(remSteps / denom);
	const fracSteps = remSteps - wholeInches * denom;

	let inchStr: string;
	if (fracSteps === 0) {
		inchStr = `${wholeInches}`;
	} else {
		const d = gcd(fracSteps, denom);
		const num = fracSteps / d;
		const den = denom / d;
		inchStr = wholeInches > 0 ? `${wholeInches} ${num}/${den}` : `${num}/${den}`;
	}

	if (feet === 0) {
		return `${sign}${inchStr}"`;
	}
	return `${sign}${feet}'-${inchStr}"`;
}

export function formatArea(sqMeters: number, units: UnitSystem): string {
	if (!Number.isFinite(sqMeters)) return units === 'imperial' ? '0.0 sq ft' : '0.0 m²';
	const clean = Math.abs(sqMeters) < 1e-9 ? 0 : sqMeters;

	if (units === 'metric') {
		return `${clean.toFixed(1)} m²`;
	}

	const sqFt = sqMetersToSqFeet(clean);
	if (Math.abs(sqFt) >= 100) {
		return `${Math.round(sqFt).toLocaleString('en-US')} sq ft`;
	}
	return `${sqFt.toFixed(1)} sq ft`;
}

function parseNumberOrFraction(raw: string): number | null {
	const s = raw.trim();
	if (!s) return null;

	// Mixed fraction: "6 1/2" or "6-1/2"
	const mixed = s.match(/^(\d+(?:\.\d+)?)\s*[-\s]\s*(\d+)\s*\/\s*(\d+)$/);
	if (mixed) {
		const whole = Number(mixed[1]);
		const num = Number(mixed[2]);
		const den = Number(mixed[3]);
		if (!Number.isFinite(whole) || !Number.isFinite(num) || !Number.isFinite(den) || den === 0) {
			return null;
		}
		return whole + num / den;
	}

	// Simple fraction: "1/2"
	const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
	if (frac) {
		const num = Number(frac[1]);
		const den = Number(frac[2]);
		if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
		return num / den;
	}

	// Plain decimal/integer
	if (/^\d+(?:\.\d+)?$/.test(s)) {
		const n = Number(s);
		return Number.isFinite(n) ? n : null;
	}

	return null;
}

export function parseLength(input: string, defaultUnits: UnitSystem): number | null {
	if (typeof input !== 'string') return null;
	let s = input
		.trim()
		.replace(/[’′]/g, "'")
		.replace(/[”″]/g, '"')
		.replace(/½/g, ' 1/2')
		.replace(/¼/g, ' 1/4')
		.replace(/¾/g, ' 3/4')
		.replace(/⅛/g, ' 1/8')
		.replace(/⅜/g, ' 3/8')
		.replace(/⅝/g, ' 5/8')
		.replace(/⅞/g, ' 7/8')
		.replace(/\s+/g, ' ')
		.trim();

	if (!s) return null;

	let sign = 1;
	if (s.startsWith('-')) {
		sign = -1;
		s = s.slice(1).trim();
	} else if (s.startsWith('+')) {
		s = s.slice(1).trim();
	}
	if (!s) return null;

	// Metric: mm, cm, m
	const metricMatch = s.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/i);
	if (metricMatch) {
		const val = Number(metricMatch[1]);
		if (!Number.isFinite(val)) return null;
		const unit = metricMatch[2].toLowerCase();
		if (unit === 'mm') return sign * (val / 1000);
		if (unit === 'cm') return sign * (val / 100);
		return sign * val;
	}

	// Imperial: feet + optional inches (e.g. 14'6", 14'-6", 14' 6 1/2", 14ft 6in, 14.5')
	const feetAndInches = s.match(
		/^(\d+(?:\.\d+)?)\s*(?:'|ft\.?|feet)\s*(?:[-\s]*([0-9./\s-]+?)\s*(?:"|in\.?|inches)?)?$/i
	);
	if (feetAndInches) {
		const feet = Number(feetAndInches[1]);
		if (!Number.isFinite(feet)) return null;
		let inches = 0;
		if (feetAndInches[2] && feetAndInches[2].trim() !== '') {
			const parsedIn = parseNumberOrFraction(feetAndInches[2]);
			if (parsedIn === null) return null;
			inches = parsedIn;
		}
		return sign * feetToMeters(feet + inches / 12);
	}

	// Imperial: inches only (e.g. 36", 36in, 8 1/2", 1/2 in)
	const inchesOnly = s.match(/^([0-9./\s-]+?)\s*(?:"|in\.?|inches)$/i);
	if (inchesOnly) {
		const inches = parseNumberOrFraction(inchesOnly[1]);
		if (inches === null) return null;
		return sign * feetToMeters(inches / 12);
	}

	// Bare number (uses defaultUnits: feet for imperial, meters for metric)
	if (/^\d+(?:\.\d+)?$/.test(s)) {
		const val = Number(s);
		if (!Number.isFinite(val)) return null;
		return sign * (defaultUnits === 'imperial' ? feetToMeters(val) : val);
	}

	return null;
}
