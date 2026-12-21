<script lang="ts">
	import { pb, errorMessage } from '#lib/pb.ts';
	import { goto } from '$app/navigation';

	let email = $state('');
	let username = $state('');
	let displayName = $state('');
	let password = $state('');
	let agree = $state(false);
	let error = $state('');
	let busy = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		if (!agree) {
			error = 'Please accept the terms to continue.';
			return;
		}
		busy = true;
		try {
			await pb.collection('users').create({
				email: email.trim(),
				username: username.trim().toLowerCase(),
				display_name: displayName.trim(),
				password,
				passwordConfirm: password
			});
			await pb.collection('users').requestVerification(email.trim());
			await pb.collection('users').authWithPassword(email.trim(), password);
			goto('/verify?sent=1');
		} catch (err) {
			error = errorMessage(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Sign up — Sealscripts Signals</title></svelte:head>

<div class="auth">
	<h1>Create your account</h1>
	<p class="muted small">Free. Your username, display name and forecasting record are public; your email is not.</p>
	<form onsubmit={submit}>
		<div class="field">
			<label for="email">Email</label>
			<input id="email" type="email" autocomplete="email" required bind:value={email} />
		</div>
		<div class="field">
			<label for="username">Username</label>
			<input
				id="username"
				type="text"
				autocomplete="username"
				required
				minlength="3"
				maxlength="24"
				pattern="[a-zA-Z0-9_]+"
				bind:value={username}
				aria-describedby="username-hint"
			/>
			<div class="hint" id="username-hint">3–24 characters: letters, numbers and underscores. Shown on your public profile.</div>
		</div>
		<div class="field">
			<label for="display">Display name <span class="muted">(optional)</span></label>
			<input id="display" type="text" maxlength="60" autocomplete="name" bind:value={displayName} />
		</div>
		<div class="field">
			<label for="password">Password</label>
			<input id="password" type="password" autocomplete="new-password" required minlength="8" bind:value={password} aria-describedby="pw-hint" />
			<div class="hint" id="pw-hint">At least 8 characters.</div>
		</div>
		<div class="field check">
			<input id="agree" type="checkbox" bind:checked={agree} />
			<label for="agree">I agree to the <a href="/terms" target="_blank">terms</a> and <a href="/privacy" target="_blank">privacy policy</a>, and understand forecasts here are opinions, not advice.</label>
		</div>
		{#if error}<div class="alert error" role="alert">{error}</div>{/if}
		<button class="btn" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
	</form>
	<p class="small" style="margin-top: var(--s5)">Already have an account? <a href="/login">Log in</a></p>
</div>

<style>
	.auth {
		max-width: 26rem;
		margin: var(--s5) auto;
	}
	.check {
		display: flex;
		gap: var(--s2);
		align-items: flex-start;
	}
	.check input {
		width: 20px;
		height: 20px;
		margin-top: 2px;
		accent-color: var(--accent);
		flex: none;
	}
	.check label {
		font-weight: 400;
	}
</style>
