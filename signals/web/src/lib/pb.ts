import PocketBase, { type RecordModel } from 'pocketbase';

// Same origin in production (PocketBase serves the app); Vite proxies /api in dev.
const baseUrl = import.meta.env.VITE_PB_URL || (typeof window !== 'undefined' ? window.location.origin : '/');

export const pb = new PocketBase(baseUrl);
// Several components load data at once; don't let the SDK cancel duplicates.
pb.autoCancellation(false);

export type User = RecordModel & {
	email?: string;
	username: string;
	display_name: string;
	bio: string;
	avatar: string;
	verified: boolean;
	tier: 'free' | 'pro' | 'team';
	is_analyst: boolean;
};

export type Question = RecordModel & {
	title: string;
	slug: string;
	body: string;
	resolution_criteria: string;
	resolution_source: string;
	region: string;
	category: string;
	type: 'binary';
	open_time: string;
	close_time: string;
	resolve_by: string;
	status: 'draft' | 'open' | 'closed' | 'resolved' | 'annulled';
	resolution: '' | 'yes' | 'no';
	resolution_note: string;
	resolution_link: string;
	featured: boolean;
};

export type Forecast = RecordModel & {
	user: string;
	question: string;
	probability: number;
	rationale: string;
	created: string;
};

export type Snapshot = RecordModel & {
	question: string;
	community_p: number;
	n_forecasters: number;
	created: string;
};

export type Score = RecordModel & {
	user: string;
	question: string;
	brier: number;
	community_brier: number;
	relative: number;
	coverage: number;
	final_p: number;
};

export type Card = { p: number | null; n: number; spark: [number, number][] };

export async function fetchCards(ids: string[]): Promise<Record<string, Card>> {
	if (!ids.length) return {};
	return pb.send(`/api/signals/cards?ids=${encodeURIComponent(ids.join(','))}`, { method: 'GET' });
}

/** Message from a PocketBase ClientResponseError (or anything else). */
export function errorMessage(err: unknown): string {
	const e = err as { response?: { message?: string; data?: Record<string, { message?: string }> }; message?: string };
	const data = e?.response?.data;
	if (data && typeof data === 'object') {
		const first = Object.entries(data).find(([, v]) => v && typeof v === 'object' && v.message);
		if (first) return `${first[0].replace(/_/g, ' ')}: ${first[1].message}`;
	}
	return e?.response?.message || e?.message || 'Something went wrong. Please try again.';
}

export function avatarUrl(user: { id: string; collectionId: string; avatar: string }, thumb = '96x96'): string | null {
	if (!user.avatar) return null;
	return `${baseUrl.replace(/\/$/, '')}/api/files/${user.collectionId}/${user.id}/${user.avatar}?thumb=${thumb}`;
}
