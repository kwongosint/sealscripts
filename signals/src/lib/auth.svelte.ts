import { api, type Me } from './api.ts';

/** The signed-in user (from GET /api/me), shared across the app. */
export const auth = $state<{ user: Me | null; loaded: boolean }>({ user: null, loaded: false });

export async function refreshAuth(): Promise<Me | null> {
	try {
		const { user } = await api<{ user: Me | null }>('/api/me');
		auth.user = user;
	} catch {
		auth.user = null;
	} finally {
		auth.loaded = true;
	}
	return auth.user;
}

export async function logout() {
	try {
		await api('/api/auth/logout', { method: 'POST' });
	} finally {
		auth.user = null;
		location.href = '/';
	}
}
