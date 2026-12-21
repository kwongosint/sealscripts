<script lang="ts">
	import type { Question, Card } from './pb';
	import Sparkline from './Sparkline.svelte';
	import { REGIONS, CATEGORIES, pct, relativeClose } from './format';

	let { q, card }: { q: Question; card?: Card } = $props();
</script>

<article class="card">
	<div class="meta xs">
		<span class="chip">{REGIONS[q.region] ?? q.region}</span>
		<span class="chip">{CATEGORIES[q.category] ?? q.category}</span>
		{#if q.featured}<span class="chip featured">Featured</span>{/if}
	</div>
	<h3><a href="/q/{q.slug}">{q.title}</a></h3>
	<div class="row">
		<div class="prob">
			{#if q.status === 'resolved'}
				<span class="outcome {q.resolution === 'yes' ? 'outcome-yes' : 'outcome-no'}">
					{q.resolution === 'yes' ? '✓ Yes' : '✗ No'}
				</span>
			{:else if q.status === 'annulled'}
				<span class="muted">Annulled</span>
			{:else if card && card.p !== null}
				<span class="big num">{pct(card.p)}</span>
				<span class="xs muted">community</span>
			{:else}
				<span class="xs muted">Not enough forecasts yet</span>
			{/if}
		</div>
		{#if card && card.spark.length}
			<Sparkline points={card.spark} />
		{/if}
	</div>
	<div class="foot xs muted">
		<span class="num">{card?.n ?? 0} forecaster{(card?.n ?? 0) === 1 ? '' : 's'}</span>
		<span aria-hidden="true">·</span>
		{#if q.status === 'open'}
			<span>{relativeClose(q.close_time)}</span>
		{:else if q.status === 'closed'}
			<span>Closed, awaiting resolution</span>
		{:else}
			<span>{q.status === 'resolved' ? 'Resolved' : 'Annulled'}</span>
		{/if}
	</div>
</article>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: var(--s2);
		padding: var(--s4) 0;
		border-bottom: 1px solid var(--line);
	}
	.meta {
		display: flex;
		gap: var(--s1);
		flex-wrap: wrap;
	}
	.featured {
		border-color: var(--accent);
		color: var(--accent);
	}
	h3 {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 600;
	}
	h3 a {
		text-decoration: none;
	}
	h3 a:hover {
		text-decoration: underline;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s4);
	}
	.prob {
		display: flex;
		align-items: baseline;
		gap: var(--s2);
	}
	.big {
		font-size: 1.6rem;
		font-weight: 650;
		letter-spacing: -0.02em;
	}
	.outcome {
		font-weight: 650;
		font-size: 1.1rem;
	}
	.foot {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
</style>
