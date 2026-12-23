// API integration tests: the Hono app against a real local D1 (Miniflare).
import { describe, it, expect, beforeAll } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { app } from '../server/app';
import { sha256Hex } from '../server/auth';
import type { Env } from '../server/db';

const E = env as unknown as Env;
const ORIGIN = 'https://signals.test';
const now = () => Math.floor(Date.now() / 1000);

async function call(path: string, init: RequestInit & { as?: string } = {}) {
	const headers = new Headers(init.headers);
	if (init.as) headers.set('Cookie', `__Host-session=${init.as}`);
	if (init.method && init.method !== 'GET') {
		if (!headers.has('Origin')) headers.set('Origin', ORIGIN);
		headers.set('Content-Type', 'application/json');
	}
	const ctx = createExecutionContext();
	const res = await app.fetch(new Request(ORIGIN + path, { ...init, headers }), E, ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

async function addUser(username: string, admin = false): Promise<string> {
	const id = `u_${username}`;
	const token = `tok_${username}`;
	await E.DB.batch([
		E.DB.prepare('INSERT INTO users (id, username, email, is_admin, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, username, `${username}@example.test`, admin ? 1 : 0, now()),
		E.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256Hex(token), id, now() + 86400 * 30)
	]);
	return token;
}

async function addQuestion(slug: string, status: string, openOffset = -3600, closeOffset = 86400) {
	const t = now();
	await E.DB.prepare(
		`INSERT INTO questions (id, slug, title, resolution_criteria, resolution_source, region, category, open_time, close_time, resolve_by, status, created_at)
		 VALUES (?, ?, ?, 'Resolves YES if the official figure says so.', 'Official statistics office', 'SG', 'macro', ?, ?, ?, ?, ?)`
	)
		.bind(`q_${slug.replace(/-/g, '')}`, slug, `Question ${slug}?`, t + openOffset, t + closeOffset, t + closeOffset + 86400, status, t)
		.run();
}

const forecast = (slug: string, as: string, probability: number, rationale?: string) =>
	call(`/api/questions/${slug}/forecast`, { method: 'POST', as, body: JSON.stringify({ probability, rationale }) });

let alice: string, bob: string, carol: string, admin: string;

beforeAll(async () => {
	alice = await addUser('alice');
	bob = await addUser('bob');
	carol = await addUser('carol');
	admin = await addUser('admin', true);
});

describe('forecasting', () => {
	it('requires a session', async () => {
		await addQuestion('needs-login', 'open');
		const res = await call('/api/questions/needs-login/forecast', { method: 'POST', body: JSON.stringify({ probability: 0.5 }) });
		expect(res.status).toBe(401);
	});

	it('rejects a POST without a matching Origin header', async () => {
		await addQuestion('csrf', 'open');
		const res = await call('/api/questions/csrf/forecast', {
			method: 'POST',
			as: alice,
			headers: { Origin: 'https://evil.example' },
			body: JSON.stringify({ probability: 0.5 })
		});
		expect(res.status).toBe(403);
	});

	it('validates probability and rationale', async () => {
		await addQuestion('validate', 'open');
		for (const p of [0, 1, 0.005, 0.995, 0.555, '0.5']) {
			const res = await forecast('validate', alice, p as number);
			expect(res.status, `p=${p}`).toBe(400);
		}
		expect((await forecast('validate', alice, 0.5, 'x'.repeat(1001))).status).toBe(400);
		expect((await forecast('validate', alice, 0.5, 'x'.repeat(1000))).status).toBe(201);
	});

	it('rejects forecasts on a closed question', async () => {
		await addQuestion('closed-q', 'closed', -86400, -60);
		const res = await forecast('closed-q', alice, 0.4);
		expect(res.status).toBe(400);
		expect((await res.json<{ error: string }>()).error).toMatch(/not open/);
	});

	it('rejects forecasts after close_time even if cron has not closed it yet', async () => {
		await addQuestion('past-close', 'open', -86400, -1);
		const res = await forecast('past-close', alice, 0.4);
		expect(res.status).toBe(400);
		expect((await res.json<{ error: string }>()).error).toMatch(/closed/);
	});

	it('rate-limits to one forecast per question per minute', async () => {
		await addQuestion('rate', 'open');
		expect((await forecast('rate', alice, 0.3)).status).toBe(201);
		const res = await forecast('rate', alice, 0.35);
		expect(res.status).toBe(429);
		// Other users and other questions are unaffected.
		expect((await forecast('rate', bob, 0.6)).status).toBe(201);
		const rows = await E.DB.prepare("SELECT COUNT(*) AS n FROM forecasts WHERE question_id = 'q_rate'").first<{ n: number }>();
		expect(rows!.n).toBe(2);
	});

	it('updates community_p, latest_forecasts and snapshots', async () => {
		await addQuestion('community', 'open');
		await forecast('community', alice, 0.2);
		await forecast('community', bob, 0.4);
		let q = await (await call('/api/questions/community')).json<{ community_p: number | null; n_forecasters: number }>();
		expect(q.community_p).toBeNull(); // fewer than 3 forecasters
		expect(q.n_forecasters).toBe(2);
		const res = await forecast('community', carol, 0.9);
		expect(res.status).toBe(201);
		expect((await res.json<{ community_p: number }>()).community_p).toBeCloseTo(0.4);
		q = await (await call('/api/questions/community')).json();
		expect(q.community_p).toBeCloseTo(0.4);
		expect(q.n_forecasters).toBe(3);
		const snaps = await (await call('/api/questions/community/snapshots')).json<{ items: unknown[] }>();
		expect(snaps.items).toHaveLength(1);
	});
});

describe('privacy', () => {
	it('hides individual forecasts while a question is open', async () => {
		await addQuestion('hidden', 'open');
		await forecast('hidden', alice, 0.7, 'my secret reasoning');
		const res = await call('/api/questions/hidden/forecasts');
		expect(res.status).toBe(403);
		expect(await res.text()).not.toContain('secret');
	});

	it('shows them after close, without emails', async () => {
		await addQuestion('revealed', 'open');
		await forecast('revealed', alice, 0.7, 'visible after close');
		await call('/api/admin/questions/q_revealed/status', { method: 'POST', as: admin, body: JSON.stringify({ action: 'close' }) });
		const res = await call('/api/questions/revealed/forecasts');
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).toContain('visible after close');
		expect(text).not.toContain('@example.test');
	});

	it('never returns email from public user routes', async () => {
		const res = await call('/api/users/alice');
		expect(res.status).toBe(200);
		expect(await res.text()).not.toContain('@');
	});

	it('returns the email only to the signed-in user', async () => {
		const me = await (await call('/api/me', { as: alice })).json<{ user: { email: string } }>();
		expect(me.user.email).toBe('alice@example.test');
		const anon = await (await call('/api/me')).json<{ user: null }>();
		expect(anon.user).toBeNull();
	});
});

describe('admin', () => {
	it('is for admins only', async () => {
		const res = await call('/api/admin/questions', { method: 'POST', as: alice, body: '{}' });
		expect(res.status).toBe(403);
	});

	it('creates, opens, closes and resolves a question; only allowed transitions', async () => {
		const t = now();
		let res = await call('/api/admin/questions', {
			method: 'POST',
			as: admin,
			body: JSON.stringify({
				title: 'Will Singapore Q1 GDP growth exceed 2%?',
				resolution_criteria: 'YES if the advance estimate shows > 2% year on year.',
				resolution_source: 'Singapore Ministry of Trade and Industry',
				region: 'SG',
				category: 'macro',
				open_time: t,
				close_time: t + 86400,
				resolve_by: t + 2 * 86400
			})
		});
		expect(res.status).toBe(201);
		const q = await res.json<{ id: string; slug: string; status: string }>();
		expect(q.status).toBe('draft');
		expect(q.slug).toBe('will-singapore-q1-gdp-growth-exceed-2');
		// Drafts are not public.
		expect((await call(`/api/questions/${q.slug}`)).status).toBe(404);

		const status = (body: object) => call(`/api/admin/questions/${q.id}/status`, { method: 'POST', as: admin, body: JSON.stringify(body) });
		expect((await status({ action: 'close' })).status).toBe(400); // draft → closed not allowed
		expect((await status({ action: 'open' })).status).toBe(200);
		expect((await status({ action: 'resolve', resolution: 'yes', resolution_note: 'Advance estimate 2.4%', resolution_link: 'https://www.mti.gov.sg/' })).status).toBe(400);
		expect((await status({ action: 'close' })).status).toBe(200);
		res = await status({ action: 'resolve', resolution: 'yes', resolution_note: 'Advance estimate 2.4%', resolution_link: 'https://www.mti.gov.sg/' });
		expect(res.status).toBe(200);
		const resolved = await res.json<{ status: string; resolution: string; scored: number }>();
		expect(resolved).toMatchObject({ status: 'resolved', resolution: 'yes', scored: 0 });
		expect((await status({ action: 'annul' })).status).toBe(400); // final
	});
});

describe('caching', () => {
	it('serves repeat public GETs from the cache and purges on forecast', async () => {
		await addQuestion('cached-q', 'open');
		const first = await call('/api/questions/cached-q');
		expect(first.headers.get('X-Cache')).toBe('MISS');
		const second = await call('/api/questions/cached-q');
		expect(second.headers.get('X-Cache')).toBe('HIT');
		await forecast('cached-q', alice, 0.5);
		const third = await call('/api/questions/cached-q');
		expect(third.headers.get('X-Cache')).toBe('MISS');
		expect((await third.json<{ n_forecasters: number }>()).n_forecasters).toBe(1);
	});

	it('serves the embed card as HTML without cookies', async () => {
		await addQuestion('embed-me', 'open');
		const res = await call('/embed/q/embed-me');
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toContain('text/html');
		expect(res.headers.get('Set-Cookie')).toBeNull();
		expect(await res.text()).toContain('Question embed-me?');
	});
});

describe('library import', () => {
	const day = 86400;
	const item = (title: string, extra: object = {}) => ({
		title,
		resolution_criteria: 'YES if the official release says so. NO otherwise.',
		resolution_source: 'National Bureau of Statistics of China (NBS)',
		region: 'CN',
		category: 'macro',
		open_time: now(),
		close_time: now() + 30 * day,
		resolve_by: now() + 45 * day,
		...extra
	});
	const importItems = (items: unknown[], as = admin) =>
		call('/api/admin/questions/import', { method: 'POST', as, body: JSON.stringify({ items }) });

	it('is admin only', async () => {
		expect((await importItems([item('Will import be refused for alice?')], alice)).status).toBe(403);
	});

	it('creates drafts, skips repeats, reports bad rows', async () => {
		const res = await importItems([
			item('Will imported PMI for March be 50.0 or higher?'),
			item('Will imported PMI for March be 50.0 or higher?'),
			item('Will imported CPI be above [X]%?'),
			item('Bad'),
			item('Will this have a bad region?', { region: 'XX' }),
			item('Will the dates be backwards here?', { close_time: now() - day })
		]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { created: number; skipped: number; errors: { index: number }[] };
		expect(body.created).toBe(2);
		expect(body.skipped).toBe(1);
		expect(body.errors.map((e) => e.index)).toEqual([3, 4, 5]);

		const again = (await (await importItems([item('Will imported PMI for March be 50.0 or higher?')])).json()) as { created: number; skipped: number };
		expect(again).toMatchObject({ created: 0, skipped: 1 });

		const row = await E.DB.prepare("SELECT status FROM questions WHERE title = 'Will imported PMI for March be 50.0 or higher?'").first<{ status: string }>();
		expect(row?.status).toBe('draft');
	});

	it('gives a unique slug when long titles cut to the same one', async () => {
		const long = 'Will the very long imported question about something with many words in it resolve ';
		const body = (await (await importItems([item(long + 'one?'), item(long + 'two?')])).json()) as { created: number };
		expect(body.created).toBe(2);
		const { results } = await E.DB.prepare('SELECT slug FROM questions WHERE title LIKE ?').bind('Will the very long imported%').all<{ slug: string }>();
		expect(new Set(results.map((r) => r.slug)).size).toBe(2);
	});

	it('will not open a question that still has [X]', async () => {
		const q = await E.DB.prepare("SELECT id FROM questions WHERE title = 'Will imported CPI be above [X]%?'").first<{ id: string }>();
		const res = await call(`/api/admin/questions/${q!.id}/status`, { method: 'POST', as: admin, body: JSON.stringify({ action: 'open' }) });
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toContain('[X]');
	});
});
