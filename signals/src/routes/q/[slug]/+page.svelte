<script lang="ts">
	import { page } from '$app/state';
	import { api, errorMessage, type Question, type MyForecast, type Score } from '#lib/api.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import { md } from '#lib/markdown.ts';
	import { pct, num, signed, fmtDate, fmtDateTime, fmtMonth } from '#lib/format.ts';
	import ForecastChart from '#lib/ForecastChart.svelte';
	import FounderLabel from '#lib/FounderLabel.svelte';
	import { ui } from '#lib/ui.svelte.ts';

	type Snapshot = { t: number; community_p: number; n_forecasters: number };
	// Fields changed in one edit share a note and time: show them as one amendment.
	const FIELD_LABEL: Record<string, string> = {
		resolution_criteria: 'Resolution criteria',
		resolution_source: 'Source',
		close_time: 'Closes',
		resolve_by: 'Resolves by'
	};
	const showValue = (field: string, value: string) =>
		field === 'close_time' ? fmtDateTime(Number(value)) : field === 'resolve_by' ? fmtDate(Number(value)) : value;
	const amendments = $derived.by(() => {
		const groups: { created_at: number; note: string; changes: { field: string; old_value: string; new_value: string }[] }[] = [];
		for (const a of q?.amendments ?? []) {
			const last = groups[groups.length - 1];
			if (last && last.created_at === a.created_at && last.note === a.note) last.changes.push(a);
			else groups.push({ created_at: a.created_at, note: a.note, changes: [a] });
		}
		return groups;
	});

	type PublicForecast = { probability: number; rationale: string | null; created_at: number; username: string; display_name: string | null; founder: number };

	let q = $state<Question | null>(null);
	let snapshots = $state<Snapshot[]>([]);
	let mine = $state<MyForecast[]>([]);
	let myScore = $state<Score | null>(null);
	let publicForecasts = $state<PublicForecast[]>([]);
	let notFound = $state(false);
	let loadError = $state('');
	let embedOpen = $state(false);

	// forecast form
	let percent = $state(50);
	let rationale = $state('');
	let submitting = $state(false);
	let formError = $state('');
	let formOk = $state('');

	const slug = $derived(page.params.slug ?? '');

	async function loadQuestion() {
		notFound = false;
		loadError = '';
		try {
			q = await api<Question>(`/api/questions/${encodeURIComponent(slug)}`);
		} catch (e: any) {
			q = null;
			if (e?.status === 404) notFound = true;
			else loadError = errorMessage(e);
			return;
		}
		await Promise.all([loadSnapshots(), loadMine(), loadPublic()]);
	}

	async function loadSnapshots() {
		if (!q) return;
		snapshots = (await api<{ items: Snapshot[] }>(`/api/questions/${encodeURIComponent(q.slug)}/snapshots`)).items;
	}

	async function loadMine() {
		mine = [];
		myScore = null;
		if (!q || !auth.user) return;
		const r = await api<{ items: MyForecast[]; score: Score | null }>(`/api/me/forecasts?question=${q.id}`);
		mine = r.items;
		myScore = r.score;
		const last = mine[mine.length - 1];
		if (last) percent = Math.round(last.probability * 100);
	}

	async function loadPublic() {
		publicForecasts = [];
		// Individual forecasts become public once a question closes.
		if (!q || q.status === 'open') return;
		publicForecasts = (await api<{ items: PublicForecast[] }>(`/api/questions/${encodeURIComponent(q.slug)}/forecasts`)).items;
	}

	$effect(() => {
		void slug;
		void auth.user?.id;
		loadQuestion();
	});

	const closeMs = $derived((q?.close_time ?? Date.now() / 1000) * 1000);
	const openMs = $derived(q ? q.open_time * 1000 : Date.now() - 86400e3);
	let nowMs = $state(Date.now());
	const chartEnd = $derived(q?.status === 'open' ? Math.min(nowMs, closeMs) : closeMs);
	const communitySeries = $derived(snapshots.map((s) => ({ t: s.t * 1000, p: s.community_p })).filter((s) => s.t < closeMs));
	const mySeries = $derived(mine.map((f) => ({ t: f.created_at * 1000, p: f.probability })));
	const myLatest = $derived(mine.length ? mine[mine.length - 1] : null);
	const MIN_CROWD = 3; // matches MIN_FORECASTERS in server/scoring.ts
	const fmtMonthOf = (t: number) => fmtMonth(new Date(t * 1000).toISOString().slice(0, 7));
	// Instant feedback while a question is open: the Brier score each outcome would give right now.
	const whatIf = $derived.by(() => {
		if (!q || !myLatest || q.status !== 'open') return null;
		const p = myLatest.probability;
		const c = q.community_p;
		const row = (label: string, o: number) => ({ label, brier: (p - o) ** 2, rel: c === null ? null : (c - o) ** 2 - (p - o) ** 2 });
		return { crowd: c, rows: [row('YES', 1), row('NO', 0)] };
	});
	const canForecast = $derived(!!q && q.status === 'open' && nowMs >= openMs && nowMs < closeMs);
	const notYetOpen = $derived(!!q && q.status === 'open' && nowMs < openMs);
	const embedCode = $derived(
		q ? `<iframe src="${page.url.origin}/embed/q/${q.slug}" width="360" height="190" style="border:0" title="${q.title.replace(/"/g, '&quot;')}"></iframe>` : ''
	);

	$effect(() => {
		ui.canForecast = canForecast;
		return () => (ui.canForecast = false);
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!q || !auth.user) return;
		formError = '';
		formOk = '';
		const p = Math.round(Math.min(99, Math.max(1, Number(percent)))) / 100;
		submitting = true;
		try {
			const r = await api<{ community_p: number | null; n_forecasters: number }>(`/api/questions/${encodeURIComponent(q.slug)}/forecast`, {
				method: 'POST',
				body: { probability: p, rationale: rationale.trim() || null }
			});
			formOk = `Saved: ${Math.round(p * 100)}%.`;
			rationale = '';
			q.community_p = r.community_p;
			q.n_forecasters = r.n_forecasters;
			nowMs = Date.now();
			await Promise.all([loadMine(), loadSnapshots()]);
		} catch (err) {
			formError = errorMessage(err);
		} finally {
			submitting = false;
		}
	}

	function nudge(delta: number) {
		percent = Math.min(99, Math.max(1, Math.round(Number(percent)) + delta));
	}
</script>

<svelte:head>
	<title>{q ? `${q.title} — Sealscripts Signals` : 'Question — Sealscripts Signals'}</title>
</svelte:head>

{#if notFound}
	<h1>Question not found</h1>
	<p><a href="/">Back to all questions</a></p>
{:else if loadError}
	<div class="alert error" role="alert">{loadError}</div>
{:else if !q}
	<p>Loading…</p>
{:else}
	<article class="question">
		<header class="q-head">
			<h1 class="title">{q.title}</h1>
		</header>

		{#if q.status === 'resolved' || q.status === 'annulled'}
			<section class="result {q.status === 'resolved' ? `res-${q.resolution}` : 'annulled'}" aria-labelledby="result-h">
				<h2 id="result-h" class="result-word">
					{#if q.status === 'resolved'}Resolved {q.resolution === 'yes' ? 'YES' : 'NO'}{:else}Annulled, not scored{/if}
				</h2>
				{#if q.resolution_note}<div class="prose">{@html md(q.resolution_note)}</div>{/if}
				{#if q.resolution_link}
					<p><a href={q.resolution_link} target="_blank" rel="noopener noreferrer">Official source ↗</a></p>
				{/if}
			</section>
		{/if}

		<div class="layout">
			<section class="community" aria-labelledby="community-h">
				<h2 id="community-h" class="label">
					Community forecast{#if q.community_p !== null}{q.status === 'open' ? '' : ' at close'} from <span class="num">{q.n_forecasters}</span> forecaster{q.n_forecasters === 1 ? '' : 's'}{/if}
				</h2>
				{#if q.community_p !== null}
					<div class="big num">{Math.round(q.community_p * 100)}<span>%</span></div>
					<ForecastChart community={communitySeries} mine={mySeries} start={openMs} end={chartEnd} />
				{:else}
					<div class="gathering">
						<div class="big num">{q.n_forecasters}<span class="of">of {MIN_CROWD}</span></div>
						<div class="slots" aria-hidden="true">
							{#each Array(MIN_CROWD) as _, i}<span class={{ filled: i < q.n_forecasters }}></span>{/each}
						</div>
						<p class="no-crowd">
							{#if canForecast}
								{q.n_forecasters === 0 ? 'Nobody has forecast yet.' : `${q.n_forecasters} ${q.n_forecasters === 1 ? 'person has' : 'people have'} forecast so far.`}
								The crowd forecast appears once {MIN_CROWD} people have, so nobody can work out anyone else's number.
							{:else if notYetOpen}
								Forecasting opens on {fmtDate(q.open_time)}. The crowd forecast appears once {MIN_CROWD} people have forecast.
							{:else}
								Fewer than {MIN_CROWD} people forecast, so there is no crowd forecast.
							{/if}
						</p>
					</div>
				{/if}
			</section>

			<div class="rest">
				<section class="criteria" aria-labelledby="criteria-h">
					<h2 id="criteria-h" class="label">Resolution criteria</h2>
					<div class="prose">{@html md(q.resolution_criteria)}</div>
					<dl class="facts">
						<div><dt>Source</dt><dd>{q.resolution_source}</dd></div>
						<div><dt>Closes</dt><dd>{fmtDateTime(q.close_time)}</dd></div>
						<div><dt>Resolves by</dt><dd>{fmtDate(q.resolve_by)}</dd></div>
					</dl>
					{#if amendments.length}
						<ul class="amendments" aria-label="Amendments">
							{#each amendments as a}
								<li>
									<details>
										<summary>Amended {fmtDate(a.created_at)}: {a.note}</summary>
										{#each a.changes as ch}
											<div class="change">
												<strong>{FIELD_LABEL[ch.field] ?? ch.field}</strong>
												<p>Was: {showValue(ch.field, ch.old_value)}</p>
												<p>Now: {showValue(ch.field, ch.new_value)}</p>
											</div>
										{/each}
									</details>
								</li>
							{/each}
						</ul>
					{/if}
				</section>

				{#if q.body}
					<section class="background" aria-labelledby="bg-h">
						<h2 id="bg-h" class="label">Background</h2>
						<div class="prose">{@html md(q.body)}</div>
					</section>
				{/if}

				{#if publicForecasts.length}
					<section aria-labelledby="pf-h" class="public-forecasts">
						<h2 id="pf-h" class="label">Final forecasts</h2>
						<ul>
							{#each publicForecasts as f (f.username)}
								<li>
									<div class="pf-row">
										<span><a href="/u/{f.username}">{f.display_name || f.username}</a>{#if f.founder}<FounderLabel />{/if}</span>
										<span class="num pf-p">{pct(f.probability)}</span>
									</div>
									{#if f.rationale}<div class="prose">{@html md(f.rationale)}</div>{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/if}
			</div>

			<aside class="side-col" id="forecast" aria-labelledby="yours-h">
				<h2 id="yours-h" class="label">Your forecast</h2>

				{#if myScore}
					<div class="score">
						<div><span class="stat-label">Brier</span><div class="num score-n">{num(myScore.brier)}</div></div>
						<div>
							<span class="stat-label">vs. crowd</span>
							<div class="num score-n {myScore.relative > 0 ? 'pos' : myScore.relative < 0 ? 'neg' : ''}">{signed(myScore.relative)}</div>
						</div>
						<div><span class="stat-label">Coverage</span><div class="num score-n">{pct(myScore.coverage)}</div></div>
					</div>
				{/if}

				{#if myLatest}
					<p>Your {q.status === 'open' ? 'current' : 'final'} forecast: <strong class="num">{pct(myLatest.probability)}</strong></p>
				{/if}

				{#if whatIf}
					<section class="what-if" aria-labelledby="whatif-h">
						<h3 id="whatif-h">If it closed at these numbers</h3>
						<table>
							<thead>
								<tr><th scope="col">Outcome</th><th class="num" scope="col">Your Brier</th>{#if whatIf.crowd !== null}<th class="num" scope="col">vs. crowd</th>{/if}</tr>
							</thead>
							<tbody>
								{#each whatIf.rows as r (r.label)}
									<tr>
										<th scope="row">{r.label}</th>
										<td class="num">{num(r.brier)}</td>
										{#if r.rel !== null}<td class="num {r.rel > 0 ? 'pos' : r.rel < 0 ? 'neg' : ''}">{signed(r.rel)}</td>{/if}
									</tr>
								{/each}
							</tbody>
						</table>
						<p>
							Lower Brier is better.{' '}{#if whatIf.crowd !== null}A positive number means you'd beat the crowd.{:else}You'll see how you compare once the crowd forecast appears.{/if}{' '}Your real score also counts how early you forecast.
						</p>
						<p>This question resolves by {fmtMonthOf(q.resolve_by)}, so it counts toward that month's standings.</p>
					</section>
				{/if}

				{#if canForecast}
					{#if !auth.user}
						<a class="btn submit" href="/login?next={encodeURIComponent(page.url.pathname)}">Sign in to forecast</a>
					{:else}
						<form onsubmit={submit}>
							<label for="prob">Probability this resolves YES</label>
							<div class="prob-display num" aria-hidden="true">{percent}%</div>
							<input id="prob" class="slider" type="range" min="1" max="99" step="1" bind:value={percent} aria-valuetext="{percent} percent" />
							<div class="fine">
								<button type="button" class="btn secondary step" onclick={() => nudge(-1)} aria-label="Decrease by 1 point">−1</button>
								<label class="visually-hidden" for="prob-n">Probability in percent</label>
								<input id="prob-n" type="number" min="1" max="99" step="1" bind:value={percent} inputmode="numeric" />
								<button type="button" class="btn secondary step" onclick={() => nudge(1)} aria-label="Increase by 1 point">+1</button>
							</div>
							<div class="field">
								<label for="rationale">Rationale (optional, public after close)</label>
								<textarea id="rationale" bind:value={rationale} maxlength="1000" placeholder="What's driving your forecast?"></textarea>
							</div>
							{#if formError}<div class="alert error" role="alert">{formError}</div>{/if}
							{#if formOk}<div class="alert success" role="status">{formOk}</div>{/if}
							<button class="btn submit" type="submit" disabled={submitting}>
								{submitting ? 'Saving…' : myLatest ? 'Update forecast' : 'Submit forecast'}
							</button>
						</form>
					{/if}
				{:else if notYetOpen}
					<p>Forecasting opens on {fmtDate(q.open_time)}.</p>
				{:else if q.status === 'open'}
					<p>Forecasting has closed.</p>
				{:else if !myLatest}
					<p>You didn't forecast on this question.</p>
				{/if}

				<details class="embed" bind:open={embedOpen}>
					<summary>Embed this question</summary>
					<textarea readonly rows="4" onfocus={(e) => e.currentTarget.select()}>{embedCode}</textarea>
				</details>
			</aside>
		</div>
	</article>
{/if}

<style>
	.q-head {
		padding-bottom: var(--s6);
	}
	.res-yes {
		color: var(--yes);
	}
	.res-no {
		color: var(--no);
	}
	.title {
		font-size: clamp(2.1rem, 4.6vw, 4rem);
		line-height: 1;
		max-width: 24ch;
		margin: 0;
	}
	.result {
		padding: var(--s5) 0 var(--s6);
		border-top: 1px solid var(--line);
	}
	.result-word {
		color: inherit;
		font-size: var(--fs-xl);
		letter-spacing: -0.03em;
		margin: 0 0 var(--s3);
	}
	.result.annulled .result-word {
		color: var(--text);
	}
	.result .prose {
		max-width: 44rem;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 21rem;
		grid-template-areas: 'comm side' 'rest side';
		grid-template-rows: auto 1fr;
		column-gap: var(--s8);
		align-items: start;
		border-top: 1px solid var(--line);
	}
	.community {
		grid-area: comm;
		padding: var(--s6) 0;
	}
	.rest {
		grid-area: rest;
	}
	.side-col {
		grid-area: side;
		position: sticky;
		top: calc(var(--header-h) + var(--s4));
		padding-top: var(--s6);
	}
	.big {
		font-size: clamp(5rem, 12vw, 10rem);
		font-weight: 700;
		line-height: 0.85;
		letter-spacing: -0.065em;
		color: #fff;
		margin-bottom: var(--s6);
	}
	.big span {
		font-size: 0.42em;
		letter-spacing: -0.03em;
		color: var(--brand);
		vertical-align: 0.95em;
	}
	.amendments {
		list-style: none;
		padding: 0;
		margin: var(--s5) 0 0;
		max-width: 44rem;
	}
	.amendments li + li {
		margin-top: var(--s3);
	}
	.amendments summary {
		cursor: pointer;
		font-weight: 600;
	}
	.change {
		margin: var(--s3) 0 0 var(--s4);
	}
	.change p {
		margin: var(--s1) 0 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.no-crowd {
		margin: 0 0 var(--s5);
		max-width: 34rem;
	}
	.gathering .big {
		margin-bottom: var(--s3);
	}
	.gathering .big .of {
		vertical-align: baseline;
		margin-left: 0.2em;
		font-size: 0.4em;
		letter-spacing: -0.02em;
		color: #fff;
	}
	.slots {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4px;
		max-width: 22rem;
		margin: var(--s3) 0 var(--s5);
	}
	.slots span {
		height: 6px;
		border-radius: 2px;
		background: var(--line);
	}
	.slots span.filled {
		background: var(--brand);
	}
	.what-if {
		margin: var(--s5) 0;
		padding-top: var(--s4);
		border-top: 1px solid var(--line);
	}
	.what-if h3 {
		margin: 0 0 var(--s3);
		font-size: var(--fs-md);
	}
	.what-if table {
		width: 100%;
		margin-bottom: var(--s3);
	}
	.what-if p {
		margin: 0 0 var(--s3);
	}
	.criteria,
	.background,
	.public-forecasts {
		padding: var(--s6) 0;
		border-top: 1px solid var(--line);
	}
	.criteria .prose,
	.background .prose {
		max-width: 44rem;
		font-size: var(--fs-md);
		line-height: 1.6;
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--s5);
		margin: var(--s6) 0 0;
	}
	/* Small headings over a value: same size as body text, set apart by weight. */
	.facts dt,
	.stat-label {
		display: block;
		font-weight: 700;
		color: #fff;
		margin-bottom: var(--s1);
	}
	.facts dd {
		margin: 0;
		color: var(--text);
	}
	.public-forecasts ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.public-forecasts li {
		padding: var(--s3) 0;
		border-bottom: 1px solid var(--line);
	}
	.public-forecasts li:last-child {
		border-bottom: 0;
	}
	.pf-row {
		display: flex;
		justify-content: space-between;
		gap: var(--s3);
	}
	.pf-p {
		font-weight: 650;
	}
	.prob-display {
		font-size: 4.5rem;
		font-weight: 700;
		line-height: 0.9;
		letter-spacing: -0.06em;
		color: #fff;
		margin: var(--s3) 0 var(--s2);
	}
	.slider {
		width: 100%;
		height: 44px;
		accent-color: var(--brand);
		cursor: pointer;
		margin: 0 0 var(--s3);
	}
	.fine {
		display: grid;
		grid-template-columns: 3.25rem 1fr 3.25rem;
		gap: var(--s2);
		margin-bottom: var(--s5);
	}
	.fine input {
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	.step {
		padding: 0;
	}
	.submit {
		width: 100%;
	}
	.score {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--s3);
		margin-bottom: var(--s2);
	}
	.score-n {
		font-size: 1.75rem;
		font-weight: 600;
		letter-spacing: -0.04em;
		color: #fff;
	}
	.embed {
		margin-top: var(--s6);
		padding-top: var(--s4);
		border-top: 1px solid var(--line);
	}
	.embed summary {
		cursor: pointer;
		color: var(--text);
		font-size: var(--fs-sm);
		font-weight: 600;
	}
	.embed summary:hover {
		color: #fff;
	}
	.embed textarea {
		width: 100%;
		font-family: var(--font-ui);
		font-size: var(--fs-xs);
	}
	@media (max-width: 900px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas: 'comm' 'side' 'rest';
			grid-template-rows: auto;
		}
		.side-col {
			position: static;
			padding: var(--s6) 0;
			border-top: 1px solid var(--line);
		}
	}
	@media (max-width: 640px) {
		.facts {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--s4);
		}
	}
</style>
