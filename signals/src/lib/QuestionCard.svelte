<script lang="ts">
	import type { QuestionCard } from './api.ts';
	import Sparkline from './Sparkline.svelte';
	import Icon from './Icon.svelte';
	import { REGIONS, CATEGORIES } from './format.ts';

	let { q }: { q: QuestionCard } = $props();
	const p = $derived(q.community_p);
	const live = $derived(q.status === 'open' || q.status === 'closed');
</script>

<article class="card">
	<div class="frame">
		<div class="tags">
			<span class="chip">{REGIONS[q.region] ?? q.region}</span>
			<span class="chip">{CATEGORIES[q.category] ?? q.category}</span>
			{#if q.featured}<span class="chip hot">Featured</span>{/if}
		</div>

		{#if live && q.spark.length > 1}
			<div class="spark"><Sparkline points={q.spark} width={240} height={120} bars={18} fluid /></div>
		{/if}

		<div class="reading">
			{#if q.status === 'resolved'}
				<span class="figure {q.resolution === 'yes' ? 'outcome-yes' : 'outcome-no'}">{q.resolution === 'yes' ? 'YES' : 'NO'}</span>
			{:else if q.status === 'annulled'}
				<span class="figure">VOID</span>
			{:else if p !== null}
				<span class="figure num">{Math.round(p * 100)}<span class="unit">%</span></span>
			{:else}
				<span class="figure none">{q.n_forecasters ? `${q.n_forecasters} of 3 forecasters` : 'No forecasts yet'}</span>
			{/if}
		</div>
		{#if live && p !== null}
			<div class="rule" aria-hidden="true"><span style="width: {Math.round(p * 100)}%"></span></div>
		{/if}
	</div>

	<div class="below">
		<div>
			<!-- The whole card is clickable via the title link's ::after overlay. -->
			<h3><a href="/q/{q.slug}">{q.title}</a></h3>
		</div>
		<span class="go" aria-hidden="true"><Icon name="arrow-up-right" size={22} /></span>
	</div>
</article>

<style>
	.card {
		position: relative;
		cursor: pointer;
	}
	.frame {
		position: relative;
		aspect-ratio: 16 / 10;
		background: var(--surface);
		border-radius: 4px;
		overflow: hidden;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: var(--s5);
		transition: background 0.5s;
	}
	.card:hover .frame {
		background: var(--surface-2);
	}
	.tags {
		position: relative;
		z-index: 1;
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
	.chip {
		padding: 0.3rem 0.75rem;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: var(--raise);
		font-size: var(--fs-sm);
		color: var(--text);
	}
	.chip.hot {
		background: var(--brand);
		border-color: var(--brand);
		color: #000;
	}
	/* Bar history in the lower right, clear of the big figure. */
	.spark {
		position: absolute;
		left: 48%;
		right: var(--s5);
		top: 34%;
		bottom: var(--s5);
		opacity: 0.8;
		transition:
			opacity 0.5s,
			transform 0.5s;
		transform-origin: 50% 100%;
	}
	.card:hover .spark {
		opacity: 1;
		transform: scaleY(1.04);
	}
	.reading {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: baseline;
		gap: var(--s4);
		flex-wrap: wrap;
	}
	.figure {
		font-size: clamp(3.5rem, 7vw, 5.5rem);
		font-weight: 600;
		line-height: 0.85;
		letter-spacing: -0.06em;
		color: #fff;
	}
	.figure.none {
		font-size: var(--fs-xl);
		letter-spacing: -0.03em;
		line-height: 1.1;
	}
	.unit {
		font-size: 0.5em;
		letter-spacing: -0.02em;
		margin-left: 0.04em;
		color: var(--brand);
	}
	.rule {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 3px;
		background: var(--line);
	}
	.rule span {
		display: block;
		height: 100%;
		background: var(--brand);
	}
	.below {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: var(--s5);
		margin-top: var(--s5);
	}
	h3 {
		font-size: clamp(1.25rem, 1.9vw, 1.6rem);
		font-weight: 600;
		line-height: 1.15;
		letter-spacing: -0.03em;
		margin: 0;
		transition: color 0.2s;
	}
	h3 a {
		color: #fff;
		text-decoration: none;
	}
	h3 a::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	.card:hover h3 a {
		color: var(--brand);
	}
	h3 a:focus-visible {
		outline: none;
	}
	.card:has(h3 a:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 6px;
		border-radius: 6px;
	}
	.go {
		flex: none;
		display: grid;
		place-items: center;
		width: 50px;
		height: 50px;
		border-radius: 50%;
		border: 1px solid var(--line-strong);
		color: #fff;
		transition:
			background 0.3s,
			color 0.3s,
			border-color 0.3s;
	}
	.card:hover .go {
		background: var(--brand);
		border-color: transparent;
		color: #000;
	}
	@media (max-width: 640px) {
		.go {
			width: 42px;
			height: 42px;
		}
	}
</style>
