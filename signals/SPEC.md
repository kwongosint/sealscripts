# Sealscripts Signals — Build Spec

A lightweight forecasting platform (Metaculus-style) for business, trade and economic questions about China and Southeast Asia. Users forecast probabilities, questions resolve against named official sources, and forecasters build public track records.

This file is the source of truth for Claude Code. Read it fully before writing code.

---

## 1. Hard constraints (read first)

- **Keep the infrastructure tiny.** One server process, one SQLite database, one small VPS. Target running cost: under $10/month.
- **Do NOT add:** Docker, Kubernetes, Postgres, Redis, message queues, microservices, a separate API server, an ORM, server-side rendering, or any paid SaaS dependency unless this spec names it.
- **Open source wherever possible.** Every core component below is open source.
- **No scraping, ever.** The app never fetches third-party pages. All data is entered by users or by the admin. Questions are resolved by the admin reading an official source by hand.
- **No money on outcomes, ever.** No cash prizes for accuracy, no buying/selling positions, no tokens, no points convertible to anything of value. Points and scores are reputation only. (Real-money prediction markets are regulated by the CFTC and state gambling laws.)
- **Question scope:** business, trade, markets, economics, technology, consumer trends. No questions about Chinese (or any) politics, leadership, military or elections.

---

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Backend + DB + auth + admin UI | **PocketBase** (Go single binary, embedded SQLite, MIT license) | One file to deploy. Built-in auth, email verification, REST API, realtime, cron, admin dashboard, S3 backups. |
| Server logic | PocketBase **JS hooks** (`pb_hooks/*.pb.js`) | Validation, scoring, snapshots, closing questions. No separate server. |
| Frontend | **SvelteKit** with `adapter-static` (MIT) | Builds to plain static files served by PocketBase from `pb_public/`. Small bundles. |
| Charts | **uPlot** (MIT, ~45 KB) | Forecast-over-time line chart, calibration chart. |
| Markdown | **marked** + **DOMPurify** | Question bodies and comments. Always sanitize. |
| Styling | Plain CSS with design tokens (no Tailwind) | Fewer deps. See §9. |
| HTTPS | PocketBase built-in Let's Encrypt (`serve <domain>`) | No Caddy/Nginx needed. |
| Backups | PocketBase built-in backups → S3-compatible storage (Cloudflare R2 or Backblaze B2 free tier) | Daily cron, keep 14. |
| Email | Any free-tier SMTP provider (e.g. Brevo, Resend) via PocketBase SMTP settings | Verification, password reset, weekly digest. |
| Analytics (optional) | **GoatCounter** (open source, hosted free for small sites) | Cookie-free; no consent banner needed. |
| Hosting | One small VPS (1 vCPU / 1–2 GB RAM; Hetzner, DigitalOcean or similar) | ~$4–6/month. |
| Domain | Subdomain of the existing site: `signals.sealscripts.com` | A record in existing DNS. No new domain cost. |

Pin the PocketBase version in `README.md` and in the deploy script; PocketBase is pre-1.0 and its hooks API changes between minor versions. Check the current docs at pocketbase.io before writing hooks.

---

## 3. Repo layout

```
signals/
  SPEC.md                 # this file
  README.md               # setup, dev, deploy
  pocketbase/             # binary goes here (gitignored)
  pb_hooks/
    scoring.js            # PURE functions, CommonJS, no PocketBase APIs (unit-testable in Node)
    forecasts.pb.js       # validation on forecast create
    questions.pb.js       # status transitions, resolve → score
    cron.pb.js            # close questions, hourly snapshots, weekly digest
  pb_migrations/          # collection schemas as JS migrations (committed)
  web/                    # SvelteKit app
    src/lib/pb.ts         # PocketBase JS SDK client
    src/routes/...
  tests/
    scoring.test.js       # Node + vitest against pb_hooks/scoring.js
  scripts/
    deploy.sh             # build web → copy to pb_public → rsync to VPS → restart systemd
    signals.service       # systemd unit
```

---

## 4. Data model (PocketBase collections)

### `users` (auth collection)
- `username` (unique, public), `display_name`, `bio` (short), `avatar` (file, optional)
- `tier`: `free` | `pro` | `team` (default `free`; unused in MVP)
- `is_analyst` (bool) — can post analyst notes
- Email must be verified before forecasting.

### `questions`
- `title` (text, required), `slug` (unique)
- `body` (markdown) — background and context
- `resolution_criteria` (markdown, required) — exact YES/NO conditions
- `resolution_source` (text, required) — named official source, e.g. "China General Administration of Customs monthly release"
- `region`: `CN` | `SG` | `MY` | `ID` | `US-CN` | `US-SEA` | `MULTI`
- `category`: `trade` | `tariffs` | `macro` | `ev-auto` | `consumer` | `tech` | `supply-chain` | `markets`
- `type`: `binary` (MVP only; `numeric` and `date` in Phase 2)
- `open_time`, `close_time`, `resolve_by` (datetimes)
- `status`: `draft` | `open` | `closed` | `resolved` | `annulled`
- `resolution`: `yes` | `no` | null
- `resolution_note` (markdown) + `resolution_link` (url) — filled by admin at resolve time
- `featured` (bool)
- List/view rule: anyone can view non-draft questions. Only superusers create/update (via the PocketBase admin UI in MVP — no custom admin pages needed).

### `forecasts` (append-only)
- `user` (relation), `question` (relation), `probability` (number, 0.01–0.99, step 0.01), `rationale` (text, optional, max 1,000 chars), `created`
- Create rule: `@request.auth.id != "" && @request.auth.verified = true && user = @request.auth.id`
- **No update, no delete** rules (empty/locked). A new forecast supersedes the old one; history is kept for scoring.
- Hook validation (`forecasts.pb.js`): question status must be `open` and `now < close_time`; probability within bounds; rate limit 1 forecast per user per question per 60 seconds.
- Visibility: a user's own forecasts are always visible to them. Other users' individual forecasts become public only after the question closes (prevents copying).

### `snapshots`
- `question`, `community_p` (number), `n_forecasters` (int), `created`
- Written after each new forecast (debounced: at most one per question per 10 minutes) and hourly by cron for open questions. Powers the chart.

### `scores`
- `user`, `question`, `brier` (number), `community_brier` (number), `relative` (number = community_brier − brier; positive = beat the crowd), `coverage` (0–1), `created`
- Written only by the resolve hook. Read-only for everyone.

### `comments` (Phase 2)
- `question`, `user`, `body` (markdown, max 2,000 chars), `parent` (optional), `created`, `hidden` (bool, admin moderation)

### `analyst_notes` (Phase 2)
- `question`, `author` (must be `is_analyst`), `body`, `visibility`: `public` | `pro`

### `orgs`, `memberships` (Phase 3, team tier)
- Private questions get an `org` relation; view/create rules restrict to members.

---

## 5. Core logic (`pb_hooks/scoring.js`, pure + unit-tested)

Write these as pure functions taking plain arrays/objects. No PocketBase calls inside this file.

### Community prediction
- Take each user's **latest** forecast on the question.
- Recency-weighted median: sort forecasters by when they last forecast; weight the i-th most recent as `w = exp(-i / (n/2))`, but use plain median when `n < 5`.
- Return `null` when fewer than 3 forecasters (show "Not enough forecasts yet").

### Time-averaged Brier score (per user, per question)
Discourages last-minute sniping.
- Window = from the question's `open_time` to `close_time`.
- For each moment in the window, the user's standing forecast is their most recent one at that time.
- Before the user's first forecast, they have no standing forecast. Track `coverage` = fraction of the window during which they had one.
- `brier = Σ over segments of (segment_length × (p − outcome)²) / covered_length`, where outcome is 1 for YES, 0 for NO.
- Compute `community_brier` the same way using the snapshot series over the same covered segments.
- `relative = community_brier − brier`.

### Leaderboard
- Ranked by **mean `relative` × mean coverage**, minimum 5 resolved questions.
- Also show: questions resolved, mean Brier, calibration (see below).
- Filters: all-time, last 12 months, by region, by category.

### Calibration (profile page)
- Bucket a user's final standing forecasts at close into 10 bins (0–10%, …, 90–100%); plot predicted vs actual YES rate with uPlot.

### Annulled questions
- Status `annulled`: no scores written; forecasts kept but excluded from all stats.

### Unit tests (`tests/scoring.test.js`, vitest)
Cover at minimum: single forecast held entire window; multiple updates; late first forecast (coverage < 1); forecast exactly at close_time (must be rejected by validation, ignored by scoring); median with < 3, 3–4 and ≥ 5 forecasters; annulled question; outcome YES vs NO symmetry.

---

## 6. Hooks and cron

- `forecasts.pb.js` — on create: validate (§4), then trigger debounced snapshot.
- `questions.pb.js`
  - Allowed status transitions only: `draft → open → closed → resolved|annulled`. Reject others.
  - On transition to `resolved`: require `resolution`, `resolution_note`, `resolution_link`; then compute and write `scores` for every forecaster in one transaction.
- `cron.pb.js`
  - Every 5 min: set `open → closed` where `close_time <= now`.
  - Hourly: write snapshot for each open question.
  - Mondays 13:00 UTC (Phase 2): weekly digest email to opted-in users (new questions, questions closing soon, recent resolutions).
  - Daily: PocketBase backup to S3-compatible storage (configured in admin settings, keep 14).

---

## 7. Pages (SvelteKit, static)

**MVP**
1. `/` — Featured questions + open questions list. Filters: region, category, status. Each card: title, community %, n forecasters, closes in X days, mini sparkline.
2. `/q/[slug]` — Title, community % (large), uPlot chart of community forecast over time (plus the user's own forecasts as dots), forecast slider (1–99%) with optional rationale, background, **resolution criteria box** (prominent), resolution source, close date. After resolution: result banner, resolution note + link, the user's score.
3. `/u/[username]` — Track record: resolved count, mean Brier, mean relative, calibration chart, list of past forecasts (only closed/resolved questions shown publicly).
4. `/leaderboard` — as §5.
5. `/login`, `/signup`, `/verify`, `/reset` — PocketBase auth (email + password; add Google OAuth later only if wanted).
6. `/about` — how scoring works in plain English, question policy, "no money on outcomes" statement.
7. `/terms`, `/privacy` — placeholders for the owner to fill in. Include "not investment, legal or tax advice" and "forecasts are opinions."

**Phase 2**
8. `/embed/q/[slug]` — Minimal iframe card (title, community %, sparkline, "Forecast on Sealscripts Signals →"). For embedding in Squarespace blog posts and Substack. Must render with no auth and no cookies.
9. Comments thread on question pages.
10. Analyst notes (pro-gated).
11. Numeric and date question types (forecast = a range/distribution; scored with CRPS or a simple log score — design later).

**Admin**: Use the built-in PocketBase dashboard (`/_/`) to create, edit, open and resolve questions. Do not build custom admin pages in MVP.

---

## 8. Monetization (phased — do not build payments in MVP)

- **MVP:** Everything free. Paid commentary lives in the existing Substack paid newsletter, linking to questions.
- **Phase 2 "Pro" (~$8–12/mo):** analyst notes, full forecast history CSV export, advanced leaderboard filters, early access to new questions. Payments via a hosted checkout (Lemon Squeezy as merchant of record handles sales tax; or Stripe Payment Links). One webhook endpoint in a PocketBase hook sets `users.tier`. No custom billing UI — link to the provider's customer portal.
- **Phase 3 "Team" (~$99+/mo per org):** private questions for a company's own market-entry decisions, org leaderboard, members-only.

---

## 9. Design

Match the Sealscripts brand: light, professional, uncluttered; not dark, not "AI-looking."

- Background white / off-white; text near-black; one accent red (match the red asterisk in the "seal scripts" wordmark).
- System font stack or one open-source font (e.g. Inter, self-hosted).
- Generous whitespace, thin dividers, no gradients, no glassmorphism.
- Probabilities shown as large tabular numerals. YES/NO outcome colors: muted green / muted red; never rely on color alone.
- Mobile-first; forecast slider must be easy on a phone.
- Accessible: keyboard-operable slider, labels, contrast ≥ 4.5:1.

---

## 10. Security and abuse basics

- Email verification required to forecast or comment.
- PocketBase rate limiting enabled on auth and create endpoints.
- Sanitize all markdown with DOMPurify before rendering.
- Forecasts append-only; scores writable only by hooks.
- Superuser account protected with a strong password + MFA (PocketBase supports OTP/MFA for superusers).
- No collection of anything beyond email, username and optional bio/avatar.

---

## 11. Deploy

1. Provision a small Ubuntu VPS. Create a non-root user. Enable the firewall (allow 22, 80, 443).
2. Add DNS A record: `signals` → VPS IP.
3. `scripts/deploy.sh`: `cd web && npm ci && npm run build` → copy `web/build/*` to `pb_public/` → `rsync` binary, `pb_hooks`, `pb_migrations`, `pb_public` to the server → `systemctl restart signals`.
4. `signals.service` runs `./pocketbase serve signals.sealscripts.com` (auto HTTPS).
5. In the admin UI: set SMTP, set S3 backup target and daily schedule, create superuser with MFA.
6. Link from the main site nav ("Signals") and from the newsletter.

---

## 12. Build order for Claude Code

1. `pb_hooks/scoring.js` + `tests/scoring.test.js` — get scoring right first, all tests passing.
2. Migrations for `users` fields, `questions`, `forecasts`, `snapshots`, `scores` with API rules.
3. Hooks: forecast validation, status transitions, resolve → scores, cron jobs.
4. Seed script: 5 sample questions (draft) + 10 fake users + random forecasts, for local dev only.
5. SvelteKit pages in order: question page → home list → auth → profile → leaderboard → about.
6. Deploy script + systemd unit + README.
7. Phase 2 items only after MVP is live.

**Acceptance check for MVP:** a new user can sign up, verify email, forecast on an open question, see the community chart update; the admin can close and resolve a question in the dashboard; scores appear on the user's profile and the leaderboard; daily backup lands in object storage.

---

## 13. Seed question templates (owner fills in thresholds from the latest official data at launch)

Every question needs: exact threshold, exact date, named source, and what happens if the source is delayed or revised (default: use first published figure; annul if not published within 60 days of `resolve_by`).

1. Will China's official year-on-year GDP growth for [quarter] be at or above [X]%? — Source: National Bureau of Statistics of China.
2. Will China's monthly exports to the US for [month] be higher than in the same month a year earlier? — Source: General Administration of Customs of China.
3. Will Singapore's advance GDP estimate for [quarter] show year-on-year growth of at least [X]%? — Source: Singapore Ministry of Trade and Industry.
4. Will Indonesia's year-on-year CPI inflation for [month] be below [X]%? — Source: Statistics Indonesia (BPS).
5. Will Malaysia's exports for [month] grow year on year? — Source: Department of Statistics Malaysia.
6. Will the USD/CNY central parity rate on [date] be above [X]? — Source: China Foreign Exchange Trade System.
7. Will [named Chinese EV maker] publicly announce a new vehicle plant in Indonesia, Malaysia or Thailand before [date]? — Source: the company's official press release.
8. Will US imports from Vietnam in [year] exceed US imports from China? — Source: US Census Bureau foreign trade data.
