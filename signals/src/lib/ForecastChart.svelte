<script lang="ts">
	// A question's whole life on one timeline: opened → closes, with a "Today" marker.
	// The crowd (red) and the viewer's own forecast (white) are stepped lines that
	// carry on up to today. No clock times: only the open and close dates. uPlot.
	import uPlot from 'uplot';
	import 'uplot/dist/uPlot.min.css';
	import { onDestroy } from 'svelte';

	let {
		community = [],
		mine = [],
		start,
		end,
		now = Date.now()
	}: {
		community?: { t: number; p: number }[];
		mine?: { t: number; p: number }[];
		start: number; // ms: when the question opened
		end: number; // ms: when it closes (or closed)
		now?: number; // ms
	} = $props();

	let el: HTMLDivElement;
	let chart: uPlot | null = null;
	let ro: ResizeObserver | null = null;
	let readout = $state('');

	const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
	const shortDay = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

	// Where the lines stop: today while open, the close time once closed.
	const today = $derived(Math.min(Math.max(now, start), end));
	const isOpen = $derived(now < end);

	/** Step value of `series` at time t (null before its first point). */
	function stepAt(series: { t: number; p: number }[], t: number): number | null {
		let v: number | null = null;
		for (const s of series) {
			if (s.t <= t) v = s.p * 100;
			else break;
		}
		return v;
	}

	function buildData(): uPlot.AlignedData {
		const comm = community.slice().sort((a, b) => a.t - b.t);
		const me = mine.slice().sort((a, b) => a.t - b.t);
		const xs = new Set<number>([start, today, end]);
		for (const s of comm) if (s.t >= start && s.t <= today) xs.add(s.t);
		for (const m of me) if (m.t >= start && m.t <= today) xs.add(m.t);
		const x = Array.from(xs).sort((a, b) => a - b);
		const after = (t: number) => t > today; // nothing is drawn past today
		return [
			x.map((t) => t / 1000),
			x.map((t) => (after(t) ? null : stepAt(comm, t))),
			x.map((t) => (after(t) ? null : stepAt(me, t)))
		];
	}

	// Dot only the current value (the last drawn point), so today's forecast shows even as a single point.
	const lastPoint: uPlot.Series.Points.Filter = (u, seriesIdx) => {
		const ys = u.data[seriesIdx];
		for (let i = ys.length - 1; i >= 0; i--) if (ys[i] != null) return [i];
		return null;
	};

	function render() {
		if (!el) return;
		const width = el.clientWidth || 600;
		const height = Math.max(180, Math.min(280, Math.round(width * 0.4)));
		const css = getComputedStyle(document.documentElement);
		const accent = css.getPropertyValue('--brand').trim() || '#ff3131';
		const muted = css.getPropertyValue('--text-muted').trim() || '#8f8f8f';
		const line = css.getPropertyValue('--line').trim() || '#2c2c30';
		const font = `12px ${css.getPropertyValue('--font-ui').trim() || 'sans-serif'}`;
		const todayS = today / 1000;

		const opts: uPlot.Options = {
			width,
			height,
			padding: [12, 8, 10, 0],
			legend: { show: false },
			cursor: { x: false, y: false, drag: { x: false, y: false }, points: { size: 9 } },
			scales: { x: { time: true, range: () => [start / 1000, end / 1000] }, y: { range: [0, 100] } },
			axes: [
				// No time labels along the bottom; the dates sit under the chart in HTML.
				{ show: false },
				{
					stroke: muted,
					font,
					size: 46,
					gap: 8,
					grid: { stroke: line, width: 1 },
					ticks: { show: false },
					splits: () => [0, 50, 100],
					values: (_u, vals) => vals.map((v) => `${v}%`)
				}
			],
			series: [
				{},
				{ label: 'Crowd', stroke: accent, width: 3, paths: uPlot.paths.stepped!({ align: 1 }), points: { show: true, size: 10, fill: accent, stroke: accent, filter: lastPoint }, spanGaps: false },
				{ label: 'You', stroke: '#ffffff', width: 2, paths: uPlot.paths.stepped!({ align: 1 }), points: { show: true, size: 9, fill: '#ffffff', stroke: '#ffffff', filter: lastPoint }, spanGaps: false }
			],
			hooks: {
				// The open-to-close frame and the Today marker, drawn under the lines.
				drawAxes: [
					(u) => {
						const ctx = u.ctx;
						const { left, top, width: w, height: h } = u.bbox;
						ctx.save();
						ctx.strokeStyle = line;
						ctx.lineWidth = 1;
						ctx.beginPath();
						ctx.moveTo(left, top);
						ctx.lineTo(left, top + h);
						ctx.moveTo(left + w, top);
						ctx.lineTo(left + w, top + h);
						ctx.stroke();
						if (isOpen) {
							const x = Math.round(u.valToPos(todayS, 'x', true)) + 0.5;
							ctx.strokeStyle = muted;
							ctx.setLineDash([4 * devicePixelRatio, 4 * devicePixelRatio]);
							ctx.beginPath();
							ctx.moveTo(x, top);
							ctx.lineTo(x, top + h);
							ctx.stroke();
							ctx.setLineDash([]);
						}
						ctx.restore();
					}
				],
				setCursor: [
					(u) => {
						const i = u.cursor.idx;
						if (i == null) return (readout = '');
						const t = u.data[0][i] * 1000;
						const c = u.data[1][i];
						const m = u.data[2][i];
						if (c == null && m == null) return (readout = '');
						const parts = [c == null ? null : `crowd ${Math.round(c)}%`, m == null ? null : `you ${Math.round(m)}%`].filter(Boolean);
						readout = `${day(t)}: ${parts.join(', ')}`;
					}
				]
			}
		};
		chart?.destroy();
		chart = new uPlot(opts, buildData(), el);
		plotW = u_plotWidth(chart);
	}

	let plotW = $state(600);
	const u_plotWidth = (u: uPlot) => u.bbox.width / devicePixelRatio;

	$effect(() => {
		void community;
		void mine;
		void start;
		void end;
		void today;
		render();
	});

	$effect(() => {
		ro = new ResizeObserver(() => {
			if (chart && el && Math.abs(chart.width - el.clientWidth) > 4) render();
		});
		ro.observe(el);
		return () => ro?.disconnect();
	});

	onDestroy(() => chart?.destroy());

	// Position of the Today label along the timeline, as a percentage.
	const todayPct = $derived(((today - start) / Math.max(1, end - start)) * 100);
	// Room for an inline "Today" label: about 120px clear of both end labels.
	const todayInline = $derived(isOpen && (todayPct / 100) * plotW > 130 && (1 - todayPct / 100) * plotW > 130);

	const summary = $derived.by(() => {
		const last = community.length ? community[community.length - 1] : null;
		const myLast = mine.length ? mine[mine.length - 1] : null;
		let s = `Timeline from ${day(start)} to ${day(end)}.`;
		if (last) s += ` Crowd forecast ${Math.round(last.p * 100)}%.`;
		if (myLast) s += ` Your forecast ${Math.round(myLast.p * 100)}%.`;
		return s;
	});
</script>

<figure class="chart" aria-label={summary}>
	<div bind:this={el} class="plot"></div>
	<div class="dates" aria-hidden="true">
		<span>Opened {shortDay(start)}</span>
		{#if todayInline}
			<span class="today" style="left: {todayPct}%">Today</span>
		{/if}
		<span>{isOpen ? 'Closes' : 'Closed'} {shortDay(end)}</span>
	</div>
	<div class="key" aria-hidden="true">
		<span><i class="crowd"></i>Crowd</span>
		{#if mine.length}<span><i class="you"></i>You</span>{/if}
		{#if isOpen && !todayInline}<span><i class="today-key"></i>Today</span>{/if}
	</div>
	<p class="readout" aria-hidden="true">{readout}</p>
	<figcaption class="visually-hidden">{summary}</figcaption>
</figure>

<style>
	.chart {
		margin: 0;
	}
	.plot {
		width: 100%;
		min-height: 180px;
	}
	.dates {
		position: relative;
		display: flex;
		justify-content: space-between;
		margin: var(--s2) 0 0 46px;
		font-family: var(--font-ui);
		font-size: var(--fs-sm);
		font-weight: 600;
		color: var(--text);
	}
	.dates .today {
		position: absolute;
		top: 0;
		transform: translateX(-50%);
		color: var(--text);
	}
	.key {
		display: flex;
		gap: var(--s5);
		margin: var(--s4) 0 0 46px;
		font-family: var(--font-ui);
		font-size: var(--fs-sm);
		color: var(--text);
	}
	.key span {
		display: inline-flex;
		align-items: center;
		gap: var(--s2);
	}
	.key i {
		display: inline-block;
		width: 18px;
		height: 3px;
		background: var(--brand);
	}
	.key i.you {
		height: 2px;
		background: #fff;
	}
	.key i.today-key {
		width: 0;
		background: none;
		height: 14px;
		border-left: 1px dashed var(--text-muted);
	}
	.readout {
		margin: var(--s2) 0 0 46px;
		min-height: 1.5em;
		font-family: var(--font-ui);
		font-size: var(--fs-sm);
	}
</style>
