# Sealscripts Signals

Reputation-only forecasting on business, trade, markets and economics in China and Southeast Asia. Runs entirely on Cloudflare's free plan: **$0/month, no credit card**. The full build spec is in [SPEC.md](SPEC.md).

- **One Pages project:** the static SvelteKit site (`src/`, built to `build/`) plus the API as Pages Functions (`functions/`, which mount the Hono app in `server/app.ts`).
- **One D1 database:** raw SQL, migrations in `migrations/`.
- **One cron Worker:** `cron/worker.ts`, every 10 minutes.

There is no KV, R2, Durable Objects, Queues, ORM, SSR, email service or paid SaaS. The app never fetches third-party pages. The only outbound calls are the Google/GitHub OAuth token exchange and GitHub's user API during sign-in.

```
signals/
  SPEC.md  README.md  wrangler.toml  migrations/
  src/                    SvelteKit pages (static SPA) + src/lib/api.ts
  functions/api/[[route]].ts, functions/embed/[[route]].ts   → server/app.ts
  server/  scoring.ts (pure)  db.ts  auth.ts  cache.ts  app.ts  embed.ts
  cron/    worker.ts  wrangler.toml
  tests/   scoring.test.ts  api.test.ts  cron.test.ts
  scripts/ seed.ts        local fake data only
```

## Local development

Needs Node 22.18 or later (Node 24 LTS is fine). Run every command from the `signals` folder, not from `C:\Windows\system32` or another system folder. On Windows, use a normal (not Administrator) terminal.

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

On Windows, use `copy` instead of `cp`.

```bash
npm run db:migrate:local
```

```bash
npm run db:seed:local:history
```

The seed adds 10 fake users, an `admin` user and 5 questions (one resolved, still unscored). The `:history` version also adds 5 past resolved questions, so the leaderboard has data. Use `npm run db:seed:local` for the 5 questions only. To start over, delete the `.wrangler` folder and run the migrate and seed steps again.

Run the site and the cron Worker in two terminals:

```bash
npm run build && npm run pages:dev
```

```bash
npm run cron:dev
```

- Open <http://localhost:8788>. On the login page, **Dev sign-in** signs you in as any username. Use `admin` for the admin page. Dev sign-in only works when `DEV_LOGIN=1` *and* the host is `localhost`/`127.0.0.1`. Never set it in production.
- Run the cron Worker once by opening <http://localhost:8789/__scheduled?cron=*/10+*+*+*+*> in your browser. It closes due questions, writes snapshots and scores resolved questions.
- For live front-end reload, run `npm run dev` (Vite on :5173). It forwards `/api` and `/embed` to `pages:dev` on :8788.

Checks:

```bash
npm test
```

```bash
npm run check
```

`npm test` runs the scoring, API and cron tests inside the Workers runtime against a fresh local D1. `npm run check` runs svelte-check plus TypeScript for the server code.

## Deploy (free plan)

You need a free Cloudflare account. No card is required for any step below. Run these from `signals/`.

1. **Log in:**

   ```bash
   npx wrangler login
   ```

2. **Create the database:**

   ```bash
   npx wrangler d1 create signals-db
   ```

   Paste the printed `database_id` into **both** `wrangler.toml` and `cron/wrangler.toml`.

3. **Create the tables:**

   ```bash
   npx wrangler d1 migrations apply signals-db --remote
   ```

4. **Set your site URL.** In `wrangler.toml`, set `PUBLIC_ORIGIN` to the address people will use, e.g. `https://signals.sealscripts.com`. If you start on `*.pages.dev`, use that URL and change it later.

5. **Create OAuth apps.** Both are free. You need at least one.
   - **Google:** Google Cloud Console → APIs & Services → Credentials → *Create OAuth client ID* (Web application). Authorized redirect URI: `https://YOUR-SITE/api/auth/google/callback`. The consent screen needs only the `openid`, `email` and `profile` scopes.
   - **GitHub:** Settings → Developer settings → OAuth Apps → *New OAuth App*. Callback URL: `https://YOUR-SITE/api/auth/github/callback`.

   **Shortcut for GitHub:** after the first deploy (step 6), run `npm run setup:github`. It opens GitHub's "new OAuth app" form with the right URLs, checks the Client ID and secret you paste (it rejects the numeric App ID), saves both as secrets and redeploys.

6. **Deploy the site:**

   ```bash
   npm run deploy
   ```

   The first run asks you to create the Pages project; call it `signals`. The script always deploys to the production branch (`main`), whichever Git branch you have checked out, so your custom domain serves it. A custom domain only shows production deployments; a deploy labelled *Preview* in the dashboard shows "Nothing is here yet". Then add the OAuth credentials as secrets, one command each:

   ```bash
   npx wrangler pages secret put GOOGLE_CLIENT_ID --project-name signals
   ```

   ```bash
   npx wrangler pages secret put GOOGLE_CLIENT_SECRET --project-name signals
   ```

   Do the same for `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` if you use GitHub. Then run `npm run deploy` again so the secrets take effect.

7. **Deploy the cron Worker:**

   ```bash
   npm run deploy:cron
   ```

   It uses 1 of the 5 free cron triggers.

8. **Make yourself admin.** Sign in on the live site once, then run (with your username):

   ```bash
   npx wrangler d1 execute signals-db --remote --command "UPDATE users SET is_admin = 1 WHERE username = 'YOUR_USERNAME'"
   ```

9. **Custom domain (optional).** Pages project → Custom domains → add `signals.sealscripts.com`. If the domain's DNS is elsewhere, add the CNAME record Cloudflare shows you (`signals` → `signals.pages.dev`). Update `PUBLIC_ORIGIN` and the OAuth redirect URIs to match, then redeploy.

10. **Analytics (optional).** Turn on Cloudflare Web Analytics for the Pages project. It is free and cookie-free.

**Do not** run `scripts/seed.ts` against the remote database: it creates fake users, including an admin.

### Backups

D1 Time Travel keeps 7 days of history on the free plan. For your own copies, run:

```bash
npx wrangler d1 export signals-db --remote --output backup-$(date +%F).sql
```

Store the file privately. **It contains users' emails, so never commit it to git** (`backup-*.sql` is in `.gitignore`).
Delete backup copies after 12 months: the Privacy policy promises this.

### Account deletion requests

The Privacy policy promises to delete an account within 30 days of an email from the address the person signs in with. Forecasts are append-only because the community forecast and everyone's scores depend on them, so the account is anonymised, not removed. Find the user, then run the three commands with their id (replace `USER_ID`):

```bash
npx wrangler d1 execute signals-db --remote --command "SELECT id, username FROM users WHERE email = 'their@email.com'"
```

```bash
npx wrangler d1 execute signals-db --remote --command "DELETE FROM sessions WHERE user_id = 'USER_ID'; DELETE FROM oauth_accounts WHERE user_id = 'USER_ID'; UPDATE users SET username = 'deleted_' || lower(hex(randomblob(6))), display_name = NULL, bio = NULL, avatar_url = NULL, email = '', is_admin = 0 WHERE id = 'USER_ID'"
```

Their forecasts and scores stay, under the random `deleted_…` username. If they sign in again later, they get a new, empty account.

## How it stays inside the free plan

Free-plan limits: 100,000 requests a day, 10 ms CPU per request, D1 at 5M rows read and 100k rows written a day, 500 MB per database, 50 queries per request, and 100 bound parameters per query.

- **Edge cache.** Public GETs go through the Cache API, so repeat page loads don't touch D1 (`X-Cache: HIT` header). Lists and question pages are cached for 60 s; the leaderboard and embeds for 5 min. A forecast or admin change purges that question's URLs in the current data center; other data centers expire within the TTL. The cron Worker can't purge the site's cache, so scores and leaderboard rows appear within about one TTL after the cron run.
- **Denormalized reads.** `questions.community_p`, `n_forecasters` and a precomputed sparkline (`spark`) mean a question list reads only question rows. `latest_forecasts` holds one row per user and question, so the community median never scans the full forecast history.
- **Bounded writes.** A forecast is one `db.batch()` (forecast + latest row), then one batch for the question update and snapshot. Snapshots are at most one per 10 minutes per question from forecasts, plus one per hour from the cron Worker for quiet questions.
- **Batched scoring.** The cron Worker scores at most 200 forecasters per run, with multi-row INSERTs chunked under the 100-parameter limit. It sets `scored = 1` when done and rebuilds leaderboard rows only for the users affected. Filtered leaderboards (by region or category) are computed with one `GROUP BY` and cached for 5 minutes.
- **Usage meter.** The admin page shows approximate rows read and written today, counted from each query's D1 metadata and flushed at most once a minute. The Cloudflare dashboard has the exact figures.

## Rules built into the code

- **No money on outcomes:** no prizes, positions, tokens or redeemable points. Scores are reputation only.
- **Question scope:** business, trade, markets, economics, technology and consumer trends. No politics, leadership, military or elections. The admin form repeats this.
- **Resolution:** the admin reads the named official source by hand and records a note and a link. Status changes are only allowed in this order: draft → open → closed → resolved or annulled.
- **Security:**
  - The session cookie is `__Host-session; HttpOnly; Secure; SameSite=Lax`. D1 stores only the SHA-256 of the token.
  - Every POST/PATCH checks the `Origin` header.
  - Markdown is sanitized with DOMPurify before rendering.
  - Public routes never return `email`. Individual forecasts are hidden until a question closes.
