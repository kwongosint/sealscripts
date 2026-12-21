<script lang="ts">
	import { pb, errorMessage } from '#lib/pb.ts';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';

	let identity = $state('');
	let password = $state('');
	let error = $state('');
	let busy = $state(false);

	function safeNext() {
		const n = page.url.searchParams.get('next') || '/';
		return n.startsWith('/') && !n.startsWith('//') ? n : '/';
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		busy = true;
		try {
			await pb.collection('users').authWithPassword(identity.trim(), password);
			goto(safeNext());
		} catch (err: any) {
			error =
				err?.status === 400
					? 'Email/username or password is incorrect.'
					: err?.status === 429
						? 'Too many attempts. Please wait a few seconds and try again.'
						: errorMessage(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Log in — Sealscripts Signals</title></svelte:head>

<div class="auth">
	<h1>Log in</h1>
	<form onsubmit={submit}>
		<div class="field">
			<label for="identity">Email or username</label>
			<input id="identity" type="text" autocomplete="username" required bind:value={identity} />
		</div>
		<div class="field">
			<label for="password">Password</label>
			<input id="password" type="password" autocomplete="current-password" required bind:value={password} />
		</div>
		{#if error}<div class="alert error" role="alert">{error}</div>{/if}
		<button class="btn" type="submit" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
	</form>
	<p class="small links">
		<a href="/reset">Forgot your password?</a>
		<span>New here? <a href="/signup">Create an account</a></span>
	</p>
</div>

<style>
	.auth {
		max-width: 26rem;
		margin: var(--s5) auto;
	}
	.links {
		display: flex;
		justify-content: space-between;
		gap: var(--s3);
		flex-wrap: wrap;
		margin-top: var(--s5);
	}
</style>
