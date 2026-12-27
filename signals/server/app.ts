// The Hono app: every API route plus the embed card.
// Mounted by functions/api/[[route]].ts and functions/embed/[[route]].ts.

import { Hono, type Context } from 'hono';
import * as v from 'valibot';
import * as S from './scoring';
import {
	type Env,
	all,
	first,
	run,
	batch,
	stmt,
	newId,
	now,
	flushUsage,
	QUESTION_COLUMNS,
	CARD_COLUMNS,
	REGIONS,
	CATEGORIES
} from './db';
import { cached, purge, questionPaths, TTL } from './cache';
import {
	type SessionUser,
	type Provider,
	PROVIDERS,
	USERNAME_RE,
	createSession,
	deleteSession,
	getSessionUser,
	providerConfigured,
	startOAuth,
	finishOAuth,
	clearOAuthCookies,
	upsertOAuthUser,
	safeNext,
	selfView,
	origin
} from './auth';
import { getCookie } from 'hono/cookie';
import { embedHtml } from './embed';
import * as M from './monthly';

type Vars = { user: SessionUser | null };
type C = Context<{ Bindings: Env; Variables: Vars }>;

export const app = new Hono<{ Bindings: Env; Variables: Vars }>();

// ---- helpers ----------------------------------------------------------------

class HttpError extends Error {
	constructor(
		public status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 501,
		message: string
	) {
		super(message);
	}
}

const fail = (status: HttpError['status'], message: string): never => {
	throw new HttpError(status, message);
};

function waitUntil(c: C) {
	return (p: Promise<unknown>) => {
		try {
			c.executionCtx.waitUntil(p);
		} catch {
			// no execution context (e.g. some test setups): just let it run
			p.catch(() => {});
		}
	};
}

async function parse<T extends v.GenericSchema>(c: C, schema: T): Promise<v.InferOutput<T>> {
	let body: unknown;
	try {
		body = await c.req.json();
	} catch {
		fail(400, 'Expected a JSON body.');
	}
	const r = v.safeParse(schema, body);
	if (!r.success) {
		const issue = r.issues[0];
		const path = issue.path?.map((p) => p.key).join('.');
		fail(400, path ? `${path}: ${issue.message}` : issue.message);
	}
	return r.output as v.InferOutput<T>;
}

function requireUser(c: C): SessionUser {
	const u = c.get('user');
	if (!u) fail(401, 'Please sign in.');
	return u as SessionUser;
}

function requireAdmin(c: C): SessionUser {
	const u = requireUser(c);
	if (!u.is_admin) fail(403, 'Admins only.');
	return u;
}

type QuestionRow = {
	id: string;
	slug: string;
	title: string;
	body: string;
	resolution_criteria: string;
	resolution_source: string;
	region: string;
	category: string;
	type: string;
	open_time: number;
	close_time: number;
	resolve_by: number;
	status: string;
	resolution: string | null;
	resolution_note: string | null;
	resolution_link: string | null;
	featured: number;
	community_p: number | null;
	n_forecasters: number;
	scored: number;
	resolved_at: number | null;
	created_at: number;
};

async function publicQuestion(c: C, slug: string): Promise<QuestionRow> {
	const q = await first<QuestionRow>(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE slug = ? AND status != 'draft'`, slug);
	if (!q) fail(404, 'Question not found.');
	return q as QuestionRow;
}

const purgeQuestion = (c: C, slug: string) => waitUntil(c)(purge(new URL(c.req.url).origin, questionPaths(slug)));

// ---- middleware -------------------------------------------------------------

app.onError((err, c) => {
	if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
	console.error(err);
	return c.json({ error: 'Something went wrong. Please try again.' }, 500);
});

app.notFound((c) => c.json({ error: 'Not found.' }, 404));

// Origin check on every state-changing request (CSRF defence alongside SameSite=Lax cookies).
app.use('*', async (c, next) => {
	if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
		const o = c.req.header('Origin');
		const allowed = new Set([new URL(c.req.url).origin, c.env.PUBLIC_ORIGIN?.replace(/\/$/, '')]);
		if (!o || !allowed.has(o)) return c.json({ error: 'Cross-origin request refused.' }, 403);
	}
	await next();
});

// Session (only for routes that need it; public cached routes never read cookies).
app.use('/api/me/*', loadUser);
app.use('/api/me', loadUser);
app.use('/api/admin/*', loadUser);
app.use('/api/questions/:slug/forecast', loadUser);
app.use('/api/auth/logout', loadUser);

async function loadUser(c: C, next: () => Promise<void>) {
	c.set('user', await getSessionUser(c));
	await next();
}

// Flush approximate D1 usage counters after each request (at most once a minute per isolate).
app.use('*', async (c, next) => {
	await next();
	waitUntil(c)(flushUsage(c.env.DB));
});

// ---- public: questions ------------------------------------------------------

const PAGE_SIZE = 20;

app.get('/api/questions', (c) =>
	cached(
		c.req.url,
		TTL.list,
		async () => {
			const status = c.req.query('status') || 'open';
			const region = c.req.query('region') || '';
			const category = c.req.query('category') || '';
			const featured = c.req.query('featured') === '1';
			const cursor = c.req.query('cursor') || '';

			const where: string[] = [];
			const params: unknown[] = [];
			if (status === 'open' || status === 'closed') {
				where.push('status = ?');
				params.push(status);
			} else if (status === 'resolved') where.push("status IN ('resolved', 'annulled')");
			else if (status === 'all') where.push("status != 'draft'");
			else fail(400, 'Unknown status.');
			if (region) {
				if (!(REGIONS as readonly string[]).includes(region)) fail(400, 'Unknown region.');
				where.push('region = ?');
				params.push(region);
			}
			if (category) {
				if (!(CATEGORIES as readonly string[]).includes(category)) fail(400, 'Unknown category.');
				where.push('category = ?');
				params.push(category);
			}
			if (featured) where.push('featured = 1');

			// Keyset pagination on (close_time, id): soonest-closing first for open questions, newest first otherwise.
			const asc = status === 'open';
			if (cursor) {
				const [ct, id] = cursor.split('.');
				const t = Number(ct);
				if (!Number.isInteger(t) || !/^[a-z0-9]{1,32}$/.test(id ?? '')) fail(400, 'Bad cursor.');
				where.push(asc ? '(close_time > ? OR (close_time = ? AND id > ?))' : '(close_time < ? OR (close_time = ? AND id < ?))');
				params.push(t, t, id);
			}
			const order = asc ? 'close_time ASC, id ASC' : 'close_time DESC, id DESC';
			const rows = await all<Record<string, unknown> & { spark: string; close_time: number; id: string }>(
				c.env.DB,
				`SELECT ${CARD_COLUMNS} FROM questions WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`,
				...params,
				PAGE_SIZE + 1
			);
			const more = rows.length > PAGE_SIZE;
			const items = rows.slice(0, PAGE_SIZE).map((r) => ({ ...r, spark: JSON.parse(r.spark || '[]') }));
			const last = items[items.length - 1];
			return c.json({ items, next_cursor: more && last ? `${last.close_time}.${last.id}` : null });
		},
		waitUntil(c)
	)
);

app.get('/api/questions/:slug', (c) =>
	cached(
		c.req.url,
		TTL.question,
		async () => {
			const q = await publicQuestion(c, c.req.param('slug'));
			const amendments = await all(
				c.env.DB,
				'SELECT field, old_value, new_value, note, created_at FROM question_amendments WHERE question_id = ? ORDER BY created_at, id',
				q.id
			);
			return c.json({ ...q, amendments });
		},
		waitUntil(c)
	)
);

app.get('/api/questions/:slug/snapshots', (c) =>
	cached(
		c.req.url,
		TTL.question,
		async () => {
			const q = await publicQuestion(c, c.req.param('slug'));
			const rows = await all<{ t: number; community_p: number; n_forecasters: number }>(
				c.env.DB,
				'SELECT t, community_p, n_forecasters FROM snapshots WHERE question_id = ? ORDER BY t',
				q.id
			);
			return c.json({ question_id: q.id, items: rows });
		},
		waitUntil(c)
	)
);

// Individual forecasts are public only after close: each forecaster's last forecast before close_time.
app.get('/api/questions/:slug/forecasts', (c) =>
	cached(
		c.req.url,
		TTL.question,
		async () => {
			const q = await publicQuestion(c, c.req.param('slug'));
			if (q.status === 'open') fail(403, 'Individual forecasts are hidden until the question closes.');
			const rows = await all(
				c.env.DB,
				`SELECT f.probability, f.rationale, f.created_at, u.username, u.display_name, u.is_admin AS founder
				   FROM forecasts f JOIN users u ON u.id = f.user_id
				  WHERE f.question_id = ?1 AND f.created_at < ?2
				    AND f.created_at = (SELECT MAX(f2.created_at) FROM forecasts f2
				                         WHERE f2.question_id = ?1 AND f2.user_id = f.user_id AND f2.created_at < ?2)
				  ORDER BY f.created_at DESC`,
				q.id,
				q.close_time
			);
			return c.json({ items: rows });
		},
		waitUntil(c)
	)
);

// ---- public: users and leaderboard ------------------------------------------

app.get('/api/users/:username', (c) =>
	cached(
		c.req.url,
		TTL.profile,
		async () => {
			const user = await first<{ id: string; founder: number }>(
				c.env.DB,
				'SELECT id, username, display_name, bio, avatar_url, created_at, is_admin AS founder FROM users WHERE username = ?',
				c.req.param('username').toLowerCase()
			);
			if (!user) fail(404, 'No such forecaster.');
			const [scores, awaiting] = await Promise.all([
				all(
					c.env.DB,
					`SELECT s.question_id, q.slug, q.title, s.brier, s.community_brier, s.relative, s.coverage, s.final_p, s.outcome, s.created_at, q.resolved_at
					   FROM scores s JOIN questions q ON q.id = s.question_id
					  WHERE s.user_id = ? AND q.status = 'resolved' ORDER BY s.created_at DESC`,
					user!.id
				),
				all(
					c.env.DB,
					`SELECT q.slug, q.title, q.close_time, lf.probability
					   FROM latest_forecasts lf JOIN questions q ON q.id = lf.question_id
					  WHERE lf.user_id = ? AND q.status = 'closed' ORDER BY q.close_time DESC LIMIT 100`,
					user!.id
				)
			]);
			// Note: `awaiting` shows the latest forecast, which is the final one because forecasts stop at close.
			const cal = scores as { final_p: number; outcome: number }[];
			const months = await monthlyRecap(c.env.DB, user!.id, !!user!.founder, scores as RecapScore[]);
			return c.json({ user, scores, awaiting, months, calibration: S.calibration(cal), calibration_error: S.calibrationError(cal) });
		},
		waitUntil(c)
	)
);

app.get('/api/leaderboard', (c) =>
	cached(
		c.req.url,
		TTL.leaderboard,
		async () => {
			const region = c.req.query('region') || '';
			const category = c.req.query('category') || '';
			if (region && !(REGIONS as readonly string[]).includes(region)) fail(400, 'Unknown region.');
			if (category && !(CATEGORIES as readonly string[]).includes(category)) fail(400, 'Unknown category.');
			let rows;
			if (!region && !category) {
				// Precomputed by the cron Worker after each resolution.
				rows = await all(
					c.env.DB,
					`SELECT l.user_id, u.username, u.display_name, l.n_resolved, l.mean_brier, l.mean_relative, l.mean_coverage, l.rank_score
					   FROM leaderboard l JOIN users u ON u.id = l.user_id
					  WHERE u.is_admin = 0
					  ORDER BY l.rank_score DESC, l.mean_brier ASC LIMIT 100`
				);
			} else {
				const where = ["q.status = 'resolved'", 'u.is_admin = 0'];
				const params: unknown[] = [];
				if (region) {
					where.push('q.region = ?');
					params.push(region);
				}
				if (category) {
					where.push('q.category = ?');
					params.push(category);
				}
				rows = await all(
					c.env.DB,
					`SELECT s.user_id, u.username, u.display_name, COUNT(*) AS n_resolved, AVG(s.brier) AS mean_brier,
					        AVG(s.relative) AS mean_relative, AVG(s.coverage) AS mean_coverage,
					        AVG(s.relative) * AVG(s.coverage) AS rank_score
					   FROM questions q JOIN scores s ON s.question_id = q.id JOIN users u ON u.id = s.user_id
					  WHERE ${where.join(' AND ')}
					  GROUP BY s.user_id HAVING COUNT(*) >= ${S.LEADERBOARD_MIN_RESOLVED}
					  ORDER BY rank_score DESC, mean_brier ASC LIMIT 100`,
					...params
				);
			}
			// Admins resolve questions, so their scores are kept but left out of the ranking. The page links to the founder.
			const founder = await first(c.env.DB, 'SELECT username, display_name FROM users WHERE is_admin = 1 ORDER BY created_at, id LIMIT 1');
			return c.json({ min_resolved: S.LEADERBOARD_MIN_RESOLVED, items: rows, founder: founder ?? null });
		},
		waitUntil(c)
	)
);

// Monthly standings. The open month (and a finished month still being scored) is live; earlier months are frozen.
app.get('/api/leaderboard/monthly', (c) =>
	cached(
		c.req.url,
		TTL.leaderboard,
		async () => {
			const current = M.monthOf(now());
			const month = c.req.query('month') || current;
			if (!M.MONTH_RE.test(month) || month > current) fail(400, 'month: use YYYY-MM, and not a future month.');
			const frozen = await M.frozenStandings(c.env.DB, month);
			const items = frozen ? frozen.rows : await M.liveStandings(c.env.DB, month, 100);
			const n_questions = frozen ? frozen.n_questions : await M.questionsResolvedIn(c.env.DB, month);
			const past = await all<{ month: string }>(
				c.env.DB,
				`SELECT DISTINCT strftime('%Y-%m', resolved_at, 'unixepoch') AS month FROM questions
				  WHERE status = 'resolved' AND resolved_at IS NOT NULL ORDER BY month DESC LIMIT 36`
			);
			const months = [current, ...past.map((r) => r.month).filter((m) => m !== current)];
			const founder = await first(c.env.DB, 'SELECT username, display_name FROM users WHERE is_admin = 1 ORDER BY created_at, id LIMIT 1');
			return c.json({
				month,
				current: month === current,
				final: !!frozen,
				min_resolved: M.MONTHLY_MIN_RESOLVED,
				n_questions,
				items,
				months,
				founder: founder ?? null
			});
		},
		waitUntil(c)
	)
);

type RecapScore = { slug: string; title: string; brier: number; relative: number; resolved_at: number | null };

/** Per-month summary for a profile: questions resolved, how often they beat the crowd, best call and rank. */
async function monthlyRecap(db: D1Database, userId: string, founder: boolean, scores: RecapScore[]) {
	const byMonth = new Map<string, RecapScore[]>();
	for (const sc of scores) {
		if (sc.resolved_at == null) continue;
		const m = M.monthOf(sc.resolved_at);
		byMonth.set(m, [...(byMonth.get(m) ?? []), sc]);
	}
	if (!byMonth.size) return [];
	const [ranks, finals] = await Promise.all([
		all<{ month: string; rank: number; n_ranked: number }>(
			db,
			'SELECT r.month, r.rank, f.n_ranked FROM monthly_results r JOIN months_final f ON f.month = r.month WHERE r.user_id = ?',
			userId
		),
		all<{ month: string }>(db, 'SELECT month FROM months_final ORDER BY month DESC LIMIT 120')
	]);
	const rankOf = new Map(ranks.map((r) => [r.month, r]));
	const frozen = new Set(finals.map((r) => r.month));
	const out = [];
	for (const [month, list] of [...byMonth].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 24)) {
		const n = list.length;
		const best = list.reduce<RecapScore | null>((b, x) => (x.relative > 0 && (!b || x.relative > b.relative) ? x : b), null);
		let rank: number | null = null;
		let n_ranked: number | null = null;
		const final = frozen.has(month);
		if (final) {
			rank = rankOf.get(month)?.rank ?? null;
			n_ranked = rankOf.get(month)?.n_ranked ?? null;
		} else if (!founder && n >= M.MONTHLY_MIN_RESOLVED) {
			// Live month: at most the current one and one still being scored, so this runs rarely.
			const live = await M.liveStandings(db, month);
			rank = live.find((r) => r.user_id === userId)?.rank ?? null;
			n_ranked = live.length;
		}
		out.push({
			month,
			final,
			n_resolved: n,
			n_beat: list.filter((x) => x.relative > 0).length,
			mean_relative: list.reduce((a, x) => a + x.relative, 0) / n,
			mean_brier: list.reduce((a, x) => a + x.brier, 0) / n,
			qualified: n >= M.MONTHLY_MIN_RESOLVED,
			rank,
			n_ranked,
			best: best ? { slug: best.slug, title: best.title, relative: best.relative } : null
		});
	}
	return out;
}

// ---- embed ------------------------------------------------------------------

app.get('/embed/q/:slug', (c) =>
	cached(
		c.req.url,
		TTL.embed,
		async () => {
			const q = await first<QuestionRow & { spark: string }>(
				c.env.DB,
				`SELECT ${CARD_COLUMNS} FROM questions WHERE slug = ? AND status != 'draft'`,
				c.req.param('slug')
			);
			if (!q) return c.html('<!doctype html><p>Question not found.</p>', 404);
			const res = c.html(embedHtml(q, JSON.parse(q.spark || '[]'), origin(c)));
			res.headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors *");
			return res;
		},
		waitUntil(c)
	)
);

// ---- auth -------------------------------------------------------------------

app.get('/api/auth/providers', (c) => c.json({ providers: PROVIDERS.filter((p) => providerConfigured(c.env, p)), dev: devLoginAllowed(c) }));

function devLoginAllowed(c: C): boolean {
	const host = new URL(c.req.url).hostname;
	return c.env.DEV_LOGIN === '1' && (host === 'localhost' || host === '127.0.0.1');
}

// Local development only: sign in as any user by username (creates it if missing).
app.get('/api/auth/dev/login', async (c) => {
	if (!devLoginAllowed(c)) fail(404, 'Not found.');
	const username = (c.req.query('username') || '').toLowerCase();
	if (!USERNAME_RE.test(username)) fail(400, 'username: 3–24 of a–z, 0–9, _');
	let u = await first<{ id: string }>(c.env.DB, 'SELECT id FROM users WHERE username = ?', username);
	if (!u) {
		const id = newId();
		await run(c.env.DB, 'INSERT INTO users (id, username, display_name, email, created_at) VALUES (?, ?, ?, ?, ?)', id, username, username, `${username}@example.test`, now());
		u = { id };
	}
	await createSession(c, u.id);
	return c.redirect(safeNext(c.req.query('next')), 302);
});

app.get('/api/auth/:provider', (c) => {
	const p = c.req.param('provider') as Provider;
	if (!PROVIDERS.includes(p)) fail(404, 'Unknown sign-in provider.');
	if (!providerConfigured(c.env, p)) fail(501, `${p} sign-in is not configured yet.`);
	return startOAuth(c, p);
});

app.get('/api/auth/:provider/callback', async (c) => {
	const p = c.req.param('provider') as Provider;
	if (!PROVIDERS.includes(p) || !providerConfigured(c.env, p)) fail(404, 'Unknown sign-in provider.');
	const next = safeNext(getCookie(c, 'oauth_next'));
	try {
		const identity = await finishOAuth(c, p);
		const { userId, isNew } = await upsertOAuthUser(c.env.DB, identity);
		clearOAuthCookies(c);
		await createSession(c, userId);
		return c.redirect(isNew ? `/login?welcome=1&next=${encodeURIComponent(next)}` : next, 302);
	} catch (err) {
		clearOAuthCookies(c);
		console.error('oauth callback failed', err);
		const msg = err instanceof Error && /Sign-in|verified|GitHub/.test(err.message) ? err.message : 'Sign-in failed. Please try again.';
		return c.redirect(`/login?error=${encodeURIComponent(msg)}`, 302);
	}
});

app.post('/api/auth/logout', async (c) => {
	await deleteSession(c);
	return c.json({ ok: true });
});

// ---- me ---------------------------------------------------------------------

app.get('/api/me', (c) => {
	const u = c.get('user');
	return c.json({ user: u ? selfView(u) : null });
});

const MeSchema = v.object({
	username: v.optional(v.pipe(v.string(), v.trim(), v.toLowerCase(), v.regex(USERNAME_RE, '3–24 characters: a–z, 0–9 and _'))),
	display_name: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(60)))),
	bio: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(280))))
});

app.patch('/api/me', async (c) => {
	const u = requireUser(c);
	const body = await parse(c, MeSchema);
	const sets: string[] = [];
	const params: unknown[] = [];
	for (const k of ['username', 'display_name', 'bio'] as const) {
		if (body[k] !== undefined) {
			sets.push(`${k} = ?`);
			params.push(body[k] === '' ? null : body[k]);
		}
	}
	if (!sets.length) return c.json({ user: selfView(u) });
	if (body.username && body.username !== u.username) {
		const taken = await first(c.env.DB, 'SELECT 1 FROM users WHERE username = ?', body.username);
		if (taken) fail(409, 'That username is taken.');
	}
	try {
		await run(c.env.DB, `UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...params, u.id);
	} catch (err) {
		if (String(err).includes('UNIQUE')) fail(409, 'That username is taken.');
		throw err;
	}
	const fresh = await first<SessionUser>(
		c.env.DB,
		'SELECT id, username, display_name, bio, avatar_url, email, tier, is_admin, is_analyst, created_at FROM users WHERE id = ?',
		u.id
	);
	const origin_ = new URL(c.req.url).origin;
	waitUntil(c)(purge(origin_, [`/api/users/${u.username}`, `/api/users/${fresh!.username}`]));
	return c.json({ user: selfView(fresh!) });
});

app.get('/api/me/forecasts', async (c) => {
	const u = requireUser(c);
	const qid = c.req.query('question') || '';
	if (!/^[a-z0-9]{1,32}$/.test(qid)) fail(400, 'question: expected a question id.');
	const items = await all(
		c.env.DB,
		'SELECT id, probability, rationale, created_at FROM forecasts WHERE question_id = ? AND user_id = ? ORDER BY created_at',
		qid,
		u.id
	);
	const score = await first(
		c.env.DB,
		'SELECT brier, community_brier, relative, coverage, final_p, outcome FROM scores WHERE question_id = ? AND user_id = ?',
		qid,
		u.id
	);
	return c.json({ items, score });
});

// ---- forecasting ------------------------------------------------------------

const ForecastSchema = v.object({
	probability: v.pipe(
		v.number(),
		v.minValue(0.01),
		v.maxValue(0.99),
		v.check((p) => S.isValidProbability(p), 'must be a whole percentage (two decimals)')
	),
	rationale: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(1000))))
});

app.post('/api/questions/:slug/forecast', async (c) => {
	const u = requireUser(c);
	const body = await parse(c, ForecastSchema);
	const db = c.env.DB;
	const t = now();

	const q = await first<{ id: string; slug: string; status: string; open_time: number; close_time: number }>(
		db,
		'SELECT id, slug, status, open_time, close_time FROM questions WHERE slug = ?',
		c.req.param('slug')
	);
	if (!q || q.status === 'draft') fail(404, 'Question not found.');
	const question = q!;
	const prev = await first<{ updated_at: number }>(
		db,
		'SELECT updated_at FROM latest_forecasts WHERE question_id = ? AND user_id = ?',
		question.id,
		u.id
	);
	const err = S.forecastError({
		status: question.status,
		openTime: question.open_time,
		closeTime: question.close_time,
		now: t,
		lastForecastAt: prev?.updated_at ?? null
	});
	if (err) fail(err.status, err.message);

	const p = Math.round(body.probability * 100) / 100;
	const forecastId = newId();
	await batch(db, [
		stmt(db, 'INSERT INTO forecasts (id, user_id, question_id, probability, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?)', forecastId, u.id, question.id, p, body.rationale || null, t),
		stmt(
			db,
			`INSERT INTO latest_forecasts (question_id, user_id, probability, updated_at) VALUES (?, ?, ?, ?)
			 ON CONFLICT(question_id, user_id) DO UPDATE SET probability = excluded.probability, updated_at = excluded.updated_at`,
			question.id,
			u.id,
			p,
			t
		)
	]);

	// Community prediction from latest_forecasts (one indexed read), denormalized onto the question.
	const latest = await all<{ probability: number; updated_at: number }>(
		db,
		'SELECT probability, updated_at FROM latest_forecasts WHERE question_id = ?',
		question.id
	);
	const community = S.communityPrediction(latest.map((r) => ({ p: r.probability, updated_at: r.updated_at })));
	const lastSnap = await first<{ t: number }>(db, 'SELECT t FROM snapshots WHERE question_id = ? ORDER BY t DESC LIMIT 1', question.id);
	const action = S.snapshotAction(lastSnap?.t ?? null, t, community.p);
	const writes = [stmt(db, 'UPDATE questions SET community_p = ?, n_forecasters = ? WHERE id = ?', community.p, community.n, question.id)];
	if (action === 'insert') {
		writes.push(
			stmt(db, 'INSERT OR REPLACE INTO snapshots (question_id, t, community_p, n_forecasters) VALUES (?, ?, ?, ?)', question.id, t, community.p, community.n)
		);
	} else if (action === 'update') {
		writes.push(stmt(db, 'UPDATE snapshots SET community_p = ?, n_forecasters = ? WHERE question_id = ? AND t = ?', community.p, community.n, question.id, lastSnap!.t));
	}
	await batch(db, writes);
	purgeQuestion(c, question.slug);

	return c.json({ id: forecastId, probability: p, created_at: t, community_p: community.p, n_forecasters: community.n }, 201);
});

// ---- admin ------------------------------------------------------------------

const timestamp = v.pipe(v.number(), v.integer(), v.minValue(0));
const markdown = (max: number) => v.pipe(v.string(), v.maxLength(max));
const QuestionFields = {
	slug: v.optional(v.pipe(v.string(), v.trim(), v.toLowerCase(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lower-case words separated by hyphens'), v.maxLength(120))),
	title: v.pipe(v.string(), v.trim(), v.minLength(5), v.maxLength(200)),
	body: v.optional(markdown(20000), ''),
	resolution_criteria: v.pipe(v.string(), v.trim(), v.minLength(10), v.maxLength(5000)),
	resolution_source: v.pipe(v.string(), v.trim(), v.minLength(3), v.maxLength(300)),
	region: v.picklist(REGIONS),
	category: v.picklist(CATEGORIES),
	open_time: timestamp,
	close_time: timestamp,
	resolve_by: timestamp,
	featured: v.optional(v.boolean(), false)
};
const CreateQuestionSchema = v.object(QuestionFields);
const UpdateQuestionSchema = v.object({
	...v.partial(v.object(QuestionFields)).entries,
	amendment_note: v.optional(
		v.pipe(v.string(), v.trim(), v.minLength(5, 'amendment_note: at least 5 characters.'), v.maxLength(500, 'amendment_note: at most 500 characters.'))
	)
});

// Once anyone has forecast, these define what people forecast on. Changing one needs a public
// amendment note; title, background, region, category and featured stay freely editable.
const LOCKED_FIELDS = ['resolution_criteria', 'resolution_source', 'close_time', 'resolve_by'] as const;
const hasForecasts = async (db: D1Database, questionId: string) =>
	!!(await first(db, 'SELECT 1 AS x FROM forecasts WHERE question_id = ? LIMIT 1', questionId));

function slugify(title: string): string {
	return title
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80)
		.replace(/-+$/g, '');
}

function checkTimes(q: { open_time: number; close_time: number; resolve_by: number }) {
	if (q.close_time <= q.open_time) fail(400, 'close_time must be after open_time.');
	if (q.resolve_by < q.close_time) fail(400, 'resolve_by must be on or after close_time.');
}

app.get('/api/admin/questions', async (c) => {
	requireAdmin(c);
	const items = await all(
		c.env.DB,
		`SELECT id, slug, title, status, resolution, region, category, open_time, close_time, resolve_by, featured, n_forecasters, community_p, scored, resolved_at
		   FROM questions ORDER BY created_at DESC LIMIT 3000`
	);
	return c.json({ items });
});

app.get('/api/admin/questions/:id', async (c) => {
	requireAdmin(c);
	const q = await first<QuestionRow>(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, c.req.param('id'));
	if (!q) fail(404, 'Question not found.');
	return c.json({ ...q, has_forecasts: await hasForecasts(c.env.DB, q!.id) });
});

app.post('/api/admin/questions', async (c) => {
	requireAdmin(c);
	const body = await parse(c, CreateQuestionSchema);
	checkTimes(body);
	const slug = body.slug || slugify(body.title);
	if (!slug) fail(400, 'slug: could not derive one from the title; please set it.');
	const id = newId();
	try {
		await run(
			c.env.DB,
			`INSERT INTO questions (id, slug, title, body, resolution_criteria, resolution_source, region, category, type,
			   open_time, close_time, resolve_by, status, featured, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'binary', ?, ?, ?, 'draft', ?, ?)`,
			id,
			slug,
			body.title,
			body.body ?? '',
			body.resolution_criteria,
			body.resolution_source,
			body.region,
			body.category,
			body.open_time,
			body.close_time,
			body.resolve_by,
			body.featured ? 1 : 0,
			now()
		);
	} catch (err) {
		if (String(err).includes('UNIQUE')) fail(409, 'A question with that slug already exists.');
		throw err;
	}
	return c.json(await first(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, id), 201);
});

// Bulk import from the question library (a CSV that the admin page parses).
// Every row becomes a draft. A row whose title is already on the site is
// skipped, so importing the same file twice adds nothing. D1 allows 100 bound
// parameters a query, hence at most 50 rows a request.
const ImportSchema = v.object({ items: v.pipe(v.array(v.unknown()), v.minLength(1), v.maxLength(50)) });

app.post('/api/admin/questions/import', async (c) => {
	requireAdmin(c);
	const { items } = await parse(c, ImportSchema);
	const errors: { index: number; message: string }[] = [];
	const valid: { index: number; q: v.InferOutput<typeof CreateQuestionSchema> }[] = [];
	items.forEach((item, index) => {
		const r = v.safeParse(CreateQuestionSchema, item);
		if (!r.success) {
			const issue = r.issues[0];
			const key = issue.path?.map((p) => String(p.key)).join('.');
			errors.push({ index, message: key ? `${key}: ${issue.message}` : issue.message });
		} else if (r.output.close_time <= r.output.open_time) errors.push({ index, message: 'Close date must be after the open date.' });
		else if (r.output.resolve_by < r.output.close_time) errors.push({ index, message: 'Resolve-by date must be on or after the close date.' });
		else valid.push({ index, q: r.output });
	});

	const titles = valid.map((x) => x.q.title);
	const taken = new Set<string>();
	if (titles.length) {
		const rows = await all<{ title: string }>(c.env.DB, `SELECT title FROM questions WHERE title IN (${titles.map(() => '?').join(',')})`, ...titles);
		for (const r of rows) taken.add(r.title);
	}
	// Also drops a title repeated within this batch.
	const fresh = valid.filter((x) => {
		if (taken.has(x.q.title)) return false;
		taken.add(x.q.title);
		return true;
	});
	const skipped = valid.length - fresh.length;

	const slugs = fresh.map((x) => x.q.slug || slugify(x.q.title) || 'question');
	const used = new Set<string>();
	if (slugs.length) {
		const rows = await all<{ slug: string }>(c.env.DB, `SELECT slug FROM questions WHERE slug IN (${slugs.map(() => '?').join(',')})`, ...slugs);
		for (const r of rows) used.add(r.slug);
	}
	const t = now();
	const writes = fresh.map(({ q }, i) => {
		let slug = slugs[i];
		// Long titles can cut to the same slug; give a clash a short unique ending.
		while (used.has(slug)) slug = `${slugs[i].slice(0, 72)}-${newId().slice(-6).toLowerCase()}`;
		used.add(slug);
		return stmt(
			c.env.DB,
			`INSERT INTO questions (id, slug, title, body, resolution_criteria, resolution_source, region, category, type,
			   open_time, close_time, resolve_by, status, featured, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'binary', ?, ?, ?, 'draft', 0, ?)`,
			newId(),
			slug,
			q.title,
			q.body ?? '',
			q.resolution_criteria,
			q.resolution_source,
			q.region,
			q.category,
			q.open_time,
			q.close_time,
			q.resolve_by,
			t
		);
	});
	if (writes.length) await batch(c.env.DB, writes);
	return c.json({ created: writes.length, skipped, errors });
});

app.patch('/api/admin/questions/:id', async (c) => {
	requireAdmin(c);
	const { amendment_note, ...body } = await parse(c, UpdateQuestionSchema);
	const q = await first<QuestionRow>(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, c.req.param('id'));
	if (!q) fail(404, 'Question not found.');
	const cur = q as QuestionRow;
	const final = cur.status === 'resolved' || cur.status === 'annulled';
	const changedLocked = LOCKED_FIELDS.filter((k) => body[k] !== undefined && body[k] !== cur[k]);
	if (final && changedLocked.length) fail(400, `Resolution criteria, source and dates can't change after a question is ${cur.status}.`);
	const amend = changedLocked.length > 0 && (await hasForecasts(c.env.DB, cur.id));
	if (amend && !amendment_note) {
		fail(400, `This question has forecasts. Changing ${changedLocked.join(', ')} needs an amendment_note (5–500 characters), which is shown publicly.`);
	}
	const timeKeys = ['open_time', 'close_time', 'resolve_by'] as const;
	if (final && timeKeys.some((k) => body[k] !== undefined && body[k] !== cur[k])) fail(400, `Times can't change after a question is ${cur.status}.`);
	if (cur.status !== 'draft' && body.open_time !== undefined && body.open_time !== cur.open_time) {
		// Until it starts taking forecasts, a scheduled question's open date can still move (but not into the past).
		if (cur.open_time <= now()) fail(400, "open_time can't change once a question is taking forecasts.");
		if (body.open_time < now()) fail(400, 'Use Open now to start a scheduled question immediately.');
	}
	if (cur.status === 'open' && body.close_time !== undefined && body.close_time <= now()) fail(400, 'close_time must be in the future (use Close to close now).');
	if (cur.status !== 'draft' && body.slug !== undefined && body.slug !== cur.slug) fail(400, "slug can't change once a question is published (links would break).");
	checkTimes({ open_time: body.open_time ?? cur.open_time, close_time: body.close_time ?? cur.close_time, resolve_by: body.resolve_by ?? cur.resolve_by });

	const sets: string[] = [];
	const params: unknown[] = [];
	for (const [k, val] of Object.entries(body)) {
		if (val === undefined) continue;
		sets.push(`${k} = ?`);
		params.push(k === 'featured' ? (val ? 1 : 0) : val);
	}
	if (sets.length) {
		const writes = [stmt(c.env.DB, `UPDATE questions SET ${sets.join(', ')} WHERE id = ?`, ...params, cur.id)];
		if (amend) {
			const t = now();
			for (const k of changedLocked) {
				writes.push(
					stmt(
						c.env.DB,
						'INSERT INTO question_amendments (question_id, field, old_value, new_value, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
						cur.id,
						k,
						String(cur[k]),
						String(body[k]),
						amendment_note,
						t
					)
				);
			}
		}
		try {
			await batch(c.env.DB, writes);
		} catch (err) {
			if (String(err).includes('UNIQUE')) fail(409, 'A question with that slug already exists.');
			throw err;
		}
	}
	purgeQuestion(c, cur.slug);
	return c.json(await first(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, cur.id));
});

const StatusSchema = v.variant('action', [
	v.object({ action: v.literal('open') }),
	v.object({ action: v.literal('start') }), // open a scheduled question now
	v.object({ action: v.literal('close') }),
	v.object({
		action: v.literal('resolve'),
		resolution: v.picklist(['yes', 'no']),
		resolution_note: v.pipe(v.string(), v.trim(), v.minLength(5), v.maxLength(5000)),
		resolution_link: v.pipe(v.string(), v.trim(), v.url(), v.maxLength(1000))
	}),
	v.object({
		action: v.literal('annul'),
		resolution_note: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(5000)))
	})
]);

app.post('/api/admin/questions/:id/status', async (c) => {
	requireAdmin(c);
	const body = await parse(c, StatusSchema);
	const q = await first<QuestionRow>(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, c.req.param('id'));
	if (!q) fail(404, 'Question not found.');
	const cur = q as QuestionRow;
	if (body.action === 'start') {
		// An open question whose open_time is still ahead takes no forecasts yet, so moving its
		// start to now changes nothing anyone has done.
		const t = now();
		if (cur.status !== 'open' || cur.open_time <= t) fail(400, 'Only a question that is scheduled to open later can be opened now.');
		await run(c.env.DB, "UPDATE questions SET open_time = ? WHERE id = ? AND status = 'open' AND open_time > ?", t, cur.id, t);
		await purgeQuestion(c, cur.slug);
		return c.json(await first(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, cur.id));
	}
	const to = { open: 'open', close: 'closed', resolve: 'resolved', annul: 'annulled' }[body.action];
	if (!S.canTransition(cur.status, to)) fail(400, `Can't go from ${cur.status} to ${to}. Allowed: draft → open → closed → resolved or annulled.`);
	const t = now();

	if (body.action === 'open') {
		// The scoring window starts when the question actually opens.
		if (/\[X\]/i.test(`${cur.title} ${cur.resolution_criteria}`)) fail(400, 'Replace [X] in the title and resolution criteria with a real number before opening.');
		// Open means open now, whatever open date a draft was imported with.
		const openTime = t;
		if (cur.close_time <= openTime) fail(400, 'close_time must be in the future to open a question.');
		await run(c.env.DB, "UPDATE questions SET status = 'open', open_time = ? WHERE id = ? AND status = 'draft'", openTime, cur.id);
	} else if (body.action === 'close') {
		// Closing early ends the scoring window [open, close) now. +1 s so a forecast
		// accepted in this same second still counts (and is revealed).
		const writes = [stmt(c.env.DB, "UPDATE questions SET status = 'closed', close_time = MIN(close_time, ?) WHERE id = ? AND status = 'open'", t + 1, cur.id)];
		if (t + 1 < cur.close_time && (await hasForecasts(c.env.DB, cur.id))) {
			writes.push(
				stmt(
					c.env.DB,
					`INSERT INTO question_amendments (question_id, field, old_value, new_value, note, created_at) VALUES (?, 'close_time', ?, ?, ?, ?)`,
					cur.id,
					String(cur.close_time),
					String(t + 1),
					'Closed early, before the scheduled close time.',
					t
				)
			);
		}
		await batch(c.env.DB, writes);
	} else if (body.action === 'resolve') {
		// Scores are written by the cron Worker in batches (scored = 0 until done).
		await run(
			c.env.DB,
			"UPDATE questions SET status = 'resolved', resolution = ?, resolution_note = ?, resolution_link = ?, resolved_at = ?, scored = 0 WHERE id = ? AND status = 'closed'",
			body.resolution,
			body.resolution_note,
			body.resolution_link,
			t,
			cur.id
		);
	} else {
		await run(
			c.env.DB,
			"UPDATE questions SET status = 'annulled', resolution = NULL, resolution_note = ?, scored = 1 WHERE id = ? AND status = 'closed'",
			body.resolution_note || null,
			cur.id
		);
	}
	purgeQuestion(c, cur.slug);
	return c.json(await first(c.env.DB, `SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`, cur.id));
});

app.get('/api/admin/usage', async (c) => {
	requireAdmin(c);
	await flushUsage(c.env.DB, true);
	const day = new Date().toISOString().slice(0, 10);
	const r = await c.env.DB.prepare('SELECT rows_read, rows_written, queries FROM usage_daily WHERE day = ?').bind(day).all<{
		rows_read: number;
		rows_written: number;
		queries: number;
	}>();
	const today = r.results[0] ?? { rows_read: 0, rows_written: 0, queries: 0 };
	return c.json({
		day,
		...today,
		db_size_bytes: r.meta.size_after ?? null,
		limits: { rows_read: 5_000_000, rows_written: 100_000, db_size_bytes: 500 * 1024 * 1024, requests: 100_000 },
		note: 'Approximate: counted from each query’s D1 meta and flushed about once a minute. The Cloudflare dashboard (D1 → Metrics) has exact figures.'
	});
});
