<script lang="ts">
	import { page } from '$app/state';
	import { pb, fetchCards, errorMessage, type Question, type Forecast, type Snapshot, type Score, type Card, type User } from '#lib/pb.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import { md } from '#lib/markdown.ts';
	import { REGIONS, CATEGORIES, STATUS_LABEL, pct, num, signed, fmtDate, fmtDateTime, toDate, relativeClose } from '#lib/format.ts';
	import ForecastChart from '#lib/ForecastChart.svelte';

	let q = $state<Question | null>(null);
	let card = $state<Card | null>(null);
	let snapshots = $state<Snapshot[]>([]);
	let mine = $state<Forecast[]>([]);
	let myScore = $state<Score | null>(null);
	let publicForecasts = $state<(Forecast & { expand?: { user?: User } })[]>([]);
	let notFound = $state(false);
	let loadError = $state('');

	// forecast form
	let percent = $state(50);
	let rationale = $state('');
	let submitting = $state(false);
	let formError = $state('');
	let formOk = $state('');

	const slug = $derived(page.params.slug);

	async function loadQuestion() {
		notFound = false;
		loadError = '';
		try {
			q = await pb.collection('questions').getFirstListItem<Question>(pb.filter('slug = {:s}', { s: slug }));
		} catch (e: any) {
			q = null;
			if (e?.status === 404) notFound = true;
			else loadError = errorMessage(e);
			return;
		}
		await Promise.all([loadCommunity(), loadMine(), loadPublic()]);
	}

	async function loadCommunity() {
		if (!q) return;
		const [snaps, cards] = await Promise.all([
			pb.collection('snapshots').getFullList<Snapshot>({ filter: pb.filter('question = {:q}', { q: q.id }), sort: 'created' }),
			fetchCards([q.id])
		]);
		snapshots = snaps;
		card = cards[q.id] ?? null;
	}

	async function loadMine() {
		mine = [];
		myScore = null;
		if (!q || !auth.user) return;
		mine = await pb.collection('forecasts').getFullList<Forecast>({
			filter: pb.filter('question = {:q} && user = {:u}', { q: q.id, u: auth.user.id }),
			sort: 'created'
		});
		const last = mine[mine.length - 1];
		if (last) percent = Math.round(last.probability * 100);
		if (q.status === 'resolved') {
			try {
				myScore = await pb
					.collection('scores')
					.getFirstListItem<Score>(pb.filter('question = {:q} && user = {:u}', { q: q.id, u: auth.user.id }));
			} catch {
				myScore = null;
			}
		}
	}

	async function loadPublic() {
		publicForecasts = [];
		if (!q || q.status === 'open') return;
		// Individual forecasts become public once a question closes. Show each forecaster's final forecast.
		const all = await pb.collection('forecasts').getFullList<Forecast & { expand?: { user?: User } }>({
			filter: pb.filter('question = {:q} && created < {:c}', { q: q.id, c: q.close_time }),
			sort: '-created',
			expand: 'user',
			fields: 'id,user,probability,rationale,created,expand.user.username,expand.user.display_name'
		});
		const seen = new Set<string>();
		publicForecasts = all.filter((f) => (seen.has(f.user) ? false : (seen.add(f.user), true)));
	}

	$effect(() => {
		void slug;
		void auth.user?.id;
		loadQuestion();
	});

	const closeMs = $derived(toDate(q?.close_time)?.getTime() ?? Date.now());
	const openMs = $derived(
		toDate(q?.open_time)?.getTime() ?? (snapshots[0] ? toDate(snapshots[0].created)!.getTime() : Date.now() - 86400e3)
	);
	const chartEnd = $derived(q?.status === 'open' ? Math.min(Date.now(), closeMs) : closeMs);
	const communitySeries = $derived(
		snapshots.map((s) => ({ t: toDate(s.created)!.getTime(), p: s.community_p })).filter((s) => s.t < closeMs)
	);
	const mySeries = $derived(mine.map((f) => ({ t: toDate(f.created)!.getTime(), p: f.probability })));
	const myLatest = $derived(mine.length ? mine[mine.length - 1] : null);
	const canForecast = $derived(!!q && q.status === 'open' && Date.now() < closeMs);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!q || !auth.user) return;
		formError = '';
		formOk = '';
		const p = Math.round(Math.min(99, Math.max(1, Number(percent)))) / 100;
		submitting = true;
		try {
			await pb.collection('forecasts').create({ user: auth.user.id, question: q.id, probability: p, rationale: rationale.trim() });
			formOk = `Saved: ${Math.round(p * 100)}%.`;
			rationale = '';
			await Promise.all([loadMine(), loadCommunity()]);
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
		<p class="crumbs xs">
			<a href="/">Questions</a>
			<span aria-hidden="true">/</span>
			<a href="/?region={encodeURIComponent(q.region)}&status=all">{REGIONS[q.region] ?? q.region}</a>
			<span class="chip">{CATEGORIES[q.category] ?? q.category}</span>
			<span class="chip status-{q.status}">{STATUS_LABEL[q.status] ?? q.status}</span>
		</p>
		<h1 class="title">{q.title}</h1>

		{#if q.status === 'resolved'}
			<div class="result {q.resolution === 'yes' ? 'yes' : 'no'}" role="status">
				<div class="result-head">
					<span class="result-mark" aria-hidden="true">{q.resolution === 'yes' ? '✓' : '✗'}</span>
					<span>Resolved <strong>{q.resolution === 'yes' ? 'YES' : 'NO'}</strong></span>
				</div>
				{#if q.resolution_note}<div class="prose small">{@html md(q.resolution_note)}</div>{/if}
				{#if q.resolution_link}
					<p class="small"><a href={q.resolution_link} target="_blank" rel="noopener noreferrer">Official source for the resolution ↗</a></p>
				{/if}
			</div>
		{:else if q.status === 'annulled'}
			<div class="result annulled" role="status">
				<div class="result-head"><span>This question was <strong>annulled</strong>. It is not scored.</span></div>
				{#if q.resolution_note}<div class="prose small">{@html md(q.resolution_note)}</div>{/if}
			</div>
		{/if}

		<div class="layout">
			<section class="community" aria-labelledby="community-h">
					<h2 id="community-h" class="visually-hidden">Community forecast</h2>
					<div class="headline">
						{#if card && card.p !== null}
							<div class="big num" aria-describedby="community-label">{pct(card.p)}</div>
							<div id="community-label" class="muted small">
								community forecast{q.status === 'open' ? '' : ' at close'} · <span class="num">{card.n}</span> forecaster{card.n === 1
									? ''
									: 's'}
							</div>
						{:else}
							<div class="big muted" aria-hidden="true">—</div>
							<div class="muted small">
								Not enough forecasts yet · <span class="num">{card?.n ?? 0}</span> forecaster{card?.n === 1 ? '' : 's'} (3 needed)
							</div>
						{/if}
					</div>
					<ForecastChart community={communitySeries} mine={mySeries} start={openMs} end={chartEnd} />
			</section>

			<div class="rest">
				<section class="criteria" aria-labelledby="criteria-h">
					<h2 id="criteria-h">Resolution criteria</h2>
					<div class="prose">{@html md(q.resolution_criteria)}</div>
					<dl class="facts small">
						<div><dt>Source</dt><dd>{q.resolution_source}</dd></div>
						<div><dt>Forecasting closes</dt><dd>{fmtDateTime(q.close_time)}</dd></div>
						<div><dt>Resolves by</dt><dd>{fmtDate(q.resolve_by)}</dd></div>
					</dl>
				</section>

				{#if q.body}
					<section class="background" aria-labelledby="bg-h">
						<h2 id="bg-h">Background</h2>
						<div class="prose">{@html md(q.body)}</div>
					</section>
				{/if}

				{#if publicForecasts.length}
					<section aria-labelledby="pf-h" class="public-forecasts">
						<h2 id="pf-h">Final forecasts</h2>
						<p class="small muted">Each forecaster's last forecast before close. Individual forecasts are public once a question closes.</p>
						<ul>
							{#each publicForecasts as f (f.id)}
								<li>
									<div class="pf-row">
										<a href="/u/{f.expand?.user?.username}">{f.expand?.user?.display_name || f.expand?.user?.username}</a>
										<span class="num pf-p">{pct(f.probability)}</span>
									</div>
									{#if f.rationale}<div class="prose small muted">{@html md(f.rationale)}</div>{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/if}
			</div>

			<aside class="side-col" aria-labelledby="yours-h">
				<div class="panel forecast-panel">
					<h2 id="yours-h">Your forecast</h2>

					{#if myScore}
						<div class="score">
							<div><span class="muted xs">Your Brier score</span><div class="num score-n">{num(myScore.brier)}</div></div>
							<div>
								<span class="muted xs">vs. community</span>
								<div class="num score-n {myScore.relative > 0 ? 'pos' : myScore.relative < 0 ? 'neg' : ''}">{signed(myScore.relative)}</div>
							</div>
							<div><span class="muted xs">Coverage</span><div class="num score-n">{pct(myScore.coverage)}</div></div>
						</div>
						<p class="xs muted">Lower Brier is better. A positive “vs. community” means you beat the crowd. <a href="/about#scoring">How scoring works</a></p>
					{/if}

					{#if myLatest}
						<p class="small">
							Your {q.status === 'open' ? 'current' : 'final'} forecast: <strong class="num">{pct(myLatest.probability)}</strong>
							<span class="muted xs">({fmtDateTime(myLatest.created)})</span>
						</p>
					{/if}

					{#if canForecast}
						{#if !auth.user}
							<p class="small">Log in to make a forecast and build your track record.</p>
							<p><a class="btn" href="/login?next={encodeURIComponent(page.url.pathname)}">Log in to forecast</a></p>
							<p class="xs muted">New here? <a href="/signup">Create a free account</a>.</p>
						{:else if !auth.user.verified}
							<p class="small">Please verify your email address before forecasting.</p>
							<p><a class="btn secondary" href="/verify">Resend verification email</a></p>
						{:else}
							<form onsubmit={submit}>
								<label for="prob">Probability this resolves YES</label>
								<div class="prob-display num" aria-hidden="true">{percent}%</div>
								<input
									id="prob"
									class="slider"
									type="range"
									min="1"
									max="99"
									step="1"
									bind:value={percent}
									aria-valuetext="{percent} percent"
								/>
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
									<div class="hint">{rationale.length}/1000 · Visible to others after the question closes.</div>
								</div>
								{#if formError}<div class="alert error" role="alert">{formError}</div>{/if}
								{#if formOk}<div class="alert success" role="status">{formOk}</div>{/if}
								<button class="btn submit" type="submit" disabled={submitting}>
									{submitting ? 'Saving…' : myLatest ? 'Update forecast' : 'Submit forecast'}
								</button>
								<p class="xs muted note">
									Forecasts can be updated any time before close and are scored over time, so early, accurate forecasts count most.
									<span class="cap">{relativeClose(q.close_time)}</span>.
								</p>
							</form>
						{/if}
					{:else if q.status === 'open'}
						<p class="small muted">Forecasting has closed.</p>
					{:else if !myLatest}
						<p class="small muted">You didn't forecast on this question.</p>
					{/if}
				</div>
			</aside>
		</div>
	</article>
{/if}

<style>
	.crumbs {
		display: flex;
		align-items: center;
		gap: var(--s2);
		flex-wrap: wrap;
		color: var(--text-muted);
		margin-bottom: var(--s3);
	}
	.crumbs a {
		color: var(--text-muted);
	}
	.status-open {
		border-color: var(--yes);
		color: var(--yes);
	}
	.title {
		font-size: clamp(1.4rem, 3.5vw, 2rem);
		max-width: 48rem;
		margin-bottom: var(--s5);
	}
	.result {
		border: 1px solid var(--line);
		border-left: 4px solid var(--text-muted);
		border-radius: var(--radius);
		padding: var(--s4);
		margin-bottom: var(--s5);
		background: var(--bg-soft);
	}
	.result.yes {
		border-left-color: var(--yes);
		background: var(--yes-soft);
	}
	.result.no {
		border-left-color: var(--no);
		background: var(--no-soft);
	}
	.result-head {
		display: flex;
		align-items: center;
		gap: var(--s2);
		font-size: var(--fs-lg);
		margin-bottom: var(--s2);
	}
	.result.yes .result-head {
		color: var(--yes);
	}
	.result.no .result-head {
		color: var(--no);
	}
	.result-mark {
		font-weight: 700;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 22rem;
		grid-template-areas: 'comm side' 'rest side';
		grid-template-rows: auto 1fr;
		column-gap: var(--s6);
		align-items: start;
	}
	.community {
		grid-area: comm;
	}
	.rest {
		grid-area: rest;
	}
	.side-col {
		grid-area: side;
	}
	.headline {
		margin-bottom: var(--s3);
	}
	.big {
		font-size: var(--fs-xxl);
		font-weight: 650;
		line-height: 1;
		letter-spacing: -0.03em;
	}
	.community {
		margin-bottom: var(--s6);
	}
	.criteria {
		border: 2px solid var(--text);
		border-radius: var(--radius);
		padding: var(--s5);
		margin-bottom: var(--s6);
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
		gap: var(--s3);
		margin: var(--s4) 0 0;
		padding-top: var(--s4);
		border-top: 1px solid var(--line);
	}
	.facts dt {
		color: var(--text-muted);
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.facts dd {
		margin: 0;
		font-weight: 600;
	}
	.background {
		margin-bottom: var(--s6);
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
	.pf-row {
		display: flex;
		justify-content: space-between;
		gap: var(--s3);
	}
	.pf-p {
		font-weight: 650;
	}
	.side-col {
		position: sticky;
		top: var(--s4);
	}
	.forecast-panel h2 {
		font-size: var(--fs-md);
	}
	.prob-display {
		font-size: 2.75rem;
		font-weight: 650;
		line-height: 1.1;
		letter-spacing: -0.03em;
		margin: var(--s2) 0;
	}
	.slider {
		width: 100%;
		height: 44px;
		accent-color: var(--accent);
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
		margin-bottom: var(--s4);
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
		margin-top: var(--s3);
		margin-bottom: 0;
	}
	.score {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--s2);
		padding: var(--s3) 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
		margin-bottom: var(--s2);
	}
	.score-n {
		font-size: var(--fs-lg);
		font-weight: 650;
	}
	@media (max-width: 900px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas: 'comm' 'side' 'rest';
			grid-template-rows: auto;
		}
		.side-col {
			position: static;
			margin-bottom: var(--s6);
		}
	}
</style>
