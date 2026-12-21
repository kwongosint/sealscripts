<script lang="ts">
	import { pb, errorMessage } from '#lib/pb.ts';
	import { REGIONS, CATEGORIES, num, signed, pct } from '#lib/format.ts';

	type Entry = {
		rank: number;
		user: string;
		username: string;
		display_name: string;
		resolved: number;
		mean_brier: number;
		mean_relative: number;
		mean_coverage: number;
		calibration_error: number | null;
		score: number;
	};

	let period = $state('all');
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
			const qs = new URLSearchParams({ period, region, category });
			const res = await pb.send<{ entries: Entry[]; min_resolved: number }>(`/api/signals/leaderboard?${qs}`, { method: 'GET' });
			entries = res.entries;
			minResolved = res.min_resolved;
		} catch (e) {
			error = errorMessage(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void period;
		void region;
		void category;
		load();
	});
</script>

<svelte:head><title>Leaderboard — Sealscripts Signals</title></svelte:head>

<h1>Leaderboard</h1>
<p class="muted small intro">
	Ranked by how much forecasters beat the community (mean Brier improvement) multiplied by how much of each question's window they
	covered. Minimum {minResolved} resolved questions. <a href="/about#scoring">How scoring works</a>
</p>

<form class="filters" onsubmit={(e) => e.preventDefault()} aria-label="Filter leaderboard">
	<div>
		<label for="lb-period">Period</label>
		<select id="lb-period" bind:value={period}>
			<option value="all">All time</option>
			<option value="12m">Last 12 months</option>
		</select>
	</div>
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
	<div class="table-wrap" aria-busy={loading}>
		<table>
			<caption class="visually-hidden">Forecaster rankings</caption>
			<thead>
				<tr>
					<th class="num" scope="col">#</th>
					<th scope="col">Forecaster</th>
					<th class="num" scope="col">Score</th>
					<th class="num" scope="col">vs. crowd</th>
					<th class="num" scope="col">Coverage</th>
					<th class="num" scope="col">Mean Brier</th>
					<th class="num" scope="col">Calib. error</th>
					<th class="num" scope="col">Resolved</th>
				</tr>
			</thead>
			<tbody>
				{#each entries as e (e.user)}
					<tr>
						<td class="num rank">{e.rank}</td>
						<td><a href="/u/{e.username}">{e.display_name || e.username}</a> <span class="xs muted">@{e.username}</span></td>
						<td class="num strong">{num(e.score, 4)}</td>
						<td class="num {e.mean_relative > 0 ? 'pos' : e.mean_relative < 0 ? 'neg' : ''}">{signed(e.mean_relative)}</td>
						<td class="num">{pct(e.mean_coverage)}</td>
						<td class="num">{num(e.mean_brier)}</td>
						<td class="num">{num(e.calibration_error, 2)}</td>
						<td class="num">{e.resolved}</td>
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
	.rank {
		color: var(--text-muted);
		width: 2.5rem;
	}
	.strong {
		font-weight: 650;
	}
	thead {
		border-top: 2px solid var(--text);
	}
</style>
