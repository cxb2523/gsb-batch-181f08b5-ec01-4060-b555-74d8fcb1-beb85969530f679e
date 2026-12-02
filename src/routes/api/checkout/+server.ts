import type { RequestHandler } from './$types';
import { getSignedInUser } from '#lib/server/auth.js';
import { isPaidTier, TIER_CONFIG } from '#lib/server/licenses.js';
import { db } from '#lib/server/platform.js';
import { createCheckoutSession } from '#lib/server/stripe.js';
import { normalizeUtmInput, type RawUtmInput } from '#lib/server/utm.js';

interface CheckoutBody {
	tier?: unknown;
	projectId?: unknown;
	email?: unknown;
	utm?: RawUtmInput | null;
}

function optStr(v: unknown, maxLen = 200): string | null {
	if (typeof v !== 'string') return null;
	const s = v.trim();
	return s ? s.slice(0, maxLen) : null;
}

export const POST: RequestHandler = async ({ request, url }) => {
	let body: CheckoutBody;
	try {
		body = (await request.json()) as CheckoutBody;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	if (!isPaidTier(body.tier)) {
		return Response.json(
			{ error: 'Invalid tier. Must be single, pro, or studio.' },
			{ status: 400 }
		);
	}

	const tier = body.tier;
	const cfg = TIER_CONFIG[tier];
	const user = getSignedInUser(request);
	// Only pre-bind checkout email when verified via platform auth (never trust arbitrary body.email)
	const email = user?.email ?? null;
	const projectId = optStr(body.projectId, 128);
	const utm = normalizeUtmInput(body.utm && typeof body.utm === 'object' ? body.utm : null);

	const utmSource = utm.source;
	const utmMedium = utm.medium;
	const utmCampaign = utm.campaign;
	const utmTerm = utm.term;
	const gclid = utm.gclid;
	const landingPath = utm.landingPath;
	const funnelSessionId = utm.sessionId;

	const orderId = crypto.randomUUID();
	const database = db();

	await database
		.prepare(
			`INSERT INTO orders (
				id, tier, amount_cents, currency, status, customer_email, project_id,
				utm_source, utm_medium, utm_campaign, utm_term, gclid, landing_path
			) VALUES (?, ?, ?, 'usd', 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			orderId,
			tier,
			cfg.amountCents,
			email,
			projectId,
			utmSource,
			utmMedium,
			utmCampaign,
			utmTerm,
			gclid,
			landingPath
		)
		.run();

	let session;
	try {
		session = await createCheckoutSession({
			orderId,
			tier,
			projectId,
			email,
			origin: url.origin
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Unable to start checkout';
		return Response.json({ error: message }, { status: 502 });
	}

	if (!session.id || !session.url) {
		return Response.json({ error: 'Stripe did not return a checkout URL' }, { status: 502 });
	}

	await database
		.prepare('UPDATE orders SET stripe_session_id = ? WHERE id = ?')
		.bind(session.id, orderId)
		.run();

	await database
		.prepare(
			`INSERT INTO funnel_events (
				session_id, event_name, tier, value_cents, utm_source, utm_campaign, utm_term, gclid, path, meta_json
			) VALUES (?, 'checkout_start', ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			funnelSessionId ?? orderId,
			tier,
			cfg.amountCents,
			utmSource,
			utmCampaign,
			utmTerm,
			gclid,
			landingPath ?? '/studio',
			JSON.stringify({ orderId, projectId })
		)
		.run();

	return Response.json({ url: session.url, orderId });
};
