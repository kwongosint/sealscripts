import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

// Tests run inside the Workers runtime (workerd via Miniflare) with a fresh
// local D1 database that has migrations/ applied.
export default defineConfig(async () => {
	const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
	return {
		plugins: [
			cloudflareTest({
				miniflare: {
					compatibilityDate: '2026-12-01',
					compatibilityFlags: ['nodejs_compat'],
					d1Databases: ['DB'],
					bindings: { TEST_MIGRATIONS: migrations, PUBLIC_ORIGIN: 'https://signals.test' }
				}
			})
		],
		test: {
			include: ['tests/**/*.test.ts'],
			setupFiles: ['./tests/apply-migrations.ts']
		}
	};
});
