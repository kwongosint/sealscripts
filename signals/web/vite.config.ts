import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { defineConfig } from 'vite';

// The app is a static SPA served by PocketBase from pb_public/.
// PocketBase serves index.html for unknown paths (--indexFallback, on by default).
export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', precompress: false })
		})
	],
	server: {
		// `npm run dev` talks to a local PocketBase on :8090.
		proxy: {
			'/api': 'http://127.0.0.1:8090',
			'/_': 'http://127.0.0.1:8090'
		}
	}
});
