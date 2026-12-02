import type { RequestHandler } from './$types';
import { getSignedInUser } from '#lib/server/auth.js';
import { db } from '#lib/server/platform.js';

interface SavedProjectRow {
	id: string;
	owner_email: string | null;
	name: string;
	plan_json: string;
	updated_at: string;
	created_at: string;
}

export const GET: RequestHandler = async ({ request, params }) => {
	const user = getSignedInUser(request);
	if (!user) {
		return Response.json(
			{ error: 'Sign in with your email at /account to access cloud-saved projects.' },
			{ status: 401 }
		);
	}

	const row = await db()
		.prepare('SELECT id, owner_email, name, plan_json, updated_at, created_at FROM saved_projects WHERE id = ? LIMIT 1')
		.bind(params.id)
		.first<SavedProjectRow>();

	if (!row) {
		return Response.json({ error: 'Project not found' }, { status: 404 });
	}

	if (row.owner_email !== user.email) {
		return Response.json({ error: 'Forbidden' }, { status: 403 });
	}

	let plan: unknown;
	try {
		plan = JSON.parse(row.plan_json);
	} catch {
		return Response.json({ error: 'Stored project data is corrupted' }, { status: 500 });
	}

	return Response.json({
		id: row.id,
		name: row.name,
		plan,
		updated_at: row.updated_at,
		created_at: row.created_at
	});
};

export const DELETE: RequestHandler = async ({ request, params }) => {
	const user = getSignedInUser(request);
	if (!user) {
		return Response.json(
			{ error: 'Sign in with your email at /account to manage cloud-saved projects.' },
			{ status: 401 }
		);
	}

	const database = db();
	const row = await database
		.prepare('SELECT id, owner_email FROM saved_projects WHERE id = ? LIMIT 1')
		.bind(params.id)
		.first<{ id: string; owner_email: string | null }>();

	if (!row) {
		return Response.json({ error: 'Project not found' }, { status: 404 });
	}

	if (row.owner_email !== user.email) {
		return Response.json({ error: 'Forbidden' }, { status: 403 });
	}

	await database
		.prepare('DELETE FROM saved_projects WHERE id = ? AND owner_email = ?')
		.bind(params.id, user.email)
		.run();
	return Response.json({ ok: true, id: params.id });
};
