import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: false });

// Links in user/admin content open safely in a new tab.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
	if (node.tagName === 'A' && node.getAttribute('href')) {
		node.setAttribute('target', '_blank');
		node.setAttribute('rel', 'noopener noreferrer nofollow');
	}
});

/** Markdown → sanitized HTML. Always use this before {@html}. */
export function md(src: string | null | undefined): string {
	if (!src) return '';
	const html = marked.parse(src, { async: false }) as string;
	return DOMPurify.sanitize(html, {
		USE_PROFILES: { html: true },
		FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'img'],
		FORBID_ATTR: ['style']
	});
}
