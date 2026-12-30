import { defineConfig } from 'astro/config';

export default defineConfig({
	site: 'https://sealscripts.com',
	output: 'static',
	// /blog/my-post is built as blog/my-post.html, so Cloudflare Pages serves it without a trailing slash.
	trailingSlash: 'never',
	build: { format: 'file' },
	// Keep normal HTML whitespace between inline elements.
	compressHTML: true,
	// Large phone photos are resized and converted at build time.
	image: { layout: 'constrained', responsiveStyles: false },
	devToolbar: { enabled: false },
});
