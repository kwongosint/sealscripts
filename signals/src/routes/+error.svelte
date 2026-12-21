<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status === 404 ? 'Page not found' : 'Error'} — Sealscripts Signals</title></svelte:head>

<div class="err">
	<img src="/logo.svg" alt="" width="48" height="40" />
	{#if page.status === 404}
		<p class="code" aria-hidden="true">404</p>
		<h1>Page not found</h1>
		<p class="muted">The page you're looking for doesn't exist or has moved.</p>
	{:else}
		<h1>Something went wrong</h1>
		<p class="muted">{page.error?.message || 'Please try again in a moment.'}</p>
	{/if}
	<p><a class="btn" href="/">Back to all questions</a></p>
</div>

<style>
	.err {
		max-width: 40rem;
		margin: var(--s7) 0;
	}
	.code {
		font-size: clamp(6rem, 20vw, 14rem);
		font-weight: 700;
		line-height: 0.85;
		letter-spacing: -0.07em;
		color: var(--text-ghost);
		margin: 0 0 var(--s4);
	}
	img {
		display: block;
		margin-bottom: var(--s4);
	}
</style>
