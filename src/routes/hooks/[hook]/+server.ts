import { error } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import type { RequestHandler } from './$types';
import { claimHookEvent, completeHookEvent } from '#lib/server/hook-events.js';
import {
	HookSecretError,
	PLATFORM_HOOK,
	readPlatformEvent,
	verifyStandardWebhook,
	type VerifiedHook
} from '#lib/server/hooks.js';
import { fulfillPaidOrder } from '#lib/server/licenses.js';

interface PlatformEventPayload {
	type?: unknown;
	sample?: unknown;
	data?: {
		id?: unknown;
		client_reference_id?: unknown;
		payment_status?: unknown;
		amount_total?: unknown;
		currency?: unknown;
		customer_email?: unknown;
		customer_details?: { email?: unknown } | null;
		payment_intent?: unknown;
	};
}

export const POST: RequestHandler = async ({ request, params }) => {
	const rawBody = await request.text();
	const verified = await verifyHook(params.hook, request.headers, rawBody);
	const owed = await claimHookEvent(params.hook, verified.id, rawBody);
	if (!owed) return Response.json({ ok: true, duplicate: true });

	const payload = JSON.parse(rawBody) as PlatformEventPayload;
	const isSample = params.hook === PLATFORM_HOOK && payload.sample === true;
	console.log(
		JSON.stringify({ hook: params.hook, id: verified.id, type: payload.type, sample: isSample })
	);

	if (
		params.hook === PLATFORM_HOOK &&
		!isSample &&
		payload.type === 'stripe.checkout_session.completed' &&
		payload.data
	) {
		const data = payload.data;
		const paymentStatus = typeof data.payment_status === 'string' ? data.payment_status : '';
		const orderId = typeof data.client_reference_id === 'string' ? data.client_reference_id : '';
		const amountTotal = typeof data.amount_total === 'number' ? data.amount_total : -1;
		const currency = typeof data.currency === 'string' ? data.currency : '';
		const detailsEmail =
			data.customer_details && typeof data.customer_details.email === 'string'
				? data.customer_details.email
				: '';
		const customerEmail =
			detailsEmail || (typeof data.customer_email === 'string' ? data.customer_email : '');

		if (paymentStatus === 'paid' && orderId) {
			const result = await fulfillPaidOrder({
				orderId,
				stripeSessionId: typeof data.id === 'string' ? data.id : undefined,
				stripePaymentIntent:
					typeof data.payment_intent === 'string' ? data.payment_intent : undefined,
				customerEmail,
				amountTotal,
				currency
			});
			if (result.newlyPaid) {
			}
		}
	}

	await completeHookEvent(params.hook, verified.id);
	return Response.json({ ok: true });
};

async function verifyHook(hook: string, headers: Headers, rawBody: string): Promise<VerifiedHook> {
	if (hook === PLATFORM_HOOK) {
		const event = readPlatformEvent(headers, rawBody);
		if (event === null) error(401, 'Not a platform delivery');
		return event;
	}
	if (!Object.hasOwn(HOOK_SECRETS, hook)) error(404);
	const secret = HOOK_SECRETS[hook]();
	if (!secret) error(503, 'This hook has no secret configured yet');
	try {
		const verified = await verifyStandardWebhook(headers, rawBody, secret);
		if (verified === null) error(401, 'Bad signature');
		return verified;
	} catch (failure) {
		if (failure instanceof HookSecretError) error(503, failure.message);
		throw failure;
	}
}

const HOOK_SECRETS: Record<string, () => string | undefined> = {
	example: () => env.EXAMPLE_HOOK_SECRET
};
