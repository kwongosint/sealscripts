<script lang="ts">
	import { api, errorMessage, qs, type QuestionCard as Card } from '#lib/api.ts';
	import QuestionCard from '#lib/QuestionCard.svelte';
	import Icon from '#lib/Icon.svelte';
	import { REGIONS, CATEGORIES, relativeClose } from '#lib/format.ts';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { onMount, untrack } from 'svelte';

	const STATUSES: Record<string, string> = { open: 'Open', closed: 'Closed', resolved: 'Resolved', all: 'All' };
	type Page = { items: Card[]; next_cursor: string | null };

	let region = $state(page.url.searchParams.get('region') ?? '');
	let category = $state(page.url.searchParams.get('category') ?? '');
	let status = $state(page.url.searchParams.get('status') ?? 'open');

	let hero = $state<Card[]>([]);
	let heroReady = $state(false);
	let heroIdx = $state(0);
	let questions = $state<Card[]>([]);
	let cursor = $state<string | null>(null);
	let loading = $state(true);
	let loadingMore = $state(false);
	let error = $state('');
	let seq = 0;

	// The hero shows featured questions; with none featured, the busiest open ones.
	onMount(async () => {
		try {
			let pool = (await api<Page>('/api/questions?featured=1&status=open')).items;
			if (!pool.length) {
				pool = (await api<Page>('/api/questions?status=open')).items.slice().sort((a, b) => b.n_forecasters - a.n_forecasters);
			}
			hero = pool.slice(0, 5);
		} catch {
			hero = [];
		} finally {
			heroReady = true;
		}
	});

	// Called from the effect below with plain values, so the effect depends only on
	// the filters (reading `questions` in it would re-run it forever).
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

	const h = $derived(hero[heroIdx] ?? null);
	const two = (n: number) => String(n).padStart(2, '0');
	const step = (d: number) => (heroIdx = (heroIdx + d + hero.length) % hero.length);
	const filtered = $derived(!!(region || category));
</script>

<svelte:head>
	<title>Sealscripts Signals</title>
</svelte:head>

<h1 class="visually-hidden">Sealscripts Signals</h1>

<section class="hero" aria-label="Featured forecast" aria-live="polite">
	<div class="glow" aria-hidden="true"></div>

	<div class="hero-top">
		{#if hero.length > 1}
			<div class="pager">
				<button onclick={() => step(-1)} aria-label="Previous question"><Icon name="arrow-left" size={18} /></button>
				<span class="mono num">{two(heroIdx + 1)} <span class="dim">/ {two(hero.length)}</span></span>
				<button onclick={() => step(1)} aria-label="Next question"><Icon name="arrow-right" size={18} /></button>
			</div>
		{/if}
	</div>

	<div class="hero-main">
		{#if h}
			{#key h.id}
				<p class="giant num" aria-hidden="true">
					{#if h.community_p !== null}{Math.round(h.community_p * 100)}<span>%</span>{:else}—{/if}
				</p>
				<h2 class="hero-q"><a href="/q/{h.slug}">{h.title}</a></h2>
				<p class="meta-caps hero-meta">
					{#if h.community_p !== null}
						Community forecast · <span class="num">{h.n_forecasters}</span> forecasters
					{:else}
						<span class="num">{h.n_forecasters}</span> of 3 forecasters needed for a community number
					{/if}
					· {REGIONS[h.region] ?? h.region} · {relativeClose(h.close_time)}
				</p>
			{/key}
		{:else if heroReady}
			<p class="giant wordmark" aria-hidden="true">/signals</p>
		{/if}
	</div>

	<div class="hero-foot">
		<a class="down" href="#questions"><Icon name="arrow-down" size={16} /> All questions</a>
		{#if h}<a class="rule-link" href="/q/{h.slug}#forecast">Make your forecast <Icon name="arrow-up-right" size={18} /></a>{/if}
	</div>
</section>

<section id="questions" class="questions" aria-labelledby="list-h">
	<div class="list-head">
		<h2 id="list-h" class="kicker">{STATUSES[status] ?? 'All'} questions</h2>
	</div>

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
	{:else if questions.length === 0}
		<div class="empty">
			<p class="empty-big">No {status === 'all' ? '' : STATUSES[status]?.toLowerCase() + ' '}questions</p>
			{#if filtered}<p class="muted">None match these filters.</p>{/if}
			{#if filtered}<button class="btn secondary" onclick={() => ((region = ''), (category = ''))}>Clear filters</button>{/if}
		</div>
	{:else}
		<div class="gallery" aria-busy={loading}>
			{#each questions as q (q.id)}
				<QuestionCard {q} />
			{/each}
		</div>
		{#if cursor}
			<p class="more"><button class="btn secondary" onclick={more} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'More questions'}</button></p>
		{/if}
	{/if}
</section>

<style>
	/* Hero: full-bleed, near full-screen, one live number. */
	.hero {
		position: relative;
		width: 100vw;
		margin-left: calc(50% - 50vw);
		margin-top: calc(-1 * var(--s7));
		min-height: clamp(34rem, calc(100svh - var(--header-h)), 60rem);
		padding: var(--s5) var(--gutter) var(--s7);
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: var(--s5);
	}
	.glow {
		position: absolute;
		inset: 0;
		background: radial-gradient(circle at 50% 45%, #1c1c1c 0%, #050505 65%);
		pointer-events: none;
	}
	.hero > :not(.glow) {
		position: relative;
	}
	.hero-top,
	.hero-foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--s4);
		flex-wrap: wrap;
	}
	.hero-top {
		justify-content: flex-end;
		min-height: 40px;
	}
	.pager {
		display: flex;
		align-items: center;
		gap: var(--s3);
		font-size: var(--fs-xs);
		letter-spacing: 0.1em;
	}
	.pager button {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: var(--radius);
		border: 1px solid var(--line-strong);
		background: none;
		color: #fff;
		cursor: pointer;
		transition: background 0.3s, color 0.3s;
	}
	.pager button:hover {
		background: #fff;
		color: #000;
	}
	.hero-main {
		text-align: center;
		max-width: 64rem;
		margin: 0 auto;
		animation: rise 0.6s cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.giant {
		margin: 0 0 var(--s4);
		font-size: min(30vw, 44svh, 24rem);
		font-weight: 700;
		line-height: 0.82;
		letter-spacing: -0.07em;
		color: #fff;
		animation: rise 0.6s cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.giant span {
		font-size: 0.42em;
		letter-spacing: -0.03em;
		color: var(--brand);
		vertical-align: 0.95em;
		margin-left: 0.02em;
	}
	.giant.wordmark {
		font-size: min(15vw, 13rem);
		line-height: 1;
		letter-spacing: -0.05em;
		padding-bottom: 0.22em; /* room for the g descender */
	}
	.hero-q {
		font-size: clamp(1.35rem, 2.6vw, 2.25rem);
		font-weight: 500;
		line-height: 1.15;
		letter-spacing: -0.03em;
		max-width: 40ch;
		margin: 0 auto var(--s4);
	}
	.hero-q a {
		color: #fff;
		text-decoration: none;
	}
	.hero-q a:hover {
		color: var(--brand);
	}
	.hero-meta {
		margin: 0;
	}
	.down {
		display: inline-flex;
		align-items: center;
		gap: var(--s2);
		color: #888;
		font-size: var(--fs-sm);
		text-decoration: none;
	}
	.down:hover {
		color: #fff;
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(14px);
		}
	}

	/* Question gallery */
	.questions {
		padding-top: var(--s8);
	}
	.list-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: var(--s4);
		padding-bottom: var(--s5);
		margin-bottom: var(--s5);
		border-bottom: 1px solid var(--line);
	}
	.kicker {
		margin: 0;
		font-size: var(--fs-xl);
		font-weight: 600;
		letter-spacing: -0.03em;
		line-height: 1.1;
		color: #fff;
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s3);
		flex-wrap: wrap;
		margin-bottom: var(--s7);
	}
	.selects {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
	.selects select {
		width: auto;
		min-width: 11rem;
	}
	.gallery {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		column-gap: clamp(2rem, 5vw, 4.5rem);
		row-gap: var(--s8);
	}
	/* Editorial stagger: the right column sits lower. */
	.gallery > :global(:nth-child(even)) {
		margin-top: var(--s8);
	}
	@media (max-width: 860px) {
		.gallery {
			grid-template-columns: minmax(0, 1fr);
			row-gap: var(--s7);
		}
		.gallery > :global(:nth-child(even)) {
			margin-top: 0;
		}
	}
	.empty {
		padding: var(--s8) 0;
		text-align: center;
	}
	.empty-big {
		font-size: clamp(2.5rem, 6vw, 4.5rem);
		font-weight: 600;
		letter-spacing: -0.05em;
		line-height: 1;
		color: #fff;
		margin-bottom: var(--s4);
	}
	.more {
		text-align: center;
		margin-top: var(--s8);
	}

	@media (max-width: 640px) {
		.hero {
			min-height: 0;
			margin-top: calc(-1 * var(--s6));
			padding: var(--s4) var(--gutter) var(--s5);
			gap: var(--s6);
		}
		.hero-main {
			padding: var(--s4) 0;
		}
		.questions {
			padding-top: var(--s7);
		}
		.toolbar {
			margin-bottom: var(--s6);
		}
		.list-head {
			margin-bottom: var(--s4);
		}
		.giant {
			font-size: min(44vw, 38svh);
		}
		.tabs {
			width: 100%;
		}
		.tabs button {
			flex: 1;
			padding: 0.45rem 0.4rem;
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
