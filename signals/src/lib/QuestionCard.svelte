<script lang="ts">
	import type { QuestionCard } from './api.ts';
	import Sparkline from './Sparkline.svelte';
	import { REGIONS, CATEGORIES, pct, relativeClose } from './format.ts';

	let { q, featured = false }: { q: QuestionCard; featured?: boolean } = $props();
	const p = $derived(q.community_p);
</script>

<article class={{ card: true, featured }}>
	<div class="meta xs">
		<span class="chip">{REGIONS[q.region] ?? q.region}</span>
		<span class="chip">{CATEGORIES[q.category] ?? q.category}</span>
		{#if featured}<span class="chip hot">Featured</span>{/if}
	</div>

	<!-- The whole card is clickable via the title link's ::after overlay. -->
	<h3><a href="/q/{q.slug}">{q.title}</a></h3>

	<div class="reading">
		{#if q.status === 'resolved'}
			<span class="outcome {q.resolution === 'yes' ? 'outcome-yes' : 'outcome-no'}">{q.resolution === 'yes' ? '✓ Resolved YES' : '✗ Resolved NO'}</span>
		{:else if q.status === 'annulled'}
			<span class="muted small">Annulled — not scored</span>
		{:else if p !== null}
			<div class="prob">
				<span class="big num">{pct(p)}</span>
				<span class="xs muted">chance, says the community</span>
			</div>
			{#if q.spark.length > 1}<span class="spark"><Sparkline points={q.spark} width={112} height={30} /></span>{/if}
		{:else}
			<span class="small muted">Needs 3 forecasters for a community forecast</span>
		{/if}
	</div>
	{#if p !== null && (q.status === 'open' || q.status === 'closed')}
		<div class="bar" aria-hidden="true"><span style="width: {Math.round(p * 100)}%"></span></div>
	{/if}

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
</article>

<style>
	.card {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--s3);
		padding: var(--s5);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-sm);
		transition:
			box-shadow 0.18s,
			transform 0.18s,
			border-color 0.18s;
	}
	.card:hover {
		box-shadow: var(--shadow-lift);
		transform: translateY(-2px);
		border-color: var(--line-strong);
	}
	.card:focus-within {
		border-color: var(--text);
	}
	.featured {
		border-top: 3px solid var(--brand);
	}
	.meta {
		display: flex;
		gap: var(--s1);
		flex-wrap: wrap;
	}
	.chip.hot {
		border-color: transparent;
		background: var(--accent-soft);
		color: var(--accent);
		font-weight: 600;
	}
	h3 {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 650;
		line-height: 1.35;
		flex: 1;
	}
	h3 a {
		text-decoration: none;
	}
	h3 a::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
	}
	h3 a:focus-visible {
		outline: none;
	}
	.card:has(h3 a:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.reading {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--s3);
		min-height: 2.6rem;
	}
	.prob {
		display: flex;
		flex-direction: column;
	}
	.big {
		font-size: 2rem;
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1;
	}
	.outcome {
		font-weight: 700;
	}
	.spark {
		line-height: 0;
		opacity: 0.9;
	}
	.bar {
		height: 6px;
		border-radius: 999px;
		background: #eee9df;
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, #ff7a7a, var(--brand));
	}
	.foot {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
		padding-top: var(--s3);
		border-top: 1px solid var(--line);
	}
</style>
