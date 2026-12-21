// One-step GitHub sign-in setup: `npm run setup:github`.
// Opens GitHub's "new OAuth app" form, checks the Client ID and secret you paste
// (catches the common mix-ups), saves both as Cloudflare Pages secrets and redeploys.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';

const PROJECT = 'signals';
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const origin = (toml.match(/PUBLIC_ORIGIN\s*=\s*"([^"]+)"/)?.[1] ?? 'https://signals.sealscripts.com').replace(/\/$/, '');
const callback = `${origin}/api/auth/github/callback`;
const dryRun = process.argv.includes('--dry-run');

export function checkClientId(id: string): string | null {
	if (/^\d+$/.test(id)) return 'That is the App ID (a plain number). Copy the line labelled "Client ID" instead.';
	if (!/^(Ov2\d|Iv1\.|Iv2\d)[A-Za-z0-9]{6,}$/.test(id)) return 'A Client ID starts with "Ov23" (or "Iv23"/"Iv1.") followed by letters and numbers.';
	return null;
}
export function checkSecret(s: string): string | null {
	if (!/^[0-9a-f]{40}$/i.test(s)) return 'A client secret is 40 characters of 0-9 and a-f. Click "Generate a new client secret" and copy it with the copy icon.';
	return null;
}

// One reader for the whole run, so pasted lines are never lost between questions.
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY ?? false });
const lines: string[] = [];
const waiting: ((l: string) => void)[] = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()!(l) : lines.push(l)));
let muted = false;
const write = (rl as any)._writeToOutput?.bind(rl);
// Don't echo the secret back to the screen.
(rl as any)._writeToOutput = (s: string) => {
	if (!muted) write?.(s);
};

function ask(question: string, hidden = false): Promise<string> {
	process.stdout.write(question);
	muted = hidden;
	return new Promise((resolve) => {
		const done = (a: string) => {
			muted = false;
			if (hidden) process.stdout.write('\n');
			resolve(a.trim());
		};
		if (lines.length) done(lines.shift()!);
		else waiting.push(done);
	});
}

async function askValid(question: string, check: (v: string) => string | null, hidden = false): Promise<string> {
	for (;;) {
		const v = await ask(question, hidden);
		const problem = check(v);
		if (!problem) return v;
		console.log(`  ✗ ${problem}\n`);
	}
}

function run(cmd: string, args: string[], input?: string): void {
	if (dryRun) return console.log(`  (dry run) ${cmd} ${args.join(' ')}`);
	const r = spawnSync(cmd, args, { shell: true, input, stdio: [input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'] });
	if (r.status !== 0) {
		console.error(`\n✗ "${cmd} ${args.join(' ')}" failed. Fix the message above and run npm run setup:github again.`);
		process.exit(1);
	}
}

function openBrowser(url: string): void {
	if (dryRun) return;
	if (process.platform === 'win32') spawnSync('cmd', ['/c', 'start', '""', `"${url}"`], { shell: true });
	else spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}

async function main() {
	const form = new URL('https://github.com/settings/applications/new');
	form.searchParams.set('oauth_application[name]', 'Sealscripts Signals');
	form.searchParams.set('oauth_application[url]', origin);
	form.searchParams.set('oauth_application[callback_url]', callback);

	console.log(`
GitHub sign-in setup for ${origin}

1. A GitHub page is opening: "Register a new OAuth app".
   Check these three fields, then click "Register application":
     Application name ............ Sealscripts Signals
     Homepage URL ................ ${origin}
     Authorization callback URL .. ${callback}
   (If the page doesn't open, go to: ${form})

2. On the next page, copy the "Client ID" (starts with Ov23).
3. Click "Generate a new client secret" and copy it straight away.
`);
	openBrowser(form.toString());

	const id = await askValid('Paste the Client ID: ', checkClientId);
	const secret = await askValid('Paste the client secret (hidden): ', checkSecret, true);

	rl.close();
	console.log('\nSaving both to Cloudflare…');
	run('npx', ['wrangler', 'pages', 'secret', 'put', 'GITHUB_CLIENT_ID', '--project-name', PROJECT], id);
	run('npx', ['wrangler', 'pages', 'secret', 'put', 'GITHUB_CLIENT_SECRET', '--project-name', PROJECT], secret);

	console.log('\nRedeploying so the site uses them…');
	run('npm', ['run', 'deploy']);

	console.log(`\n✓ Done. Open ${origin}, press Ctrl+F5, and click "Continue with GitHub".`);
}

if (!process.argv.includes('--check-only')) main();
