<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} — Sealscripts Signals</title></svelte:head>

<h1>{page.status === 404 ? 'Page not found' : 'Something went wrong'}</h1>
<p class="muted">{page.error?.message}</p>
<p><a href="/">Back to all questions</a></p>
