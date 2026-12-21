<script lang="ts">
	// Tiny inline SVG step chart for question cards. Points are [ms, p].
	let { points = [], width = 120, height = 32 }: { points?: [number, number][]; width?: number; height?: number } =
		$props();

	const path = $derived.by(() => {
		if (points.length === 0) return '';
		const pts = points.length === 1 ? [points[0], [points[0][0] + 1, points[0][1]] as [number, number]] : points;
		const t0 = pts[0][0];
		const t1 = pts[pts.length - 1][0];
		const span = Math.max(1, t1 - t0);
		const x = (t: number) => ((t - t0) / span) * (width - 2) + 1;
		const y = (p: number) => (1 - p) * (height - 4) + 2;
		let d = `M${x(pts[0][0]).toFixed(1)},${y(pts[0][1]).toFixed(1)}`;
		for (let i = 1; i < pts.length; i++) {
			d += ` H${x(pts[i][0]).toFixed(1)} V${y(pts[i][1]).toFixed(1)}`;
		}
		return d;
	});
</script>

<svg {width} {height} viewBox="0 0 {width} {height}" aria-hidden="true" focusable="false">
	<line x1="0" x2={width} y1={height / 2} y2={height / 2} stroke="var(--line)" stroke-dasharray="2 3" />
	{#if path}
		<path d={path} fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" />
	{/if}
</svg>
