// Cron Worker: closing, snapshots, batched scoring, leaderboard rebuild.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:workers';
import { tick, scoreBatch } from '../cron/worker';
import type { Env } from '../server/db';

const E = env as unknown as Env;
const DAY = 86400;

async function seedResolved(qid: string, users: number, t0: number, resolution: 'yes' | 'no') {
	const stmts: D1PreparedStatement[] = [
		E.DB.prepare(
			`INSERT INTO questions (id, slug, title, resolution_criteria, resolution_source, region, category, open_time, close_time, resolve_by, status, resolution, created_at)
			 VALUES (?, ?, 'Q', 'criteria text', 'source', 'CN', 'trade', ?, ?, ?, 'resolved', ?, ?)`
		).bind(qid, qid, t0, t0 + 10 * DAY, t0 + 11 * DAY, resolution, t0)
	];
	for (let i = 0; i < users; i++) {
		const uid = `${qid}_u${String(i).padStart(3, '0')}`;
		const p = 0.1 + ((i * 7) % 80) / 100;
		stmts.push(
			E.DB.prepare('INSERT OR IGNORE INTO users (id, username, email, created_at) VALUES (?, ?, ?, ?)').bind(uid, uid.toLowerCase(), `${uid}@x.test`, t0),
			E.DB.prepare('INSERT INTO forecasts (id, user_id, question_id, probability, created_at) VALUES (?, ?, ?, ?, ?)').bind(`${uid}_f`, uid, qid, p, t0 + DAY),
			E.DB.prepare('INSERT INTO latest_forecasts (question_id, user_id, probability, updated_at) VALUES (?, ?, ?, ?)').bind(qid, uid, p, t0 + DAY)
		);
	}
	await E.DB.batch(stmts);
}

describe('cron', () => {
	it('closes due questions and snapshots quiet ones', async () => {
		const t = Math.floor(Date.now() / 1000);
		await E.DB.batch([
			E.DB.prepare(
				`INSERT INTO questions (id, slug, title, resolution_criteria, resolution_source, region, category, open_time, close_time, resolve_by, status, community_p, n_forecasters, created_at)
				 VALUES ('due', 'due', 'Q', 'c', 's', 'CN', 'trade', ?, ?, ?, 'open', 0.4, 3, ?)`
			).bind(t - DAY, t - 5, t + DAY, t),
			E.DB.prepare(
				`INSERT INTO questions (id, slug, title, resolution_criteria, resolution_source, region, category, open_time, close_time, resolve_by, status, community_p, n_forecasters, created_at)
				 VALUES ('quiet', 'quiet', 'Q', 'c', 's', 'CN', 'trade', ?, ?, ?, 'open', 0.62, 4, ?)`
			).bind(t - DAY, t + DAY, t + 2 * DAY, t)
		]);
		const r = await tick(E, new Date(t * 1000));
		expect(r.closed).toBeGreaterThanOrEqual(1);
		const due = await E.DB.prepare("SELECT status FROM questions WHERE id = 'due'").first<{ status: string }>();
		expect(due!.status).toBe('closed');
		const snap = await E.DB.prepare("SELECT community_p FROM snapshots WHERE question_id = 'quiet'").all();
		expect(snap.results).toHaveLength(1);
		const quiet = await E.DB.prepare("SELECT spark FROM questions WHERE id = 'quiet'").first<{ spark: string }>();
		expect(JSON.parse(quiet!.spark)).toEqual([[t, 0.62]]);
		// A second run within the hour adds no snapshot.
		await tick(E, new Date((t + 600) * 1000));
		expect((await E.DB.prepare("SELECT COUNT(*) AS n FROM snapshots WHERE question_id = 'quiet'").first<{ n: number }>())!.n).toBe(1);
	});

	it('scores in batches of ≤ 200 users, then marks scored and builds the leaderboard', async () => {
		const t0 = 1_700_000_000;
		await seedResolved('big', 250, t0, 'yes');
		const first = await scoreBatch(E.DB, t0 + 20 * DAY);
		expect(first.scored).toBe(200);
		expect(first.finished).toEqual([]);
		expect((await E.DB.prepare("SELECT scored FROM questions WHERE id = 'big'").first<{ scored: number }>())!.scored).toBe(0);
		const second = await scoreBatch(E.DB, t0 + 20 * DAY);
		expect(second.scored).toBe(50);
		expect(second.finished).toEqual(['big']);
		const n = await E.DB.prepare("SELECT COUNT(*) AS n FROM scores WHERE question_id = 'big'").first<{ n: number }>();
		expect(n!.n).toBe(250);
		const s = await E.DB.prepare("SELECT brier, final_p, outcome, coverage FROM scores WHERE question_id = 'big' AND user_id = 'big_u000'").first<{
			brier: number;
			final_p: number;
			outcome: number;
			coverage: number;
		}>();
		expect(s!.outcome).toBe(1);
		expect(s!.final_p).toBeCloseTo(0.1);
		expect(s!.brier).toBeCloseTo(0.81);
		expect(s!.coverage).toBeCloseTo(0.9);
	});

	it('adds users to the leaderboard once they have 5 resolved questions', async () => {
		const t0 = 1_600_000_000;
		for (let k = 0; k < 5; k++) {
			await seedResolved(`lb${k}`, 3, t0 + k * 20 * DAY, k % 2 ? 'no' : 'yes');
			const r = await scoreBatch(E.DB, t0 + (k + 1) * 20 * DAY);
			expect(r.finished).toContain(`lb${k}`);
			const rows = await E.DB.prepare("SELECT COUNT(*) AS n FROM leaderboard WHERE user_id LIKE 'lb%'").first<{ n: number }>();
			expect(rows!.n).toBe(0); // each lbK question has its own users, none reach 5
		}
		// Same users across 5 questions:
		const shared = ['s0', 's1', 's2'];
		for (let k = 0; k < 5; k++) {
			const qid = `sh${k}`;
			const stmts = [
				E.DB.prepare(
					`INSERT INTO questions (id, slug, title, resolution_criteria, resolution_source, region, category, open_time, close_time, resolve_by, status, resolution, created_at)
					 VALUES (?, ?, 'Q', 'c', 's', 'SG', 'macro', ?, ?, ?, 'resolved', 'yes', ?)`
				).bind(qid, qid, t0, t0 + 10 * DAY, t0 + 11 * DAY, t0),
				E.DB.prepare('INSERT INTO snapshots (question_id, t, community_p, n_forecasters) VALUES (?, ?, 0.6, 3)').bind(qid, t0)
			];
			shared.forEach((u, i) => {
				stmts.push(
					E.DB.prepare('INSERT OR IGNORE INTO users (id, username, email, created_at) VALUES (?, ?, ?, ?)').bind(u, `shared_${u}`, `${u}@x.test`, t0),
					E.DB.prepare('INSERT INTO forecasts (id, user_id, question_id, probability, created_at) VALUES (?, ?, ?, ?, ?)').bind(`${qid}${u}`, u, qid, 0.3 + i * 0.3, t0),
					E.DB.prepare('INSERT INTO latest_forecasts (question_id, user_id, probability, updated_at) VALUES (?, ?, ?, ?)').bind(qid, u, 0.3 + i * 0.3, t0)
				);
			});
			await E.DB.batch(stmts);
			await scoreBatch(E.DB, t0 + 20 * DAY);
		}
		const lb = await E.DB.prepare("SELECT user_id, n_resolved FROM leaderboard WHERE user_id IN ('s0','s1','s2') ORDER BY rank_score DESC").all<{
			user_id: string;
			n_resolved: number;
		}>();
		expect(lb.results.map((r) => r.user_id)).toEqual(['s2', 's1', 's0']); // 0.9 on YES beats 0.6 beats 0.3
		expect(lb.results.every((r) => r.n_resolved === 5)).toBe(true);
	});
});
