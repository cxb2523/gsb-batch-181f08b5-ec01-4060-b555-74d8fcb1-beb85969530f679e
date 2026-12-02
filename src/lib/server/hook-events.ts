import { db } from '#lib/server/platform.js';

export async function claimHookEvent(source: string, id: string, payload: string): Promise<boolean> {
	const row = await db()
		.prepare(
			'INSERT INTO hook_events (source, id, payload, received_at) VALUES (?, ?, ?, ?) ' +
				'ON CONFLICT (source, id) DO UPDATE SET attempts = attempts + 1 WHERE processed_at IS NULL ' +
				'RETURNING id'
		)
		.bind(source, id, payload, new Date().toISOString())
		.first<{ id: string }>();
	return row !== null;
}

export async function completeHookEvent(source: string, id: string): Promise<void> {
	await db()
		.prepare('UPDATE hook_events SET processed_at = ? WHERE source = ? AND id = ?')
		.bind(new Date().toISOString(), source, id)
		.run();
}
