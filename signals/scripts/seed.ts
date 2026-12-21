// Local development seed: writes SQL for `wrangler d1 execute --local`.
//   npm run db:seed:local            5 questions, 10 users, an admin
//   npm run db:seed:local:history    + 5 past resolved questions, so the leaderboard fills in
// Direct use: node scripts/seed.ts [--history] [--out FILE]   (prints to stdout without --out)
//
// Never run this against the production database: it creates fake users,
// including an admin you can sign in as with the dev login.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as S from '../server/scoring.ts';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : null;
const history = args.includes('--history') || process.env.SEED_HISTORY === '1';

const HOUR = 3600;
const DAY = 86400;
const now = Math.floor(Date.now() / 1000);

// Deterministic PRNG so every seed looks the same.
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const clampP = (p: number) => Math.min(0.99, Math.max(0.01, Math.round(p * 100) / 100));
const sql = (v: unknown): string =>
	v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const out: string[] = [];
const insert = (table: string, row: Record<string, unknown>) =>
	out.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(sql).join(', ')});`);

// ---- users ------------------------------------------------------------------

const names = ['mei', 'arjun', 'siti', 'wei', 'nurul', 'budi', 'lena', 'tomas', 'priya', 'kenji'];
const users = names.map((n, i) => ({ id: `seeduser${String(i).padStart(2, '0')}`, username: n, skill: 0.3 + rand() * 0.6 }));
users.forEach((u, i) =>
	insert('users', {
		id: u.id,
		username: u.username,
		display_name: u.username[0].toUpperCase() + u.username.slice(1),
		bio: i % 3 === 0 ? 'Trade and supply-chain watcher.' : null,
		email: `${u.username}@example.test`,
		created_at: now - 120 * DAY
	})
);
insert('users', { id: 'seedadmin', username: 'admin', display_name: 'Admin', email: 'admin@example.test', is_admin: 1, created_at: now - 120 * DAY });

// ---- questions --------------------------------------------------------------

type Q = {
	slug: string;
	title: string;
	criteria: string;
	source: string;
	region: string;
	category: string;
	open: number;
	close: number;
	status: 'open' | 'closed' | 'resolved';
	truth: number; // hidden "true" probability that drives fake forecasts
	resolution?: 'yes' | 'no';
	featured?: boolean;
	body?: string;
};

const questions: Q[] = [
	{
		slug: 'china-exports-yoy-growth-above-5pct',
		title: "Will China's exports grow more than 5% year on year in the next monthly release?",
		criteria: 'Resolves **YES** if the first published year-on-year growth of China\'s total exports (USD terms) is above 5.0%.',
		source: 'General Administration of Customs of China',
		region: 'CN',
		category: 'trade',
		open: now - 20 * DAY,
		close: now + 25 * DAY,
		status: 'open',
		truth: 0.55,
		featured: true,
		body: 'Exports have been volatile, with front-loading ahead of tariff changes. The customs agency publishes the figure around the 7th–10th of each month.'
	},
	{
		slug: 'singapore-nodx-positive-next-release',
		title: "Will Singapore's non-oil domestic exports (NODX) grow year on year in the next release?",
		criteria: 'Resolves **YES** if Enterprise Singapore\'s first published NODX year-on-year change is above 0%.',
		source: 'Enterprise Singapore',
		region: 'SG',
		category: 'trade',
		open: now - 12 * DAY,
		close: now + 10 * DAY,
		status: 'open',
		truth: 0.4,
		featured: true
	},
	{
		slug: 'indonesia-ev-sales-share-above-10pct',
		title: 'Will battery EVs exceed 10% of new car sales in Indonesia this quarter?',
		criteria: 'Resolves **YES** if GAIKINDO wholesale data show battery-electric vehicles above 10% of total wholesales for the quarter.',
		source: 'GAIKINDO (Association of Indonesia Automotive Industries)',
		region: 'ID',
		category: 'ev-auto',
		open: now - 30 * DAY,
		close: now + 60 * DAY,
		status: 'open',
		truth: 0.3
	},
	{
		slug: 'malaysia-semiconductor-exports-record-month',
		title: 'Did Malaysia post a record month for electrical and electronic exports?',
		criteria: 'Resolves **YES** if DOSM reports E&E exports for the month at an all-time high in ringgit terms.',
		source: 'Department of Statistics Malaysia (DOSM)',
		region: 'MY',
		category: 'tech',
		open: now - 40 * DAY,
		close: now - 2 * DAY,
		status: 'closed',
		truth: 0.6
	},
	{
		slug: 'us-china-container-rates-above-3000',
		title: 'Did the Shanghai–US West Coast container rate close the month above $3,000/FEU?',
		criteria: 'Resolves **YES** if the Shanghai Containerized Freight Index route to the US West Coast is above $3,000 per FEU on the last publication of the month.',
		source: 'Shanghai Shipping Exchange (SCFI)',
		region: 'US-CN',
		category: 'supply-chain',
		open: now - 50 * DAY,
		close: now - 6 * DAY,
		status: 'resolved',
		resolution: 'yes',
		truth: 0.7
	}
];

if (history) {
	const topics = [
		['cn-pmi-above-50', "Was China's official manufacturing PMI above 50?", 'National Bureau of Statistics of China', 'CN', 'macro'],
		['sg-cpi-core-below-2', "Was Singapore's core inflation below 2%?", 'Monetary Authority of Singapore', 'SG', 'macro'],
		['my-ringgit-below-4-5', 'Did the ringgit end the month stronger than 4.50 per US dollar?', 'Bank Negara Malaysia', 'MY', 'markets'],
		['id-retail-sales-growth', 'Did Indonesia retail sales grow year on year?', 'Bank Indonesia', 'ID', 'consumer'],
		['sea-ecommerce-gmv-report', 'Did the annual SEA e-commerce GMV estimate exceed the prior year?', 'e-Conomy SEA report', 'MULTI', 'consumer']
	];
	topics.forEach(([slug, title, source, region, category], k) =>
		questions.push({
			slug: `past-${slug}`,
			title,
			criteria: `Resolves **YES** per the first figure published by ${source}.`,
			source,
			region,
			category,
			open: now - (110 - k * 15) * DAY,
			close: now - (90 - k * 15) * DAY,
			status: 'resolved',
			resolution: k % 2 ? 'no' : 'yes',
			truth: k % 2 ? 0.3 : 0.7
		})
	);
}

questions.forEach((q, qi) => {
	const id = `seedq${String(qi).padStart(2, '0')}`;
	const end = Math.min(now, q.close) - HOUR;
	const forecasts: S.UserForecast[] = [];
	const rows: { id: string; user_id: string; p: number; t: number; rationale: string | null }[] = [];
	// Each user forecasts 0–3 times at random moments while the question is open.
	users.forEach((u, ui) => {
		if (rand() < 0.15) return;
		const n = 1 + Math.floor(rand() * 3);
		const times = Array.from({ length: n }, () => Math.floor(q.open + HOUR + rand() * (end - q.open - HOUR))).sort((a, b) => a - b);
		const outcomeLean = q.resolution ? (q.resolution === 'yes' ? 1 : 0) : q.truth;
		times.forEach((t, k) => {
			const signal = q.truth + (outcomeLean - q.truth) * u.skill * ((t - q.open) / (q.close - q.open));
			const p = clampP(signal + (rand() - 0.5) * 0.3);
			const fid = `${id}f${ui}${k}`;
			forecasts.push({ user_id: u.id, t, p });
			rows.push({ id: fid, user_id: u.id, p, t, rationale: k === n - 1 && rand() < 0.4 ? 'Based on recent monthly prints and seasonal patterns.' : null });
		});
	});
	rows.sort((a, b) => a.t - b.t);
	forecasts.sort((a, b) => a.t - b.t);

	// Replay forecasts in time order to build the community series exactly as the API would.
	const latest = new Map<string, S.LatestForecast>();
	const snapshots: { t: number; p: number; n: number }[] = [];
	let spark: [number, number][] = [];
	let community: { p: number | null; n: number } = { p: null, n: 0 };
	for (const f of forecasts) {
		latest.set(f.user_id, { p: f.p, updated_at: f.t });
		community = S.communityPrediction([...latest.values()]);
		const last = snapshots[snapshots.length - 1];
		const action = S.snapshotAction(last?.t ?? null, f.t, community.p);
		if (action === 'insert') snapshots.push({ t: f.t, p: community.p!, n: community.n });
		else if (action === 'update') Object.assign(last, { p: community.p!, n: community.n });
		if (community.p !== null) spark = S.appendSpark(spark, f.t, community.p);
	}

	insert('questions', {
		id,
		slug: q.slug,
		title: q.title,
		body: q.body ?? '',
		resolution_criteria: q.criteria,
		resolution_source: q.source,
		region: q.region,
		category: q.category,
		open_time: q.open,
		close_time: q.close,
		resolve_by: q.close + 14 * DAY,
		status: q.status,
		resolution: q.resolution ?? null,
		resolution_note: q.resolution ? `Official figure published; resolves ${q.resolution.toUpperCase()}. (Seed data.)` : null,
		resolution_link: q.resolution ? 'https://example.org/official-source' : null,
		featured: q.featured ? 1 : 0,
		community_p: community.p,
		n_forecasters: community.n,
		scored: 0, // the cron Worker scores resolved questions
		spark: JSON.stringify(spark),
		created_at: q.open - DAY
	});
	for (const r of rows) insert('forecasts', { id: r.id, user_id: r.user_id, question_id: id, probability: r.p, rationale: r.rationale, created_at: r.t });
	for (const [user_id, l] of latest) insert('latest_forecasts', { question_id: id, user_id, probability: l.p, updated_at: l.updated_at });
	for (const s of snapshots) insert('snapshots', { question_id: id, t: s.t, community_p: s.p, n_forecasters: s.n });
});

const text = `-- Generated by scripts/seed.ts (local development only)\n${out.join('\n')}\n`;
if (outFile) {
	mkdirSync(dirname(outFile), { recursive: true });
	writeFileSync(outFile, text);
	console.log(`Wrote ${out.length} statements to ${outFile}`);
} else {
	process.stdout.write(text);
}
