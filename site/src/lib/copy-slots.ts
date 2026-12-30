import { services } from '../site.config';

/**
 * Every slot in content/copy.md.
 * line: one line of text. block: paragraphs, lists and sub-headings. meta: search-result description, not visible on the page.
 */
export const slots: Record<string, 'line' | 'block' | 'meta'> = {
	'home hero headline': 'line',
	'home hero line': 'line',
	'home signals text': 'line',
	'home guides coming soon': 'line',
	'newsletter heading': 'line',
	'newsletter text': 'line',
	...Object.fromEntries(
		services.flatMap((s) => [
			[`services ${s} title`, 'line'],
			[`services ${s} body`, 'block'],
		]),
	),
	'about body': 'block',
	'contact text': 'block',
	'privacy body': 'block',
	'terms body': 'block',
	'popup heading': 'line',
	'popup text': 'line',
	'404 message': 'line',
	'home description': 'meta',
	'services description': 'meta',
	'blog description': 'meta',
	'guides description': 'meta',
	'about description': 'meta',
	'contact description': 'meta',
};
