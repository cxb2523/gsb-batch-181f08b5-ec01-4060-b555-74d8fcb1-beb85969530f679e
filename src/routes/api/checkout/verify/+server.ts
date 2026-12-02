import type { RequestHandler } from './$types';
import { getSignedInUser } from '#lib/server/auth.js';
import {
	findActiveLicenseByKey,
	fulfillPaidOrder,
	licenseRowToStatus,
	type OrderRow
} from '#lib/server/licenses.js';
import { db } from '#lib/server/platform.js';
import { fetchCheckoutSession } from '#lib/server/stripe.js';

export const GET: RequestHandler = async ({ request, url }) => {
	const sessionId = url.searchParams.get('session_id')?.trim() || '';
	const ref = url.searchParams.get('ref')?.trim() || '';

	if (!sessionId || !ref) {
		return Response.json({ error: 'Missing session_id or ref parameter' }, { status: 400 });
	}

	const order = await db()
		.prepare('SELECT * FROM orders WHERE id = ? LIMIT 1')
		.bind(ref)
		.first<OrderRow>();

	if (!order) {
		return Response.json({ error: 'Order not found' }, { status: 404 });
	}

	// Never fetch an arbitrary user-supplied session ID that contradicts the stored order
	if (order.stripe_session_id && order.stripe_session_id !== sessionId) {
		return Response.json({ error: 'Session does not match order' }, { status: 403 });
	}

	let session;
	try {
		session = await fetchCheckoutSession(sessionId);
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Unable to verify checkout session';
		return Response.json({ error: message }, { status: 502 });
	}

	if (session.client_reference_id !== order.id) {
		return Response.json({ error: 'Checkout session reference mismatch' }, { status: 403 });
	}

	if (session.payment_status !== 'paid') {
		return Response.json(
			{
				ok: false,
				error: 'Payment has not completed yet',
				paymentStatus: session.payment_status ?? 'unpaid'
			},
			{ status: 402 }
		);
	}

	if (
		typeof session.amount_total !== 'number' ||
		typeof session.currency !== 'string' ||
		session.currency.toLowerCase() !== 'usd' ||
		session.amount_total !== order.amount_cents
	) {
		return Response.json({ error: 'Checkout amount or currency mismatch' }, { status: 403 });
	}

	const customerEmail =
		session.customer_details?.email || session.customer_email || order.customer_email || '';

	const result = await fulfillPaidOrder({
		orderId: order.id,
		stripeSessionId: session.id,
		customerEmail,
		amountTotal: session.amount_total,
		currency: session.currency
	});

	if (!result.fulfilled || !result.licenseKey) {
		return Response.json({ error: result.error ?? 'Unable to fulfill order' }, { status: 400 });
	}

	if (result.newlyPaid) {
	}

	const user = getSignedInUser(request);
	const licenseRow = await findActiveLicenseByKey(result.licenseKey);
	const includeEmail = Boolean(user && licenseRow && user.email === licenseRow.email.toLowerCase());
	const license = licenseRowToStatus(licenseRow, includeEmail);

	return Response.json({
		ok: true,
		newlyPaid: result.newlyPaid,
		licenseKey: result.licenseKey,
		tier: order.tier,
		email: includeEmail ? license.email : null,
		amountUsd: order.amount_cents / 100,
		transactionId: order.id,
		license
	});
};
