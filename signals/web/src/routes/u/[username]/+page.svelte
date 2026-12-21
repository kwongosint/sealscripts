<script lang="ts">
	import { page } from '$app/state';
	import { pb, errorMessage, avatarUrl, type Forecast, type Question } from '#lib/pb.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import { pct, num, signed, fmtDate } from '#lib/format.ts';
	import CalibrationChart from '#lib/CalibrationChart.svelte';

	type Bin = { lo: number; hi: number; n: number; mean_p: number | null; yes_rate: number | null };
	type Profile = {
		user: { id: string; username: string; display_name: string; bio: string; avatar: string; collectionId: string; created: string };
		stats: {
			resolved: number;
			mean_brier: number | null;
			mean_relative: number | null;
			mean_coverage: number | null;
			calibration_error: number | null;
			calibration: Bin[];
		};
		scores: {
			question: string;
			title: string;
			slug: string;
			resolution: string;
			brier: number;
			relative: number;
			coverage: number;
			final_p: number;
		}[];
	};

	let profile = $state<Profile | null>(null);
	let awaiting = $state<{ q: Question; p: number }[]>([]);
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
			profile = await pb.send<Profile>(`/api/signals/profile/${encodeURIComponent(username)}`, { method: 'GET' });
		} catch (e: any) {
			profile = null;
			if (e?.status === 404) notFound = true;
			else error = errorMessage(e);
			return;
		}
		// Closed questions awaiting resolution (forecasts on these are public).
		const fs = await pb.collection('forecasts').getFullList<Forecast & { expand?: { question?: Question } }>({
			filter: pb.filter('user = {:u} && question.status = "closed"', { u: profile.user.id }),
			sort: '-created',
			expand: 'question'
		});
		const seen = new Set<string>();
		awaiting = [];
		for (const f of fs) {
			const q = f.expand?.question;
			if (!q || seen.has(q.id) || f.created >= q.close_time) continue;
			seen.add(q.id);
			awaiting.push({ q, p: f.probability });
		}
	}

	$effect(() => {
		void username;
		load();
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
			await pb.collection('users').update(auth.user.id, { display_name: displayName.trim(), bio: bio.trim() });
			editing = false;
			await load();
		} catch (err) {
			saveError = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	const avatar = $derived(profile ? avatarUrl(profile.user) : null);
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
	<p class="muted">Loading…</p>
{:else}
	<header class="head">
		{#if avatar}
			<img class="avatar" src={avatar} alt="" width="72" height="72" />
		{:else}
			<div class="avatar initials" aria-hidden="true">{(profile.user.display_name || profile.user.username).slice(0, 1).toUpperCase()}</div>
		{/if}
		<div>
			<h1>{profile.user.display_name || profile.user.username}</h1>
			<p class="muted small">@{profile.user.username} · forecasting since {fmtDate(profile.user.created)}</p>
			{#if profile.user.bio && !editing}<p>{profile.user.bio}</p>{/if}
			{#if isMe && !editing}<button class="link-btn small" onclick={startEdit}>Edit profile</button>{/if}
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
				<div class="hint">{bio.length}/280</div>
			</div>
			{#if saveError}<div class="alert error" role="alert">{saveError}</div>{/if}
			<button class="btn" type="submit" disabled={saving}>Save</button>
			<button class="btn secondary" type="button" onclick={() => (editing = false)}>Cancel</button>
		</form>
	{/if}

	<section class="stats" aria-label="Track record summary">
		<div><span class="label">Resolved questions</span><span class="v num">{profile.stats.resolved}</span></div>
		<div><span class="label">Mean Brier</span><span class="v num">{num(profile.stats.mean_brier)}</span><span class="xs muted">lower is better</span></div>
		<div>
			<span class="label">Mean vs. community</span>
			<span class="v num {(profile.stats.mean_relative ?? 0) > 0 ? 'pos' : (profile.stats.mean_relative ?? 0) < 0 ? 'neg' : ''}"
				>{signed(profile.stats.mean_relative)}</span
			>
			<span class="xs muted">positive = beat the crowd</span>
		</div>
		<div><span class="label">Mean coverage</span><span class="v num">{pct(profile.stats.mean_coverage)}</span></div>
	</section>

	<div class="grid">
		<section aria-labelledby="calib-h">
			<h2 id="calib-h">Calibration</h2>
			{#if profile.stats.resolved}
				<p class="small muted">
					Of the questions forecast at a given probability, how many happened. A well-calibrated forecaster sits on the dotted line.
					{#if profile.stats.calibration_error !== null}Calibration error: <span class="num">{num(profile.stats.calibration_error, 2)}</span>.{/if}
				</p>
				<CalibrationChart bins={profile.stats.calibration} />
			{:else}
				<p class="small muted">Appears once questions this forecaster worked on are resolved.</p>
			{/if}
		</section>

		<section aria-labelledby="hist-h">
			<h2 id="hist-h">Resolved questions</h2>
			{#if profile.scores.length}
				<div class="table-wrap">
					<table>
						<thead>
							<tr><th>Question</th><th>Result</th><th class="num">Final</th><th class="num">Brier</th><th class="num">vs. crowd</th></tr>
						</thead>
						<tbody>
							{#each profile.scores as s (s.question)}
								<tr>
									<td><a href="/q/{s.slug}">{s.title}</a></td>
									<td class={s.resolution === 'yes' ? 'outcome-yes' : 'outcome-no'}>{s.resolution === 'yes' ? '✓ Yes' : '✗ No'}</td>
									<td class="num">{pct(s.final_p)}</td>
									<td class="num">{num(s.brier)}</td>
									<td class="num {s.relative > 0 ? 'pos' : s.relative < 0 ? 'neg' : ''}">{signed(s.relative)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p class="small muted">No resolved questions yet.</p>
			{/if}

			{#if awaiting.length}
				<h2 class="awaiting-h">Closed, awaiting resolution</h2>
				<div class="table-wrap">
					<table>
						<thead><tr><th>Question</th><th class="num">Final forecast</th></tr></thead>
						<tbody>
							{#each awaiting as a (a.q.id)}
								<tr><td><a href="/q/{a.q.slug}">{a.q.title}</a></td><td class="num">{pct(a.p)}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			<p class="xs muted">Forecasts on open questions stay private until the question closes.</p>
		</section>
	</div>
{/if}

<style>
	.head {
		display: flex;
		gap: var(--s4);
		align-items: flex-start;
		margin-bottom: var(--s5);
	}
	.head h1 {
		margin-bottom: 0;
	}
	.avatar {
		width: 72px;
		height: 72px;
		border-radius: 50%;
		flex: none;
		object-fit: cover;
	}
	.initials {
		display: grid;
		place-items: center;
		background: var(--bg-soft);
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
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
		border-top: 2px solid var(--text);
		border-bottom: 1px solid var(--line);
		margin-bottom: var(--s6);
	}
	.stats > div {
		display: flex;
		flex-direction: column;
		padding: var(--s4) var(--s3) var(--s4) 0;
	}
	.label {
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted);
	}
	.v {
		font-size: 1.9rem;
		font-weight: 650;
		letter-spacing: -0.02em;
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 420px) minmax(0, 1fr);
		gap: var(--s6);
	}
	.awaiting-h {
		margin-top: var(--s6);
	}
	@media (max-width: 860px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
