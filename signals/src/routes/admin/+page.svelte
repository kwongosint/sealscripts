<script lang="ts">
	import { onMount } from 'svelte';
	import { api, errorMessage, type Question, type Status } from '#lib/api.ts';
	import { auth, refreshAuth } from '#lib/auth.svelte.ts';
	import { REGIONS, CATEGORIES, STATUS_LABEL, pct, fmtDate, fmtMonth, toLocalInput, fromLocalInput } from '#lib/format.ts';
	import { readLibrary } from '#lib/library.ts';

	type Row = Pick<
		Question,
		'id' | 'slug' | 'title' | 'status' | 'resolution' | 'region' | 'category' | 'open_time' | 'close_time' | 'resolve_by' | 'featured' | 'n_forecasters' | 'community_p' | 'scored' | 'resolved_at'
	>;
	type Usage = {
		day: string;
		rows_read: number;
		rows_written: number;
		queries: number;
		db_size_bytes: number | null;
		limits: { rows_read: number; rows_written: number; db_size_bytes: number };
		note: string;
	};

	let rows = $state<Row[]>([]);
	let usage = $state<Usage | null>(null);
	let filter = $state<'all' | Status>('all');
	let error = $state('');
	let notice = $state('');
	// The guide starts open until the admin closes it once.
	let guideOpen = $state(typeof localStorage === 'undefined' || localStorage.getItem('admin-guide') !== 'closed');
	$effect(() => {
		localStorage.setItem('admin-guide', guideOpen ? 'open' : 'closed');
	});

	// Editor: null = closed, '' = new question, id = editing
	let editingId = $state<string | null>(null);
	let editingStatus = $state<Status>('draft');
	let form = $state(blank());
	let saving = $state(false);
	let formError = $state('');
	// Once a question has forecasts, criteria, source and dates need a public amendment note.
	let hasForecasts = $state(false);
	let original = $state({ resolution_criteria: '', resolution_source: '', close: '', resolve: '' });
	let amendmentNote = $state('');
	const lockedChanges = $derived(
		editingId && hasForecasts
			? [
					form.resolution_criteria.trim() !== original.resolution_criteria && 'resolution criteria',
					form.resolution_source.trim() !== original.resolution_source && 'source',
					form.close !== original.close && 'close date',
					form.resolve !== original.resolve && 'resolve-by date'
				].filter((x): x is string => !!x)
			: []
	);

	// Resolve dialog
	let resolving = $state<Row | null>(null);
	let res = $state({ resolution: 'yes' as 'yes' | 'no', resolution_note: '', resolution_link: '' });
	let resError = $state('');

	function blank() {
		const t = Math.floor(Date.now() / 1000);
		const day = 86400;
		return {
			title: '',
			slug: '',
			body: '',
			resolution_criteria: '',
			resolution_source: '',
			region: 'CN',
			category: 'trade',
			open: toLocalInput(t),
			close: toLocalInput(t + 30 * day),
			resolve: toLocalInput(t + 45 * day),
			featured: false
		};
	}

	async function load() {
		error = '';
		try {
			const [q, u] = await Promise.all([api<{ items: Row[] }>('/api/admin/questions'), api<Usage>('/api/admin/usage')]);
			rows = q.items;
			usage = u;
		} catch (e) {
			error = errorMessage(e);
		}
	}

	onMount(async () => {
		const me = auth.loaded ? auth.user : await refreshAuth();
		if (me?.is_admin) load();
	});

	const shown = $derived(filter === 'all' ? rows : rows.filter((r) => r.status === filter));
	const pending = $derived(rows.filter((r) => r.status === 'resolved' && !r.scored).length);

	// Monthly pipeline: a question counts toward the month it is resolved in (UTC).
	const monthKey = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);
	const pipeline = $derived.by(() => {
		const d = new Date();
		const thisM = d.toISOString().slice(0, 7);
		const nextM = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
		const live = (r: Row) => r.status === 'open' || r.status === 'closed';
		const count = (m: string) => ({
			resolved: rows.filter((r) => r.status === 'resolved' && r.resolved_at && monthKey(r.resolved_at) === m).length,
			due: rows.filter((r) => live(r) && monthKey(r.resolve_by) === m).length,
			drafts: rows.filter((r) => r.status === 'draft' && monthKey(r.resolve_by) === m).length
		});
		return { thisM, nextM, now: count(thisM), next: count(nextM) };
	});

	function newQuestion() {
		form = blank();
		editingId = '';
		editingStatus = 'draft';
		formError = '';
		hasForecasts = false;
		amendmentNote = '';
	}

	async function edit(r: Row) {
		formError = '';
		try {
			const q = await api<Question>(`/api/admin/questions/${r.id}`);
			form = {
				title: q.title,
				slug: q.slug,
				body: q.body,
				resolution_criteria: q.resolution_criteria,
				resolution_source: q.resolution_source,
				region: q.region,
				category: q.category,
				open: toLocalInput(q.open_time),
				close: toLocalInput(q.close_time),
				resolve: toLocalInput(q.resolve_by),
				featured: !!q.featured
			};
			original = { resolution_criteria: q.resolution_criteria, resolution_source: q.resolution_source, close: form.close, resolve: form.resolve };
			hasForecasts = !!q.has_forecasts;
			amendmentNote = '';
			editingId = q.id;
			editingStatus = q.status;
		} catch (e) {
			error = errorMessage(e);
		}
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		formError = '';
		const body: Record<string, unknown> = {
			title: form.title,
			body: form.body,
			resolution_criteria: form.resolution_criteria,
			resolution_source: form.resolution_source,
			region: form.region,
			category: form.category,
			close_time: fromLocalInput(form.close),
			resolve_by: fromLocalInput(form.resolve),
			featured: form.featured
		};
		if (editingStatus === 'draft') {
			body.open_time = fromLocalInput(form.open);
			if (form.slug.trim()) body.slug = form.slug.trim();
		}
		if (editingStatus === 'resolved' || editingStatus === 'annulled') {
			delete body.close_time;
			delete body.resolve_by;
		}
		if (editingId) {
			// Send a date only if its field changed, so minute rounding never counts as an edit.
			if (form.close === original.close) delete body.close_time;
			if (form.resolve === original.resolve) delete body.resolve_by;
			if (lockedChanges.length) {
				if (amendmentNote.trim().length < 5) {
					formError = `Add an amendment note (at least 5 characters) explaining the change to the ${lockedChanges.join(', ')}.`;
					saving = false;
					return;
				}
				body.amendment_note = amendmentNote.trim();
			}
		}
		try {
			if (editingId) await api(`/api/admin/questions/${editingId}`, { method: 'PATCH', body });
			else await api('/api/admin/questions', { method: 'POST', body });
			notice = editingId ? 'Saved.' : 'Draft created. Open it when it is ready.';
			editingId = null;
			await load();
		} catch (err) {
			formError = errorMessage(err);
		} finally {
			saving = false;
		}
	}

	const scheduled = (r: Row) => r.status === 'open' && r.open_time * 1000 > Date.now();

	async function setStatus(r: Row, action: 'open' | 'start' | 'close' | 'annul') {
		const verb = { open: 'Open', start: 'Open now', close: 'Close', annul: 'Annul' }[action];
		const done = {
			open: r.open_time * 1000 > Date.now() ? `Scheduled. It starts taking forecasts on ${fmtDate(r.open_time)}.` : 'Opened.',
			start: 'Opened. It is taking forecasts now.',
			close: 'Closed. Scoring waits until you resolve it.',
			annul: 'Annulled. It will not be scored.'
		}[action];
		if (!confirm(`${verb} “${r.title}”? This can't be undone.`)) return;
		error = '';
		try {
			await api(`/api/admin/questions/${r.id}/status`, { method: 'POST', body: { action } });
			notice = done;
			await load();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	function startResolve(r: Row) {
		resolving = r;
		res = { resolution: 'yes', resolution_note: '', resolution_link: '' };
		resError = '';
	}

	async function resolve(e: SubmitEvent) {
		e.preventDefault();
		if (!resolving) return;
		resError = '';
		try {
			await api(`/api/admin/questions/${resolving.id}/status`, { method: 'POST', body: { action: 'resolve', ...res } });
			notice = 'Resolved. Scores are written by the cron Worker within about 10–20 minutes.';
			resolving = null;
			await load();
		} catch (err) {
			resError = errorMessage(err);
		}
	}

	// Import from the question library (CSV download of the sheet)
	let fileInput = $state<HTMLInputElement | null>(null);
	let importing = $state<{ done: number; of: number } | null>(null);
	let importProblems = $state<{ row: number; message: string }[]>([]);

	async function importCsv(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		error = '';
		notice = '';
		importProblems = [];
		const lib = readLibrary(await file.text());
		const problems = [...lib.problems];
		let created = 0;
		let skipped = 0;
		importing = { done: 0, of: lib.drafts.length };
		try {
			for (let i = 0; i < lib.drafts.length; i += 50) {
				const part = lib.drafts.slice(i, i + 50);
				const r = await api<{ created: number; skipped: number; errors: { index: number; message: string }[] }>('/api/admin/questions/import', {
					method: 'POST',
					body: { items: part.map((d) => d.draft) }
				});
				created += r.created;
				skipped += r.skipped;
				for (const err of r.errors) problems.push({ row: part[err.index].row, message: err.message });
				importing = { done: Math.min(i + 50, lib.drafts.length), of: lib.drafts.length };
			}
		} catch (err) {
			error = `Import stopped: ${errorMessage(err)} ${created} drafts were added before it stopped; importing the file again skips them.`;
		}
		importing = null;
		importProblems = problems.sort((a, b) => a.row - b.row);
		if (!error) {
			notice = `Imported ${created} draft${created === 1 ? '' : 's'}.` +
				(skipped ? ` ${skipped} already on the site, skipped.` : '') +
				(lib.left ? ` ${lib.left} marked Cut, Published or Resolved, left out.` : '') +
				(problems.length ? ` ${problems.length} row${problems.length === 1 ? '' : 's'} with problems, listed below.` : '');
		}
		await load();
	}

	const needsNumber = (title: string) => /\[X\]/i.test(title);

	const share = (n: number, of: number) => Math.min(100, (n / of) * 100);
</script>

<svelte:head><title>Admin — Sealscripts Signals</title></svelte:head>

{#if !auth.loaded}
	<p>Loading…</p>
{:else if !auth.user}
	<p>Please <a href="/login?next=/admin">sign in</a>.</p>
{:else if !auth.user.is_admin}
	<h1>Admins only</h1>
{:else}
	<div class="head page-head split">
		<h1>Admin</h1>
		<div class="head-actions">
			<button class="btn secondary" onclick={() => fileInput?.click()} disabled={!!importing}>
				{importing ? `Importing ${importing.done} / ${importing.of}…` : 'Import CSV'}
			</button>
			<input bind:this={fileInput} type="file" accept=".csv,text/csv" hidden onchange={importCsv} />
			<button class="btn" onclick={newQuestion}>New question</button>
		</div>
	</div>
	<details class="panel guide" bind:open={guideOpen}>
		<summary><strong>How to run a question</strong></summary>
		<ol>
			<li>
				<strong>Create a draft.</strong> Click <em>New question</em>. Write a yes/no title, exact resolution criteria and the official
				source you will check (e.g. a statistics office). Drafts are invisible to the public, so you can edit freely.
				Or click <em>Import CSV</em> to add many drafts at once from the question library sheet (download one tab as CSV first).
				Drafts marked <em>needs [X]</em> must have the [X] replaced with a number before they can open.
			</li>
			<li><strong>Open it.</strong> Click <em>Open</em>. It appears on the home page and people can forecast until the close time.</li>
			<li>
				<strong>Let it close.</strong> The cron Worker closes it automatically at the close time (or click <em>Close now</em> to end it
				early). Forecasts become public once it closes.
			</li>
			<li>
				<strong>Resolve it.</strong> When the official figure is published, read it yourself, click <em>Resolve</em>, pick YES or NO,
				and add a short note plus a link to the source. If the source never publishes or the question turns out ambiguous, click
				<em>Annul</em> instead (nobody is scored).
			</li>
			<li>
				<strong>Scores appear.</strong> The cron Worker scores everyone within about 10–20 minutes and updates the leaderboard. Nothing
				else to do.
			</li>
		</ol>
		<p>
			Rules: business, trade, markets, economics, tech and consumer questions only — no politics, leadership, military or elections.
			No prizes or money on outcomes. Status only moves forward (draft → open → closed → resolved/annulled) and can't be undone.
		</p>
	</details>

	{#if error}<div class="alert error" role="alert">{error}</div>{/if}
	{#if notice}<div class="alert success" role="status">{notice}</div>{/if}
	{#if importProblems.length}
		<details class="panel problems" open>
			<summary><strong>Rows not imported ({importProblems.length})</strong></summary>
			<ul>
				{#each importProblems as p}<li><span class="num">Row {p.row}</span> — {p.message}</li>{/each}
			</ul>
		</details>
	{/if}

	{#if usage}
		<section class="panel usage" aria-labelledby="usage-h">
			<h2 id="usage-h">Free-tier usage today</h2>
			<div class="meters">
				{#each [{ label: 'D1 rows read', n: usage.rows_read, of: usage.limits.rows_read }, { label: 'D1 rows written', n: usage.rows_written, of: usage.limits.rows_written }] as m}
					<div class="meter">
						<div><strong>{m.label}</strong> <span class="num">{m.n.toLocaleString()} / {m.of.toLocaleString()}</span></div>
						<div class="bar" role="meter" aria-valuemin="0" aria-valuemax={m.of} aria-valuenow={m.n} aria-label={m.label}>
							<span class={{ warn: share(m.n, m.of) > 70 }} style="width: {share(m.n, m.of)}%"></span>
						</div>
					</div>
				{/each}
				{#if usage.db_size_bytes !== null}
					<div class="meter">
						<div><strong>Database size</strong> <span class="num">{(usage.db_size_bytes / 1048576).toFixed(1)} MB / 500 MB</span></div>
						<div class="bar"><span style="width: {share(usage.db_size_bytes, usage.limits.db_size_bytes)}%"></span></div>
					</div>
				{/if}
			</div>
			<p>{usage.note} Questions waiting to be scored: {pending}.</p>
		</section>
	{/if}

	{#if editingId !== null}
		<form class="panel editor" onsubmit={save}>
			<h2>{editingId ? 'Edit question' : 'New question'} {#if editingId}<span class="chip">{STATUS_LABEL[editingStatus]}</span>{/if}</h2>
			{#if editingId && hasForecasts}
				<div class="alert warn" role="note">This question has forecasts. Changes to criteria or dates need an amendment note and will be shown publicly.</div>
			{/if}
			<div class="field">
				<label for="f-title">Title</label>
				<input id="f-title" bind:value={form.title} required minlength="5" maxlength="200" placeholder="Will …?" />
			</div>
			{#if editingStatus === 'draft'}
				<div class="field">
					<label for="f-slug">Slug (optional)</label>
					<input id="f-slug" bind:value={form.slug} maxlength="120" pattern="[a-z0-9]+(-[a-z0-9]+)*" />
				</div>
			{/if}
			<div class="field">
				<label for="f-criteria">Resolution criteria (markdown)</label>
				<textarea id="f-criteria" bind:value={form.resolution_criteria} required minlength="10" rows="4"></textarea>
			</div>
			<div class="field">
				<label for="f-source">Official resolution source</label>
				<input id="f-source" bind:value={form.resolution_source} required minlength="3" maxlength="300" placeholder="e.g. General Administration of Customs of China" />
			</div>
			<div class="field">
				<label for="f-body">Background (markdown, optional)</label>
				<textarea id="f-body" bind:value={form.body} rows="5"></textarea>
			</div>
			<div class="grid3">
				<div class="field">
					<label for="f-region">Region</label>
					<select id="f-region" bind:value={form.region}>{#each Object.entries(REGIONS) as [v, l]}<option value={v}>{l}</option>{/each}</select>
				</div>
				<div class="field">
					<label for="f-cat">Category</label>
					<select id="f-cat" bind:value={form.category}>{#each Object.entries(CATEGORIES) as [v, l]}<option value={v}>{l}</option>{/each}</select>
				</div>
				<label class="check"><input type="checkbox" bind:checked={form.featured} /> Featured</label>
			</div>
			<div class="grid3">
				<div class="field">
					<label for="f-open">Opens (UTC)</label>
					<input id="f-open" type="datetime-local" bind:value={form.open} disabled={editingStatus !== 'draft'} required />
				</div>
				<div class="field">
					<label for="f-close">Closes (UTC)</label>
					<input id="f-close" type="datetime-local" bind:value={form.close} disabled={editingStatus === 'resolved' || editingStatus === 'annulled'} required />
				</div>
				<div class="field">
					<label for="f-resolve">Resolve by (UTC)</label>
					<input id="f-resolve" type="datetime-local" bind:value={form.resolve} disabled={editingStatus === 'resolved' || editingStatus === 'annulled'} required />
				</div>
			</div>
			{#if lockedChanges.length}
				<div class="field">
					<label for="f-amend">Amendment note (shown publicly on the question)</label>
					<textarea id="f-amend" bind:value={amendmentNote} required minlength="5" maxlength="500" rows="2" placeholder="Why the {lockedChanges.join(', ')} changed"></textarea>
				</div>
			{/if}
			{#if formError}<div class="alert error" role="alert">{formError}</div>{/if}
			<button class="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create draft'}</button>
			<button class="btn secondary" type="button" onclick={() => (editingId = null)}>Cancel</button>
		</form>
	{/if}

	{#if resolving}
		<form class="panel editor" onsubmit={resolve}>
			<h2>Resolve: {resolving.title}</h2>
			<fieldset class="field">
				<legend>Outcome</legend>
				<label class="check"><input type="radio" bind:group={res.resolution} value="yes" /> YES</label>
				<label class="check"><input type="radio" bind:group={res.resolution} value="no" /> NO</label>
			</fieldset>
			<div class="field">
				<label for="r-note">Resolution note (markdown)</label>
				<textarea id="r-note" bind:value={res.resolution_note} required minlength="5" rows="3" placeholder="e.g. NBS reported 5.2% year on year on 15 July."></textarea>
			</div>
			<div class="field">
				<label for="r-link">Link to the official source</label>
				<input id="r-link" type="url" bind:value={res.resolution_link} required placeholder="https://" />
			</div>
			{#if resError}<div class="alert error" role="alert">{resError}</div>{/if}
			<button class="btn" type="submit">Resolve {res.resolution.toUpperCase()}</button>
			<button class="btn secondary" type="button" onclick={() => (resolving = null)}>Cancel</button>
		</form>
	{/if}

	<section class="panel pipeline" aria-labelledby="pipe-h">
		<h2 id="pipe-h">Monthly pipeline</h2>
		<p>
			<strong>{fmtMonth(pipeline.thisM)}:</strong> {pipeline.now.resolved} resolved, {pipeline.now.due} open or closed with a resolve-by date this month,
			{pipeline.now.drafts} drafts.
		</p>
		<p>
			<strong>{fmtMonth(pipeline.nextM)}:</strong> {pipeline.next.due} open or closed with a resolve-by date next month, {pipeline.next.drafts} drafts.
			Forecasters need at least 3 questions resolved in a month to be ranked, so aim for 5 or more.
		</p>
	</section>

	<section aria-labelledby="list-h">
		<div class="list-head">
			<h2 id="list-h">Questions</h2>
			<label>Show
				<select bind:value={filter}>
					<option value="all">All</option>
					{#each ['draft', 'open', 'closed', 'resolved', 'annulled'] as s}<option value={s}>{STATUS_LABEL[s]}</option>{/each}
				</select>
			</label>
		</div>
		<div class="table-wrap">
			<table>
				<thead>
					<tr><th>Question</th><th>Status</th><th class="num hide-sm">Forecasters</th><th class="num hide-sm">Community</th><th class="hide-sm">Closes</th><th>Actions</th></tr>
				</thead>
				<tbody>
					{#each shown as r (r.id)}
						<tr>
							<td>
								{#if r.status === 'draft'}{r.title}{:else}<a href="/q/{r.slug}">{r.title}</a>{/if}
								{#if r.status === 'draft' && needsNumber(r.title)}<span class="needs">needs [X]</span>{/if}
							</td>
							<td>
								{#if scheduled(r)}opens {fmtDate(r.open_time)}{:else}{r.status}{r.status === 'resolved' ? ` ${r.resolution?.toUpperCase()}` : ''}{r.status === 'resolved' && !r.scored ? ', scoring…' : ''}{/if}
							</td>
							<td class="num hide-sm">{r.n_forecasters}</td>
							<td class="num hide-sm">{pct(r.community_p)}</td>
							<td class="hide-sm">{fmtDate(r.close_time)}</td>
							<td class="actions">
								<button class="link-btn" onclick={() => edit(r)}>Edit</button>
								{#if r.status === 'draft'}<button class="link-btn" onclick={() => setStatus(r, 'open')}>Open</button>{/if}
								{#if scheduled(r)}<button class="link-btn" onclick={() => setStatus(r, 'start')}>Open now</button>
								{:else if r.status === 'open'}<button class="link-btn" onclick={() => setStatus(r, 'close')}>Close now</button>{/if}
								{#if r.status === 'closed'}
									<button class="link-btn" onclick={() => startResolve(r)}>Resolve</button>
									<button class="link-btn" onclick={() => setStatus(r, 'annul')}>Annul</button>
								{/if}
							</td>
						</tr>
					{:else}
						<tr><td colspan="6">No questions.</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
{/if}

<style>
	.head,
	.list-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--s4);
		flex-wrap: wrap;
	}
	.head-actions {
		display: flex;
		gap: var(--s3);
		flex-wrap: wrap;
	}
	.needs {
		color: var(--accent);
		margin-left: var(--s2);
	}
	.problems ul {
		margin: var(--s3) 0 0;
		padding-left: 1.25rem;
		max-height: 18rem;
		overflow: auto;
	}
	.problems summary {
		cursor: pointer;
	}
	.problems,
	.usage,
	.editor {
		margin: var(--s5) 0;
	}
	.guide {
		margin-top: 0;
		border: 1px solid var(--line-strong);
	}
	.guide summary {
		cursor: pointer;
	}
	.guide ol {
		margin: var(--s4) 0;
		padding-left: 1.25rem;
	}
	.guide li {
		margin-bottom: var(--s2);
	}
	.table-wrap {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		
		padding: 0 var(--s3);
	}
	.usage h2,
	.editor h2 {
		font-size: var(--fs-md);
	}
	.meters {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
		gap: var(--s5);
		margin: var(--s4) 0 var(--s5);
	}
	.bar {
		height: 8px;
		background: var(--raise);
		border: 1px solid var(--line);
		border-radius: 4px;
		overflow: hidden;
		margin-top: var(--s2);
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--yes);
	}
	.bar span.warn {
		background: var(--accent);
	}
	.grid3 {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: var(--s3);
		align-items: end;
	}
	.check {
		display: inline-flex;
		gap: var(--s2);
		align-items: center;
		margin-right: var(--s4);
		min-height: 44px;
	}
	.check input {
		width: auto;
	}
	fieldset {
		border: 0;
		padding: 0;
	}
	.list-head select {
		width: auto;
	}
	.actions {
		white-space: nowrap;
	}
	.actions button + button {
		margin-left: var(--s2);
	}
	@media (max-width: 640px) {
		/* Stack the action links so the title column keeps its width. */
		.actions {
			white-space: normal;
		}
		.actions button {
			display: block;
			min-height: 32px;
			white-space: nowrap;
		}
		.actions button + button {
			margin-left: 0;
		}
	}
</style>
