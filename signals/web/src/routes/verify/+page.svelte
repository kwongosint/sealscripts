<script lang="ts">
	import { pb, errorMessage } from '#lib/pb.ts';
	import { auth, refreshAuth } from '#lib/auth.svelte.ts';
	import { page } from '$app/state';
	import { onMount } from 'svelte';

	const token = page.url.searchParams.get('token');
	let phase = $state<'idle' | 'verifying' | 'verified' | 'failed'>(token ? 'verifying' : 'idle');
	let error = $state('');
	let sent = $state(page.url.searchParams.get('sent') === '1');
	let busy = $state(false);

	onMount(async () => {
		if (!token) return;
		try {
			await pb.collection('users').confirmVerification(token);
			phase = 'verified';
			await refreshAuth();
		} catch (err) {
			phase = 'failed';
			error = errorMessage(err);
		}
	});

	async function resend() {
		if (!auth.user?.email) return;
		busy = true;
		error = '';
		try {
			await pb.collection('users').requestVerification(auth.user.email);
			sent = true;
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Verify your email — Sealscripts Signals</title></svelte:head>

<div class="auth">
	<h1>Verify your email</h1>
	{#if phase === 'verifying'}
		<p class="muted">Verifying…</p>
	{:else if phase === 'verified'}
		<div class="alert success" role="status">Your email is verified. You can now forecast.</div>
		<p><a class="btn" href="/">Browse open questions</a></p>
	{:else}
		{#if phase === 'failed'}
			<div class="alert error" role="alert">That verification link is invalid or has expired. {error}</div>
		{/if}
		{#if auth.user?.verified}
			<div class="alert success" role="status">Your email is already verified.</div>
		{:else if auth.user}
			{#if sent}
				<div class="alert success" role="status">
					We've sent a verification link to <strong>{auth.user.email}</strong>. Click it to start forecasting. Check your spam folder if it
					doesn't arrive within a few minutes.
				</div>
			{:else}
				<p>We need to confirm <strong>{auth.user.email}</strong> before you can forecast.</p>
			{/if}
			{#if error && phase !== 'failed'}<div class="alert error" role="alert">{error}</div>{/if}
			<button class="btn secondary" onclick={resend} disabled={busy}>{busy ? 'Sending…' : sent ? 'Send it again' : 'Send verification email'}</button>
		{:else}
			<p><a href="/login?next=/verify">Log in</a> to resend your verification email.</p>
		{/if}
	{/if}
</div>

<style>
	.auth {
		max-width: 30rem;
		margin: var(--s5) auto;
	}
</style>
