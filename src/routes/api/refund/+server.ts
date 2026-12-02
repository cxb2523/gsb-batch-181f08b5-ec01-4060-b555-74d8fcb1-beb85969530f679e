import type { RequestHandler } from './$types';
import { db } from '#lib/server/platform.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface RefundBody {
	email?: unknown;
	licenseKey?: unknown;
	orderId?: unknown;
	reason?: unknown;
}

function optStr(v: unknown, maxLen = 200): string | null {
	if (typeof v !== 'string') return null;
	const s = v.trim();
	return s ? s.slice(0, maxLen) : null;
}

export const POST: RequestHandler = async ({ request }) => {
	let body: RefundBody;
	try {
		body = (await request.json()) as RefundBody;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	const email = optStr(body.email, 254)?.toLowerCase() ?? '';
	if (!email || !EMAIL_RE.test(email)) {
		return Response.json({ error: 'Please provide a valid email address.' }, { status: 400 });
	}

	const licenseKey = optStr(body.licenseKey, 64)?.toUpperCase() ?? null;
	const providedOrderId = optStr(body.orderId, 128);
	const reason = optStr(body.reason, 1000);

	const database = db();
	let matchedOrderId: string | null = providedOrderId;
	let matchedLicenseKey: string | null = licenseKey;

	if (providedOrderId) {
		const order = await database
			.prepare("SELECT id, license_key FROM orders WHERE id = ? AND status = 'paid' LIMIT 1")
			.bind(providedOrderId)
			.first<{ id: string; license_key: string | null }>();
		if (order) {
			matchedOrderId = order.id;
			matchedLicenseKey = matchedLicenseKey ?? order.license_key;
		}
	} else if (licenseKey) {
		const order = await database
			.prepare(
				"SELECT id, license_key FROM orders WHERE license_key = ? AND status = 'paid' LIMIT 1"
			)
			.bind(licenseKey)
			.first<{ id: string; license_key: string | null }>();
		if (order) {
			matchedOrderId = order.id;
		}
	} else {
		const order = await database
			.prepare(
				"SELECT id, license_key FROM orders WHERE lower(customer_email) = ? AND status = 'paid' ORDER BY paid_at DESC LIMIT 1"
			)
			.bind(email)
			.first<{ id: string; license_key: string | null }>();
		if (order) {
			matchedOrderId = order.id;
			matchedLicenseKey = order.license_key;
		}
	}

	const inserted = await database
		.prepare(
			`INSERT INTO refund_requests (email, license_key, order_id, reason, status)
			 VALUES (?, ?, ?, ?, 'open')
			 RETURNING id`
		)
		.bind(email, matchedLicenseKey, matchedOrderId, reason)
		.first<{ id: number }>();


	return Response.json({
		ok: true,
		requestId: inserted?.id ?? null,
		message:
			'Refund request received. We process all 14-day refund requests promptly to your original payment method.'
	});
};
