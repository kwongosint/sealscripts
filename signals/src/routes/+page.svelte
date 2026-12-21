<script lang="ts">
	import { api, errorMessage, qs, type QuestionCard as Card } from '#lib/api.ts';
	import QuestionCard from '#lib/QuestionCard.svelte';
	import { REGIONS, CATEGORIES } from '#lib/format.ts';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { onMount, untrack } from 'svelte';

	const STATUSES: Record<string, string> = { open: 'Open', closed: 'Closed', resolved: 'Resolved', all: 'All' };
	type Page = { items: Card[]; next_cursor: string | null };

	let region = $state(page.url.searchParams.get('region') ?? '');
	let category = $state(page.url.searchParams.get('category') ?? '');
	let status = $state(page.url.searchParams.get('status') ?? 'open');

	let featured = $state<Card[]>([]);
	let questions = $state<Card[]>([]);
	let cursor = $state<string | null>(null);
	let loading = $state(true);
	let loadingMore = $state(false);
	let error = $state('');
	let seq = 0;

	// Featured questions: loaded once, independent of the filters.
	onMount(async () => {
		try {
			featured = (await api<Page>('/api/questions?featured=1&status=open')).items.slice(0, 3);
		} catch {
			featured = [];
		}
	});

	// Called from the effect below with plain values, so the effect depends only on
	// the filters (reading `questions`/`featured` in it would re-run it forever).
	async function load(f: { status: string; region: string; category: string }) {
		const mine = ++seq;
		loading = true;
		error = '';
		try {
			const list = await api<Page>(`/api/questions${qs(f)}`);
			if (mine !== seq) return;
			questions = list.items;
			cursor = list.next_cursor;
		} catch (e) {
			if (mine === seq) error = errorMessage(e);
		} finally {
			if (mine === seq) loading = false;
		}
	}

	async function more() {
		if (!cursor) return;
		loadingMore = true;
		try {
			const next = await api<Page>(`/api/questions${qs({ status, region, category, cursor })}`);
			questions = [...questions, ...next.items];
			cursor = next.next_cursor;
		} catch (e) {
			error = errorMessage(e);
		} finally {
			loadingMore = false;
		}
	}

	$effect(() => {
		const f = { status, region, category };
		const params = new URLSearchParams();
		if (f.region) params.set('region', f.region);
		if (f.category) params.set('category', f.category);
		if (f.status !== 'open') params.set('status', f.status);
		const q = params.toString();
		const target = q ? `/?${q}` : '/';
		untrack(() => {
			if (target !== location.pathname + location.search) replaceState(target, {});
			load(f);
		});
	});

	const showFeatured = $derived(featured.length > 0 && !region && !category && status === 'open');
	// Don't list featured questions twice.
	const listed = $derived.by(() => {
		if (!showFeatured) return questions;
		const ids = new Set(featured.map((q) => q.id));
		return questions.filter((q) => !ids.has(q.id));
	});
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
				<QuestionCard {q} />
			{/each}
		</div>
	</section>
{/if}

<section aria-labelledby="list-h">
	<div class="list-head">
		<h2 id="list-h" class="section-h">{showFeatured ? 'More open questions' : `${STATUSES[status] ?? 'All'} questions`}</h2>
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
	{:else if listed.length === 0}
		<p class="muted">{questions.length ? 'All open questions are featured above.' : 'No questions match these filters yet.'}</p>
	{:else}
		<div class="list" aria-busy={loading}>
			{#each listed as q (q.id)}
				<QuestionCard {q} />
			{/each}
		</div>
		{#if cursor}
			<p class="more"><button class="btn secondary" onclick={more} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'More questions'}</button></p>
		{/if}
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
	.more {
		text-align: center;
		margin-top: var(--s5);
	}
	@media (max-width: 560px) {
		.filters,
		.filters > div,
		.filters select {
			width: 100%;
		}
	}
</style>
