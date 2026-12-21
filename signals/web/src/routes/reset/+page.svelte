<script lang="ts">
	import { pb, errorMessage } from '#lib/pb.ts';
	import { page } from '$app/state';

	const token = page.url.searchParams.get('token');
	let email = $state('');
	let password = $state('');
	let done = $state(false);
	let error = $state('');
	let busy = $state(false);

	async function request(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			await pb.collection('users').requestPasswordReset(email.trim());
			done = true;
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = false;
		}
	}

	async function confirm(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			await pb.collection('users').confirmPasswordReset(token!, password, password);
			done = true;
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Reset password — Sealscripts Signals</title></svelte:head>

<div class="auth">
	<h1>Reset your password</h1>
	{#if token}
		{#if done}
			<div class="alert success" role="status">Your password has been changed.</div>
			<p><a class="btn" href="/login">Log in</a></p>
		{:else}
			<form onsubmit={confirm}>
				<div class="field">
					<label for="password">New password</label>
					<input id="password" type="password" autocomplete="new-password" minlength="8" required bind:value={password} />
					<div class="hint">At least 8 characters.</div>
				</div>
				{#if error}<div class="alert error" role="alert">{error}</div>{/if}
				<button class="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Set new password'}</button>
			</form>
		{/if}
	{:else if done}
		<div class="alert success" role="status">If an account exists for that email, we've sent a link to reset the password.</div>
	{:else}
		<form onsubmit={request}>
			<div class="field">
				<label for="email">Email</label>
				<input id="email" type="email" autocomplete="email" required bind:value={email} />
			</div>
			{#if error}<div class="alert error" role="alert">{error}</div>{/if}
			<button class="btn" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Email me a reset link'}</button>
		</form>
	{/if}
</div>

<style>
	.auth {
		max-width: 26rem;
		margin: var(--s5) auto;
	}
</style>
