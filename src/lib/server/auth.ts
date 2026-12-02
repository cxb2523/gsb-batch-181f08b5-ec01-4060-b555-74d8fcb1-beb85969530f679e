export interface SignedInUser {
	id: string;
	email: string;
}

export function getSignedInUser(request: Request): SignedInUser | null {
	const raw = request.headers.get('x-auth-user');
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as { id?: unknown; email?: unknown };
		if (typeof parsed.id !== 'string' || typeof parsed.email !== 'string') return null;
		const id = parsed.id.trim();
		const email = parsed.email.trim().toLowerCase();
		if (!id || !email) return null;
		return { id, email };
	} catch {
		return null;
	}
}

export function getLicenseKeyFromRequest(request: Request): string | null {
	const fromHeader = request.headers.get('x-license-key')?.trim();
	if (fromHeader) return fromHeader.toUpperCase();
	return null;
}

export async function getClientHash(request: Request): Promise<string> {
	const cfIp = request.headers.get('cf-connecting-ip')?.trim();
	const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
	const ip = cfIp || xff || 'unknown';
	const ua = (request.headers.get('user-agent') || '').slice(0, 120);
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${ua}`));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
