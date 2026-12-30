import type { APIRoute } from 'astro';
import { copyText, getPosts } from '../lib/content';
import { site } from '../site.config';

const escape = (s: string) =>
	s
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');

export const GET: APIRoute = async (context) => {
	const url = (path: string) => escape(new URL(path, context.site).href);
	const items = (await getPosts()).map(
		({ id, data }) => `
		<item>
			<title>${escape(data.title)}</title>
			<link>${url(`/blog/${id}`)}</link>
			<guid>${url(`/blog/${id}`)}</guid>
			<pubDate>${data.date.toUTCString()}</pubDate>
			${data.excerpt ? `<description>${escape(data.excerpt)}</description>` : ''}
			${data.countries.map((c) => `<category>${c}</category>`).join('')}
		</item>`,
	);
	return new Response(
		`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
	<channel>
		<title>${escape(site.name)}</title>
		<link>${url('/')}</link>
		<description>${escape((await copyText('blog description')) ?? site.name)}</description>
		<language>en</language>
		<atom:link href="${url('/rss.xml')}" rel="self" type="application/rss+xml" />${items.join('')}
	</channel>
</rss>
`,
		{ headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } },
	);
};
