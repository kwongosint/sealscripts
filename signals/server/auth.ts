// OAuth sign-in (Arctic: Google + GitHub) and D1-backed sessions.
//
// The session token lives only in an HttpOnly cookie; D1 stores its SHA-256.

import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { Google, GitHub, generateState, generateCodeVerifier, decodeIdToken } from 'arctic';
import { type Env, all, first, batch, stmt, run, newId, now } from './db';

// Any app context with our bindings (route-specific Variables are allowed).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Ctx = Context<{ Bindings: Env; Variables: any }>;

export const SESSION_COOKIE = '__Host-session';
const SESSION_DAYS = 30;
const RENEW_WITHIN_DAYS = 15;

export type Provider = 'google' | 'github';
export const PROVIDERS: Provider[] = ['google', 'github'];

export interface SessionUser {
	id: string;
	username: string;
	display_name: string | null;
	bio: string | null;
	avatar_url: string | null;
	email: string;
	tier: string;
	is_admin: number;
	is_analyst: number;
	created_at: number;
}

const USER_COLUMNS = 'u.id, u.username, u.display_name, u.bio, u.avatar_url, u.email, u.tier, u.is_admin, u.is_analyst, u.created_at';

// ---- tokens -----------------------------------------------------------------

function base64url(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newSessionToken(): string {
	return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

// ---- sessions ---------------------------------------------------------------

export async function createSession(c: Ctx, userId: string): Promise<void> {
	const token = newSessionToken();
	const expires = now() + SESSION_DAYS * 86400;
	await run(c.env.DB, 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', await sha256Hex(token), userId, expires);
	setSessionCookie(c, token, expires);
}

function setSessionCookie(c: Context, token: string, expires: number) {
	setCookie(c, SESSION_COOKIE, token, {
		httpOnly: true,
		secure: true,
		sameSite: 'Lax',
		path: '/',
		expires: new Date(expires * 1000)
	});
}

/** The signed-in user, or null. Renews sessions that are past halfway. One indexed read. */
export async function getSessionUser(c: Ctx): Promise<SessionUser | null> {
	const token = getCookie(c, SESSION_COOKIE);
	if (!token || token.length > 100) return null;
	const id = await sha256Hex(token);
	const row = await first<SessionUser & { expires_at: number }>(
		c.env.DB,
		`SELECT ${USER_COLUMNS}, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
		id
	);
	if (!row) return null;
	const t = now();
	if (row.expires_at <= t) {
		await run(c.env.DB, 'DELETE FROM sessions WHERE id = ?', id);
		return null;
	}
	if (row.expires_at - t < RENEW_WITHIN_DAYS * 86400) {
		const expires = t + SESSION_DAYS * 86400;
		await run(c.env.DB, 'UPDATE sessions SET expires_at = ? WHERE id = ?', expires, id);
		setSessionCookie(c, token, expires);
	}
	const { expires_at: _, ...user } = row;
	return user;
}

export async function deleteSession(c: Ctx): Promise<void> {
	const token = getCookie(c, SESSION_COOKIE);
	if (token) await run(c.env.DB, 'DELETE FROM sessions WHERE id = ?', await sha256Hex(token));
	deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true });
}

// ---- OAuth ------------------------------------------------------------------

export function origin(c: Ctx): string {
	return (c.env.PUBLIC_ORIGIN || new URL(c.req.url).origin).replace(/\/$/, '');
}

export function providerConfigured(env: Env, p: Provider): boolean {
	return p === 'google' ? !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) : !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
}

function client(c: Ctx, p: Provider): Google | GitHub {
	const redirect = `${origin(c)}/api/auth/${p}/callback`;
	return p === 'google'
		? new Google(c.env.GOOGLE_CLIENT_ID!, c.env.GOOGLE_CLIENT_SECRET!, redirect)
		: new GitHub(c.env.GITHUB_CLIENT_ID!, c.env.GITHUB_CLIENT_SECRET!, redirect);
}

const OAUTH_COOKIE_OPTS = { httpOnly: true, secure: true, sameSite: 'Lax' as const, path: '/api/auth', maxAge: 600 };

/** Only same-site relative paths are allowed as post-login destinations. */
export function safeNext(next: string | undefined | null): string {
	return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next.slice(0, 300) : '/';
}

/** Start sign-in: set state (+ PKCE verifier) cookies and redirect to the provider. */
export function startOAuth(c: Ctx, p: Provider): Response {
	const state = generateState();
	setCookie(c, 'oauth_state', state, OAUTH_COOKIE_OPTS);
	setCookie(c, 'oauth_next', safeNext(c.req.query('next')), OAUTH_COOKIE_OPTS);
	let url: URL;
	if (p === 'google') {
		const verifier = generateCodeVerifier();
		setCookie(c, 'oauth_verifier', verifier, OAUTH_COOKIE_OPTS);
		url = (client(c, p) as Google).createAuthorizationURL(state, verifier, ['openid', 'email', 'profile']);
	} else {
		url = (client(c, p) as GitHub).createAuthorizationURL(state, ['read:user', 'user:email']);
	}
	return c.redirect(url.toString(), 302);
}

export interface OAuthIdentity {
	provider: Provider;
	providerUserId: string;
	email: string;
	name: string | null;
	avatarUrl: string | null;
	suggestedUsername: string;
}

/** Finish sign-in: check state, exchange the code, return the verified identity. */
export async function finishOAuth(c: Ctx, p: Provider): Promise<OAuthIdentity> {
	const code = c.req.query('code');
	const state = c.req.query('state');
	const stored = getCookie(c, 'oauth_state');
	if (!code || !state || !stored || state !== stored) throw new Error('Sign-in expired or was tampered with. Please try again.');

	if (p === 'google') {
		const verifier = getCookie(c, 'oauth_verifier');
		if (!verifier) throw new Error('Sign-in expired. Please try again.');
		const tokens = await (client(c, p) as Google).validateAuthorizationCode(code, verifier);
		const claims = decodeIdToken(tokens.idToken()) as {
			sub: string;
			email?: string;
			email_verified?: boolean;
			name?: string;
			picture?: string;
		};
		if (!claims.email || !claims.email_verified) throw new Error('Your Google account has no verified email address.');
		return {
			provider: p,
			providerUserId: claims.sub,
			email: claims.email.toLowerCase(),
			name: claims.name ?? null,
			avatarUrl: claims.picture ?? null,
			suggestedUsername: claims.email.split('@')[0]
		};
	}

	const tokens = await (client(c, p) as GitHub).validateAuthorizationCode(code);
	const headers = { Authorization: `Bearer ${tokens.accessToken()}`, 'User-Agent': 'sealscripts-signals', Accept: 'application/vnd.github+json' };
	const [userRes, emailsRes] = await Promise.all([
		fetch('https://api.github.com/user', { headers }),
		fetch('https://api.github.com/user/emails', { headers })
	]);
	if (!userRes.ok || !emailsRes.ok) throw new Error('Could not read your GitHub profile. Please try again.');
	const gh = (await userRes.json()) as { id: number; login: string; name: string | null; avatar_url: string | null };
	const emails = (await emailsRes.json()) as { email: string; primary: boolean; verified: boolean }[];
	const email = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
	if (!email) throw new Error('Your GitHub account has no verified email address.');
	return {
		provider: p,
		providerUserId: String(gh.id),
		email: email.email.toLowerCase(),
		name: gh.name,
		avatarUrl: gh.avatar_url,
		suggestedUsername: gh.login
	};
}

export function clearOAuthCookies(c: Context) {
	for (const n of ['oauth_state', 'oauth_verifier', 'oauth_next']) deleteCookie(c, n, { path: '/api/auth', secure: true });
}

// ---- users ------------------------------------------------------------------

export const USERNAME_RE = /^[a-z0-9_]{3,24}$/;

export function sanitizeUsername(s: string): string {
	let u = s
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 20);
	if (u.length < 3) u = `user_${u}`.slice(0, 20);
	return u;
}

/** A free username based on `base` (adds a numeric suffix if taken). One indexed read. */
async function freeUsername(db: D1Database, base: string): Promise<string> {
	const b = sanitizeUsername(base);
	const candidates = [b, ...Array.from({ length: 8 }, () => `${b}_${Math.floor(1000 + Math.random() * 9000)}`)];
	const taken = new Set(
		(await all<{ username: string }>(db, `SELECT username FROM users WHERE username IN (${candidates.map(() => '?').join(',')})`, ...candidates)).map(
			(r) => r.username
		)
	);
	return candidates.find((u) => !taken.has(u)) ?? `${b.slice(0, 12)}_${newId(8)}`;
}

/**
 * Find or create the user for an OAuth identity. An existing account with the
 * same verified email is linked (both providers verify emails).
 * Returns the user id and whether the user is new (→ username picker).
 */
export async function upsertOAuthUser(db: D1Database, id: OAuthIdentity): Promise<{ userId: string; isNew: boolean }> {
	const linked = await first<{ user_id: string }>(
		db,
		'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?',
		id.provider,
		id.providerUserId
	);
	if (linked) {
		if (id.avatarUrl) await run(db, 'UPDATE users SET avatar_url = ? WHERE id = ? AND (avatar_url IS NULL OR avatar_url != ?)', id.avatarUrl, linked.user_id, id.avatarUrl);
		return { userId: linked.user_id, isNew: false };
	}
	const byEmail = await first<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', id.email);
	if (byEmail) {
		await run(db, 'INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES (?, ?, ?)', id.provider, id.providerUserId, byEmail.id);
		return { userId: byEmail.id, isNew: false };
	}
	const userId = newId();
	const username = await freeUsername(db, id.suggestedUsername);
	await batch(db, [
		stmt(
			db,
			'INSERT INTO users (id, username, display_name, avatar_url, email, created_at) VALUES (?, ?, ?, ?, ?, ?)',
			userId,
			username,
			id.name?.slice(0, 60) ?? null,
			id.avatarUrl,
			id.email,
			now()
		),
		stmt(db, 'INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES (?, ?, ?)', id.provider, id.providerUserId, userId)
	]);
	return { userId, isNew: true };
}

/** What a signed-in user may see about themselves (includes email). */
export function selfView(u: SessionUser) {
	return {
		id: u.id,
		username: u.username,
		display_name: u.display_name,
		bio: u.bio,
		avatar_url: u.avatar_url,
		email: u.email,
		tier: u.tier,
		is_admin: !!u.is_admin,
		is_analyst: !!u.is_analyst,
		created_at: u.created_at
	};
}
