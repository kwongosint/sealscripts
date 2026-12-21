<script lang="ts">
	// Predicted vs actual YES rate over 10 bins (uPlot). Diagonal = perfect calibration.
	import uPlot from 'uplot';
	import 'uplot/dist/uPlot.min.css';
	import { onDestroy } from 'svelte';

	type Bin = { lo: number; hi: number; n: number; mean_p: number | null; yes_rate: number | null };
	let { bins = [] }: { bins?: Bin[] } = $props();

	let el: HTMLDivElement;
	let chart: uPlot | null = null;

	function render() {
		if (!el) return;
		const width = Math.min(el.clientWidth || 360, 420);
		const css = getComputedStyle(document.documentElement);
		const accent = css.getPropertyValue('--brand').trim() || '#ff3131';
		const muted = css.getPropertyValue('--text-muted').trim() || '#5b5b66';
		const line = css.getPropertyValue('--line').trim() || '#e4e2dc';
		const axis = { stroke: muted, grid: { stroke: line, width: 1 }, ticks: { stroke: line, width: 1 }, font: `11px ${css.getPropertyValue('--font-mono').trim() || 'monospace'}` };

		const used = bins.filter((b) => b.n > 0 && b.mean_p !== null);
		// x = bin midpoints for the diagonal, plus each used bin's mean forecast
		const xs = Array.from(new Set([0, 100, ...used.map((b) => Math.round((b.mean_p as number) * 1000) / 10)])).sort(
			(a, b) => a - b
		);
		const diag = xs.map((x) => x);
		const actual = xs.map((x) => {
			const b = used.find((b) => Math.round((b.mean_p as number) * 1000) / 10 === x);
			return b ? (b.yes_rate as number) * 100 : null;
		});

		chart?.destroy();
		chart = new uPlot(
			{
				width,
				height: width,
				legend: { show: true, live: false },
				cursor: { drag: { x: false, y: false } },
				scales: { x: { time: false, range: [0, 100] }, y: { range: [0, 100] } },
				axes: [
					{ ...axis, label: 'Forecast', values: (_u, v) => v.map((x) => `${x}%`), splits: () => [0, 20, 40, 60, 80, 100] },
					{ ...axis, label: 'Happened', size: 50, values: (_u, v) => v.map((x) => `${x}%`), splits: () => [0, 20, 40, 60, 80, 100] }
				],
				series: [
					{ label: 'Forecast', value: (_u, v) => (v == null ? '—' : `${v}%`) },
					{ label: 'Perfect calibration', stroke: muted, width: 1, dash: [4, 4], points: { show: false } },
					{
						label: 'Your forecasts',
						stroke: accent,
						width: 0,
						paths: () => null,
						points: { show: true, size: 10, fill: accent, stroke: accent },
						value: (_u, v) => (v == null ? '—' : `${Math.round(v)}%`)
					}
				]
			},
			[xs, diag, actual],
			el
		);
	}

	$effect(() => {
		void bins;
		render();
	});
	onDestroy(() => chart?.destroy());
</script>

<figure class="calib" aria-label="Calibration chart: how often events happened compared with the forecast probability.">
	<div bind:this={el} class="plot"></div>
	<div class="visually-hidden"><table>
		<caption>Calibration by forecast bucket</caption>
		<thead><tr><th>Bucket</th><th>Forecasts</th><th>Average forecast</th><th>Happened</th></tr></thead>
		<tbody>
			{#each bins as b}
				<tr>
					<td>{Math.round(b.lo * 100)}–{Math.round(b.hi * 100)}%</td>
					<td>{b.n}</td>
					<td>{b.mean_p === null ? '—' : `${Math.round(b.mean_p * 100)}%`}</td>
					<td>{b.yes_rate === null ? '—' : `${Math.round(b.yes_rate * 100)}%`}</td>
				</tr>
			{/each}
		</tbody>
	</table></div>
</figure>

<style>
	.calib {
		margin: 0;
		max-width: 420px;
	}
	.calib {
		position: relative;
	}
	.plot :global(.u-legend) {
		font-size: var(--fs-xs);
		text-align: left;
		width: auto;
	}
	.plot :global(.u-legend th),
	.plot :global(.u-legend td) {
		border: 0;
		padding: 0 var(--s3) 0 0;
		text-transform: none;
		letter-spacing: 0;
		font-weight: 500;
		color: var(--text-muted);
	}
</style>
