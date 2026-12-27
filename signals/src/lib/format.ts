export const REGIONS: Record<string, string> = {
	CN: 'China',
	SG: 'Singapore',
	MY: 'Malaysia',
	ID: 'Indonesia',
	'US-CN': 'US–China',
	'US-SEA': 'US–Southeast Asia',
	MULTI: 'Multi-region'
};

export const CATEGORIES: Record<string, string> = {
	trade: 'Trade',
	tariffs: 'Tariffs',
	macro: 'Macro',
	'ev-auto': 'EVs & autos',
	consumer: 'Consumer',
	tech: 'Tech',
	'supply-chain': 'Supply chain',
	markets: 'Markets'
};

export const STATUS_LABEL: Record<string, string> = {
	open: 'Open',
	closed: 'Closed — awaiting resolution',
	resolved: 'Resolved',
	annulled: 'Annulled',
	draft: 'Draft'
};

/** Unix seconds → Date. */
export function toDate(t: number | null | undefined): Date | null {
	if (t === null || t === undefined || !Number.isFinite(t)) return null;
	return new Date(t * 1000);
}

export function pct(p: number | null | undefined, digits = 0): string {
	if (p === null || p === undefined || !isFinite(p)) return '—';
	return `${(p * 100).toFixed(digits)}%`;
}

/** Fixed decimals with a real minus sign; values that round to zero show as 0. */
export function num(x: number | null | undefined, digits = 3): string {
	if (x === null || x === undefined || !isFinite(x)) return '—';
	const s = x.toFixed(digits);
	return Number(s) === 0 ? (0).toFixed(digits) : s.replace('-', '−');
}

/** Like num() but with an explicit + for positive values. */
export function signed(x: number | null | undefined, digits = 3): string {
	const s = num(x, digits);
	return x !== null && x !== undefined && Number(x.toFixed(digits)) > 0 ? `+${s}` : s;
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
	day: 'numeric',
	month: 'short',
	year: 'numeric',
	hour: '2-digit',
	minute: '2-digit',
	timeZone: 'UTC',
	timeZoneName: 'short'
});

export function fmtDate(s: number | null | undefined): string {
	const d = toDate(s);
	return d ? dateFmt.format(d) : '—';
}

export function fmtDateTime(s: number | null | undefined): string {
	const d = toDate(s);
	return d ? dateTimeFmt.format(d) : '—';
}

/** "closes in 12 days", "closes in 5 hours", "closed 3 days ago". */
export function relativeClose(s: number, now = Date.now()): string {
	const d = toDate(s);
	if (!d) return '';
	const diff = d.getTime() - now;
	const abs = Math.abs(diff);
	const H = 3600e3;
	const D = 24 * H;
	let unit: string;
	if (abs >= 2 * D) unit = `${Math.round(abs / D)} days`;
	else if (abs >= 2 * H) unit = `${Math.round(abs / H)} hours`;
	else unit = `${Math.max(1, Math.round(abs / 60e3))} minutes`;
	return diff >= 0 ? `closes in ${unit}` : `closed ${unit} ago`;
}

/** Unix seconds → value for <input type="datetime-local"> (UTC). */
export function toLocalInput(t: number): string {
	return new Date(t * 1000).toISOString().slice(0, 16);
}

/** <input type="datetime-local"> value, read as UTC → unix seconds. */
export function fromLocalInput(s: string): number {
	return Math.floor(new Date(s + ':00Z').getTime() / 1000);
}

/** 'YYYY-MM' → 'January 2027' (UTC months). */
export function fmtMonth(month: string): string {
	const [y, m] = month.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
