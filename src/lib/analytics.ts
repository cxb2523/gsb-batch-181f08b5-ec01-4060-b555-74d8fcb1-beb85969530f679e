// First-party + Google Ads / GA4 conversion tracking for TrueDraft CAD

export const GOOGLE_ADS_ID = 'AW-18596437012';
export const GOOGLE_ADS_PURCHASE_SEND_TO = 'AW-18596437012/7tOiCPf2178dEJS4vKNF';
export const GOOGLE_ADS_BEGIN_CHECKOUT_SEND_TO = 'AW-18596437012/eMA8CPr2178dEJS4vKNF';

declare global {
	interface Window {
		dataLayer?: unknown[];
		gtag?: (...args: unknown[]) => void;
	}
}

export interface UtmAttribution {
	utm_source?: string;
	utm_medium?: string;
	utm_campaign?: string;
	utm_term?: string;
	utm_device?: string;
	gclid?: string;
	landing_path?: string;
}

const UTM_KEY = 'truedraft_utm_v1';
const SID_KEY = 'truedraft_sid_v1';

export function getSessionId(): string {
	if (typeof window === 'undefined') return 'ssr';
	let sid: string | null = null;
	try {
		sid = sessionStorage.getItem(SID_KEY) || localStorage.getItem(SID_KEY);
	} catch {
		try {
			sid = sessionStorage.getItem(SID_KEY);
		} catch {
			sid = null;
		}
	}
	if (!sid) {
		sid = crypto.randomUUID
			? crypto.randomUUID()
			: `s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
	}
	try {
		sessionStorage.setItem(SID_KEY, sid);
	} catch {
		// ignore storage errors
	}
	try {
		localStorage.setItem(SID_KEY, sid);
	} catch {
		// ignore storage errors
	}
	return sid;
}

export function captureAttribution(): UtmAttribution {
	if (typeof window === 'undefined') return {};
	let existing: UtmAttribution = {};
	try {
		const raw = localStorage.getItem(UTM_KEY) ?? sessionStorage.getItem(UTM_KEY);
		if (raw) existing = JSON.parse(raw);
	} catch {
		try {
			const raw = sessionStorage.getItem(UTM_KEY);
			if (raw) existing = JSON.parse(raw);
		} catch {
			existing = {};
		}
	}
	const params = new URLSearchParams(window.location.search);
	const incoming: UtmAttribution = {};
	for (const key of [
		'utm_source',
		'utm_medium',
		'utm_campaign',
		'utm_term',
		'utm_device',
		'gclid'
	] as const) {
		const val = params.get(key);
		if (val) incoming[key] = val.slice(0, 200);
	}
	if (Object.keys(incoming).length > 0 || !existing.landing_path) {
		const merged: UtmAttribution = {
			...existing,
			...incoming,
			landing_path: existing.landing_path ?? window.location.pathname
		};
		const serialized = JSON.stringify(merged);
		try {
			localStorage.setItem(UTM_KEY, serialized);
		} catch {
			// ignore storage quota errors
		}
		try {
			sessionStorage.setItem(UTM_KEY, serialized);
		} catch {
			// ignore storage quota errors
		}
		return merged;
	}
	return existing;
}

export function trackEvent(
	eventName: string,
	opts?: { tier?: string; valueCents?: number; meta?: Record<string, unknown> }
): void {
	if (typeof window === 'undefined') return;
	const utm = captureAttribution();
	const payload = {
		sessionId: getSessionId(),
		eventName,
		tier: opts?.tier,
		valueCents: opts?.valueCents,
		utm,
		path: window.location.pathname,
		meta: opts?.meta
	};
	try {
		fetch('/api/funnel', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(payload),
			keepalive: true
		}).catch(() => {});
	} catch {
		// ignore network errors
	}
	if (typeof window.gtag === 'function') {
		window.gtag('event', eventName, {
			event_category: 'truedraft',
			value: opts?.valueCents ? opts.valueCents / 100 : undefined,
			currency: opts?.valueCents ? 'USD' : undefined,
			tier: opts?.tier
		});
	}
}

export function trackBeginCheckout(tier: string, amountUsd: number): void {
	trackEvent('checkout_start', { tier, valueCents: Math.round(amountUsd * 100) });
	if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
		window.gtag('event', 'begin_checkout', {
			value: amountUsd,
			currency: 'USD',
			items: [{ item_id: tier, item_name: `TrueDraft CAD ${tier}`, price: amountUsd, quantity: 1 }]
		});
		window.gtag('event', 'conversion', {
			send_to: GOOGLE_ADS_BEGIN_CHECKOUT_SEND_TO,
			value: amountUsd,
			currency: 'USD'
		});
	}
}

const REPORTED_TX_KEY = 'truedraft_reported_tx_v1';

export function trackPurchaseConversion(transactionId: string, amountUsd: number, tier: string): void {
	if (typeof window === 'undefined' || !transactionId) return;
	try {
		const reported = JSON.parse(localStorage.getItem(REPORTED_TX_KEY) ?? '[]') as string[];
		if (reported.includes(transactionId)) return;
		reported.push(transactionId);
		localStorage.setItem(REPORTED_TX_KEY, JSON.stringify(reported.slice(-50)));
	} catch {
		// proceed even if localStorage fails
	}
	if (typeof window.gtag === 'function') {
		window.gtag('event', 'purchase', {
			transaction_id: transactionId,
			value: amountUsd,
			currency: 'USD',
			items: [{ item_id: tier, item_name: `TrueDraft CAD ${tier}`, price: amountUsd, quantity: 1 }]
		});
		window.gtag('event', 'conversion', {
			send_to: GOOGLE_ADS_PURCHASE_SEND_TO,
			value: amountUsd,
			currency: 'USD',
			transaction_id: transactionId
		});
	}
}
