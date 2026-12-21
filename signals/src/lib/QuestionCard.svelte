<script lang="ts">
	import type { QuestionCard } from './api.ts';
	import Sparkline from './Sparkline.svelte';
	import { REGIONS, CATEGORIES, pct, relativeClose } from './format.ts';

	let { q, compact = false }: { q: QuestionCard; compact?: boolean } = $props();
</script>

<article class={{ card: true, compact }}>
	<div class="main">
		<div class="meta xs">
			<span class="chip">{REGIONS[q.region] ?? q.region}</span>
			<span class="chip">{CATEGORIES[q.category] ?? q.category}</span>
		</div>
		<h3><a href="/q/{q.slug}">{q.title}</a></h3>
		<div class="foot xs muted">
			<span class="num">{q.n_forecasters} forecaster{q.n_forecasters === 1 ? '' : 's'}</span>
			<span aria-hidden="true">·</span>
			{#if q.status === 'open'}
				<span>{relativeClose(q.close_time)}</span>
			{:else if q.status === 'closed'}
				<span>Closed, awaiting resolution</span>
			{:else}
				<span>{q.status === 'resolved' ? 'Resolved' : 'Annulled'}</span>
			{/if}
		</div>
	</div>
	<div class="side">
		{#if q.status === 'resolved'}
			<span class="outcome {q.resolution === 'yes' ? 'outcome-yes' : 'outcome-no'}">{q.resolution === 'yes' ? '✓ Yes' : '✗ No'}</span>
		{:else if q.status === 'annulled'}
			<span class="muted small">Annulled</span>
		{:else if q.community_p !== null}
			<span class="big num">{pct(q.community_p)}</span>
			<span class="xs muted">community</span>
		{:else}
			<span class="xs muted wait">Needs 3 forecasters</span>
		{/if}
		{#if q.spark.length > 1}
			<span class="spark"><Sparkline points={q.spark} width={128} height={32} /></span>
		{/if}
	</div>
</article>

<style>
	.card {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 9rem;
		gap: var(--s5);
		align-items: center;
		padding: var(--s4) 0;
		border-bottom: 1px solid var(--line);
	}
	.main {
		display: flex;
		flex-direction: column;
		gap: var(--s2);
		min-width: 0;
	}
	.meta {
		display: flex;
		gap: var(--s1);
		flex-wrap: wrap;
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
	.side {
		display: grid;
		justify-items: end;
		align-content: center;
		row-gap: 0;
		text-align: right;
	}
	.big {
		font-size: 1.75rem;
		font-weight: 650;
		letter-spacing: -0.02em;
		line-height: 1.1;
	}
	.outcome {
		font-weight: 650;
		font-size: 1.1rem;
	}
	.wait {
		max-width: 7rem;
	}
	.spark {
		margin-top: var(--s2);
		line-height: 0;
	}
	.foot {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
	@media (max-width: 560px) {
		.card {
			grid-template-columns: minmax(0, 1fr) 6.5rem;
			gap: var(--s3);
		}
		.big {
			font-size: 1.5rem;
		}
		.spark :global(svg) {
			width: 96px;
		}
	}
</style>
