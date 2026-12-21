import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { defineConfig } from 'vite';

// Static single-page app. Cloudflare Pages serves build/ and falls back to
// index.html for unknown paths; functions/ handles /api/* and /embed/*.
export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html' })
		})
	],
	server: {
		// `npm run dev` (Vite, :5173) forwards the API to `npm run pages:dev` (:8788).
		proxy: {
			'/api': { target: 'http://localhost:8788', changeOrigin: false },
			'/embed': { target: 'http://localhost:8788', changeOrigin: false }
		}
	}
});
