import type { LicenseStatus, LicenseTier } from '#lib/cad/types.js';
import {
	getLicenseKeyFromRequest,
	getSignedInUser,
	type SignedInUser
} from '#lib/server/auth.js';
import { db } from '#lib/server/platform.js';

export type PaidTier = 'single' | 'pro' | 'studio';

export interface TierConfig {
	amountCents: number;
	name: string;
	description: string;
	aiTracesLimit: number;
	prefix: string;
}

export const TIER_CONFIG: Record<PaidTier, TierConfig> = {
	single: {
		amountCents: 900,
		name: 'TrueDraft CAD — Single Project Pack',
		description:
			'Clean true-to-scale PDF, AutoCAD .DXF, 3D .OBJ, 4K PNG/SVG, takeoff CSV & 5 AI sketch traces for 1 project.',
		aiTracesLimit: 5,
		prefix: 'TD-ONE'
	},
	pro: {
		amountCents: 2900,
		name: 'TrueDraft CAD — Pro Lifetime License',
		description: 'Unlimited projects forever, AutoCAD .DXF, 3D .OBJ export & 25 AI sketch traces.',
		aiTracesLimit: 25,
		prefix: 'TD-PRO'
	},
	studio: {
		amountCents: 7900,
		name: 'TrueDraft CAD — Studio & Contractor License',
		description: 'Unlimited projects, custom firm branding, priority support & 500 AI sketch traces.',
		aiTracesLimit: 500,
		prefix: 'TD-STU'
	}
};

const TIER_RANK: Record<LicenseTier, number> = {
	free: 0,
	single: 1,
	pro: 2,
	studio: 3
};

export interface LicenseRow {
	id: string;
	email: string;
	tier: PaidTier;
	status: 'active' | 'revoked';
	order_id: string;
	allowed_project_id: string | null;
	ai_traces_limit: number;
	ai_traces_used: number;
	firm_name: string;
	created_at: string;
}

export interface OrderRow {
	id: string;
	tier: PaidTier;
	amount_cents: number;
	currency: string;
	status: 'pending' | 'paid' | 'refunded' | 'expired';
	stripe_session_id: string | null;
	stripe_payment_intent: string | null;
	customer_email: string | null;
	license_key: string | null;
	project_id: string | null;
	utm_source: string | null;
	utm_medium: string | null;
	utm_campaign: string | null;
	utm_term: string | null;
	gclid: string | null;
	landing_path: string | null;
	created_at: string;
	paid_at: string | null;
}

export function isPaidTier(value: unknown): value is PaidTier {
	return value === 'single' || value === 'pro' || value === 'studio';
}

// 32 unambiguous uppercase alphanumeric characters (excludes 0, O, 1, I)
const KEY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateLicenseKey(tier: PaidTier): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	let chars = '';
	for (let i = 0; i < 16; i++) {
		chars += KEY_ALPHABET[bytes[i] & 31];
	}
	return `${TIER_CONFIG[tier].prefix}-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

export function licenseRowToStatus(row: LicenseRow | null, includeEmail = false): LicenseStatus {
	if (!row) {
		return {
			licensed: false,
			tier: 'free',
			licenseKey: null,
			email: null,
			allowedProjectId: null,
			aiTracesLimit: 1,
			aiTracesUsed: 0,
			firmName: ''
		};
	}
	return {
		licensed: true,
		tier: row.tier,
		licenseKey: row.id,
		email: includeEmail ? row.email : null,
		allowedProjectId: row.allowed_project_id,
		aiTracesLimit: row.ai_traces_limit,
		aiTracesUsed: row.ai_traces_used,
		firmName: row.firm_name || ''
	};
}

export async function findActiveLicenseByKey(licenseKey: string): Promise<LicenseRow | null> {
	const normalized = licenseKey.trim().toUpperCase();
	if (!normalized) return null;
	return db()
		.prepare("SELECT * FROM licenses WHERE id = ? AND status = 'active' LIMIT 1")
		.bind(normalized)
		.first<LicenseRow>();
}

export async function resolveLicenseStatus(
	request: Request,
	explicitLicenseKey?: string | null
): Promise<{
	user: SignedInUser | null;
	license: LicenseStatus;
	allLicenses: LicenseRow[];
}> {
	const user = getSignedInUser(request);
	const keyFromReq = explicitLicenseKey?.trim().toUpperCase() || getLicenseKeyFromRequest(request);

	const ownedRows: LicenseRow[] = [];
	if (user) {
		const res = await db()
			.prepare(
				"SELECT * FROM licenses WHERE status = 'active' AND lower(email) = ? ORDER BY created_at DESC"
			)
			.bind(user.email)
			.all<LicenseRow>();
		ownedRows.push(...res.results);
	}

	let keyRow: LicenseRow | null = null;
	if (keyFromReq) {
		keyRow = await db()
			.prepare("SELECT * FROM licenses WHERE status = 'active' AND id = ? LIMIT 1")
			.bind(keyFromReq)
			.first<LicenseRow>();
	}

	const candidateMap = new Map<string, LicenseRow>();
	for (const row of ownedRows) {
		candidateMap.set(row.id, row);
	}
	if (keyRow) {
		candidateMap.set(keyRow.id, keyRow);
	}

	const sortLicenses = (list: LicenseRow[]): LicenseRow[] =>
		[...list].sort((a, b) => {
			const rankDiff = TIER_RANK[b.tier] - TIER_RANK[a.tier];
			if (rankDiff !== 0) return rankDiff;
			const remA = a.ai_traces_limit - a.ai_traces_used;
			const remB = b.ai_traces_limit - b.ai_traces_used;
			return remB - remA;
		});

	const sortedCandidates = sortLicenses([...candidateMap.values()]);
	const best = sortedCandidates[0] ?? null;
	const bestOwnedByUser = Boolean(user && best && best.email.toLowerCase() === user.email);

	return {
		user,
		license: licenseRowToStatus(best, bestOwnedByUser),
		// Only expose full license/order list to the verified signed-in account owner
		allLicenses: user ? sortLicenses(ownedRows) : []
	};
}

export async function fulfillPaidOrder(params: {
	orderId: string;
	stripeSessionId?: string;
	stripePaymentIntent?: string;
	customerEmail: string;
	amountTotal: number;
	currency: string;
}): Promise<{
	fulfilled: boolean;
	newlyPaid: boolean;
	licenseKey: string | null;
	order: OrderRow | null;
	error?: string;
}> {
	const database = db();
	const order = await database
		.prepare('SELECT * FROM orders WHERE id = ? LIMIT 1')
		.bind(params.orderId)
		.first<OrderRow>();

	if (!order) {
		return {
			fulfilled: false,
			newlyPaid: false,
			licenseKey: null,
			order: null,
			error: 'Order not found'
		};
	}

	if (order.status === 'paid' && order.license_key) {
		return {
			fulfilled: true,
			newlyPaid: false,
			licenseKey: order.license_key,
			order
		};
	}

	if (order.status === 'refunded') {
		return {
			fulfilled: false,
			newlyPaid: false,
			licenseKey: null,
			order,
			error: 'Order has been refunded'
		};
	}

	if (params.currency.toLowerCase() !== 'usd' || params.amountTotal !== order.amount_cents) {
		return {
			fulfilled: false,
			newlyPaid: false,
			licenseKey: null,
			order,
			error: 'Payment amount or currency mismatch'
		};
	}

	const email = (params.customerEmail || order.customer_email || '').trim().toLowerCase();
	const licenseKey = generateLicenseKey(order.tier);
	const tierCfg = TIER_CONFIG[order.tier];
	const allowedProjectId = order.tier === 'single' ? order.project_id : null;

	// Atomic conditional update so concurrent webhook + verify calls never double-issue licenses
	const updatedOrder = await database
		.prepare(
			`UPDATE orders
			 SET status = 'paid',
			     paid_at = CURRENT_TIMESTAMP,
			     customer_email = ?,
			     license_key = ?,
			     stripe_session_id = COALESCE(?, stripe_session_id),
			     stripe_payment_intent = COALESCE(?, stripe_payment_intent)
			 WHERE id = ? AND status = 'pending'
			 RETURNING *`
		)
		.bind(
			email,
			licenseKey,
			params.stripeSessionId ?? null,
			params.stripePaymentIntent ?? null,
			order.id
		)
		.first<OrderRow>();

	if (!updatedOrder) {
		// Another request may have just fulfilled this order concurrently
		const latest = await database
			.prepare('SELECT * FROM orders WHERE id = ? LIMIT 1')
			.bind(order.id)
			.first<OrderRow>();
		if (latest && latest.status === 'paid' && latest.license_key) {
			return {
				fulfilled: true,
				newlyPaid: false,
				licenseKey: latest.license_key,
				order: latest
			};
		}
		return {
			fulfilled: false,
			newlyPaid: false,
			licenseKey: null,
			order: latest,
			error: 'Order could not be transitioned to paid'
		};
	}

	await database
		.prepare(
			`INSERT INTO licenses (id, email, tier, status, order_id, allowed_project_id, ai_traces_limit, ai_traces_used, firm_name)
			 VALUES (?, ?, ?, 'active', ?, ?, ?, 0, '')`
		)
		.bind(licenseKey, email, order.tier, order.id, allowedProjectId, tierCfg.aiTracesLimit)
		.run();

	await database
		.prepare(
			`INSERT INTO funnel_events (session_id, event_name, tier, value_cents, utm_source, utm_campaign, utm_term, gclid, path, meta_json)
			 VALUES (?, 'checkout_complete', ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			order.id,
			order.tier,
			order.amount_cents,
			order.utm_source,
			order.utm_campaign,
			order.utm_term,
			order.gclid,
			order.landing_path,
			JSON.stringify({ orderId: order.id, licenseKey })
		)
		.run();

	return {
		fulfilled: true,
		newlyPaid: true,
		licenseKey,
		order: updatedOrder
	};
}
