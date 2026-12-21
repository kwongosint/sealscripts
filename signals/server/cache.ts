// Cache API helpers for public GET responses.
//
// Responses are stored in Cloudflare's edge cache for `ttl` seconds so repeat
// page loads don't touch D1. Browsers are told not to keep them (max-age=0),
// so a user who just forecast sees fresh data after a purge.
//
// Note: cache.delete() only purges the data center the request ran in (per
// Cloudflare's docs). Other data centers expire within the TTL (≤ 5 minutes).

export const TTL = {
	list: 60,
	question: 60,
	profile: 60,
	leaderboard: 300,
	embed: 300
} as const;

function cacheKey(url: string): Request {
	// Normalise: no cookies or auth headers in the key, sorted query string.
	const u = new URL(url);
	u.searchParams.sort();
	return new Request(u.toString(), { method: 'GET' });
}

function getCache(): Cache | null {
	try {
		return typeof caches !== 'undefined' ? (caches as unknown as { default: Cache }).default : null;
	} catch {
		return null;
	}
}

/**
 * Serve `url` from the edge cache, or build it with `build()` and cache it.
 * Only 200 responses are cached. Adds `X-Cache: HIT | MISS`.
 */
export async function cached(
	url: string,
	ttl: number,
	build: () => Promise<Response>,
	waitUntil: (p: Promise<unknown>) => void
): Promise<Response> {
	const cache = getCache();
	const key = cacheKey(url);
	if (cache) {
		const hit = await cache.match(key);
		if (hit) return withClientHeaders(hit, 'HIT');
	}
	const res = await build();
	if (cache && res.status === 200 && !res.headers.has('Set-Cookie')) {
		const toStore = new Response(res.clone().body, res);
		toStore.headers.set('Cache-Control', `public, max-age=${ttl}`);
		waitUntil(cache.put(key, toStore));
	}
	return withClientHeaders(res, 'MISS');
}

function withClientHeaders(res: Response, state: 'HIT' | 'MISS'): Response {
	const out = new Response(res.body, res);
	out.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
	out.headers.set('X-Cache', state);
	return out;
}

/** Remove cached responses for these paths (this data center only). */
export async function purge(origin: string, paths: string[]): Promise<void> {
	const cache = getCache();
	if (!cache) return;
	await Promise.all(paths.map((p) => cache.delete(cacheKey(new URL(p, origin).toString()))));
}

/** Cached URLs that change when a question changes. */
export function questionPaths(slug: string): string[] {
	const s = encodeURIComponent(slug);
	return [
		`/api/questions/${s}`,
		`/api/questions/${s}/snapshots`,
		`/api/questions/${s}/forecasts`,
		`/embed/q/${s}`,
		// The most common list views (other filter combinations expire within 60 s).
		'/api/questions',
		'/api/questions?status=open',
		'/api/questions?featured=1&status=open',
		'/api/questions?status=closed',
		'/api/questions?status=resolved',
		'/api/questions?status=all'
	];
}
