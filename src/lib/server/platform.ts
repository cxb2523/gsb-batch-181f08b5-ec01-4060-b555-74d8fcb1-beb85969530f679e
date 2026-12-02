import { env } from 'cloudflare:workers';
import type { D1Database } from '@cloudflare/workers-types';

export function db(): D1Database {
	return env.DB;
}
