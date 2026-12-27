// Tiny fetch wrapper for the Hono API. Same origin; the session is an
// HttpOnly cookie, so there is no token handling here.

export type Status = 'draft' | 'open' | 'closed' | 'resolved' | 'annulled';

export interface Question {
	id: string;
	slug: string;
	title: string;
	body: string;
	resolution_criteria: string;
	resolution_source: string;
	region: string;
	category: string;
	type: 'binary';
	open_time: number; // unix seconds
	close_time: number;
	resolve_by: number;
	status: Status;
	resolution: 'yes' | 'no' | null;
	resolution_note: string | null;
	resolution_link: string | null;
	featured: number;
	community_p: number | null;
	n_forecasters: number;
	scored: number;
	resolved_at: number | null;
	created_at: number;
	/** Public record of changes to the resolution terms after forecasts existed (question detail only). */
	amendments?: Amendment[];
	/** Admin detail only: whether anyone has forecast, which locks the resolution terms. */
	has_forecasts?: boolean;
}

export interface Amendment {
	field: 'resolution_criteria' | 'resolution_source' | 'close_time' | 'resolve_by';
	old_value: string;
	new_value: string;
	note: string;
	created_at: number;
}

export type QuestionCard = Pick<
	Question,
	'id' | 'slug' | 'title' | 'region' | 'category' | 'status' | 'resolution' | 'open_time' | 'close_time' | 'featured' | 'community_p' | 'n_forecasters'
> & { spark: [number, number][] };

export interface Me {
	id: string;
	username: string;
	display_name: string | null;
	bio: string | null;
	avatar_url: string | null;
	email: string;
	tier: string;
	is_admin: boolean;
	is_analyst: boolean;
	created_at: number;
}

export interface MyForecast {
	id: string;
	probability: number;
	rationale: string | null;
	created_at: number;
}

export interface Score {
	brier: number;
	community_brier: number;
	relative: number;
	coverage: number;
	final_p: number;
	outcome: number;
}

export class ApiError extends Error {
	constructor(
		public status: number,
		message: string
	) {
		super(message);
	}
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
	const res = await fetch(path, {
		method: init.method ?? 'GET',
		credentials: 'same-origin',
		headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
		body: init.body !== undefined ? JSON.stringify(init.body) : undefined
	});
	let data: unknown = null;
	try {
		data = await res.json();
	} catch {
		// non-JSON (e.g. network error page)
	}
	if (!res.ok) {
		const msg = (data as { error?: string } | null)?.error || `Request failed (${res.status}).`;
		throw new ApiError(res.status, msg);
	}
	return data as T;
}

export function errorMessage(err: unknown): string {
	if (err instanceof ApiError) return err.message;
	if (err instanceof TypeError) return 'Network error. Check your connection and try again.';
	return (err as Error)?.message || 'Something went wrong. Please try again.';
}

export const qs = (params: Record<string, string | number | null | undefined>) => {
	const u = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') u.set(k, String(v));
	const s = u.toString();
	return s ? `?${s}` : '';
};
