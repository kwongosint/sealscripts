import { describe, it, expect } from 'vitest';
import * as S from '../server/scoring';

const H = 3600;
const OPEN = Date.UTC(2026, 0, 1) / 1000;
const CLOSE = OPEN + 100 * H;
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 10);
const lf = (p: number, updated_at: number) => ({ p, updated_at });

describe('community prediction', () => {
	it('is null with fewer than 3 forecasters', () => {
		expect(S.communityPrediction([])).toEqual({ p: null, n: 0 });
		expect(S.communityPrediction([lf(0.2, 1), lf(0.4, 2)])).toEqual({ p: null, n: 2 });
	});

	it('uses the plain median with 3 forecasters', () => {
		expect(S.communityPrediction([lf(0.9, 1), lf(0.1, 2), lf(0.4, 3)])).toEqual({ p: 0.4, n: 3 });
	});

	it('uses the plain median (mean of the middle two) with 4 forecasters', () => {
		const r = S.communityPrediction([lf(0.1, 1), lf(0.2, 2), lf(0.6, 3), lf(0.9, 4)]);
		expect(r.n).toBe(4);
		close(r.p!, 0.4);
	});

	it('uses a recency-weighted median with 5 or more forecasters', () => {
		// Oldest three say 0.1, newest two 0.9. Weights most-recent-first, n=5:
		// 1, .670, .449, .301, .202 (total 2.622). 0.1 holds .952 < half → 0.9.
		const fs = [lf(0.1, 1), lf(0.1, 2), lf(0.1, 3), lf(0.9, 4), lf(0.9, 5)];
		expect(S.communityPrediction(fs)).toEqual({ p: 0.9, n: 5 });
		expect(S.median(fs.map((x) => x.p))).toBe(0.1); // a plain median would differ
	});

	it('weighted median equals the plain median with equal weights', () => {
		close(S.weightedMedian([0.1, 0.2, 0.3, 0.4], [1, 1, 1, 1])!, 0.25);
		close(S.weightedMedian([0.3, 0.1, 0.2], [1, 1, 1])!, 0.2);
	});

	it('latestPerUser keeps each user’s most recent forecast as of a time', () => {
		const fs = [
			{ user_id: 'a', p: 0.9, t: 1 },
			{ user_id: 'b', p: 0.1, t: 2 },
			{ user_id: 'a', p: 0.05, t: 10 }
		];
		expect(S.latestPerUser(fs).find((x) => x.user_id === 'a')!.p).toBe(0.05);
		expect(S.latestPerUser(fs, 5).find((x) => x.user_id === 'a')!.p).toBe(0.9);
		expect(S.latestPerUser(fs, 1)).toHaveLength(1);
	});
});

describe('time-averaged Brier', () => {
	it('one forecast held for the entire window', () => {
		const r = S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 1, forecasts: [{ t: OPEN, p: 0.7 }] })!;
		close(r.brier, 0.09);
		expect(r.coverage).toBe(1);
		expect(r.final_p).toBe(0.7);
		close(r.community_brier, 0.09); // no community yet → counts as a tie
		close(r.relative, 0);
	});

	it('a forecast before open_time counts from open_time', () => {
		const r = S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 0, forecasts: [{ t: OPEN - 5 * H, p: 0.2 }] })!;
		expect(r.coverage).toBe(1);
		close(r.brier, 0.04);
	});

	it('multiple updates are weighted by how long each stood', () => {
		const r = S.timeAveragedBrier({
			openTime: OPEN,
			closeTime: CLOSE,
			outcome: 1,
			forecasts: [
				{ t: OPEN + 50 * H, p: 0.9 },
				{ t: OPEN, p: 0.5 },
				{ t: OPEN + 25 * H, p: 0.8 }
			]
		})!;
		close(r.brier, (25 * 0.25 + 25 * 0.04 + 50 * 0.01) / 100);
		expect(r.final_p).toBe(0.9);
	});

	it('late first forecast: coverage < 1, averaged over covered time only', () => {
		const r = S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 1, forecasts: [{ t: OPEN + 75 * H, p: 0.9 }] })!;
		close(r.coverage, 0.25);
		close(r.brier, 0.01);
	});

	it('ignores forecasts at or after close_time', () => {
		const r = S.timeAveragedBrier({
			openTime: OPEN,
			closeTime: CLOSE,
			outcome: 1,
			forecasts: [
				{ t: OPEN, p: 0.2 },
				{ t: CLOSE, p: 0.99 },
				{ t: CLOSE + H, p: 0.99 }
			]
		})!;
		close(r.brier, 0.64);
		expect(r.final_p).toBe(0.2);
		expect(S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 1, forecasts: [{ t: CLOSE, p: 0.99 }] })).toBeNull();
	});

	it('community Brier uses the snapshot series over the user’s covered time', () => {
		const r = S.timeAveragedBrier({
			openTime: OPEN,
			closeTime: CLOSE,
			outcome: 1,
			forecasts: [{ t: OPEN + 50 * H, p: 0.6 }],
			community: [
				{ t: OPEN, p: 0.3 },
				{ t: OPEN + 75 * H, p: 0.8 }
			]
		})!;
		close(r.brier, 0.16);
		close(r.community_brier, (25 * 0.49 + 25 * 0.04) / 50);
		expect(r.relative).toBeGreaterThan(0);
	});

	it('is symmetric between YES and NO', () => {
		const fs = [
			{ t: OPEN, p: 0.3 },
			{ t: OPEN + 40 * H, p: 0.65 }
		];
		const comm = [{ t: OPEN + 10 * H, p: 0.55 }];
		const flip = (xs: S.Point[]) => xs.map((x) => ({ t: x.t, p: 1 - x.p }));
		const yes = S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 1, forecasts: fs, community: comm })!;
		const no = S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 0, forecasts: flip(fs), community: flip(comm) })!;
		close(yes.brier, no.brier);
		close(yes.community_brier, no.community_brier);
		close(yes.relative, no.relative);
		expect(yes.coverage).toBe(no.coverage);
	});
});

describe('scoreQuestion', () => {
	const base = {
		openTime: OPEN,
		closeTime: CLOSE,
		forecasts: [
			{ user_id: 'a', t: OPEN, p: 0.8 },
			{ user_id: 'b', t: OPEN + 50 * H, p: 0.3 },
			{ user_id: 'c', t: CLOSE, p: 0.99 } // at close: not scored
		],
		snapshots: []
	};

	it('scores each forecaster on a resolved question', () => {
		const rows = S.scoreQuestion({ ...base, status: 'resolved', resolution: 'yes' });
		expect(rows.map((r) => r.user_id).sort()).toEqual(['a', 'b']);
		close(rows.find((r) => r.user_id === 'a')!.brier, 0.04);
		const b = rows.find((r) => r.user_id === 'b')!;
		close(b.coverage, 0.5);
		close(b.brier, 0.49);
		expect(b.outcome).toBe(1);
	});

	it('writes no scores for an annulled question', () => {
		expect(S.scoreQuestion({ ...base, status: 'annulled', resolution: 'yes' })).toEqual([]);
		expect(S.scoreQuestion({ ...base, status: 'annulled', resolution: null })).toEqual([]);
	});

	it('writes no scores without a yes/no resolution', () => {
		expect(S.scoreQuestion({ ...base, status: 'resolved', resolution: null })).toEqual([]);
	});
});

describe('forecast rules', () => {
	const ok = { status: 'open', openTime: OPEN, closeTime: CLOSE, now: OPEN + H, lastForecastAt: null };
	it('accepts a valid forecast', () => expect(S.forecastError(ok)).toBeNull());
	it('rejects non-open questions', () => {
		for (const status of ['draft', 'closed', 'resolved', 'annulled']) expect(S.forecastError({ ...ok, status })?.status).toBe(400);
	});
	it('rejects at exactly close_time and before open_time', () => {
		expect(S.forecastError({ ...ok, now: CLOSE })?.message).toMatch(/closed/);
		expect(S.forecastError({ ...ok, now: CLOSE - 1 })).toBeNull();
		expect(S.forecastError({ ...ok, now: OPEN - 1 })?.message).toMatch(/not opened/);
	});
	it('rate-limits to one forecast a minute', () => {
		expect(S.forecastError({ ...ok, lastForecastAt: ok.now - 30 })?.status).toBe(429);
		expect(S.forecastError({ ...ok, lastForecastAt: ok.now - 60 })).toBeNull();
	});
	it('validates probabilities', () => {
		for (const p of [0.01, 0.07, 0.5, 0.99]) expect(S.isValidProbability(p)).toBe(true);
		for (const p of [0, 1, 0.005, 0.425, NaN, '0.5']) expect(S.isValidProbability(p)).toBe(false);
	});
});

describe('snapshots and transitions', () => {
	it('inserts a snapshot at most every 10 minutes, otherwise updates the last one', () => {
		expect(S.snapshotAction(null, 1000, 0.5)).toBe('insert');
		expect(S.snapshotAction(0, 599, 0.5)).toBe('update');
		expect(S.snapshotAction(0, 600, 0.5)).toBe('insert');
		expect(S.snapshotAction(0, 1000, null)).toBe('skip');
	});

	it('allows only draft → open → closed → resolved | annulled', () => {
		expect(S.canTransition('draft', 'open')).toBe(true);
		expect(S.canTransition('open', 'closed')).toBe(true);
		expect(S.canTransition('closed', 'resolved')).toBe(true);
		expect(S.canTransition('closed', 'annulled')).toBe(true);
		for (const [a, b] of [
			['draft', 'closed'],
			['open', 'resolved'],
			['open', 'annulled'],
			['resolved', 'annulled'],
			['annulled', 'open'],
			['closed', 'open'],
			['open', 'open']
		])
			expect(S.canTransition(a, b)).toBe(false);
	});
});

describe('calibration and leaderboard', () => {
	it('buckets final forecasts into 10 bins', () => {
		const bins = S.calibration([
			{ final_p: 0.05, outcome: 0 },
			{ final_p: 0.1, outcome: 0 },
			{ final_p: 0.15, outcome: 1 },
			{ final_p: 0.95, outcome: 1 },
			{ final_p: 0.99, outcome: 1 }
		]);
		expect(bins).toHaveLength(10);
		expect(bins[0].n).toBe(1);
		expect(bins[1].n).toBe(2);
		close(bins[1].yes_rate!, 0.5);
		expect(bins[9].yes_rate).toBe(1);
		expect(bins[4].mean_p).toBeNull();
	});

	it('computes calibration error', () => {
		expect(S.calibrationError([])).toBeNull();
		close(S.calibrationError([{ final_p: 0.72, outcome: 1 }, { final_p: 0.78, outcome: 0 }])!, 0.25);
	});

	it('ranks by mean relative × mean coverage, minimum 5 resolved', () => {
		const rows: { user_id: string; brier: number; relative: number; coverage: number }[] = [];
		const add = (user_id: string, k: number, relative: number, coverage: number, brier: number) => {
			for (let i = 0; i < k; i++) rows.push({ user_id, relative, coverage, brier });
		};
		add('steady', 5, 0.05, 1, 0.15); // 0.05
		add('sniper', 6, 0.08, 0.2, 0.1); // 0.016
		add('new', 4, 0.3, 1, 0.05); // < 5 resolved
		add('worse', 5, -0.02, 1, 0.3);
		const lb = S.leaderboard(rows);
		expect(lb.map((r) => r.user_id)).toEqual(['steady', 'sniper', 'worse']);
		close(lb[0].rank_score, 0.05);
		expect(lb[1].n_resolved).toBe(6);
	});
});

describe('sparkline', () => {
	it('keeps points ≥ 12 h apart and drops points older than 60 days', () => {
		let s: [number, number][] = [];
		s = S.appendSpark(s, 0, 0.5);
		s = S.appendSpark(s, 3600, 0.6); // second point is always kept so a new question has a line
		expect(s).toEqual([
			[0, 0.5],
			[3600, 0.6]
		]);
		s = S.appendSpark(s, 7200, 0.7); // < 12 h after the last point → replaces it
		expect(s).toEqual([
			[0, 0.5],
			[7200, 0.7]
		]);
		s = S.appendSpark(s, 7200 + 12 * 3600, 0.4);
		expect(s).toHaveLength(3);
		s = S.appendSpark(s, 61 * 86400, 0.3);
		expect(s.map((x) => x[0])).toEqual([61 * 86400]);
	});
});
