import { db } from '#lib/server/platform.js';

export interface Visit {
	id: number;
	seen_at: string;
}

export async function recordVisit(): Promise<number> {
	await db().prepare('INSERT INTO visits (seen_at) VALUES (CURRENT_TIMESTAMP)').run();
	const row = await db().prepare('SELECT count(*) AS n FROM visits').first<{ n: number }>();
	return row?.n ?? 0;
}
