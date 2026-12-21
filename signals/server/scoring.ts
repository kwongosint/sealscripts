// Sealscripts Signals — pure scoring functions.
//
// No Cloudflare APIs, no Node APIs, no I/O. Used by the API (functions/),
// the cron Worker (cron/), the browser (calibration) and the unit tests.
// All times are integer Unix seconds (UTC). Probabilities are in [0, 1].

export const MIN_FORECASTERS = 3; // below this the community prediction is null
export const PLAIN_MEDIAN_BELOW = 5; // plain (unweighted) median below this many forecasters
export const P_MIN = 0.01;
export const P_MAX = 0.99;
export const RATE_LIMIT_SECONDS = 60;
export const SNAPSHOT_MIN_GAP_SECONDS = 10 * 60; // forecast-triggered snapshots
export const SNAPSHOT_CRON_GAP_SECONDS = 60 * 60; // cron snapshots for quiet questions
export const LEADERBOARD_MIN_RESOLVED = 5;

export type Outcome = 0 | 1;
export type QuestionStatus = 'draft' | 'open' | 'closed' | 'resolved' | 'annulled';

/** One user's latest forecast on a question (a `latest_forecasts` row). */
export interface LatestForecast {
	p: number;
	updated_at: number;
}

/** A point in a step series: value p from time t onward. */
export interface Point {
	t: number;
	p: number;
}

export interface UserForecast extends Point {
	user_id: string;
}

export interface ScoreResult {
	brier: number;
	community_brier: number;
	relative: number;
	coverage: number;
	final_p: number;
}

/** Plain median; null for an empty list. */
export function median(values: number[]): number | null {
	const v = [...values].sort((a, b) => a - b);
	const n = v.length;
	if (n === 0) return null;
	const mid = Math.floor(n / 2);
	return n % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Weighted median: the value at which cumulative weight first passes half the
 * total. If it lands exactly on half, the midpoint with the next value
 * (so equal weights give the plain median).
 */
export function weightedMedian(values: number[], weights: number[]): number | null {
	const items = values
		.map((v, i) => ({ v, w: weights[i] }))
		.filter((x) => x.w > 0)
		.sort((a, b) => a.v - b.v);
	if (items.length === 0) return null;
	const total = items.reduce((s, x) => s + x.w, 0);
	const half = total / 2;
	let cum = 0;
	for (let i = 0; i < items.length; i++) {
		cum += items[i].w;
		if (Math.abs(cum - half) <= 1e-12 * total && i + 1 < items.length) {
			return (items[i].v + items[i + 1].v) / 2;
		}
		if (cum > half) return items[i].v;
	}
	return items[items.length - 1].v;
}

/**
 * Community prediction from each user's latest forecast.
 * < 3 forecasters → null. 3–4 → plain median. 5+ → recency-weighted median:
 * sorted most recent first, the i-th (0-based) gets weight exp(-i / (n/2)).
 */
export function communityPrediction(latest: LatestForecast[]): { p: number | null; n: number } {
	const n = latest.length;
	if (n < MIN_FORECASTERS) return { p: null, n };
	if (n < PLAIN_MEDIAN_BELOW) return { p: median(latest.map((f) => f.p)), n };
	const byRecency = [...latest].sort((a, b) => b.updated_at - a.updated_at);
	const weights = byRecency.map((_, i) => Math.exp(-i / (n / 2)));
	return { p: weightedMedian(byRecency.map((f) => f.p), weights), n };
}

/** Latest forecast per user as of time `at` (inclusive). Ties on t: later entry wins. */
export function latestPerUser(forecasts: UserForecast[], at?: number): (LatestForecast & { user_id: string })[] {
	const byUser = new Map<string, { p: number; t: number; idx: number }>();
	forecasts.forEach((f, idx) => {
		if (at !== undefined && f.t > at) return;
		const cur = byUser.get(f.user_id);
		if (!cur || f.t > cur.t || (f.t === cur.t && idx > cur.idx)) byUser.set(f.user_id, { p: f.p, t: f.t, idx });
	});
	return [...byUser.entries()].map(([user_id, v]) => ({ user_id, p: v.p, updated_at: v.t }));
}

/** Value of a step series (sorted by t) at time t, or null before it starts. */
export function stepValueAt(series: Point[], t: number): number | null {
	let val: number | null = null;
	for (const s of series) {
		if (s.t <= t) val = s.p;
		else break;
	}
	return val;
}

function cleanSeries(points: Point[], closeTime: number): Point[] {
	return points
		.map((x, idx) => ({ t: x.t, p: x.p, idx }))
		.filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p) && x.t < closeTime)
		.sort((a, b) => a.t - b.t || a.idx - b.idx)
		.map(({ t, p }) => ({ t, p }));
}

/**
 * Time-averaged Brier score for one user on one question over [openTime, closeTime).
 *
 * Each forecast counts for as long as it was the user's standing forecast.
 * Forecasts at or after closeTime are ignored; one made before openTime
 * counts from openTime. `community` is the snapshot series; before its first
 * point the community value is taken to be the user's own forecast, so that
 * stretch neither helps nor hurts `relative`.
 *
 * Returns null if the user had no standing forecast during the window.
 */
export function timeAveragedBrier(input: {
	openTime: number;
	closeTime: number;
	outcome: Outcome;
	forecasts: Point[];
	community?: Point[];
}): ScoreResult | null {
	const { openTime, closeTime, outcome } = input;
	if (!(closeTime > openTime)) return null;
	if (outcome !== 0 && outcome !== 1) throw new Error('outcome must be 0 or 1');

	const user = cleanSeries(input.forecasts, closeTime);
	if (user.length === 0) return null;
	const community = cleanSeries(input.community ?? [], closeTime);

	const start = Math.max(openTime, user[0].t);
	const covered = closeTime - start;
	if (covered <= 0) return null;

	const cuts = new Set<number>([start, closeTime]);
	for (const f of user) if (f.t > start) cuts.add(f.t);
	for (const s of community) if (s.t > start) cuts.add(s.t);
	const sorted = [...cuts].sort((a, b) => a - b);

	let userSum = 0;
	let commSum = 0;
	for (let i = 0; i + 1 < sorted.length; i++) {
		const a = sorted[i];
		const len = sorted[i + 1] - a;
		if (len <= 0) continue;
		const p = stepValueAt(user, a) as number;
		const c = stepValueAt(community, a) ?? p;
		userSum += len * (p - outcome) ** 2;
		commSum += len * (c - outcome) ** 2;
	}

	const brier = userSum / covered;
	const communityBrier = commSum / covered;
	return {
		brier,
		community_brier: communityBrier,
		relative: communityBrier - brier,
		coverage: covered / (closeTime - openTime),
		final_p: user[user.length - 1].p
	};
}

/**
 * Scores for every forecaster on a question. Only `resolved` questions with a
 * yes/no resolution are scored; annulled (or anything else) returns [].
 */
export function scoreQuestion(input: {
	status: QuestionStatus | string;
	resolution: string | null;
	openTime: number;
	closeTime: number;
	forecasts: UserForecast[];
	snapshots: Point[];
}): (ScoreResult & { user_id: string; outcome: Outcome })[] {
	if (input.status !== 'resolved') return [];
	const outcome: Outcome | null = input.resolution === 'yes' ? 1 : input.resolution === 'no' ? 0 : null;
	if (outcome === null) return [];

	const byUser = new Map<string, Point[]>();
	for (const f of input.forecasts) {
		if (!byUser.has(f.user_id)) byUser.set(f.user_id, []);
		byUser.get(f.user_id)!.push({ t: f.t, p: f.p });
	}
	const out: (ScoreResult & { user_id: string; outcome: Outcome })[] = [];
	for (const [user_id, fs] of byUser) {
		const s = timeAveragedBrier({
			openTime: input.openTime,
			closeTime: input.closeTime,
			outcome,
			forecasts: fs,
			community: input.snapshots
		});
		if (s) out.push({ user_id, outcome, ...s });
	}
	return out;
}

/** True for 0.01–0.99 in whole percentage points. */
export function isValidProbability(p: unknown): p is number {
	if (typeof p !== 'number' || !Number.isFinite(p)) return false;
	if (p < P_MIN - 1e-9 || p > P_MAX + 1e-9) return false;
	return Math.abs(p * 100 - Math.round(p * 100)) < 1e-6;
}

/**
 * Rules for accepting a forecast. Returns an error message or null.
 * `lastForecastAt` is the user's `latest_forecasts.updated_at` on this question.
 */
export function forecastError(input: {
	status: string;
	openTime: number;
	closeTime: number;
	now: number;
	lastForecastAt: number | null;
}): { status: 400 | 429; message: string } | null {
	if (input.status !== 'open') return { status: 400, message: 'This question is not open for forecasting.' };
	if (input.now < input.openTime) return { status: 400, message: 'This question has not opened yet.' };
	if (input.now >= input.closeTime) return { status: 400, message: 'This question has closed.' };
	if (input.lastForecastAt !== null && input.now - input.lastForecastAt < RATE_LIMIT_SECONDS) {
		return { status: 429, message: 'You can update your forecast on a question at most once a minute.' };
	}
	return null;
}

const TRANSITIONS: Record<string, QuestionStatus[]> = {
	draft: ['open'],
	open: ['closed'],
	closed: ['resolved', 'annulled'],
	resolved: [],
	annulled: []
};

/** Allowed: draft → open → closed → resolved | annulled. */
export function canTransition(from: string, to: string): boolean {
	return (TRANSITIONS[from] ?? []).includes(to as QuestionStatus);
}

/**
 * What to do with the snapshot series after a forecast: insert a new point if
 * the last one is at least `gap` seconds old, otherwise overwrite the last
 * point in place (keeps the series current without extra rows).
 */
export function snapshotAction(
	lastSnapshotT: number | null,
	now: number,
	communityP: number | null,
	gap = SNAPSHOT_MIN_GAP_SECONDS
): 'insert' | 'update' | 'skip' {
	if (communityP === null) return 'skip';
	if (lastSnapshotT === null || now - lastSnapshotT >= gap) return 'insert';
	return 'update';
}

export interface CalibrationBin {
	lo: number;
	hi: number;
	n: number;
	mean_p: number | null;
	yes_rate: number | null;
}

/** 10 calibration bins from final standing forecasts and outcomes. */
export function calibration(items: { final_p: number; outcome: number }[]): CalibrationBin[] {
	const bins = Array.from({ length: 10 }, (_, i) => ({ lo: i / 10, hi: (i + 1) / 10, n: 0, sumP: 0, yes: 0 }));
	for (const it of items) {
		if (!Number.isFinite(it.final_p)) continue;
		const idx = Math.min(9, Math.max(0, Math.floor(it.final_p * 10 + 1e-9)));
		bins[idx].n++;
		bins[idx].sumP += it.final_p;
		if (it.outcome === 1) bins[idx].yes++;
	}
	return bins.map((b) => ({
		lo: b.lo,
		hi: b.hi,
		n: b.n,
		mean_p: b.n ? b.sumP / b.n : null,
		yes_rate: b.n ? b.yes / b.n : null
	}));
}

/** Expected calibration error: forecast-weighted mean |mean_p − yes_rate|. */
export function calibrationError(items: { final_p: number; outcome: number }[]): number | null {
	const bins = calibration(items);
	const total = bins.reduce((s, b) => s + b.n, 0);
	if (!total) return null;
	return bins.reduce((s, b) => (b.n ? s + (b.n / total) * Math.abs((b.mean_p as number) - (b.yes_rate as number)) : s), 0);
}

export interface LeaderboardRow {
	user_id: string;
	n_resolved: number;
	mean_brier: number;
	mean_relative: number;
	mean_coverage: number;
	rank_score: number;
}

/**
 * Leaderboard from per-question scores: users with ≥ minResolved resolved
 * questions, ranked by mean_relative × mean_coverage (ties: lower Brier, then
 * more questions). The cron and API compute the same thing in SQL; this is the
 * reference implementation the tests pin down.
 */
export function leaderboard(
	rows: { user_id: string; brier: number; relative: number; coverage: number }[],
	minResolved = LEADERBOARD_MIN_RESOLVED
): LeaderboardRow[] {
	const byUser = new Map<string, typeof rows>();
	for (const r of rows) {
		if (!byUser.has(r.user_id)) byUser.set(r.user_id, []);
		byUser.get(r.user_id)!.push(r);
	}
	const out: LeaderboardRow[] = [];
	for (const [user_id, rs] of byUser) {
		if (rs.length < minResolved) continue;
		const mean = (k: 'brier' | 'relative' | 'coverage') => rs.reduce((s, r) => s + r[k], 0) / rs.length;
		const mean_relative = mean('relative');
		const mean_coverage = mean('coverage');
		out.push({
			user_id,
			n_resolved: rs.length,
			mean_brier: mean('brier'),
			mean_relative,
			mean_coverage,
			rank_score: mean_relative * mean_coverage
		});
	}
	return out.sort((a, b) => b.rank_score - a.rank_score || a.mean_brier - b.mean_brier || b.n_resolved - a.n_resolved);
}

export const SPARK_STEP_SECONDS = 12 * 3600;
export const SPARK_WINDOW_SECONDS = 60 * 86400;

/**
 * Precomputed sparkline: append (t, p), keeping points at least 12 h apart
 * (a closer point replaces the last one) and only the last 60 days.
 */
export function appendSpark(spark: [number, number][], t: number, p: number): [number, number][] {
	const out = spark.filter(([pt]) => pt > t - SPARK_WINDOW_SECONDS && pt <= t);
	const last = out[out.length - 1];
	const point: [number, number] = [t, Math.round(p * 1000) / 1000];
	if (last && t - last[0] < SPARK_STEP_SECONDS && out.length > 1) out[out.length - 1] = point;
	else out.push(point);
	return out;
}
