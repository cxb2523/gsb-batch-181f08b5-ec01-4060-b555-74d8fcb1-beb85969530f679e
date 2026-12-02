import type { RequestHandler } from './$types';
import { getSignedInUser } from '#lib/server/auth.js';
import { db } from '#lib/server/platform.js';

const MAX_PAYLOAD_BYTES = 500_000;

interface ProjectListRow {
	id: string;
	name: string;
	updated_at: string;
	created_at: string;
}

interface ExistingOwnerRow {
	owner_email: string | null;
}

export const GET: RequestHandler = async ({ request }) => {
	const user = getSignedInUser(request);
	if (!user) {
		return Response.json(
			{ error: 'Sign in with your email at /account to access cloud-saved projects.' },
			{ status: 401 }
		);
	}

	const res = await db()
		.prepare(
			'SELECT id, name, updated_at, created_at FROM saved_projects WHERE owner_email = ? ORDER BY updated_at DESC LIMIT 100'
		)
		.bind(user.email)
		.all<ProjectListRow>();

	return Response.json({ projects: res.results });
};

export const POST: RequestHandler = async ({ request }) => {
	const user = getSignedInUser(request);
	if (!user) {
		return Response.json(
			{ error: 'Sign in with your email at /account to save projects to the cloud.' },
			{ status: 401 }
		);
	}

	const rawText = await request.text();
	if (new TextEncoder().encode(rawText).byteLength > MAX_PAYLOAD_BYTES) {
		return Response.json({ error: 'Project payload exceeds 500KB limit.' }, { status: 413 });
	}

	let body: { id?: unknown; name?: unknown; plan?: unknown };
	try {
		body = JSON.parse(rawText) as { id?: unknown; name?: unknown; plan?: unknown };
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	const id = typeof body.id === 'string' ? body.id.trim() : '';
	const name = typeof body.name === 'string' ? body.name.trim().slice(0, 200) : '';
	if (!id || id.length > 128) {
		return Response.json({ error: 'Invalid project id' }, { status: 400 });
	}
	if (!name) {
		return Response.json({ error: 'Project name is required' }, { status: 400 });
	}
	if (!body.plan || typeof body.plan !== 'object') {
		return Response.json({ error: 'Project plan payload is required' }, { status: 400 });
	}

	const planJson = JSON.stringify(body.plan);
	if (new TextEncoder().encode(planJson).byteLength > MAX_PAYLOAD_BYTES) {
		return Response.json({ error: 'Project payload exceeds 500KB limit.' }, { status: 413 });
	}

	const database = db();
	const existing = await database
		.prepare('SELECT owner_email FROM saved_projects WHERE id = ? LIMIT 1')
		.bind(id)
		.first<ExistingOwnerRow>();

	if (existing && existing.owner_email !== user.email) {
		return Response.json({ error: 'Forbidden' }, { status: 403 });
	}

	await database
		.prepare(
			`INSERT INTO saved_projects (id, owner_email, license_key, name, plan_json, updated_at)
			 VALUES (?, ?, NULL, ?, ?, CURRENT_TIMESTAMP)
			 ON CONFLICT(id) DO UPDATE SET
			   name = excluded.name,
			   plan_json = excluded.plan_json,
			   updated_at = CURRENT_TIMESTAMP
			 WHERE saved_projects.owner_email = excluded.owner_email`
		)
		.bind(id, user.email, name, planJson)
		.run();

	return Response.json({ ok: true, id, name });
};
