<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, errorMessage, type Me } from '#lib/api.ts';
	import { auth, refreshAuth } from '#lib/auth.svelte.ts';

	const LABEL: Record<string, string> = { google: 'Continue with Google', github: 'Continue with GitHub' };

	let providers = $state<string[] | null>(null);
	let dev = $state(false);
	let devName = $state('');
	let username = $state('');
	let displayName = $state('');
	let error = $state(page.url.searchParams.get('error') ?? '');
	let busy = $state(false);

	const welcome = $derived(page.url.searchParams.get('welcome') === '1');
	function safeNext() {
		const n = page.url.searchParams.get('next') || '/';
		return n.startsWith('/') && !n.startsWith('//') ? n : '/';
	}

	onMount(async () => {
		const me = await refreshAuth();
		if (me && !welcome) return goto(safeNext(), { replaceState: true });
		if (me) {
			username = me.username;
			displayName = me.display_name ?? '';
		}
		try {
			const r = await api<{ providers: string[]; dev: boolean }>('/api/auth/providers');
			providers = r.providers;
			dev = r.dev;
		} catch (e) {
			error = errorMessage(e);
			providers = [];
		}
	});

	async function saveProfile(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		busy = true;
		try {
			const r = await api<{ user: Me }>('/api/me', {
				method: 'PATCH',
				body: { username: username.trim().toLowerCase(), display_name: displayName.trim() || null }
			});
			auth.user = r.user;
			goto(safeNext());
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Sign in — Sealscripts Signals</title></svelte:head>

<div class="auth">
	{#if welcome && auth.user}
		<h1>Welcome! Pick a username</h1>
		<p class="muted small">Your username is public: it appears on the leaderboard and on your profile. Your email is never shown.</p>
		<form onsubmit={saveProfile}>
			<div class="field">
				<label for="username">Username</label>
				<input id="username" bind:value={username} required minlength="3" maxlength="24" pattern="[a-z0-9_]{'{'}3,24{'}'}" autocomplete="username" autocapitalize="none" spellcheck="false" />
				<div class="hint">3–24 characters: lower-case letters, digits and _.</div>
			</div>
			<div class="field">
				<label for="display">Display name <span class="muted">(optional)</span></label>
				<input id="display" bind:value={displayName} maxlength="60" autocomplete="name" />
			</div>
			{#if error}<div class="alert error" role="alert">{error}</div>{/if}
			<button class="btn wide" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Continue'}</button>
		</form>
	{:else}
		<h1>Sign in</h1>
		<p class="muted small">Forecasting is free. Sign in to make forecasts and build a public track record.</p>
		{#if error}<div class="alert error" role="alert">{error}</div>{/if}
		{#if providers === null}
			<p class="muted">Loading…</p>
		{:else}
			<div class="providers">
				{#each providers as p}
					<a class="btn wide provider" href="/api/auth/{p}?next={encodeURIComponent(safeNext())}" data-sveltekit-reload>{LABEL[p] ?? p}</a>
				{/each}
				{#if providers.length === 0 && !dev}
					<p class="alert error">Sign-in isn't configured yet. The site owner needs to add Google or GitHub OAuth credentials.</p>
				{/if}
			</div>
			{#if dev}
				<form class="dev" action="/api/auth/dev/login" method="get" data-sveltekit-reload>
					<p class="xs muted">Local development only:</p>
					<input type="hidden" name="next" value={safeNext()} />
					<label class="visually-hidden" for="dev-name">Username</label>
					<input id="dev-name" name="username" bind:value={devName} placeholder="username (e.g. alice)" required />
					<button class="btn secondary" type="submit">Dev sign-in</button>
				</form>
			{/if}
		{/if}
		<p class="xs muted terms">By signing in you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy notice</a>. We only use your email to sign you in.</p>
	{/if}
</div>

<style>
	.auth {
		max-width: 24rem;
		margin: var(--s5) auto;
	}
	.providers {
		display: flex;
		flex-direction: column;
		gap: var(--s3);
		margin: var(--s5) 0;
	}
	.wide {
		width: 100%;
	}
	.provider {
		text-decoration: none;
		color: #fff;
	}
	.dev {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s2);
		align-items: center;
		padding-top: var(--s4);
		border-top: 1px dashed var(--line);
	}
	.dev p {
		width: 100%;
		margin: 0;
	}
	.dev input[name='username'] {
		flex: 1;
	}
	.terms {
		margin-top: var(--s5);
	}
</style>
