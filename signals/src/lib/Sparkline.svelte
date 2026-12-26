<script lang="ts">
	// Tiny bar chart of the community forecast over time for question cards. Points are [ms, p].
	// The history is sampled at `bars` evenly spaced moments; each bar's height is the forecast then.
	// The latest bar is solid, earlier ones are faded. `fluid` stretches it to fill its box.
	let {
		points = [],
		width = 120,
		height = 32,
		bars = 24,
		fluid = false
	}: { points?: [number, number][]; width?: number; height?: number; bars?: number; fluid?: boolean } = $props();

	const rects = $derived.by(() => {
		if (points.length === 0) return [];
		const t0 = points[0][0];
		const t1 = points[points.length - 1][0];
		const n = t1 > t0 ? bars : 1;
		const slot = width / n;
		const w = slot * 0.62;
		const out: { x: number; y: number; w: number; h: number; last: boolean }[] = [];
		let j = 0;
		for (let i = 0; i < n; i++) {
			const t = n === 1 ? t1 : t0 + ((t1 - t0) * i) / (n - 1);
			while (j + 1 < points.length && points[j + 1][0] <= t) j++;
			const h = Math.max(1, points[j][1] * height);
			out.push({ x: i * slot + (slot - w) / 2, y: height - h, w, h, last: i === n - 1 });
		}
		return out;
	});
</script>

<svg
	class={{ fluid }}
	width={fluid ? undefined : width}
	height={fluid ? undefined : height}
	viewBox="0 0 {width} {height}"
	preserveAspectRatio={fluid ? 'none' : undefined}
	aria-hidden="true"
	focusable="false"
>
	{#each rects as r}
		<rect x={r.x.toFixed(1)} y={r.y.toFixed(1)} width={r.w.toFixed(1)} height={r.h.toFixed(1)} rx="1" class={{ bar: true, last: r.last }} />
	{/each}
</svg>

<style>
	.fluid {
		display: block;
		width: 100%;
		height: 100%;
	}
	.bar {
		fill: var(--brand);
		opacity: 0.35;
	}
	.bar.last {
		opacity: 1;
	}
</style>
