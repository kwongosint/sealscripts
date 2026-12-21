<script lang="ts">
	import { api, errorMessage, qs, type QuestionCard as Card } from '#lib/api.ts';
	import QuestionCard from '#lib/QuestionCard.svelte';
	import { REGIONS, CATEGORIES } from '#lib/format.ts';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import { auth } from '#lib/auth.svelte.ts';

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

<section class="hero band">
	<img class="hero-mark" src="/logo.svg" alt="" aria-hidden="true" />
	<div class="hero-inner">
		<p class="eyebrow">Sealscripts Signals</p>
		<h1>What happens next in China and Southeast Asia's economies?</h1>
		<p class="lede">
			Forecast trade, markets and business questions. Every question resolves against a named official source, and every
			forecaster builds a public track record.
		</p>
		<ol class="steps">
			<li><span>1</span>Pick a question</li>
			<li><span>2</span>Give your probability</li>
			<li><span>3</span>Get scored when it resolves</li>
		</ol>
		{#if auth.loaded && !auth.user}
			<p class="cta"><a class="btn" href="/login">Start forecasting — it's free</a> <a class="how" href="/about">How scoring works →</a></p>
		{/if}
	</div>
</section>

{#if showFeatured}
	<section aria-labelledby="featured-h" class="featured">
		<h2 id="featured-h" class="section-h">Featured</h2>
		<div class="grid">
			{#each featured as q (q.id)}
				<QuestionCard {q} featured />
			{/each}
		</div>
	</section>
{/if}

<section aria-labelledby="list-h">
	<h2 id="list-h" class="section-h">{showFeatured ? 'More open questions' : `${STATUSES[status] ?? 'All'} questions`}</h2>
	<div class="toolbar" role="group" aria-label="Filter questions">
		<div class="tabs" role="group" aria-label="Status">
			{#each Object.entries(STATUSES) as [v, l]}
				<button type="button" aria-pressed={status === v} onclick={() => (status = v)}>{l}</button>
			{/each}
		</div>
		<div class="selects">
			<label for="f-region" class="visually-hidden">Region</label>
			<select id="f-region" bind:value={region}>
				<option value="">All regions</option>
				{#each Object.entries(REGIONS) as [v, l]}<option value={v}>{l}</option>{/each}
			</select>
			<label for="f-category" class="visually-hidden">Category</label>
			<select id="f-category" bind:value={category}>
				<option value="">All categories</option>
				{#each Object.entries(CATEGORIES) as [v, l]}<option value={v}>{l}</option>{/each}
			</select>
		</div>
	</div>

	{#if error}
		<div class="alert error" role="alert">{error}</div>
	{:else if loading && questions.length === 0}
		<p class="muted">Loading questions…</p>
	{:else if listed.length === 0}
		<div class="empty panel">
			<p>{questions.length ? 'All open questions are featured above.' : 'No questions match these filters yet.'}</p>
			{#if region || category}<button class="btn secondary" onclick={() => ((region = ''), (category = ''))}>Clear filters</button>{/if}
		</div>
	{:else}
		<div class="grid" aria-busy={loading}>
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
	.hero {
		position: relative;
		margin-top: calc(-1 * var(--s6));
		margin-bottom: var(--s6);
		padding: var(--s7) 0;
	}
	.hero-inner {
		position: relative;
		max-width: 44rem;
	}
	.hero-mark {
		position: absolute;
		right: -4rem;
		top: 50%;
		width: 26rem;
		transform: translateY(-50%) rotate(-8deg);
		opacity: 0.16;
		pointer-events: none;
	}
	.eyebrow {
		color: var(--brand);
		font-size: var(--fs-xs);
		font-weight: 700;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		margin-bottom: var(--s3);
	}
	.hero h1 {
		font-size: clamp(1.9rem, 4.6vw, 3rem);
		letter-spacing: -0.03em;
		line-height: 1.1;
		color: #fff;
		margin-bottom: var(--s4);
	}
	.lede {
		font-size: 1.1rem;
		color: var(--ink-muted);
		margin-bottom: var(--s5);
	}
	.steps {
		list-style: none;
		padding: 0;
		margin: 0 0 var(--s5);
		display: flex;
		flex-wrap: wrap;
		gap: var(--s2) var(--s5);
		font-size: var(--fs-sm);
		color: var(--ink-text);
	}
	.steps li {
		display: inline-flex;
		align-items: center;
		gap: var(--s2);
	}
	.steps span {
		display: inline-grid;
		place-items: center;
		width: 1.6rem;
		height: 1.6rem;
		border-radius: 50%;
		background: rgb(255 49 49 / 0.18);
		color: var(--brand);
		font-weight: 700;
		font-size: var(--fs-xs);
	}
	.cta {
		display: flex;
		align-items: center;
		gap: var(--s4);
		flex-wrap: wrap;
		margin: 0;
	}
	.cta .how {
		color: var(--ink-text);
		text-decoration-color: rgb(255 255 255 / 0.3);
	}
	.cta .how:hover {
		color: #fff;
	}
	.section-h {
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--text-muted);
		margin: 0 0 var(--s3);
	}
	.featured {
		margin-bottom: var(--s6);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr));
		gap: var(--s4);
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s3);
		flex-wrap: wrap;
		margin-bottom: var(--s4);
	}
	.selects {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
	.selects select {
		width: auto;
		min-width: 10rem;
		font-size: var(--fs-sm);
		border-radius: 999px;
		padding-left: var(--s4);
	}
	.empty {
		text-align: center;
		padding: var(--s6);
	}
	.more {
		text-align: center;
		margin-top: var(--s5);
	}
	@media (max-width: 640px) {
		.hero {
			padding: var(--s6) 0;
		}
		.hero-mark {
			width: 11rem;
			right: -3.5rem;
			top: auto;
			bottom: -2.5rem;
			transform: rotate(-8deg);
			opacity: 0.12;
		}
		.tabs {
			width: 100%;
			overflow-x: auto;
		}
		.tabs button {
			flex: 1;
			padding: 0.45rem 0.6rem;
		}
		.selects,
		.selects select {
			width: 100%;
		}
		.selects select {
			flex: 1;
			min-width: 0;
		}
	}
</style>
