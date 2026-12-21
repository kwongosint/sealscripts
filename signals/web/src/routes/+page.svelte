<script lang="ts">
	import { pb, fetchCards, errorMessage, type Question, type Card } from '#lib/pb.ts';
	import QuestionCard from '#lib/QuestionCard.svelte';
	import { REGIONS, CATEGORIES } from '#lib/format.ts';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';

	const STATUSES: Record<string, string> = { open: 'Open', closed: 'Closed', resolved: 'Resolved', all: 'All' };

	let region = $state(page.url.searchParams.get('region') ?? '');
	let category = $state(page.url.searchParams.get('category') ?? '');
	let status = $state(page.url.searchParams.get('status') ?? 'open');

	let featured = $state<Question[]>([]);
	let questions = $state<Question[]>([]);
	let cards = $state<Record<string, Card>>({});
	let loading = $state(true);
	let error = $state('');

	function filterString() {
		const parts: string[] = [];
		if (status === 'closed') parts.push('status = "closed"');
		else if (status === 'resolved') parts.push('(status = "resolved" || status = "annulled")');
		else if (status === 'open') parts.push('status = "open"');
		if (region) parts.push(pb.filter('region = {:r}', { r: region }));
		if (category) parts.push(pb.filter('category = {:c}', { c: category }));
		return parts.join(' && ');
	}

	async function load() {
		loading = true;
		error = '';
		try {
			const sort = status === 'open' ? 'close_time' : '-close_time';
			const [list, feat] = await Promise.all([
				pb.collection('questions').getList<Question>(1, 100, { filter: filterString(), sort }),
				pb.collection('questions').getList<Question>(1, 3, { filter: 'featured = true && status = "open"', sort: 'close_time' })
			]);
			questions = list.items;
			featured = feat.items;
			const ids = Array.from(new Set([...list.items, ...feat.items].map((q) => q.id)));
			cards = await fetchCards(ids);
		} catch (e) {
			error = errorMessage(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		const params = new URLSearchParams();
		if (region) params.set('region', region);
		if (category) params.set('category', category);
		if (status !== 'open') params.set('status', status);
		const qs = params.toString();
		const target = qs ? `/?${qs}` : '/';
		if (target !== location.pathname + location.search) replaceState(target, {});
		load();
	});

	const showFeatured = $derived(featured.length > 0 && !region && !category && status === 'open');
</script>

<svelte:head>
	<title>Sealscripts Signals — forecasts on China and Southeast Asia</title>
</svelte:head>

<section class="intro">
	<h1>What happens next in China and Southeast Asia's economies?</h1>
	<p class="muted lede">
		Forecast trade, markets and business questions. Every question resolves against a named official source, and every
		forecaster builds a public track record.
	</p>
</section>

{#if showFeatured}
	<section aria-labelledby="featured-h" class="featured">
		<h2 id="featured-h" class="section-h">Featured</h2>
		<div class="featured-grid">
			{#each featured as q (q.id)}
				<QuestionCard {q} card={cards[q.id]} />
			{/each}
		</div>
	</section>
{/if}

<section aria-labelledby="list-h">
	<div class="list-head">
		<h2 id="list-h" class="section-h">{STATUSES[status] ?? 'All'} questions</h2>
		<form class="filters" onsubmit={(e) => e.preventDefault()} aria-label="Filter questions">
			<div>
				<label for="f-status" class="visually-hidden">Status</label>
				<select id="f-status" bind:value={status}>
					{#each Object.entries(STATUSES) as [v, l]}<option value={v}>{l}</option>{/each}
				</select>
			</div>
			<div>
				<label for="f-region" class="visually-hidden">Region</label>
				<select id="f-region" bind:value={region}>
					<option value="">All regions</option>
					{#each Object.entries(REGIONS) as [v, l]}<option value={v}>{l}</option>{/each}
				</select>
			</div>
			<div>
				<label for="f-category" class="visually-hidden">Category</label>
				<select id="f-category" bind:value={category}>
					<option value="">All categories</option>
					{#each Object.entries(CATEGORIES) as [v, l]}<option value={v}>{l}</option>{/each}
				</select>
			</div>
		</form>
	</div>

	{#if error}
		<div class="alert error" role="alert">{error}</div>
	{:else if loading && questions.length === 0}
		<p class="muted">Loading questions…</p>
	{:else if questions.length === 0}
		<p class="muted">No questions match these filters yet.</p>
	{:else}
		<div class="list" aria-busy={loading}>
			{#each questions as q (q.id)}
				<QuestionCard {q} card={cards[q.id]} />
			{/each}
		</div>
	{/if}
</section>

<style>
	.intro {
		max-width: 44rem;
		margin-bottom: var(--s6);
	}
	.intro h1 {
		font-size: clamp(1.6rem, 4vw, 2.25rem);
	}
	.lede {
		font-size: 1.05rem;
	}
	.section-h {
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--text-muted);
		margin: 0;
	}
	.featured {
		margin-bottom: var(--s6);
	}
	.featured-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
		column-gap: var(--s5);
		border-top: 2px solid var(--text);
	}
	.list-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s4);
		flex-wrap: wrap;
		padding-bottom: var(--s3);
		border-bottom: 2px solid var(--text);
	}
	.filters {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
	.filters select {
		width: auto;
		min-width: 9rem;
		font-size: var(--fs-sm);
	}
	@media (max-width: 560px) {
		.filters,
		.filters > div,
		.filters select {
			width: 100%;
		}
	}
</style>
