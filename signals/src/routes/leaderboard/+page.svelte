<script lang="ts">
	import { api, errorMessage, qs } from '#lib/api.ts';
	import { REGIONS, CATEGORIES, num, signed, pct } from '#lib/format.ts';

	type Entry = {
		user_id: string;
		username: string;
		display_name: string | null;
		n_resolved: number;
		mean_brier: number;
		mean_relative: number;
		mean_coverage: number;
		rank_score: number;
	};

	let region = $state('');
	let category = $state('');
	let entries = $state<Entry[]>([]);
	let minResolved = $state(5);
	let loading = $state(true);
	let error = $state('');

	async function load() {
		loading = true;
		error = '';
		try {
			const res = await api<{ items: Entry[]; min_resolved: number }>(`/api/leaderboard${qs({ region, category })}`);
			entries = res.items;
			minResolved = res.min_resolved;
		} catch (e) {
			error = errorMessage(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void region;
		void category;
		load();
	});
</script>

<svelte:head><title>Leaderboard — Sealscripts Signals</title></svelte:head>

<h1>Leaderboard</h1>
<p class="muted small intro">
	Ranked by how much forecasters beat the community (mean Brier improvement) multiplied by how much of each question's window they
	covered. Minimum {minResolved} resolved questions. Updated within about 10 minutes of each resolution. <a href="/about#scoring">How scoring works</a>
</p>

<form class="filters" onsubmit={(e) => e.preventDefault()} aria-label="Filter leaderboard">
	<div>
		<label for="lb-region">Region</label>
		<select id="lb-region" bind:value={region}>
			<option value="">All regions</option>
			{#each Object.entries(REGIONS) as [v, l]}<option value={v}>{l}</option>{/each}
		</select>
	</div>
	<div>
		<label for="lb-cat">Category</label>
		<select id="lb-cat" bind:value={category}>
			<option value="">All categories</option>
			{#each Object.entries(CATEGORIES) as [v, l]}<option value={v}>{l}</option>{/each}
		</select>
	</div>
</form>

{#if error}
	<div class="alert error" role="alert">{error}</div>
{:else if loading && !entries.length}
	<p class="muted">Loading…</p>
{:else if !entries.length}
	<p class="muted">Nobody has {minResolved} resolved questions in this view yet.</p>
{:else}
	<div class="table-wrap panel board" aria-busy={loading}>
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
						<td class="num rank"><span class="badge r{i + 1}">{i + 1}</span></td>
						<td><a href="/u/{e.username}">{e.display_name || e.username}</a> <span class="xs muted hide-sm">@{e.username}</span></td>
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

<style>
	.intro {
		max-width: 44rem;
	}
	.filters {
		display: flex;
		gap: var(--s3);
		flex-wrap: wrap;
		margin: var(--s5) 0;
	}
	.filters select {
		width: auto;
		min-width: 10rem;
	}
	.board {
		padding: var(--s2) var(--s4);
	}
	.board tbody tr:last-child td {
		border-bottom: 0;
	}
	.board tbody tr:hover {
		background: var(--surface-2);
	}
	.rank {
		width: 3rem;
	}
	.badge {
		display: inline-grid;
		place-items: center;
		min-width: 1.8rem;
		height: 1.8rem;
		border-radius: 50%;
		font-size: var(--fs-xs);
		font-weight: 700;
		color: var(--text-muted);
	}
	.badge.r1 {
		background: var(--brand);
		color: #000;
	}
	.badge.r2 {
		background: #fff;
		color: #000;
	}
	.badge.r3 {
		border: 1px solid var(--line-strong);
		color: #fff;
	}
	.strong {
		font-weight: 650;
	}

</style>
