import type { RequestHandler } from './$types';
import { db } from '#lib/server/platform.js';
import { normalizeUtmInput, type RawUtmInput } from '#lib/server/utm.js';

const ALLOWED_EVENTS = new Set([
	'page_view',
	'landing_view',
	'studio_open',
	'template_load',
	'wall_draw',
		'ai_trace',
		'ai_trace_open',
		'ai_trace_start',
			'ai_trace_complete',
			'ai_trace_quota_hit',
			'ai_trace_upload_error',
			'ai_trace_paste',
			'export_click',
		'export_pdf',
		'export_dxf',
		'export_obj',
		'export_png',
		'export_png_2d',
		'export_png_3d',
		'export_svg',
		'export_csv',
		'paywall_view',
		'pricing_view',
		'checkout_start',
		'checkout_complete',
		'license_activate',
		'project_save',
		'view_3d_toggle',
		'view_blueprint_toggle',
		'quick_room_open',
		'dxf_import',
		'multi_level_add',
		'refund_request'
	]);

interface FunnelBody {
	sessionId?: unknown;
	eventName?: unknown;
	tier?: unknown;
	valueCents?: unknown;
	utm?: RawUtmInput | null;
	path?: unknown;
	meta?: unknown;
}

function optStr(v: unknown, maxLen = 200): string | null {
	if (typeof v !== 'string') return null;
	const s = v.trim();
	return s ? s.slice(0, maxLen) : null;
}

export const POST: RequestHandler = async ({ request }) => {
	let body: FunnelBody;
	try {
		body = (await request.json()) as FunnelBody;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	const sessionId = optStr(body.sessionId, 128);
	const eventName = typeof body.eventName === 'string' ? body.eventName.trim() : '';

	if (!sessionId || !ALLOWED_EVENTS.has(eventName)) {
		return Response.json({ error: 'Invalid funnel event' }, { status: 400 });
	}

	const tier = optStr(body.tier, 32);
	const valueCents =
		typeof body.valueCents === 'number' && Number.isFinite(body.valueCents)
			? Math.round(body.valueCents)
			: null;
	const utm = normalizeUtmInput(body.utm && typeof body.utm === 'object' ? body.utm : null);
	const path = optStr(body.path, 240);

	let metaJson: string | null = null;
	if (body.meta !== undefined && body.meta !== null) {
		try {
			const serialized = JSON.stringify(body.meta);
			metaJson = serialized.length <= 4000 ? serialized : serialized.slice(0, 4000);
		} catch {
			metaJson = null;
		}
	}

	await db()
		.prepare(
			`INSERT INTO funnel_events (
				session_id, event_name, tier, value_cents, utm_source, utm_campaign, utm_term, gclid, path, meta_json
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			sessionId,
			eventName,
			tier,
			valueCents,
			utm.source,
			utm.campaign,
			utm.term,
			utm.gclid,
			path,
			metaJson
		)
		.run();

	return Response.json({ ok: true });
};
