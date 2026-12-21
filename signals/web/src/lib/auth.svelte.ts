import { pb, type User } from './pb';

/** Reactive view of the PocketBase auth store. */
export const auth = $state<{ user: User | null }>({ user: (pb.authStore.record as User) ?? null });

pb.authStore.onChange(() => {
	auth.user = (pb.authStore.record as User) ?? null;
});

/** Refresh the auth record (e.g. to pick up `verified` after email verification). */
export async function refreshAuth() {
	if (!pb.authStore.isValid) return;
	try {
		await pb.collection('users').authRefresh();
	} catch {
		pb.authStore.clear();
	}
}

export function logout() {
	pb.authStore.clear();
}
