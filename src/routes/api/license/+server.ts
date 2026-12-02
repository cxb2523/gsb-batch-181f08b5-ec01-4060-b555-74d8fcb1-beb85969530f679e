import type { RequestHandler } from './$types';
import { getSignedInUser } from '#lib/server/auth.js';
import {
	findActiveLicenseByKey,
	licenseRowToStatus,
	resolveLicenseStatus
} from '#lib/server/licenses.js';

export const GET: RequestHandler = async ({ request }) => {
	const { user, license, allLicenses } = await resolveLicenseStatus(request);
	return Response.json({ user, license, allLicenses });
};

export const POST: RequestHandler = async ({ request }) => {
	let body: { licenseKey?: unknown };
	try {
		body = (await request.json()) as { licenseKey?: unknown };
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	if (typeof body.licenseKey !== 'string' || !body.licenseKey.trim()) {
		return Response.json({ error: 'Please enter a license key.' }, { status: 400 });
	}

	const row = await findActiveLicenseByKey(body.licenseKey);
	if (!row) {
		return Response.json({ error: 'License key not found or inactive.' }, { status: 404 });
	}

	const user = getSignedInUser(request);
	const includeEmail = Boolean(user && user.email === row.email.toLowerCase());

	return Response.json({
		ok: true,
		license: licenseRowToStatus(row, includeEmail)
	});
};
