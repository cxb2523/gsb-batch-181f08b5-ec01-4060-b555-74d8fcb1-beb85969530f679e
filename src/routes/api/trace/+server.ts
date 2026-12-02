import type { RequestHandler } from './$types';
import { getClientHash } from '#lib/server/auth.js';
import { resolveLicenseStatus } from '#lib/server/licenses.js';
import { db } from '#lib/server/platform.js';
import { runAiFloorPlanTrace } from '#lib/server/trace.js';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/;
const FEET_TO_METERS = 0.3048;
const FREE_TRACES_PER_DAY = 2;

interface TraceRequestBody {
	imageDataUrl?: unknown;
	widthFeet?: unknown;
	aspectRatio?: unknown;
}

export const POST: RequestHandler = async ({ request }) => {
	let body: TraceRequestBody;
	try {
		body = (await request.json()) as TraceRequestBody;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	if (typeof body.imageDataUrl !== 'string') {
		return Response.json({ error: 'Missing imageDataUrl' }, { status: 400 });
	}

	const match = body.imageDataUrl.trim().match(DATA_URL_RE);
	if (!match) {
		return Response.json(
			{ error: 'Unsupported image format. Please upload a PNG, JPEG, or WebP image.' },
			{ status: 400 }
		);
	}

	const rawBase64 = match[2].replace(/\s+/g, '');
	const approxBytes = Math.floor((rawBase64.length * 3) / 4);
	if (approxBytes > MAX_IMAGE_BYTES) {
		return Response.json({ error: 'Image exceeds 4MB maximum size.' }, { status: 413 });
	}

	const { license } = await resolveLicenseStatus(request);
	const clientHash = await getClientHash(request);
	const database = db();
	let freeTracesUsedToday = 0;

	if (license.licensed && license.licenseKey) {
		if (license.aiTracesUsed >= license.aiTracesLimit) {
			return Response.json(
				{
					error:
						'AI trace limit reached for your current license. Upgrade your license for more AI sketch traces.',
					code: 'QUOTA_EXCEEDED'
				},
				{ status: 402 }
			);
		}
	} else {
		const row = await database
			.prepare(
				"SELECT count(*) AS cnt FROM ai_trace_logs WHERE client_hash = ? AND status = 'ok' AND created_at >= datetime('now', '-24 hours')"
			)
			.bind(clientHash)
			.first<{ cnt: number }>();
		freeTracesUsedToday = row?.cnt ?? 0;
		if (freeTracesUsedToday >= FREE_TRACES_PER_DAY) {
			return Response.json(
				{
					error:
						'Daily free AI trace limit reached (2/2). Unlock a one-time license for 5 or 25 AI traces plus clean PDF/DXF/OBJ exports.',
					code: 'QUOTA_EXCEEDED'
				},
				{ status: 402 }
			);
		}
	}

	const widthFeet =
		typeof body.widthFeet === 'number' && Number.isFinite(body.widthFeet) && body.widthFeet > 0
			? body.widthFeet
			: null;
	const hintWidthM = widthFeet ? widthFeet * FEET_TO_METERS : 12;
	const aspectRatio =
		typeof body.aspectRatio === 'number' &&
		Number.isFinite(body.aspectRatio) &&
		body.aspectRatio > 0
			? body.aspectRatio
			: 4 / 3;

	try {
		const traced = await runAiFloorPlanTrace(rawBase64, hintWidthM, aspectRatio);

		if (traced.walls.length < 2) {
			await database
				.prepare(
					`INSERT INTO ai_trace_logs (client_hash, license_key, status, wall_count, model_used)
					 VALUES (?, ?, 'empty', ?, ?)`
				)
				.bind(clientHash, license.licenseKey, traced.walls.length, traced.modelUsed)
				.run()
				.catch(() => {});

			return Response.json(
				{
					error:
						'No clear floor plan walls were detected in that image. Try cropping closer to a top-down floor plan, or click "Place as Scale Underlay" below to trace over it manually — your trace credit was not used.',
					code: 'NO_WALLS_DETECTED'
				},
				{ status: 422 }
			);
		}

		if (license.licensed && license.licenseKey) {
			await database
				.prepare('UPDATE licenses SET ai_traces_used = ai_traces_used + 1 WHERE id = ?')
				.bind(license.licenseKey)
				.run();
		}

		await database
			.prepare(
				`INSERT INTO ai_trace_logs (client_hash, license_key, status, wall_count, model_used)
				 VALUES (?, ?, 'ok', ?, ?)`
			)
			.bind(clientHash, license.licenseKey, traced.walls.length, traced.modelUsed)
			.run();

		const remainingTraces = license.licensed
			? Math.max(0, license.aiTracesLimit - (license.aiTracesUsed + 1))
			: Math.max(0, FREE_TRACES_PER_DAY - (freeTracesUsedToday + 1));

			return Response.json({
				ok: true,
				walls: traced.walls,
				openings: traced.openings,
				rooms: traced.rooms,
				modelUsed: traced.modelUsed,
				imageWidthMeters: traced.imageWidthMeters,
				remainingTraces
			});
	} catch (err) {
		console.error('AI trace failed:', err);
		await database
			.prepare(
				`INSERT INTO ai_trace_logs (client_hash, license_key, status, wall_count, model_used)
				 VALUES (?, ?, 'error', 0, NULL)`
			)
			.bind(clientHash, license.licenseKey)
			.run()
			.catch(() => {});

		return Response.json(
			{ error: 'AI sketch trace failed. Please try a clearer top-down floor plan image.' },
			{ status: 502 }
		);
	}
};
