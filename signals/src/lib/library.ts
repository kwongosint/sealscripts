// Reads a CSV export of the question library sheet into question drafts.

/** RFC 4180 CSV: quoted fields may hold commas, newlines and "" for a quote. */
export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;
	const s = text.replace(/^\uFEFF/, '');
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (quoted) {
			if (ch === '"') {
				if (s[i + 1] === '"') {
					field += '"';
					i++;
				} else quoted = false;
			} else field += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ',') {
			row.push(field);
			field = '';
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && s[i + 1] === '\n') i++;
			row.push(field);
			rows.push(row);
			row = [];
			field = '';
		} else field += ch;
	}
	if (field !== '' || row.length) {
		row.push(field);
		rows.push(row);
	}
	return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

/** "2027-02-03", "2/3/2027" or "Feb 3, 2027" → that day at hh:mm UTC, in unix seconds. */
export function dayAt(value: string, hh: number, mm: number): number | null {
	const v = value.trim();
	let y: number, m: number, d: number;
	let match = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
	if (match) [y, m, d] = [+match[1], +match[2], +match[3]];
	else if ((match = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) [y, m, d] = [+match[3], +match[1], +match[2]];
	else {
		const t = Date.parse(v + ' UTC');
		if (Number.isNaN(t)) return null;
		const dt = new Date(t);
		[y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
	}
	const t = Date.UTC(y, m - 1, d, hh, mm);
	const back = new Date(t);
	if (back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
	return Math.floor(t / 1000);
}

export type Draft = {
	title: string;
	resolution_criteria: string;
	resolution_source: string;
	region: string;
	category: string;
	open_time: number;
	close_time: number;
	resolve_by: number;
};

export type LibraryRead = {
	drafts: { row: number; draft: Draft }[];
	/** Rows left out on purpose (status Cut, Published or Resolved). */
	left: number;
	problems: { row: number; message: string }[];
};

const NEEDED = ['Question', 'Region', 'Category', 'Suggested close', 'Resolution criteria', 'Resolution source', 'Resolve by'] as const;

/** Turns the sheet's rows into drafts. `row` numbers match the sheet's own. */
export function readLibrary(text: string, nowSec = Math.floor(Date.now() / 1000)): LibraryRead {
	const rows = parseCsv(text);
	const out: LibraryRead = { drafts: [], left: 0, problems: [] };
	if (!rows.length) {
		out.problems.push({ row: 1, message: 'The file is empty.' });
		return out;
	}
	const head = rows[0].map((h) => h.trim().toLowerCase());
	const col = (name: string) => head.indexOf(name.toLowerCase());
	const missing = NEEDED.filter((n) => col(n) < 0);
	if (missing.length) {
		out.problems.push({ row: 1, message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.` });
		return out;
	}
	const get = (r: string[], name: string) => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');

	rows.slice(1).forEach((r, i) => {
		const row = i + 2;
		const status = get(r, 'Status').toLowerCase();
		if (status === 'cut' || status === 'published' || status === 'resolved') {
			out.left++;
			return;
		}
		const open = get(r, 'Suggested open');
		const open_time = open ? dayAt(open, 0, 0) : nowSec;
		const close_time = dayAt(get(r, 'Suggested close'), 23, 59);
		const resolve_by = dayAt(get(r, 'Resolve by'), 23, 59);
		if (open_time === null || close_time === null || resolve_by === null) {
			out.problems.push({ row, message: 'A date is missing or unreadable.' });
			return;
		}
		out.drafts.push({
			row,
			draft: {
				title: get(r, 'Question'),
				resolution_criteria: get(r, 'Resolution criteria'),
				resolution_source: get(r, 'Resolution source'),
				region: get(r, 'Region'),
				category: get(r, 'Category'),
				open_time,
				close_time,
				resolve_by
			}
		});
	});
	return out;
}
