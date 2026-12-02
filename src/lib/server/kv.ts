import { db } from '#lib/server/platform.js';

export type KvValue = unknown;

interface KvStore {
	get(namespace: string, key: string): Promise<KvValue | null>;
	set(namespace: string, key: string, value: KvValue): Promise<void>;
	list(namespace: string): Promise<{ key: string; value: KvValue }[]>;
	del(namespace: string, key: string): Promise<boolean>;
}

class D1KvStore implements KvStore {
	async get(namespace: string, key: string): Promise<KvValue | null> {
		const row = await db()
			.prepare('SELECT value FROM kv WHERE namespace = ? AND key = ?')
			.bind(namespace, key)
			.first<{ value: string }>();
		return row === null ? null : JSON.parse(row.value);
	}

	async set(namespace: string, key: string, value: KvValue): Promise<void> {
		await db()
			.prepare(
				'INSERT INTO kv (namespace, key, value, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ' +
					'ON CONFLICT (namespace, key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
			)
			.bind(namespace, key, JSON.stringify(value))
			.run();
	}

	async list(namespace: string): Promise<{ key: string; value: KvValue }[]> {
		const result = await db()
			.prepare('SELECT key, value FROM kv WHERE namespace = ? ORDER BY key')
			.bind(namespace)
			.all<{ key: string; value: string }>();
		return result.results.map((row) => ({ key: row.key, value: JSON.parse(row.value) }));
	}

	async del(namespace: string, key: string): Promise<boolean> {
		const result = await db()
			.prepare('DELETE FROM kv WHERE namespace = ? AND key = ?')
			.bind(namespace, key)
			.run();
		return result.meta.changes > 0;
	}
}

export const kv: KvStore = new D1KvStore();
