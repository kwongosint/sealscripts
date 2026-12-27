// D1 query helpers. Every query goes through here so its `meta` (rows
// read/written) is counted for the admin usage meter. Raw SQL, prepared
// statements, no ORM.

export interface Env {
	DB: D1Database;
	/** Canonical site origin, e.g. https://signals.sealscripts.com (OAuth redirect URIs, Origin check). */
	PUBLIC_ORIGIN?: string;
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	/** "1" enables /api/auth/dev/login on localhost only. Set in .dev.vars, never in production. */
	DEV_LOGIN?: string;
}

export const now = () => Math.floor(Date.now() / 1000);

// ---- usage accounting -------------------------------------------------------

const usage = { read: 0, written: 0, queries: 0, lastFlush: 0 };

function count(meta: D1Meta | undefined) {
	usage.queries++;
	if (!meta) return;
	usage.read += meta.rows_read ?? 0;
	usage.written += meta.rows_written ?? 0;
}

/**
 * Add this isolate's accumulated usage to today's `usage_daily` row. Runs at
 * most once a minute per isolate unless forced, so it costs ≤ 1 write a minute.
 * The flush's own write is not counted (approximate by design).
 */
export async function flushUsage(db: D1Database, force = false): Promise<void> {
	const t = Date.now();
	if (!force && t - usage.lastFlush < 60_000) return;
	if (!usage.queries) return;
	const { read, written, queries } = usage;
	usage.read = usage.written = usage.queries = 0;
	usage.lastFlush = t;
	const day = new Date(t).toISOString().slice(0, 10);
	try {
		await db
			.prepare(
				`INSERT INTO usage_daily (day, rows_read, rows_written, queries) VALUES (?, ?, ?, ?)
				 ON CONFLICT(day) DO UPDATE SET rows_read = rows_read + excluded.rows_read,
				   rows_written = rows_written + excluded.rows_written, queries = queries + excluded.queries`
			)
			.bind(day, read, written, queries)
			.run();
	} catch {
		// Usage is best-effort: put the counts back and try again later.
		usage.read += read;
		usage.written += written;
		usage.queries += queries;
	}
}

// ---- query helpers ----------------------------------------------------------

export async function all<T = Record<string, unknown>>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
	const r = await db.prepare(sql).bind(...params).all<T>();
	count(r.meta);
	return r.results;
}

export async function first<T = Record<string, unknown>>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
	const r = await db.prepare(sql).bind(...params).all<T>();
	count(r.meta);
	return r.results[0] ?? null;
}

export async function run(db: D1Database, sql: string, ...params: unknown[]): Promise<D1Meta> {
	const r = await db.prepare(sql).bind(...params).run();
	count(r.meta);
	return r.meta;
}

/** db.batch(): one round trip, runs in a transaction, counts as ONE query toward the per-invocation limit. */
export async function batch(db: D1Database, stmts: D1PreparedStatement[]): Promise<D1Result[]> {
	if (!stmts.length) return [];
	const rs = await db.batch(stmts);
	for (const r of rs) count(r.meta);
	return rs;
}

export function stmt(db: D1Database, sql: string, ...params: unknown[]): D1PreparedStatement {
	return db.prepare(sql).bind(...params);
}

/** Random id: 16 chars of [a-z0-9]. */
export function newId(len = 16): string {
	const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
	const bytes = crypto.getRandomValues(new Uint8Array(len));
	let s = '';
	for (const b of bytes) s += alphabet[b % 36];
	return s;
}

/** D1 allows at most 100 bound parameters per statement. */
export const MAX_PARAMS = 100;

/**
 * Multi-row INSERT statements, chunked so each stays under the bound-parameter
 * limit. `tail` is appended to each statement (e.g. "ON CONFLICT DO NOTHING").
 */
export function insertMany(
	db: D1Database,
	table: string,
	columns: string[],
	rows: unknown[][],
	tail = ''
): D1PreparedStatement[] {
	const per = Math.max(1, Math.floor(MAX_PARAMS / columns.length));
	const out: D1PreparedStatement[] = [];
	for (let i = 0; i < rows.length; i += per) {
		const chunk = rows.slice(i, i + per);
		const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
		out.push(
			db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders} ${tail}`).bind(...chunk.flat())
		);
	}
	return out;
}

/** Public question columns (never anything private; questions hold nothing private anyway). */
export const QUESTION_COLUMNS = `id, slug, title, body, resolution_criteria, resolution_source, region, category, type,
  open_time, close_time, resolve_by, status, resolution, resolution_note, resolution_link, featured,
  community_p, n_forecasters, scored, resolved_at, created_at`;

/** Columns for question cards in lists. */
export const CARD_COLUMNS = `id, slug, title, region, category, status, resolution, open_time, close_time,
  featured, community_p, n_forecasters, spark`;

export const REGIONS = ['CN', 'SG', 'MY', 'ID', 'US-CN', 'US-SEA', 'MULTI'] as const;
export const CATEGORIES = ['trade', 'tariffs', 'macro', 'ev-auto', 'consumer', 'tech', 'supply-chain', 'markets'] as const;
