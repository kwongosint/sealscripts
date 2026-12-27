// The cron Worker (every 10 minutes). Keeps each run small: a handful of
// indexed queries, writes grouped into db.batch() calls, ≤ 200 users scored.
//
//   1. close open questions whose close_time has passed
//   2. snapshot quiet open questions (none in 60 min) and refresh sparklines
//   3. score resolved questions (scored = 0) in batches; rebuild leaderboard rows
//   4. once an hour, freeze the standings of a finished month (see server/monthly.ts)
//   5. at 04:00–04:09 UTC, delete expired sessions

import * as S from '../server/scoring';
import { freezeFinishedMonth } from '../server/monthly';
import { type Env, all, first, run, batch, stmt, insertMany, now, flushUsage } from '../server/db';

const SCORE_USERS_PER_RUN = 200;

export async function closeDue(db: D1Database, t: number): Promise<number> {
	const meta = await run(db, "UPDATE questions SET status = 'closed' WHERE status = 'open' AND close_time <= ?", t);
	return meta.changes ?? 0;
}

/** Snapshot open questions with no snapshot in the last hour; keep `spark` current. */
export async function snapshotQuiet(db: D1Database, t: number): Promise<number> {
	const rows = await all<{ id: string; community_p: number; n_forecasters: number; spark: string; last_t: number | null }>(
		db,
		`SELECT q.id, q.community_p, q.n_forecasters, q.spark,
		        (SELECT MAX(s.t) FROM snapshots s WHERE s.question_id = q.id) AS last_t
		   FROM questions q WHERE q.status = 'open' AND q.community_p IS NOT NULL`
	);
	const writes: D1PreparedStatement[] = [];
	let snaps = 0;
	for (const q of rows) {
		if (S.snapshotAction(q.last_t, t, q.community_p, S.SNAPSHOT_CRON_GAP_SECONDS) === 'insert') {
			writes.push(
				stmt(db, 'INSERT OR IGNORE INTO snapshots (question_id, t, community_p, n_forecasters) VALUES (?, ?, ?, ?)', q.id, t, q.community_p, q.n_forecasters)
			);
			snaps++;
		}
		const spark = JSON.parse(q.spark || '[]') as [number, number][];
		const last = spark[spark.length - 1];
		const p = Math.round(q.community_p * 1000) / 1000;
		// Only write when the line would visibly change.
		if (!last || last[1] !== p || t - last[0] >= S.SPARK_STEP_SECONDS) {
			writes.push(stmt(db, 'UPDATE questions SET spark = ? WHERE id = ?', JSON.stringify(S.appendSpark(spark, t, q.community_p)), q.id));
		}
	}
	await batch(db, writes);
	return snaps;
}

/**
 * Score up to `budget` not-yet-scored forecasters on resolved questions.
 * Progress is the scores table itself, so an interrupted run just resumes.
 */
export async function scoreBatch(db: D1Database, t: number, budget = SCORE_USERS_PER_RUN): Promise<{ scored: number; finished: string[] }> {
	let scored = 0;
	const finished: string[] = [];
	while (budget > 0) {
		const q = await first<{ id: string; resolution: string; open_time: number; close_time: number }>(
			db,
			"SELECT id, resolution, open_time, close_time FROM questions WHERE status = 'resolved' AND scored = 0 ORDER BY close_time LIMIT 1"
		);
		if (!q) break;
		const pending = `SELECT user_id FROM latest_forecasts WHERE question_id = ?1
		                   AND user_id NOT IN (SELECT user_id FROM scores WHERE question_id = ?1)
		                 ORDER BY user_id LIMIT ?2`;
		const [forecasts, snapshots] = await Promise.all([
			all<{ user_id: string; probability: number; created_at: number }>(
				db,
				`SELECT user_id, probability, created_at FROM forecasts
				  WHERE question_id = ?1 AND user_id IN (${pending}) ORDER BY created_at`,
				q.id,
				budget
			),
			all<{ t: number; community_p: number }>(db, 'SELECT t, community_p FROM snapshots WHERE question_id = ? ORDER BY t', q.id)
		]);
		const users = new Set(forecasts.map((f) => f.user_id));
		const results = S.scoreQuestion({
			status: 'resolved',
			resolution: q.resolution,
			openTime: q.open_time,
			closeTime: q.close_time,
			forecasts: forecasts.map((f) => ({ user_id: f.user_id, t: f.created_at, p: f.probability })),
			snapshots: snapshots.map((s) => ({ t: s.t, p: s.community_p }))
		});
		const done = users.size < budget; // fewer than asked for: this was the last batch
		const writes = insertMany(
			db,
			'scores',
			['user_id', 'question_id', 'brier', 'community_brier', 'relative', 'coverage', 'final_p', 'outcome', 'created_at'],
			results.map((r) => [r.user_id, q.id, r.brier, r.community_brier, r.relative, r.coverage, r.final_p, r.outcome, t]),
			'ON CONFLICT(user_id, question_id) DO NOTHING'
		);
		if (done) {
			writes.push(stmt(db, 'UPDATE questions SET scored = 1 WHERE id = ?', q.id));
			// Rebuild leaderboard rows for everyone scored on this question.
			writes.push(
				stmt(
					db,
					`INSERT OR REPLACE INTO leaderboard (user_id, n_resolved, mean_brier, mean_relative, mean_coverage, rank_score, updated_at)
					 SELECT s.user_id, COUNT(*), AVG(s.brier), AVG(s.relative), AVG(s.coverage), AVG(s.relative) * AVG(s.coverage), ?2
					   FROM scores s JOIN questions qq ON qq.id = s.question_id
					  WHERE qq.status = 'resolved' AND s.user_id IN (SELECT user_id FROM scores WHERE question_id = ?1)
					  GROUP BY s.user_id HAVING COUNT(*) >= ${S.LEADERBOARD_MIN_RESOLVED}`,
					q.id,
					t
				)
			);
			finished.push(q.id);
		}
		await batch(db, writes);
		scored += results.length;
		budget -= Math.max(users.size, 1);
		if (!done) break;
	}
	return { scored, finished };
}

export async function cleanSessions(db: D1Database, t: number): Promise<number> {
	const meta = await run(db, 'DELETE FROM sessions WHERE expires_at < ?', t);
	return meta.changes ?? 0;
}

export async function tick(env: Env, at: Date = new Date()): Promise<Record<string, unknown>> {
	const t = Math.floor(at.getTime() / 1000);
	const db = env.DB;
	const closed = await closeDue(db, t);
	const snapshots = await snapshotQuiet(db, t);
	const scoring = await scoreBatch(db, t);
	const monthFrozen = at.getUTCMinutes() < 10 ? await freezeFinishedMonth(db, t) : null;
	let sessionsDeleted = 0;
	if (at.getUTCHours() === 4 && at.getUTCMinutes() < 10) sessionsDeleted = await cleanSessions(db, t);
	await flushUsage(db, true);
	return { closed, snapshots, ...scoring, monthFrozen, sessionsDeleted };
}

export default {
	async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
		ctx.waitUntil(tick(env, new Date(controller.scheduledTime)).then((r) => console.log('cron', JSON.stringify(r))));
	}
} satisfies ExportedHandler<Env>;
