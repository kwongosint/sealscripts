<script lang="ts">
	// One question as a row in a ruled list: figure, title and meta, trend.
	import type { QuestionCard } from './api.ts';
	import Sparkline from './Sparkline.svelte';
	import { REGIONS, CATEGORIES, relativeClose } from './format.ts';

	let { q }: { q: QuestionCard } = $props();
	const p = $derived(q.community_p);
	const live = $derived(q.status === 'open' || q.status === 'closed');
</script>

<article class="row">
	<div class="figure-col">
		{#if q.status === 'resolved'}
			<span class="figure {q.resolution === 'yes' ? 'outcome-yes' : 'outcome-no'}">{q.resolution === 'yes' ? 'YES' : 'NO'}</span>
		{:else if q.status === 'annulled'}
			<span class="figure dim">VOID</span>
		{:else if p !== null}
			<span class="figure num">{Math.round(p * 100)}<span class="unit">%</span></span>
		{:else}
			<span class="meta-caps none">No crowd<br />yet</span>
		{/if}
	</div>

	<div class="main">
		<p class="meta-caps where">
			{REGIONS[q.region] ?? q.region} / {CATEGORIES[q.category] ?? q.category}{#if q.featured}{' · '}<span class="hot">Featured</span>{/if}
		</p>
		<!-- The whole row is clickable via the title link's ::after overlay. -->
		<h3><a href="/q/{q.slug}">{q.title}</a></h3>
		<p class="meta-caps">
			<span class="num">{q.n_forecasters}</span> forecaster{q.n_forecasters === 1 ? '' : 's'}
			·
			{#if q.status === 'open'}{relativeClose(q.close_time)}{:else if q.status === 'closed'}Closed, awaiting resolution{:else if q.status === 'resolved'}Resolved{:else}Annulled, not scored{/if}
		</p>
	</div>

	<div class="trend" aria-hidden="true">
		{#if live && q.spark.length > 1}<Sparkline points={q.spark} width={160} height={48} fluid />{/if}
	</div>
</article>

<style>
	.row {
		position: relative;
		display: grid;
		grid-template-columns: 8.5rem minmax(0, 1fr) 10rem;
		gap: var(--s6);
		align-items: center;
		padding: var(--s5) 0;
		border-bottom: 1px solid var(--line);
	}
	.figure {
		font-size: clamp(2.5rem, 4.5vw, 3.75rem);
		font-weight: 600;
		line-height: 0.9;
		letter-spacing: -0.06em;
		color: #fff;
	}
	.figure.dim {
		color: var(--text-ghost);
	}
	.unit {
		font-size: 0.5em;
		letter-spacing: -0.02em;
		margin-left: 0.04em;
		color: var(--text-dim);
	}
	.none {
		color: var(--text-dim);
	}
	.main .meta-caps {
		margin: 0;
	}
	.where {
		margin-bottom: var(--s2) !important;
	}
	.hot {
		color: var(--brand);
	}
	h3 {
		font-size: clamp(1.15rem, 1.7vw, 1.45rem);
		font-weight: 600;
		line-height: 1.2;
		letter-spacing: -0.025em;
		margin: 0 0 var(--s2);
		max-width: 46rem;
	}
	h3 a {
		color: #fff;
		text-decoration: none;
		transition: color 0.2s;
	}
	h3 a::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	.row:hover h3 a {
		color: var(--brand);
	}
	h3 a:focus-visible {
		outline: none;
	}
	.row:has(h3 a:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 4px;
	}
	.trend {
		height: 48px;
		opacity: 0.6;
		transition: opacity 0.3s;
	}
	.row:hover .trend {
		opacity: 1;
	}
	@media (max-width: 760px) {
		.row {
			grid-template-columns: 4.75rem minmax(0, 1fr);
			gap: var(--s4);
			align-items: start;
		}
		.figure {
			font-size: 2.25rem;
		}
		.trend {
			display: none;
		}
	}
</style>
