import { TIER_CONFIG, type PaidTier } from '#lib/server/licenses.js';

const STRIPE_BASE = process.env.STRIPE_API_BASE || 'https://api.stripe.com';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface StripeCheckoutSession {
	id: string;
	url?: string | null;
	status?: string | null;
	mode?: string | null;
	amount_total?: number | null;
	currency?: string | null;
	client_reference_id?: string | null;
	expires_at?: number | null;
	payment_status?: string | null;
	customer?: string | null;
	customer_email?: string | null;
	customer_details?: {
		email?: string | null;
	} | null;
	metadata?: Record<string, string> | null;
}

export async function stripeFetch<T = unknown>(
	method: 'GET' | 'POST',
	path: string,
	fields?: Record<string, string>,
	headers?: Record<string, string>
): Promise<T> {
	const reqHeaders: Record<string, string> = { ...(headers ?? {}) };
	let body: string | undefined;
	if (method === 'POST' && fields) {
		reqHeaders['content-type'] = 'application/x-www-form-urlencoded';
		body = new URLSearchParams(fields).toString();
	}

	const res = await fetch(`${STRIPE_BASE}${path}`, {
		method,
		headers: reqHeaders,
		body
	});

	const text = await res.text();
	let data: unknown = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = text;
	}

	if (!res.ok) {
		const stripeMsg =
			typeof data === 'object' &&
			data !== null &&
			'error' in data &&
			typeof (data as { error?: { message?: unknown } }).error?.message === 'string'
				? (data as { error: { message: string } }).error.message
				: `Stripe API error (${res.status})`;
		throw new Error(stripeMsg);
	}

	return data as T;
}

export async function createCheckoutSession(params: {
	orderId: string;
	tier: PaidTier;
	projectId?: string | null;
	email?: string | null;
	origin: string;
}): Promise<StripeCheckoutSession> {
	const cfg = TIER_CONFIG[params.tier];
	const fields: Record<string, string> = {
		mode: 'payment',
		'line_items[0][price_data][currency]': 'usd',
		'line_items[0][price_data][unit_amount]': String(cfg.amountCents),
		'line_items[0][price_data][product_data][name]': cfg.name,
		'line_items[0][price_data][product_data][description]': cfg.description,
		'line_items[0][quantity]': '1',
		'custom_text[submit][message]':
			'One-time payment (no subscription). Instant unlock for clean Blueprint PDF, AutoCAD .DXF & 3D .OBJ exports · 14-day 100% money-back guarantee.',
		client_reference_id: params.orderId,
		customer_creation: 'always',
		'metadata[order_id]': params.orderId,
		'metadata[tier]': params.tier,
		success_url: `${params.origin}/studio?checkout=success&session_id={CHECKOUT_SESSION_ID}&ref=${encodeURIComponent(params.orderId)}`,
		cancel_url: `${params.origin}/studio?checkout=canceled`
	};

	if (params.projectId) {
		fields['metadata[project_id]'] = params.projectId;
	}

	const trimmedEmail = params.email?.trim();
	if (trimmedEmail && EMAIL_RE.test(trimmedEmail)) {
		fields.customer_email = trimmedEmail;
	}

	return stripeFetch<StripeCheckoutSession>('POST', '/v1/checkout/sessions', fields, {
		'idempotency-key': `order-${params.orderId}`
	});
}

export async function fetchCheckoutSession(sessionId: string): Promise<StripeCheckoutSession> {
	const trimmed = sessionId.trim();
	if (!trimmed.startsWith('cs_')) {
		throw new Error('Invalid Stripe checkout session ID');
	}
	return stripeFetch<StripeCheckoutSession>(
		'GET',
		`/v1/checkout/sessions/${encodeURIComponent(trimmed)}`
	);
}
