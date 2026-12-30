#!/usr/bin/env node
/**
 * Turns a Squarespace export (WordPress XML) into blog posts.
 *
 *   npm run import:squarespace -- path/to/export.xml
 *
 * Writes src/content/blog/<slug>.md and downloads images to src/assets/blog/.
 * Never overwrites an existing post or image unless you add --force.
 *   --no-images   don't download anything; list every image instead
 *   --out <dir>   write under another folder instead of this site
 * Prints a report and saves it as import-report.txt.
 */
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { XMLParser } from 'fast-xml-parser';
import TurndownService from 'turndown';

const { values: opts, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		force: { type: 'boolean', default: false },
		'no-images': { type: 'boolean', default: false },
		out: { type: 'string', default: fileURLToPath(new URL('..', import.meta.url)) },
	},
});
if (positionals.length !== 1) {
	console.error('Usage: npm run import:squarespace -- path/to/export.xml [--force] [--no-images] [--out <dir>]');
	process.exit(1);
}

const COUNTRIES = ['China', 'Singapore', 'Malaysia', 'Indonesia']; // same as src/site.config.ts
const IMAGE_TYPES = {
	'image/jpeg': 'jpg',
	'image/jpg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'image/gif': 'gif',
	'image/avif': 'avif',
	'image/svg+xml': 'svg',
};
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const root = path.resolve(opts.out);
const blogDir = path.join(root, 'src/content/blog');
const imageDir = path.join(root, 'src/assets/blog');
const exists = (file) => access(file).then(() => true, () => false);

// ---------- text helpers ----------

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
const decode = (s) =>
	s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) => {
		if (name) return NAMED[name] ?? whole;
		const code = dec ? Number(dec) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});
const plain = (html) => decode(html.replace(/<\/?(?:p|div|br|li|ul|ol|h[1-6])\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const slugify = (s) =>
	s
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/['’]/g, '')
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80)
		.replace(/-+$/, '');
const safeDecode = (s) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
};
/** Text of an XML node. CDATA is literal; anything else still has its XML entities. */
const val = (node) => {
	if (node === undefined || node === null) return '';
	if (Array.isArray(node)) return val(node[0]);
	if (typeof node !== 'object') return decode(String(node));
	if (node.__cdata !== undefined) return [node.__cdata].flat().join('');
	return decode(String(node['#text'] ?? ''));
};

// ---------- read the export ----------

const xml = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@',
	cdataPropName: '__cdata',
	parseTagValue: false,
	processEntities: false,
	isArray: (name) => ['item', 'category', 'wp:postmeta'].includes(name),
}).parse(await readFile(positionals[0], 'utf8'));
const items = xml.rss?.channel?.item;
if (!items) {
	console.error('This file has no posts in it. Export again from Squarespace: Settings > Import & export content > Export > WordPress.');
	process.exit(1);
}

const attachments = new Map(); // id → url
const attachmentByPost = new Map(); // post id → first attached image url
for (const item of items) {
	if (val(item['wp:post_type']) !== 'attachment') continue;
	const url = val(item['wp:attachment_url']) || val(item.guid);
	attachments.set(val(item['wp:post_id']), url);
	const parent = val(item['wp:post_parent']);
	if (parent && parent !== '0' && !attachmentByPost.has(parent)) attachmentByPost.set(parent, url);
}

// ---------- images ----------

const report = { written: [], skipped: [], empty: [], drafts: [], noCover: [], noAlt: [], noExcerpt: [], noCountry: [], embeds: [], failed: [], redirects: [] };
const downloaded = new Map(); // url → filename or null
const usedNames = new Set();
const byContent = new Map(); // hash → filename, because Squarespace often keeps one picture at two addresses
const responses = new Map(); // url → promise, so a post's images download at the same time

const normaliseUrl = (src) => {
	const s = src.trim().replace(/^\/\//, 'https://').replace(/^http:(?=\/\/images\.squarespace-cdn\.com\/)/i, 'https:');
	return /^https?:\/\//i.test(s) ? s : undefined;
};

function load(url) {
	if (!responses.has(url)) {
		const response = fetch(url, { signal: AbortSignal.timeout(30_000) }).then(async (res) => ({
			ok: res.ok,
			status: res.status,
			type: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(),
			data: res.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0),
		}));
		response.catch(() => {}); // reported by fetchImage
		responses.set(url, response);
	}
	return responses.get(url);
}

/** Downloads one image. Returns its filename, or null (and reports it) if it can't. */
async function fetchImage(src, slug) {
	const url = normaliseUrl(src);
	const fail = (reason) => {
		report.failed.push(`${slug}: ${src.slice(0, 300)} (${reason})`);
		return null;
	};
	if (!url) return fail('not a web address');
	if (opts['no-images']) return fail('--no-images');
	if (downloaded.has(url)) return downloaded.get(url) ?? fail('failed earlier');
	downloaded.set(url, null);
	try {
		const res = await load(url);
		if (!res.ok) return fail(`HTTP ${res.status}`);
		const { type, data } = res;
		const ext = IMAGE_TYPES[type];
		if (!ext) return fail(`not a supported image: ${type || 'unknown type'}`);
		if (data.length === 0 || data.length > MAX_IMAGE_BYTES) return fail(`size ${data.length} bytes`);

		const hash = createHash('sha256').update(data).digest('hex');
		if (byContent.has(hash)) {
			downloaded.set(url, byContent.get(hash));
			return byContent.get(hash);
		}

		const original = slugify(path.parse(safeDecode(new URL(url).pathname)).name.replaceAll('+', ' ')) || 'image';
		const stem = `${slug}-${original}`.slice(0, 120);
		let name = stem;
		for (let n = 2; usedNames.has(`${name}.${ext}`); n++) name = `${stem}-${n}`;
		const file = `${name}.${ext}`;
		usedNames.add(file);
		const target = path.join(imageDir, file);
		if (opts.force || !(await exists(target))) await writeFile(target, data);
		downloaded.set(url, file);
		byContent.set(hash, file);
		return file;
	} catch (error) {
		return fail(error.name === 'TimeoutError' ? 'timed out' : (error.cause?.code ?? error.message));
	}
}

// ---------- HTML to Markdown ----------

const imageSource = (img) => img.getAttribute('data-src') || img.getAttribute('data-image') || img.getAttribute('src') || '';

function convert(html) {
	const images = []; // in order: { src, alt }
	const embeds = [];
	const md = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '_', hr: '---' });
	md.remove(['script', 'style', 'noscript']);
	md.keep(['table', 'sup', 'sub', 'video', 'audio']);
	md.addRule('title-heading', {
		// The post title is the page's only h1.
		filter: 'h1',
		replacement: (content) => (content.trim() ? `\n\n## ${content.trim()}\n\n` : ''),
	});
	md.addRule('empty-emphasis', {
		// A lone italic or bold full stop would come out as _._
		filter: (node) => /^(EM|I|STRONG|B)$/.test(node.nodeName) && !/[\p{L}\p{N}]/u.test(node.textContent) && !node.querySelector('img'),
		replacement: (content) => content,
	});
	md.addRule('image', {
		filter: 'img',
		replacement: (_, img) => {
			const src = imageSource(img);
			if (!src) return '';
			images.push({ src, alt: (img.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim() });
			return `\u0000${images.length - 1}\u0000`;
		},
	});
	md.addRule('linked-image', {
		// Squarespace lightbox links around an image point at its own copy of the file.
		filter: (node) => node.nodeName === 'A' && !node.textContent.trim() && node.querySelector('img') && /squarespace/i.test(node.getAttribute('href') ?? ''),
		replacement: (content) => content,
	});
	md.addRule('embed', {
		filter: 'iframe',
		replacement: (_, frame) => {
			const src = normaliseUrl(frame.getAttribute('src') ?? '');
			if (!src) return '';
			embeds.push(src);
			return `\n\n<${src}>\n\n`;
		},
	});

	let source = html
		.replace(/<!--[\s\S]*?-->/g, '')
		// Images are often repeated inside <noscript>. Keep that copy only if it is the only one.
		.replace(/<noscript[^>]*>([\s\S]*?)<\/noscript>/gi, (_, inner, offset, all) =>
			/<img/i.test(inner) && !/<img/i.test(all.slice(offset).replace(/<noscript[\s\S]*?<\/noscript>/i, '').slice(0, 600)) ? inner : '',
		)
		.replace(/\[\/?caption[^\]]*\]/gi, '');
	if (!/<(p|div|br|h[1-6]|ul|ol|figure|section)\b/i.test(source)) {
		source = source.split(/\n\s*\n/).map((p) => `<p>${p}</p>`).join('');
	}
	let markdown = md.turndown(source).trim();
	// The post title is the only h1, so the largest heading in the text should be h2.
	const levels = [...markdown.matchAll(/^(#{2,6}) /gm)].map((m) => m[1].length);
	const shift = levels.length ? Math.min(...levels) - 2 : 0;
	if (shift > 0) markdown = markdown.replace(/^#{2,6}(?= )/gm, (h) => h.slice(shift));
	return { markdown, images, embeds };
}

// ---------- write posts ----------

await mkdir(blogDir, { recursive: true });
await mkdir(imageDir, { recursive: true });
const usedSlugs = new Set();
const quote = (s) => JSON.stringify(s); // a JSON string is a valid YAML string

for (const item of items) {
	if (val(item['wp:post_type']) !== 'post') continue;
	const status = val(item['wp:status']);
	if (status === 'trash' || status === 'auto-draft') continue;

	if (!val(item.title).trim() && !plain(val(item['content:encoded']))) {
		report.empty.push(val(item['wp:post_name']));
		continue;
	}
	const title = plain(val(item.title)) || 'Untitled';
	const rawName = safeDecode(val(item['wp:post_name'])) || title;
	const base = slugify(rawName.split('/').filter(Boolean).pop() ?? '') || slugify(title) || `post-${val(item['wp:post_id']) || usedSlugs.size + 1}`;
	let slug = base;
	for (let n = 2; usedSlugs.has(slug); n++) slug = `${base}-${n}`;
	usedSlugs.add(slug);

	const link = val(item.link);
	try {
		const old = new URL(link, 'https://sealscripts.com').pathname.replace(/\/$/, '');
		if (old && old !== `/blog/${slug}`) report.redirects.push(`${old} /blog/${encodeURI(slug)} 301`);
	} catch {
		// No usable old address, so nothing to redirect.
	}

	const file = path.join(blogDir, `${slug}.md`);
	if (!opts.force && (await exists(file))) {
		report.skipped.push(slug);
		continue;
	}

	let { markdown, images, embeds } = convert(val(item['content:encoded']));
	const meta = Object.fromEntries((item['wp:postmeta'] ?? []).map((m) => [val(m['wp:meta_key']), val(m['wp:meta_value'])]));

	// Cover: the post's own thumbnail, else an attached image, else the first image in the text.
	const id = val(item['wp:post_id']);
	let coverSrc = attachments.get(meta._thumbnail_id) || attachmentByPost.get(id);
	const coverAlt = images.find((i) => i.src === coverSrc || !coverSrc)?.alt ?? '';
	coverSrc ||= images[0]?.src;
	if (!opts['no-images']) for (const src of [coverSrc, ...images.map((i) => i.src)]) if (src && normaliseUrl(src)) load(normaliseUrl(src));
	const cover = coverSrc ? await fetchImage(coverSrc, slug) : null;

	for (const [i, image] of images.entries()) {
		const mark = `\u0000${i}\u0000`;
		if (!markdown.includes(mark)) continue;
		const name = await fetchImage(image.src, slug);
		// An image that can't be downloaded keeps its old address, so you can see where it goes.
		const target = name ? `../../assets/blog/${name}` : `<${image.src.replace(/[<>\s]/g, encodeURIComponent)}>`;
		markdown = markdown.replace(mark, () => `![${image.alt.replace(/[[\]\\]/g, '\\$&')}](${target})`);
	}

	// Don't show the cover again as the first thing in the post.
	if (cover) markdown = markdown.replace(/^!\[[^\n]*\]\(([^)\n]+)\)\s*/, (whole, target) => (target === `../../assets/blog/${cover}` ? '' : whole));

	for (const [, src] of markdown.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/gi)) report.failed.push(`${slug}: ${src} (inside a table, still on its old address)`);

	const dateText = (val(item['wp:post_date']).match(/^\d{4}-\d{2}-\d{2}/) ?? [])[0];
	const pub = new Date(val(item.pubDate));
	const hasDate = dateText && !dateText.startsWith('0000');
	const date = hasDate ? dateText : Number.isNaN(pub.valueOf()) ? new Date().toISOString().slice(0, 10) : pub.toISOString().slice(0, 10);

	const labels = (item.category ?? []).map((c) => plain(val(c)).toLowerCase());
	const countries = COUNTRIES.filter((c) => labels.includes(c.toLowerCase()));
	const excerpt = plain(val(item['excerpt:encoded']));
	const draft = status !== 'publish';

	const front = [
		`title: ${quote(title)}`,
		`date: ${date}`,
		...(cover ? [`cover: ${quote(`../../assets/blog/${cover}`)}`] : []),
		`cover_alt: ${quote(coverAlt)}`,
		`excerpt: ${quote(excerpt)}`,
		`countries: [${countries.join(', ')}]`,
		`draft: ${draft}`,
	];
	await writeFile(file, `---\n${front.join('\n')}\n---\n\n${markdown}\n`);

	report.written.push(slug);
	if (draft) report.drafts.push(slug);
	if (!cover) report.noCover.push(slug);
	else if (!coverAlt) report.noAlt.push(slug);
	if (!excerpt) report.noExcerpt.push(slug);
	if (!countries.length) report.noCountry.push(slug);
	for (const e of embeds) report.embeds.push(`${slug}: ${e}`);
}

// ---------- report ----------

const section = (title, lines) => (lines.length ? `\n${title} (${lines.length})\n${lines.map((l) => `  ${l}`).join('\n')}\n` : '');
const text = [
	section('Posts written', report.written),
	section('Already there, left alone (use --force to overwrite)', report.skipped),
	section('Left out: no title and no text', report.empty),
	section('Imported as drafts', report.drafts),
	section('Images not downloaded: add these by hand', [...new Set(report.failed)]),
	section('No cover image', report.noCover),
	section('Cover has no description (cover_alt)', report.noAlt),
	section('No excerpt', report.noExcerpt),
	section('No country: none of the post\'s categories or tags is one of the four', report.noCountry),
	section('Embeds changed to plain links', report.embeds),
	section('Old addresses that changed: paste these lines into public/_redirects', report.redirects),
].join('');
console.log(text || '\nNo blog posts found in this file.');
await writeFile(path.join(root, 'import-report.txt'), text);
