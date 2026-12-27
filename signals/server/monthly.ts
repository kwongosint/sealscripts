// Monthly standings: questions count toward the UTC calendar month in which they were resolved.
// The open month is computed live from `scores`; a past month is frozen into `monthly_results` by the
// cron Worker once every question resolved in it has been scored, so finished standings never move.
import { all, first, batch, stmt, insertMany } from './db';

/** Forecasters need this many resolved questions in a month to be ranked for it. */
export const MONTHLY_MIN_RESOLVED = 3;

export type MonthlyRow = {
	user_id: string;
	username: string;
	display_name: string | null;
	rank: number;
	n_resolved: number;
	mean_brier: number;
	mean_relative: number;
	mean_coverage: number;
	rank_score: number;
};

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'YYYY-MM' for a unix time (UTC). */
export function monthOf(t: number): string {
	return new Date(t * 1000).toISOString().slice(0, 7);
}

/** [start, end) unix seconds of a 'YYYY-MM' month (UTC). */
export function monthRange(month: string): [number, number] {
	const [y, m] = month.split('-').map(Number);
	return [Date.UTC(y, m - 1, 1) / 1000, Date.UTC(y, m, 1) / 1000];
}

/** Live standings for a month: non-admins with at least MONTHLY_MIN_RESOLVED scored questions resolved in it. */
export async function liveStandings(db: D1Database, month: string, limit = 1000): Promise<MonthlyRow[]> {
	const [start, end] = monthRange(month);
	const rows = await all<Omit<MonthlyRow, 'rank'>>(
		db,
		`SELECT s.user_id, u.username, u.display_name, COUNT(*) AS n_resolved, AVG(s.brier) AS mean_brier,
		        AVG(s.relative) AS mean_relative, AVG(s.coverage) AS mean_coverage, AVG(s.relative) * AVG(s.coverage) AS rank_score
		   FROM questions q JOIN scores s ON s.question_id = q.id JOIN users u ON u.id = s.user_id
		  WHERE q.status = 'resolved' AND q.resolved_at >= ? AND q.resolved_at < ? AND u.is_admin = 0
		  GROUP BY s.user_id HAVING COUNT(*) >= ${MONTHLY_MIN_RESOLVED}
		  ORDER BY rank_score DESC, mean_brier ASC, n_resolved DESC, s.user_id
		  LIMIT ?`,
		start,
		end,
		limit
	);
	return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Frozen standings of a finished month, or null if it isn't frozen yet. */
export async function frozenStandings(db: D1Database, month: string, limit = 100): Promise<{ rows: MonthlyRow[]; n_questions: number } | null> {
	const fin = await first<{ n_questions: number }>(db, 'SELECT n_questions FROM months_final WHERE month = ?', month);
	if (!fin) return null;
	const rows = await all<MonthlyRow>(
		db,
		`SELECT r.user_id, u.username, u.display_name, r.rank, r.n_resolved, r.mean_brier, r.mean_relative, r.mean_coverage, r.rank_score
		   FROM monthly_results r JOIN users u ON u.id = r.user_id WHERE r.month = ? ORDER BY r.rank LIMIT ?`,
		month,
		limit
	);
	return { rows, n_questions: fin.n_questions };
}

/** Number of questions resolved in a month. */
export async function questionsResolvedIn(db: D1Database, month: string): Promise<number> {
	const [start, end] = monthRange(month);
	const r = await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM questions WHERE status = 'resolved' AND resolved_at >= ? AND resolved_at < ?", start, end);
	return r?.n ?? 0;
}

/**
 * Cron: freeze the oldest finished month that isn't frozen yet, once all its questions are scored.
 * Returns the month frozen, or null. One month per run keeps each run small.
 */
export async function freezeFinishedMonth(db: D1Database, t: number): Promise<string | null> {
	const [currentStart] = monthRange(monthOf(t));
	const due = await first<{ month: string; n: number; pending: number }>(
		db,
		`SELECT strftime('%Y-%m', resolved_at, 'unixepoch') AS month, COUNT(*) AS n, SUM(scored = 0) AS pending
		   FROM questions
		  WHERE status = 'resolved' AND resolved_at IS NOT NULL AND resolved_at < ?
		  GROUP BY month
		 HAVING month NOT IN (SELECT month FROM months_final)
		  ORDER BY month LIMIT 1`,
		currentStart
	);
	if (!due || due.pending > 0) return null;
	const rows = await liveStandings(db, due.month);
	const writes = insertMany(
		db,
		'monthly_results',
		['month', 'user_id', 'rank', 'n_resolved', 'mean_brier', 'mean_relative', 'mean_coverage', 'rank_score'],
		rows.map((r) => [due.month, r.user_id, r.rank, r.n_resolved, r.mean_brier, r.mean_relative, r.mean_coverage, r.rank_score]),
		'ON CONFLICT(month, user_id) DO NOTHING'
	);
	writes.push(
		stmt(db, 'INSERT OR IGNORE INTO months_final (month, n_questions, n_ranked, finalized_at) VALUES (?, ?, ?, ?)', due.month, due.n, rows.length, t)
	);
	await batch(db, writes);
	return due.month;
}
