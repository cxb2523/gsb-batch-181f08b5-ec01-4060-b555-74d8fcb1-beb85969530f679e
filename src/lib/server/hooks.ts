export interface VerifiedHook {
	id: string;
	timestamp: Date;
}

export const PLATFORM_HOOK = 'stripe';
const PLATFORM_EVENT_HEADER = 'x-webhook-event';

export function readPlatformEvent(headers: Headers, rawBody: string): VerifiedHook | null {
	if (headers.get(PLATFORM_EVENT_HEADER) !== '1') return null;
	try {
		const event = JSON.parse(rawBody) as { id?: unknown; timestamp?: unknown };
		if (typeof event.id !== 'string' || event.id === '') return null;
		const timestamp = new Date(typeof event.timestamp === 'string' ? event.timestamp : NaN);
		return { id: event.id, timestamp: Number.isNaN(timestamp.getTime()) ? new Date() : timestamp };
	} catch {
		return null;
	}
}

export class HookSecretError extends Error {
	constructor(reason: string) {
		super(`The hook secret is not usable: ${reason}`);
	}
}

export async function verifyStandardWebhook(
	headers: Headers,
	rawBody: string,
	secret: string
): Promise<VerifiedHook | null> {
	const id = headers.get('webhook-id');
	const timestamp = headers.get('webhook-timestamp');
	const signatures = headers.get('webhook-signature');
	if (!id || !timestamp || !signatures) return null;
	if (!withinTolerance(Number(timestamp))) return null;
	const expected = await hmacSha256Base64(standardWebhookKey(secret), `${id}.${timestamp}.${rawBody}`);
	const offered = signatures
		.split(' ')
		.map((part) => part.split(',', 2))
		.filter(([version, signature]) => version === 'v1' && typeof signature === 'string' && signature !== '')
		.map(([, signature]) => signature);
	return offered.some((signature) => constantTimeEqual(signature, expected))
		? { id, timestamp: new Date(Number(timestamp) * 1000) }
		: null;
}

export async function verifyStripeSignature(
	headers: Headers,
	rawBody: string,
	secret: string
): Promise<VerifiedHook | null> {
	const header = headers.get('stripe-signature');
	if (!header) return null;
	const pairs = header.split(',').map((pair) => pair.split('=', 2));
	const timestamp = pairs.find(([key]) => key === 't')?.[1];
	const signatures = pairs
		.filter(([key, value]) => key === 'v1' && typeof value === 'string' && value !== '')
		.map(([, value]) => value);
	if (!timestamp || signatures.length === 0) return null;
	if (!withinTolerance(Number(timestamp))) return null;
	const expected = await hmacSha256Hex(stripeWebhookKey(secret), `${timestamp}.${rawBody}`);
	if (!signatures.some((signature) => constantTimeEqual(signature, expected))) return null;
	const id = stripeEventId(rawBody);
	return id === null ? null : { id, timestamp: new Date(Number(timestamp) * 1000) };
}

function stripeEventId(rawBody: string): string | null {
	try {
		const id = (JSON.parse(rawBody) as { id?: unknown }).id;
		return typeof id === 'string' ? id : null;
	} catch {
		return null;
	}
}

function withinTolerance(unixSeconds: number): boolean {
	if (!Number.isFinite(unixSeconds)) return false;
	return Math.abs(Date.now() / 1000 - unixSeconds) <= TOLERANCE_SECONDS;
}

function standardWebhookKey(secret: string): Uint8Array<ArrayBuffer> {
	const encoded = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
	let decoded: string;
	try {
		decoded = atob(encoded);
	} catch {
		throw new HookSecretError('expected a base64 Standard Webhooks secret (whsec_...)');
	}
	if (decoded.length === 0) throw new HookSecretError('the secret is empty');
	return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
}

function stripeWebhookKey(secret: string): Uint8Array<ArrayBuffer> {
	if (secret.length === 0) throw new HookSecretError('the secret is empty');
	return new TextEncoder().encode(secret);
}

async function hmacSha256(key: Uint8Array<ArrayBuffer>, message: string): Promise<ArrayBuffer> {
	const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign'
	]);
	return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

async function hmacSha256Base64(key: Uint8Array<ArrayBuffer>, message: string): Promise<string> {
	return btoa(String.fromCharCode(...new Uint8Array(await hmacSha256(key, message))));
}

async function hmacSha256Hex(key: Uint8Array<ArrayBuffer>, message: string): Promise<string> {
	return [...new Uint8Array(await hmacSha256(key, message))]
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
}

function constantTimeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

const TOLERANCE_SECONDS = 5 * 60;
