<script lang="ts">
	import { page } from '$app/state';
	import { api, errorMessage, type Question, type MyForecast, type Score } from '#lib/api.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import { md } from '#lib/markdown.ts';
	import { REGIONS, CATEGORIES, STATUS_LABEL, pct, num, signed, fmtDate, fmtDateTime, relativeClose } from '#lib/format.ts';
	import ForecastChart from '#lib/ForecastChart.svelte';
	import { ui } from '#lib/ui.svelte.ts';

	type Snapshot = { t: number; community_p: number; n_forecasters: number };
	type PublicForecast = { probability: number; rationale: string | null; created_at: number; username: string; display_name: string | null };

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
	const canForecast = $derived(!!q && q.status === 'open' && nowMs < closeMs);
	const embedCode = $derived(
		q ? `<iframe src="${page.url.origin}/embed/q/${q.slug}" width="360" height="190" style="border:0" title="${q.title.replace(/"/g, '&quot;')}"></iframe>` : ''
	);

	const statusWord = $derived(
		!q
			? ''
			: q.status === 'resolved'
				? `Resolved ${q.resolution === 'yes' ? 'YES' : 'NO'}`
				: q.status === 'closed'
					? 'Closed'
					: (STATUS_LABEL[q.status] ?? q.status)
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
	<p class="muted">It may have been removed or not published yet. <a href="/">Back to all questions</a>.</p>
{:else if loadError}
	<div class="alert error" role="alert">{loadError}</div>
{:else if !q}
	<p class="muted">Loading…</p>
{:else}
	<article class="question">
		<header class="q-head">
			<p class="crumbs meta-caps">
				<a href="/">Questions</a>
				<span class="sep" aria-hidden="true">/</span>
				<a href="/?region={encodeURIComponent(q.region)}&status=all">{REGIONS[q.region] ?? q.region}</a>
				<span class="sep" aria-hidden="true">/</span>
				<span>{CATEGORIES[q.category] ?? q.category}</span>
				<span class="sep" aria-hidden="true">·</span>
				<span class="status status-{q.status} {q.status === 'resolved' ? `res-${q.resolution}` : ''}">{statusWord}</span>
			</p>
			<h1 class="title">{q.title}</h1>
		</header>

		{#if q.status === 'resolved' || q.status === 'annulled'}
			<section class="result {q.status === 'resolved' ? `res-${q.resolution}` : 'annulled'}" aria-labelledby="result-h">
				<h2 id="result-h" class="result-word">
					{#if q.status === 'resolved'}Resolved {q.resolution === 'yes' ? 'YES' : 'NO'}{:else}Annulled, not scored{/if}
				</h2>
				{#if q.resolution_note}<div class="prose">{@html md(q.resolution_note)}</div>{/if}
				{#if q.resolution_link}
					<p class="small"><a href={q.resolution_link} target="_blank" rel="noopener noreferrer">Official source ↗</a></p>
				{/if}
			</section>
		{/if}

		<div class="layout">
			<section class="community" aria-labelledby="community-h">
				<h2 id="community-h" class="visually-hidden">Community forecast</h2>
				{#if q.community_p !== null}
					<div class="big num" aria-describedby="community-label">{Math.round(q.community_p * 100)}<span>%</span></div>
					<p id="community-label" class="meta-caps">
						Community forecast{q.status === 'open' ? '' : ' at close'} · <span class="num">{q.n_forecasters}</span> forecaster{q.n_forecasters === 1 ? '' : 's'}
					</p>
					<ForecastChart community={communitySeries} mine={mySeries} start={openMs} end={chartEnd} />
				{:else}
					<p class="no-crowd">
						{canForecast ? 'No crowd forecast yet. Be one of the first three.' : 'No crowd forecast. Fewer than three people forecast.'}
					</p>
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
										<a href="/u/{f.username}">{f.display_name || f.username}</a>
										<span class="num pf-p">{pct(f.probability)}</span>
									</div>
									{#if f.rationale}<div class="prose small muted">{@html md(f.rationale)}</div>{/if}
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
					<p class="xs"><a href="/about#scoring">How scoring works</a></p>
				{/if}

				{#if myLatest}
					<p class="small">
						Your {q.status === 'open' ? 'current' : 'final'} forecast: <strong class="num">{pct(myLatest.probability)}</strong>
						<span class="muted xs">({fmtDateTime(myLatest.created_at)})</span>
					</p>
				{/if}

				{#if canForecast}
					{#if !auth.user}
						<a class="btn submit" href="/login?next={encodeURIComponent(page.url.pathname)}">Sign in to forecast</a>
					{:else}
						<form onsubmit={submit}>
							<label for="prob">Probability this resolves YES</label>
							<div class="prob-display num" aria-hidden="true">{percent}%</div>
							<input id="prob" class="slider" type="range" min="1" max="99" step="1" bind:value={percent} aria-valuetext="{percent} percent" />
							<div class="slider-scale xs muted" aria-hidden="true"><span>1%</span><span>50%</span><span>99%</span></div>
							<div class="fine">
								<button type="button" class="btn secondary step" onclick={() => nudge(-1)} aria-label="Decrease by 1 point">−1</button>
								<label class="visually-hidden" for="prob-n">Probability in percent</label>
								<input id="prob-n" type="number" min="1" max="99" step="1" bind:value={percent} inputmode="numeric" />
								<button type="button" class="btn secondary step" onclick={() => nudge(1)} aria-label="Increase by 1 point">+1</button>
							</div>
							<div class="field">
								<label for="rationale">Rationale <span class="muted">(optional)</span></label>
								<textarea id="rationale" bind:value={rationale} maxlength="1000" placeholder="What's driving your forecast?"></textarea>
								<div class="hint">{rationale.length}/1000 · Public after close.</div>
							</div>
							{#if formError}<div class="alert error" role="alert">{formError}</div>{/if}
							{#if formOk}<div class="alert success" role="status">{formOk}</div>{/if}
							<button class="btn submit" type="submit" disabled={submitting}>
								{submitting ? 'Saving…' : myLatest ? 'Update forecast' : 'Submit forecast'}
							</button>
							<p class="xs muted note"><span class="cap">{relativeClose(q.close_time)}</span>.</p>
						</form>
					{/if}
				{:else if q.status === 'open'}
					<p class="small muted">Forecasting has closed.</p>
				{:else if !myLatest}
					<p class="small muted">You didn't forecast on this question.</p>
				{/if}

				<details class="embed small" bind:open={embedOpen}>
					<summary>Embed this question</summary>
					<p class="xs muted">Paste this into any web page. It shows the live community forecast.</p>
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
	.crumbs {
		display: flex;
		align-items: baseline;
		gap: var(--s2);
		flex-wrap: wrap;
		margin: 0 0 var(--s5);
	}
	.crumbs a {
		color: var(--text-muted);
		text-decoration: none;
	}
	.crumbs a:hover {
		color: #fff;
	}
	.sep {
		color: var(--text-dim);
	}
	.status-closed {
		color: var(--text);
	}
	.status-annulled {
		color: var(--text-dim);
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
		color: var(--text-muted);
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
		margin-bottom: var(--s4);
	}
	.big span {
		font-size: 0.42em;
		letter-spacing: -0.03em;
		color: var(--brand);
		vertical-align: 0.95em;
	}
	.community .meta-caps {
		margin: 0 0 var(--s6);
	}
	.no-crowd {
		font-size: var(--fs-lg);
		color: var(--text-muted);
		margin: 0;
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
	.facts dt,
	.stat-label {
		display: block;
		font-family: var(--font-mono);
		color: var(--text-muted);
		font-size: 0.625rem;
		text-transform: uppercase;
		letter-spacing: 0.16em;
		margin-bottom: var(--s2);
	}
	.facts dd {
		margin: 0;
		font-weight: 600;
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
		margin: 0;
	}
	.slider-scale {
		display: flex;
		justify-content: space-between;
		margin-bottom: var(--s3);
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
	.cap {
		display: inline-block;
	}
	.cap::first-letter {
		text-transform: uppercase;
	}
	.note {
		margin: var(--s3) 0 0;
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
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 0.6875rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
	}
	.embed summary:hover {
		color: #fff;
	}
	.embed textarea {
		width: 100%;
		font-family: var(--font-mono);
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
