<script lang="ts">
	// Community forecast over time (stepped line) + the viewer's own forecasts (dots). uPlot.
	import uPlot from 'uplot';
	import 'uplot/dist/uPlot.min.css';
	import { onDestroy } from 'svelte';

	let {
		community = [],
		mine = [],
		start,
		end
	}: {
		community?: { t: number; p: number }[];
		mine?: { t: number; p: number }[];
		start: number; // ms
		end: number; // ms: now, or close time once closed
	} = $props();

	let el: HTMLDivElement;
	let chart: uPlot | null = null;
	let ro: ResizeObserver | null = null;

	function buildData(): uPlot.AlignedData {
		const xs = new Set<number>();
		for (const s of community) xs.add(s.t);
		for (const m of mine) xs.add(m.t);
		// Never cut off a point made after `end` was computed (e.g. a forecast just submitted).
		const last = Math.max(end, ...Array.from(xs));
		xs.add(start);
		xs.add(last);
		const x = Array.from(xs)
			.filter((t) => t >= start && t <= last)
			.sort((a, b) => a - b);
		const comm: (number | null)[] = [];
		const me: (number | null)[] = [];
		const sorted = community.slice().sort((a, b) => a.t - b.t);
		let ci = -1;
		for (const t of x) {
			while (ci + 1 < sorted.length && sorted[ci + 1].t <= t) ci++;
			comm.push(ci >= 0 ? sorted[ci].p * 100 : null);
			const m = mine.filter((f) => f.t === t);
			me.push(m.length ? m[m.length - 1].p * 100 : null);
		}
		return [x.map((t) => t / 1000), comm, me];
	}

	function render() {
		if (!el) return;
		const width = el.clientWidth || 600;
		const height = Math.max(200, Math.min(300, Math.round(width * 0.45)));
		const css = getComputedStyle(document.documentElement);
		const accent = css.getPropertyValue('--accent').trim() || '#c8102e';
		const text = css.getPropertyValue('--text').trim() || '#16161a';
		const muted = css.getPropertyValue('--text-muted').trim() || '#5b5b66';
		const line = css.getPropertyValue('--line').trim() || '#e4e2dc';
		const axis = { stroke: muted, grid: { stroke: line, width: 1 }, ticks: { stroke: line, width: 1 }, font: '12px system-ui, sans-serif' };

		const opts: uPlot.Options = {
			width,
			height,
			legend: { show: true, live: true },
			cursor: { drag: { x: false, y: false }, points: { size: 7 } },
			scales: { x: { time: true }, y: { range: [0, 100] } },
			axes: [
				{ ...axis, space: 70 },
				{ ...axis, size: 52, values: (_u, vals) => vals.map((v) => `${v}%`), splits: () => [0, 25, 50, 75, 100] }
			],
			series: [
				{ label: 'Date', value: (_u, v) => (v == null ? '—' : new Date(v * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })) },
				{
					label: 'Community',
					stroke: accent,
					width: 2,
					paths: uPlot.paths.stepped!({ align: 1 }),
					points: { show: false },
					value: (_u, v) => (v == null ? '—' : `${Math.round(v)}%`)
				},
				{
					label: 'You',
					stroke: text,
					fill: text,
					width: 0,
					paths: () => null,
					points: { show: true, size: 8, stroke: text, fill: '#fff', width: 2 },
					value: (_u, v) => (v == null ? '—' : `${Math.round(v)}%`)
				}
			]
		};
		chart?.destroy();
		chart = new uPlot(opts, buildData(), el);
	}

	$effect(() => {
		// re-render when inputs change
		void community;
		void mine;
		void start;
		void end;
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

	const summary = $derived.by(() => {
		const last = community.length ? community[community.length - 1] : null;
		const myLast = mine.length ? mine[mine.length - 1] : null;
		let s = 'Chart of the community forecast over time.';
		if (last) s += ` Latest community forecast ${Math.round(last.p * 100)}%.`;
		if (myLast) s += ` Your latest forecast ${Math.round(myLast.p * 100)}%.`;
		return s;
	});
</script>

<figure class="chart" aria-label={summary}>
	<div bind:this={el} class="plot"></div>
	<figcaption class="visually-hidden">{summary}</figcaption>
</figure>

<style>
	.chart {
		margin: 0;
	}
	.plot {
		width: 100%;
		min-height: 200px;
	}
	.plot :global(.u-legend) {
		font-size: var(--fs-xs);
		text-align: left;
		margin-top: var(--s2);
	}
	.plot :global(.u-legend .u-marker) {
		border-radius: 50%;
	}
</style>
