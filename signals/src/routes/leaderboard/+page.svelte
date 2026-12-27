<script lang="ts">
	import { api, errorMessage, qs } from '#lib/api.ts';
	import { REGIONS, CATEGORIES, num, signed, pct, fmtMonth } from '#lib/format.ts';
	import FounderNote from '#lib/FounderNote.svelte';

	type Entry = {
		user_id: string;
		username: string;
		display_name: string | null;
		rank?: number;
		n_resolved: number;
		mean_brier: number;
		mean_relative: number;
		mean_coverage: number;
		rank_score: number;
	};
	type Founder = { username: string; display_name: string | null } | null;
	type Monthly = { month: string; current: boolean; final: boolean; min_resolved: number; n_questions: number; items: Entry[]; months: string[]; founder: Founder };

	// Monthly standings are the default view; the all-time board keeps its region/category filters.
	let view = $state<'month' | 'all'>('month');
	let month = $state('');
	let region = $state('');
	let category = $state('');
	let entries = $state<Entry[]>([]);
	let minResolved = $state(5);
	let founder = $state<Founder>(null);
	let monthly = $state<Monthly | null>(null);
	let loading = $state(true);
	let error = $state('');

	async function load() {
		loading = true;
		error = '';
		try {
			if (view === 'month') {
				const res = await api<Monthly>(`/api/leaderboard/monthly${qs({ month })}`);
				monthly = res;
				entries = res.items;
				minResolved = res.min_resolved;
				founder = res.founder;
			} else {
				const res = await api<{ items: Entry[]; min_resolved: number; founder: Founder }>(`/api/leaderboard${qs({ region, category })}`);
				entries = res.items;
				minResolved = res.min_resolved;
				founder = res.founder;
			}
		} catch (e) {
			error = errorMessage(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void view;
		void month;
		void region;
		void category;
		load();
	});

	const monthName = $derived(monthly ? fmtMonth(monthly.month) : '');
	const questionsWord = $derived(monthly?.n_questions === 1 ? 'question' : 'questions');
</script>

<svelte:head><title>Leaderboard — Sealscripts Signals</title></svelte:head>

<header class="page-head">
<h1>Leaderboard</h1>
</header>

<div class="toolbar">
	<div class="tabs" role="group" aria-label="Period">
		<button type="button" aria-pressed={view === 'month'} onclick={() => (view = 'month')}>Monthly</button>
		<button type="button" aria-pressed={view === 'all'} onclick={() => (view = 'all')}>All time</button>
	</div>
	{#if view === 'month'}
		{#if monthly && monthly.months.length > 1}
			<div>
				<label for="lb-month" class="visually-hidden">Month</label>
				<select id="lb-month" value={monthly.month} onchange={(e) => (month = e.currentTarget.value)}>
					{#each monthly.months as m}<option value={m}>{fmtMonth(m)}</option>{/each}
				</select>
			</div>
		{/if}
	{:else}
		<form class="filters" onsubmit={(e) => e.preventDefault()} aria-label="Filter leaderboard">
			<div>
				<label for="lb-region" class="visually-hidden">Region</label>
				<select id="lb-region" bind:value={region}>
					<option value="">All regions</option>
					{#each Object.entries(REGIONS) as [v, l]}<option value={v}>{l}</option>{/each}
				</select>
			</div>
			<div>
				<label for="lb-cat" class="visually-hidden">Category</label>
				<select id="lb-cat" bind:value={category}>
					<option value="">All categories</option>
					{#each Object.entries(CATEGORIES) as [v, l]}<option value={v}>{l}</option>{/each}
				</select>
			</div>
		</form>
	{/if}
</div>

{#if view === 'month' && monthly && !error}
	<h2 class="label month-h">{monthName}{monthly.final ? ' final standings' : ' standings so far'}</h2>
	<p class="month-status">
		{#if monthly.final}
			{monthly.n_questions} {questionsWord} resolved this month. These standings are final.
		{:else if monthly.current}
			{monthly.n_questions} {questionsWord} resolved so far. Forecasters with at least {monthly.min_resolved} of them are ranked, and
			the standings update as questions resolve. They become final once the month ends.
		{:else}
			{monthly.n_questions} {questionsWord} resolved this month. The standings become final once every one is scored.
		{/if}
	</p>
{/if}

{#if error}
	<div class="alert error" role="alert">{error}</div>
{:else if loading && !entries.length}
	<p>Loading…</p>
{:else if !entries.length}
	<p class="empty">
		{#if view === 'month' && monthly?.final}Nobody had {minResolved} resolved questions in {monthName}.{:else if view === 'month'}Nobody has {minResolved} resolved questions in {monthName} yet.{:else}Nobody has {minResolved} resolved questions yet.{/if}
	</p>
{:else}
	<div class="table-wrap board" aria-busy={loading}>
		<table>
			<caption class="visually-hidden">Forecaster rankings</caption>
			<thead>
				<tr>
					<th class="num" scope="col">#</th>
					<th scope="col">Forecaster</th>
					<th class="num" scope="col">Score</th>
					<th class="num hide-sm" scope="col">vs. crowd</th>
					<th class="num hide-sm" scope="col">Coverage</th>
					<th class="num hide-sm" scope="col">Mean Brier</th>
					<th class="num" scope="col">Resolved</th>
				</tr>
			</thead>
			<tbody>
				{#each entries as e, i (e.user_id)}
					<tr>
						<td class="num rank{(e.rank ?? i + 1) === 1 ? ' top' : ''}">{e.rank ?? i + 1}</td>
						<td><a href="/u/{e.username}">{e.display_name || e.username}</a></td>
						<td class="num strong">{num(e.rank_score, 4)}</td>
						<td class="num hide-sm {e.mean_relative > 0 ? 'pos' : e.mean_relative < 0 ? 'neg' : ''}">{signed(e.mean_relative)}</td>
						<td class="num hide-sm">{pct(e.mean_coverage)}</td>
						<td class="num hide-sm">{num(e.mean_brier)}</td>
						<td class="num">{e.n_resolved}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

{#if founder && !error}<FounderNote href="/u/{founder.username}" />{/if}

<style>
	.toolbar {
		display: flex;
		gap: var(--s3);
		flex-wrap: wrap;
		align-items: center;
		margin: 0 0 var(--s6);
	}
	.filters {
		display: flex;
		gap: var(--s2);
		flex-wrap: wrap;
	}
	.toolbar select {
		width: auto;
		min-width: 11rem;
	}
	.month-h {
		margin-bottom: var(--s3);
	}
	.month-status {
		max-width: 44rem;
		margin: 0 0 var(--s5);
	}
	.filters select {
		width: auto;
		min-width: 11rem;
	}
	.empty {
		margin: 0;
	}
	@media (max-width: 640px) {
		.toolbar > div:not(.tabs),
		.filters,
		.filters > div {
			flex: 1;
		}
		.filters select {
			width: 100%;
			min-width: 0;
		}
	}
	.board {
		border-top: 1px solid var(--line);
	}
	.board tbody tr:last-child td {
		border-bottom: 1px solid var(--line);
	}
	.board tbody tr:hover {
		background: var(--surface);
	}
	.rank {
		width: 3rem;
		font-weight: 700;
		color: var(--text);
	}
	.rank.top {
		color: var(--brand);
	}
	.empty {
		padding-top: var(--s5);
		border-top: 1px solid var(--line);
	}
	.strong {
		font-weight: 650;
	}

</style>
