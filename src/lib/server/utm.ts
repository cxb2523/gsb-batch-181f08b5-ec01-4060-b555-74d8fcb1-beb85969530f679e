export interface RawUtmInput {
	source?: unknown;
	utm_source?: unknown;
	medium?: unknown;
	utm_medium?: unknown;
	campaign?: unknown;
	utm_campaign?: unknown;
	term?: unknown;
	utm_term?: unknown;
	device?: unknown;
	utm_device?: unknown;
	gclid?: unknown;
	landingPath?: unknown;
	landing_path?: unknown;
	sessionId?: unknown;
	session_id?: unknown;
}

export interface NormalizedUtm {
	source: string | null;
	medium: string | null;
	campaign: string | null;
	term: string | null;
	device: string | null;
	gclid: string | null;
	landingPath: string | null;
	sessionId: string | null;
}

function optStr(v: unknown, maxLen = 200): string | null {
	if (typeof v !== 'string') return null;
	const s = v.trim();
	return s ? s.slice(0, maxLen) : null;
}

export function normalizeUtmInput(utm: RawUtmInput | null | undefined): NormalizedUtm {
	if (!utm || typeof utm !== 'object') {
		return {
			source: null,
			medium: null,
			campaign: null,
			term: null,
			device: null,
			gclid: null,
			landingPath: null,
			sessionId: null
		};
	}

	return {
		source: optStr(utm.source, 120) ?? optStr(utm.utm_source, 120),
		medium: optStr(utm.medium, 120) ?? optStr(utm.utm_medium, 120),
		campaign: optStr(utm.campaign, 160) ?? optStr(utm.utm_campaign, 160),
		term: optStr(utm.term, 160) ?? optStr(utm.utm_term, 160),
		device: optStr(utm.device, 64) ?? optStr(utm.utm_device, 64),
		gclid: optStr(utm.gclid, 160),
		landingPath: optStr(utm.landingPath, 240) ?? optStr(utm.landing_path, 240),
		sessionId: optStr(utm.sessionId, 128) ?? optStr(utm.session_id, 128)
	};
}
