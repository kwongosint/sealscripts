<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status === 404 ? 'Page not found' : 'Error'} — Sealscripts Signals</title></svelte:head>

<div class="err">
	<img src="/logo.svg" alt="" width="48" height="40" />
	{#if page.status === 404}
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
		max-width: 32rem;
		margin: var(--s6) 0;
	}
	img {
		display: block;
		margin-bottom: var(--s4);
	}
</style>
