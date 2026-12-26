<script lang="ts">
	// The one-line rule under the leaderboard and on the founder's profile.
	let { href = null }: { href?: string | null } = $props();
</script>

<p class="founder-note">
	{#if href}<a {href}>The founder's forecasts</a>{:else}The founder's forecasts{/if} are scored but not ranked, because the founder also resolves
	questions.
</p>

<style>
	.founder-note {
		margin: var(--s5) 0 var(--s7);
		max-width: 44rem;
	}
</style>
