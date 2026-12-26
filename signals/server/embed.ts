// Embeddable question card: plain HTML + inline SVG, no scripts, no cookies.

const esc = (s: string) =>
	s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export interface EmbedQuestion {
	slug: string;
	title: string;
	status: string;
	resolution: string | null;
	community_p: number | null;
	n_forecasters: number;
	close_time: number;
}

function sparkSvg(points: [number, number][]): string {
	if (points.length < 2) return '';
	const w = 280;
	const h = 48;
	const t0 = points[0][0];
	const t1 = points[points.length - 1][0];
	const span = Math.max(1, t1 - t0);
	const d = points
		.map(([t, p], i) => `${i ? 'L' : 'M'}${(((t - t0) / span) * w).toFixed(1)},${((1 - p) * h).toFixed(1)}`)
		.join('');
	return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" aria-hidden="true">
<line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#ddd" stroke-dasharray="3 3"/>
<path d="${d}" fill="none" stroke="#c8102e" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

export function embedHtml(q: EmbedQuestion, spark: [number, number][], siteOrigin: string): string {
	const url = `${siteOrigin}/q/${encodeURIComponent(q.slug)}`;
	let headline: string;
	if (q.status === 'resolved') headline = `Resolved ${q.resolution === 'yes' ? 'YES' : 'NO'}`;
	else if (q.status === 'annulled') headline = 'Annulled';
	else if (q.community_p === null) headline = 'No crowd forecast yet';
	else headline = `${Math.round(q.community_p * 100)}%`;
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(q.title)} · Sealscripts Signals</title>
<style>
body{margin:0;font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1a1a1a;background:#fff}
a.card{display:block;padding:14px 16px;border:1px solid #e3e3e3;border-radius:4px;color:inherit;text-decoration:none}
a.card:hover{border-color:#c8102e}
.t{font-weight:600;font-size:15px;margin:0 0 8px}
.p{font-size:28px;font-weight:700;color:#c8102e;margin:0 0 8px}
.f{font-weight:600;margin:8px 0 0}
</style></head>
<body><a class="card" href="${esc(url)}" target="_blank" rel="noopener">
<p class="t">${esc(q.title)}</p>
<p class="p">${esc(headline)}</p>
${sparkSvg(spark)}
<p class="f">Sealscripts Signals</p>
</a></body></html>`;
}
