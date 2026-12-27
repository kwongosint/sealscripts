<script lang="ts">
	import { page } from '$app/state';
	import { api, errorMessage, type Me } from '#lib/api.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import { pct, num, signed, fmtMonth } from '#lib/format.ts';
	import CalibrationChart from '#lib/CalibrationChart.svelte';
	import FounderLabel from '#lib/FounderLabel.svelte';
	import FounderNote from '#lib/FounderNote.svelte';

	type Profile = {
		user: { id: string; username: string; display_name: string | null; bio: string | null; avatar_url: string | null; created_at: number; founder: number };
		scores: {
			question_id: string;
			slug: string;
			title: string;
			brier: number;
			community_brier: number;
			relative: number;
			coverage: number;
			final_p: number;
			outcome: number;
		}[];
		awaiting: { slug: string; title: string; close_time: number; probability: number }[];
		months: {
			month: string;
			final: boolean;
			n_resolved: number;
			n_beat: number;
			mean_relative: number;
			mean_brier: number;
			qualified: boolean;
			rank: number | null;
			n_ranked: number | null;
			best: { slug: string; title: string; relative: number } | null;
		}[];
		calibration: { lo: number; hi: number; n: number; mean_p: number | null; yes_rate: number | null }[];
		calibration_error: number | null;
	};

	let profile = $state<Profile | null>(null);
	let notFound = $state(false);
	let error = $state('');

	// profile editing (own profile)
	let editing = $state(false);
	let displayName = $state('');
	let bio = $state('');
	let saveError = $state('');
	let saving = $state(false);

	const username = $derived(page.params.username!.toLowerCase());
	const isMe = $derived(!!auth.user && auth.user.username === username);

	async function load() {
		notFound = false;
		error = '';
		try {
			profile = await api<Profile>(`/api/users/${encodeURIComponent(username)}`);
		} catch (e: any) {
			profile = null;
			if (e?.status === 404) notFound = true;
			else error = errorMessage(e);
		}
	}

	$effect(() => {
		void username;
		load();
	});

	const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
	const stats = $derived.by(() => {
		const sc = profile?.scores ?? [];
		return {
			resolved: sc.length,
			mean_brier: mean(sc.map((s) => s.brier)),
			mean_relative: mean(sc.map((s) => s.relative)),
			mean_coverage: mean(sc.map((s) => s.coverage)),
			calibration: profile?.calibration ?? [],
			calibration_error: profile?.calibration_error ?? null
		};
	});

	function startEdit() {
		displayName = profile?.user.display_name ?? '';
		bio = profile?.user.bio ?? '';
		editing = true;
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!auth.user) return;
		saving = true;
		saveError = '';
		try {
			const r = await api<{ user: Me }>('/api/me', { method: 'PATCH', body: { display_name: displayName.trim() || null, bio: bio.trim() || null } });
			auth.user = r.user;
			editing = false;
			await load();
		} catch (err) {
			saveError = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	const avatar = $derived(profile?.user.avatar_url ?? null);
</script>

<svelte:head>
	<title>{profile ? `${profile.user.display_name || profile.user.username} — Sealscripts Signals` : 'Forecaster — Sealscripts Signals'}</title>
</svelte:head>

{#if notFound}
	<h1>Forecaster not found</h1>
	<p><a href="/leaderboard">See the leaderboard</a></p>
{:else if error}
	<div class="alert error" role="alert">{error}</div>
{:else if !profile}
	<p>Loading…</p>
{:else}
	<header class="head page-head">
		{#if avatar}
			<img class="avatar" src={avatar} alt="" width="72" height="72" referrerpolicy="no-referrer" />
		{:else}
			<div class="avatar initials" aria-hidden="true">{(profile.user.display_name || profile.user.username).slice(0, 1).toUpperCase()}</div>
		{/if}
		<div>
			<h1>{profile.user.display_name || profile.user.username}{#if profile.user.founder}<FounderLabel />{/if}</h1>
			{#if profile.user.bio && !editing}<p>{profile.user.bio}</p>{/if}
			{#if isMe && !editing}<button class="link-btn" onclick={startEdit}>Edit profile</button>{/if}
		</div>
	</header>

	{#if editing}
		<form class="panel edit" onsubmit={save}>
			<div class="field">
				<label for="dn">Display name</label>
				<input id="dn" type="text" maxlength="60" bind:value={displayName} />
			</div>
			<div class="field">
				<label for="bio">Short bio</label>
				<textarea id="bio" maxlength="280" bind:value={bio}></textarea>
			</div>
			{#if saveError}<div class="alert error" role="alert">{saveError}</div>{/if}
			<button class="btn" type="submit" disabled={saving}>Save</button>
			<button class="btn secondary" type="button" onclick={() => (editing = false)}>Cancel</button>
		</form>
	{/if}

	<section class="stats" aria-label="Track record summary">
		<div><span class="stat-label">Resolved questions</span><span class="v num">{stats.resolved}</span></div>
		<div><span class="stat-label">Mean Brier</span><span class="v num">{num(stats.mean_brier)}</span></div>
		<div>
			<span class="stat-label">Mean vs. community</span>
			<span class="v num {(stats.mean_relative ?? 0) > 0 ? 'pos' : (stats.mean_relative ?? 0) < 0 ? 'neg' : ''}"
				>{signed(stats.mean_relative)}</span
			>
		</div>
		<div><span class="stat-label">Mean coverage</span><span class="v num">{pct(stats.mean_coverage)}</span></div>
	</section>
	{#if profile.user.founder}<FounderNote />{/if}

	{#if profile.months.length}
		<section class="recap" aria-labelledby="recap-h">
			<h2 id="recap-h" class="label">Monthly recap</h2>
			<ul class="months">
				{#each profile.months as m (m.month)}
					<li>
						<h3>{fmtMonth(m.month)}</h3>
						{#if m.rank}
							<p class="place"><span class={["num rank-n", { podium: m.rank <= 3 }]}>#{m.rank}</span> of {m.n_ranked}{m.final ? '' : ' so far'}</p>
						{:else if profile.user.founder}
							<p class="place">Scored, not ranked</p>
						{:else if !m.qualified}
							<p class="place">Not ranked</p>
						{:else}
							<p class="place">Not ranked yet</p>
						{/if}
						<p>
							{m.n_resolved} question{m.n_resolved === 1 ? '' : 's'} resolved. Beat the crowd on {m.n_beat}.
							{#if !m.qualified && !profile.user.founder}A rank needs at least 3.{/if}
						</p>
						{#if m.best}
							<p>Best call: <a href="/q/{m.best.slug}">{m.best.title}</a> <span class="num pos">{signed(m.best.relative)}</span> vs. the crowd.</p>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<div class="grid">
		<section aria-labelledby="calib-h">
			<h2 id="calib-h" class="label">Calibration</h2>
			{#if stats.resolved}
				<CalibrationChart bins={stats.calibration} />
			{:else}
				<p>No resolved questions yet.</p>
			{/if}
		</section>

		<section aria-labelledby="hist-h">
			<h2 id="hist-h" class="label">Resolved questions</h2>
			{#if profile.scores.length}
				<div class="table-wrap ruled">
					<table>
						<thead>
							<tr><th>Question</th><th>Result</th><th class="num">Final</th><th class="num hide-sm">Brier</th><th class="num">vs. crowd</th></tr>
						</thead>
						<tbody>
							{#each profile.scores as s (s.question_id)}
								<tr>
									<td><a href="/q/{s.slug}">{s.title}</a></td>
									<td class={s.outcome === 1 ? 'outcome-yes' : 'outcome-no'}>{s.outcome === 1 ? '✓ Yes' : '✗ No'}</td>
									<td class="num">{pct(s.final_p)}</td>
									<td class="num hide-sm">{num(s.brier)}</td>
									<td class="num {s.relative > 0 ? 'pos' : s.relative < 0 ? 'neg' : ''}">{signed(s.relative)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p>No resolved questions yet.</p>
			{/if}

			{#if profile.awaiting.length}
				<h2 class="awaiting-h label">Closed, awaiting resolution</h2>
				<div class="table-wrap ruled">
					<table>
						<thead><tr><th>Question</th><th class="num">Final forecast</th></tr></thead>
						<tbody>
							{#each profile.awaiting as a (a.slug)}
								<tr><td><a href="/q/{a.slug}">{a.title}</a></td><td class="num">{pct(a.probability)}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	</div>
{/if}

<style>
	.head {
		display: flex;
		gap: var(--s5);
		align-items: center;
	}
	.head h1 {
		margin-bottom: var(--s2);
	}
	.head p {
		margin: 0 0 var(--s2);
	}
	.head p:last-child {
		margin-bottom: 0;
	}
	.avatar {
		width: 72px;
		height: 72px;
		border-radius: var(--radius);
		flex: none;
		object-fit: cover;
	}
	.initials {
		display: grid;
		place-items: center;
		background: var(--surface-2);
		border: 1px solid var(--line);
		font-size: 1.75rem;
		font-weight: 650;
		color: var(--text-muted);
	}
	.edit {
		max-width: 30rem;
		margin-bottom: var(--s5);
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr));
		gap: var(--s5);
		margin-bottom: var(--s7);
	}
	.stats > div {
		display: flex;
		flex-direction: column;
		gap: var(--s2);
		padding-top: var(--s4);
		border-top: 1px solid var(--line);
	}
	.ruled {
		border-top: 1px solid var(--line);
		margin-bottom: var(--s4);
	}
	.ruled tbody tr:last-child td {
		border-bottom: 1px solid var(--line);
	}
	.recap {
		margin: 0 0 var(--s7);
	}
	.months {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
		gap: var(--s5) var(--s6);
	}
	.months li {
		padding-top: var(--s4);
		border-top: 1px solid var(--line);
	}
	.months h3 {
		margin: 0 0 var(--s2);
		font-size: var(--fs-md);
	}
	.months p {
		margin: 0 0 var(--s2);
	}
	.place {
		font-size: var(--fs-lg);
		font-weight: 600;
		color: #fff;
	}
	.rank-n {
		font-size: var(--fs-xl);
		letter-spacing: -0.03em;
	}
	.rank-n.podium {
		color: var(--brand);
	}
	.stat-label {
		font-size: var(--fs-sm);
		font-weight: 700;
		color: #fff;
	}
	.v {
		font-size: 2.75rem;
		font-weight: 600;
		line-height: 1;
		letter-spacing: -0.05em;
		color: #fff;
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 420px) minmax(0, 1fr);
		gap: var(--s8);
	}
	.awaiting-h {
		margin-top: var(--s6);
	}
	@media (max-width: 640px) {
		.stats > div {
			padding-top: var(--s3);
		}
		.v {
			font-size: 2.25rem;
		}
	}
	@media (max-width: 860px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
