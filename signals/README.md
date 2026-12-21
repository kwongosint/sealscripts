# Sealscripts Signals

A small forecasting platform for business, trade and economic questions about China and Southeast Asia. People forecast probabilities, questions resolve against named official sources, and forecasters build public track records. `SPEC.md` is the source of truth for scope and rules.

**Stack:** one PocketBase binary (Go, embedded SQLite, MIT) serves the REST API, auth, the admin dashboard, cron jobs, JS hooks and the static SvelteKit front end. No other services.

**Pinned PocketBase version: `0.40.6`** (in `scripts/get-pocketbase.sh` and `scripts/deploy.sh`). PocketBase is pre-1.0 and its hooks API changes between minor versions. Before upgrading, read its changelog, bump the version in both scripts, and run the checks in [Testing](#testing). The v0.40.6 notes say future releases may be published at a new host instead of GitHub; if so, update the download URL in `scripts/get-pocketbase.sh`.

```
signals/
  SPEC.md                    product spec
  pb_hooks/
    scoring.js               pure scoring maths (CommonJS, no PocketBase APIs), unit-tested
    lib.js                   PocketBase-side helpers: snapshots, writing scores
    forecasts.pb.js          forecast validation + debounced snapshot
    questions.pb.js          status transitions, resolve → scores (one transaction)
    cron.pb.js               close due questions (5 min), hourly snapshots
    api.pb.js                read-only endpoints: /api/signals/{cards,leaderboard,profile/:username}
    users.pb.js              user defaults (tier = free, lower-case usernames)
    seed.pb.js               `seed` command, local dev only (never deployed)
  pb_migrations/             collection schemas, API rules, app settings
  web/                       SvelteKit 3 app (adapter-static) → pb_public/
  tests/scoring.test.js      vitest unit tests for scoring.js
  tests/smoke.mjs            API end-to-end checks against a seeded dev server
  scripts/                   dev.sh, deploy.sh, get-pocketbase.sh, signals.service
```

## Local development

You need Node 20+ and `curl`/`unzip`.

```bash
npm install                    # test tooling
(cd web && npm install)        # web app
scripts/dev.sh reset           # download PocketBase, create pb_data, seed fake data + dev superuser
scripts/dev.sh                 # PocketBase on http://127.0.0.1:8090 (admin at /_/)
```

In a second terminal, run the web app with hot reload (it proxies `/api` to PocketBase):

```bash
cd web && npm run dev          # http://localhost:5173
```

To serve the built app from PocketBase instead: `cd web && npm run build && rm -rf ../pb_public && cp -r build ../pb_public`.

**Seeded data** (local only): 10 verified users (`amelia_tan@example.test` … `kai_wong@example.test`, password `devpassword123`; username login works too), 5 sample questions from the SPEC §13 templates (3 open with backdated forecasts, 2 drafts), and 6 past questions that were closed and resolved through the real resolve hook, so the leaderboard and profiles have data. The dev superuser is `admin@example.test` / `adminpassword123`. The seed command refuses to run unless `SIGNALS_DEV=1` is set and the users table is empty.

**Email in development:** without SMTP, PocketBase can't send verification emails. Mark a user verified in the dashboard (Collections → users → `verified`), or configure SMTP under Settings → Mail settings.

## Testing

```bash
npm test                        # scoring unit tests (vitest)
cd web && npm run check         # svelte-check / TypeScript
scripts/dev.sh reset && scripts/dev.sh   # then, in another terminal:
node tests/smoke.mjs            # 33 API checks: auth, rules, validation, transitions, scoring
```

`tests/smoke.mjs` creates and deletes its own user and question. Run it only against a dev server: it logs in with the dev superuser.

## How it works

### Forecasting
- `forecasts` is append-only (no update/delete rules). Each new forecast supersedes the user's previous one; history is kept for scoring.
- The create rule requires a logged-in, verified user forecasting as themselves. `forecasts.pb.js` also checks that the question is `open`, that `open_time <= now < close_time`, that the probability is 1–99% in whole points, and allows at most one forecast per user per question per 60 seconds.
- Visibility: you always see your own forecasts. Everyone else's become visible when the question closes.

### Community prediction and snapshots
- Each forecaster's latest forecast. With 5 or more forecasters it's a recency-weighted median (the i-th most recent gets weight `exp(-i/(n/2))`); with 3–4 it's the plain median; with fewer than 3 there's no community prediction.
- Each new forecast records a snapshot. Snapshots are debounced to one per question per 10 minutes: within that window the latest snapshot is **updated in place**, so the chart shows each new forecast immediately. Cron also writes one per open question every hour. Snapshots are only written when a community prediction exists (3+ forecasters).

### Scoring (`pb_hooks/scoring.js`)
- **Time-averaged Brier score** over `[open_time, close_time)`: each forecast counts for as long as it was the user's standing forecast. Forecasts at or after `close_time` are ignored. `coverage` is the share of the window in which the user had a forecast.
- `community_brier` uses the snapshot series over the same covered stretch. **Design choice:** before the first snapshot exists, the community value is taken to be the user's own forecast, so that stretch counts as a tie in `relative` (SPEC §5 doesn't say what happens there).
- `relative = community_brier − brier` (positive means the user beat the crowd).
- Scores are written only by the resolve hook. `scores` also stores `final_p` (the final standing forecast at close), which drives the calibration chart. That field isn't in SPEC §4.
- **Leaderboard:** mean `relative` × mean `coverage`, minimum 5 resolved questions. It also shows mean Brier and calibration error. Filters: all time / last 12 months (by score date), region, category.

### Question lifecycle (admin, in the dashboard)
Allowed transitions only: `draft → open → closed → resolved | annulled`. The hooks enforce this for every save, including dashboard edits.

1. **Create** in Collections → questions. Leave `slug` empty to generate it from the title. `type` defaults to `binary` and `status` to `draft`.
2. **Open:** set `status = open`. `open_time` defaults to now. `close_time` must be in the future, and `resolve_by` must be on or after `close_time`.
3. **Close:** cron closes questions automatically once `close_time` passes (checked every 5 minutes). Closing by hand early sets `close_time` to now, so the scoring window ends when forecasting actually stopped.
4. **Resolve:** set `status = resolved` with `resolution` (yes/no), `resolution_note` and `resolution_link` in the same save. The question update and every score are written in one transaction. Resolved and annulled questions are final: status, resolution and times can't change after that.
5. **Annul:** set `status = annulled` (from `closed`). No scores are written, and annulled questions are excluded from all stats.

`resolution` may only be set when resolving. A question that must be annulled while open is closed first, then annulled.

### Security
- Users can't set their own `tier` or `is_analyst` (create/update rules). Emails are never public.
- `scores` and `snapshots` are read-only through the API; only hooks write them.
- All markdown (question bodies, criteria, notes, rationales) is rendered with `marked` and sanitized with DOMPurify. Images, iframes, forms and inline styles are stripped, and links open with `rel="noopener noreferrer nofollow"`.
- The migration turns on PocketBase's built-in rate limiter (auth and create endpoints included).

## Deploying

The target is one small Ubuntu VPS (1 vCPU, 1–2 GB) at `signals.sealscripts.com`.

### One-time server setup

1. Create a non-root user and turn on the firewall:
   ```bash
   sudo adduser --disabled-password --gecos "" signals
   sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
   sudo apt-get install -y rsync
   ```
   Put your SSH public key in `/home/signals/.ssh/authorized_keys`.
2. Let the deploy user restart the service. Run `sudo visudo -f /etc/sudoers.d/signals` and add:
   ```
   signals ALL=(root) NOPASSWD: /usr/bin/systemctl restart signals
   ```
3. DNS: add an A record `signals` → the VPS IP, in the existing sealscripts.com DNS.
4. Optional but recommended: create `/home/signals/app/.env` (mode 600) containing `PB_ENCRYPTION_KEY=<32 random characters>` (for example `openssl rand -hex 16`). It encrypts the stored SMTP/S3 credentials. Set it **before** the first start and never lose it.
5. Install the unit: copy `scripts/signals.service` to `/etc/systemd/system/signals.service`, then run `sudo systemctl daemon-reload && sudo systemctl enable signals`.

### Each deploy

```bash
DEPLOY_HOST=signals@<vps-ip> scripts/deploy.sh        # PB_ARCH=arm64 for ARM servers
```

This runs the scoring tests, builds the web app into `pb_public/`, downloads the pinned PocketBase for Linux, rsyncs the binary, `pb_hooks` (without `seed.pb.js`), `pb_migrations` and `pb_public`, then restarts the service. Pending migrations run automatically on start. HTTPS certificates come from Let's Encrypt automatically on first request.

### After the first deploy (admin dashboard at `https://signals.sealscripts.com/_/`)

1. Create the superuser. On first start PocketBase prints a one-time install link (`journalctl -u signals`). Alternatively run `sudo -u signals /home/signals/app/pocketbase superuser upsert you@example.com '<strong password>' --dir /home/signals/app/pb_data`.
2. **Turn on MFA for superusers:** Collections → `_superusers` → Options → enable OTP and MFA.
3. **Settings → Application:** check that the app URL is `https://signals.sealscripts.com` (verification and reset emails link to `/verify` and `/reset` on it).
4. **Settings → Mail settings:** SMTP from a free-tier provider (Brevo, Resend, …), and a sender address on sealscripts.com.
5. **Settings → Backups:** the migration already sets a daily backup at 03:00 UTC, keeping 14. Turn on **S3 storage** with a Cloudflare R2 or Backblaze B2 bucket. After the first night, confirm that a backup has landed in the bucket.
6. Optional: GoatCounter analytics. Add its script tag to `web/src/app.html`, and update the privacy page.
7. Fill in `/terms` and `/privacy` (`web/src/routes/terms`, `web/src/routes/privacy`). They're placeholders.
8. Add "Signals" to the main site nav and link to it from the newsletter.

### MVP acceptance check
- [ ] Sign up → verification email arrives → link opens `/verify` → can forecast.
- [ ] Forecast on an open question → the community % and chart update.
- [ ] In the dashboard: close a question, then resolve it with a note and link.
- [ ] Scores appear on the user's profile (`/u/<username>`) and, after 5 resolved questions, on `/leaderboard`.
- [ ] A daily backup lands in object storage.

## Not built yet (Phase 2+)
Embeddable cards (`/embed/q/[slug]`), comments, analyst notes, numeric/date questions, the weekly digest email (cron slot noted in `cron.pb.js`), Pro/Team tiers and payments. See SPEC §7–8.
