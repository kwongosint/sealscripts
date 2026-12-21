# Sealscripts Signals — Build Spec (Cloudflare, $0)

A lightweight forecasting platform (Metaculus-style) for business, trade and economic questions about China and Southeast Asia. Users forecast probabilities, questions resolve against named official sources, and forecasters build public track records.

This file is the source of truth for Claude Code. Read it fully before writing code.

---

## 1. Hard constraints (read first)

- **$0/month.** Everything must fit inside Cloudflare's free Workers plan. No paid services, no credit-card-only services.
- **All code and libraries open source** (MIT/Apache/BSD). Hosting is Cloudflare's service; the runtime it uses (`workerd`) is open source, so the app is not trapped there.
- **Keep it tiny.** One Cloudflare Pages project (static site + API functions), one D1 database, one small cron Worker. Nothing else.
- **Do NOT add:** Docker, servers/VPS, Postgres, Redis, KV, Durable Objects, Queues, R2, an ORM, server-side rendering, an email-sending service, or any paid SaaS.
- **No scraping, ever.** The app never fetches third-party pages. All data is entered by users or by the admin. Questions are resolved by the admin reading an official source by hand.
- **No money on outcomes, ever.** No cash prizes for accuracy, no buying/selling positions, no tokens, no points convertible to anything of value. Scores are reputation only. (Real-money prediction markets are regulated by the CFTC and state gambling laws.)
- **Question scope:** business, trade, markets, economics, technology, consumer trends. No questions about Chinese (or any) politics, leadership, military or elections.

---

## 2. Free-tier budget (design around these)

Verify current numbers in Cloudflare's docs before building; they change.

| Limit (Workers Free plan) | Value | What it means for us |
|---|---|---|
| Workers / Pages Functions requests | 100,000 / day | Static files are free and don't count. Only `/api/*` calls count. |
| CPU time per request | ~10 ms | Keep handlers small. Scoring runs in batches (see §6). |
| D1 rows read | 5 million / day | Index every filter column. Never scan whole tables on page loads. |
| D1 rows written | 100,000 / day | Forecasts + snapshots are tiny; fine. |
| D1 database size | 500 MB | Years of forecasts at this scale. |
| D1 queries per invocation | 50 | Use `db.batch()`; chunk scoring work. |
| D1 Time Travel (point-in-time restore) | 7 days | Built-in backup. |
| Cron triggers | a few per account | We use one. |

**On the free plan, D1 queries fail (not bill) once a daily limit is hit, until midnight UTC.** So:
- Cache all public GET responses with the Cache API (60 s for lists/question pages, 5 min for embeds and leaderboard).
- Precompute everything expensive (community forecast, snapshots, leaderboard) — never compute on page view.
- Admin page shows today's rows read/written (from D1 `meta`) so the owner sees if usage approaches limits. If it ever does, the fix is the $5/month Workers Paid plan — no code changes.

---

## 3. Stack (all open source)

| Layer | Choice | License |
|---|---|---|
| Frontend | **SvelteKit** with `adapter-static` → plain static files on Cloudflare Pages | MIT |
| API | **Hono** inside Pages Functions (`functions/api/[[route]].ts`) | MIT |
| Database | **Cloudflare D1** (SQLite) with raw SQL + prepared statements; migrations via `wrangler d1 migrations` | — (SQLite is public domain) |
| Validation | **Valibot** | MIT |
| Auth | **Arctic** (OAuth helpers) for **Google + GitHub sign-in**; sessions stored in D1, HTTP-only cookie | MIT |
| Charts | **uPlot** | MIT |
| Markdown | **marked** + **DOMPurify** | MIT / Apache-2.0 |
| Tests | **Vitest** + `@cloudflare/vitest-pool-workers` | MIT |
| Tooling | **Wrangler** | MIT/Apache-2.0 |
| Analytics (optional) | **Cloudflare Web Analytics** (free, cookie-free) or none | — |

**Why OAuth only (no email/password):** no email-sending service needed ($0), no password storage, and Google/GitHub already verify emails. Add more providers later if wanted.

**Why no email at all:** the weekly digest goes out through the existing Sealscripts newsletter (Substack) instead.

---

## 4. Repo layout

```
signals/
  SPEC.md
  README.md                 # setup, local dev, deploy, free-tier notes
  wrangler.toml             # Pages project config + D1 binding
  migrations/               # D1 SQL migrations (0001_init.sql, ...)
  src/                      # SvelteKit app (static)
    lib/api.ts              # fetch wrapper for /api
    routes/...
  functions/
    api/[[route]].ts        # Hono app: all API routes
  server/                   # shared server code (imported by functions and cron)
    scoring.ts              # PURE functions, no Cloudflare APIs — unit-tested
    db.ts                   # query helpers
    auth.ts                 # Arctic + session helpers
    cache.ts                # Cache API helpers
  cron/
    worker.ts               # scheduled() handler
    wrangler.toml           # separate tiny Worker, binds the same D1
  tests/
    scoring.test.ts
    api.test.ts
```

---

## 5. Database schema (`migrations/0001_init.sql`)

All timestamps are integer Unix seconds (UTC). Add the indexes listed.

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,              -- random id
  username TEXT UNIQUE NOT NULL,
  display_name TEXT,
  bio TEXT,
  avatar_url TEXT,                  -- from OAuth provider
  email TEXT NOT NULL,              -- never shown publicly
  tier TEXT NOT NULL DEFAULT 'free',-- free | pro | team (unused in MVP)
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_analyst INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE oauth_accounts (
  provider TEXT NOT NULL,           -- google | github
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (provider, provider_user_id)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,              -- SHA-256 of the session token; raw token only in cookie
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',            -- markdown
  resolution_criteria TEXT NOT NULL,        -- markdown
  resolution_source TEXT NOT NULL,          -- named official source
  region TEXT NOT NULL,     -- CN | SG | MY | ID | US-CN | US-SEA | MULTI
  category TEXT NOT NULL,   -- trade | tariffs | macro | ev-auto | consumer | tech | supply-chain | markets
  type TEXT NOT NULL DEFAULT 'binary',
  open_time INTEGER NOT NULL,
  close_time INTEGER NOT NULL,
  resolve_by INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',     -- draft | open | closed | resolved | annulled
  resolution TEXT,                          -- yes | no | NULL
  resolution_note TEXT,
  resolution_link TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  -- denormalized, updated by snapshots:
  community_p REAL,
  n_forecasters INTEGER NOT NULL DEFAULT 0,
  scored INTEGER NOT NULL DEFAULT 0,        -- 1 once all scores written
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_questions_status_close ON questions(status, close_time);
CREATE INDEX idx_questions_region ON questions(region, status);
CREATE INDEX idx_questions_category ON questions(category, status);

CREATE TABLE forecasts (               -- append-only: never UPDATE or DELETE
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  question_id TEXT NOT NULL REFERENCES questions(id),
  probability REAL NOT NULL CHECK (probability >= 0.01 AND probability <= 0.99),
  rationale TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_forecasts_q_user_time ON forecasts(question_id, user_id, created_at);
CREATE INDEX idx_forecasts_user_time ON forecasts(user_id, created_at);

CREATE TABLE latest_forecasts (        -- one row per (question, user); maintained on insert
  question_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  probability REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (question_id, user_id)
);

CREATE TABLE snapshots (
  question_id TEXT NOT NULL,
  t INTEGER NOT NULL,
  community_p REAL NOT NULL,
  n_forecasters INTEGER NOT NULL,
  PRIMARY KEY (question_id, t)
);

CREATE TABLE scores (
  user_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  brier REAL NOT NULL,
  community_brier REAL NOT NULL,
  relative REAL NOT NULL,         -- community_brier - brier (positive = beat the crowd)
  coverage REAL NOT NULL,         -- 0..1
  final_p REAL NOT NULL,          -- standing forecast at close (for calibration)
  outcome INTEGER NOT NULL,       -- 1 yes, 0 no
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
CREATE INDEX idx_scores_question ON scores(question_id);

CREATE TABLE leaderboard (            -- precomputed after each resolution
  user_id TEXT PRIMARY KEY,
  n_resolved INTEGER NOT NULL,
  mean_brier REAL NOT NULL,
  mean_relative REAL NOT NULL,
  mean_coverage REAL NOT NULL,
  rank_score REAL NOT NULL,       -- mean_relative * mean_coverage
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_leaderboard_rank ON leaderboard(rank_score DESC);
```

Phase 2 tables (not in MVP): `comments`, `analyst_notes`. Phase 3: `orgs`, `memberships`, plus `org_id` on questions.

---

## 6. Core logic

### `server/scoring.ts` — pure, unit-tested, no Cloudflare APIs

**Community prediction**
- Input: each user's latest forecast on the question.
- Fewer than 3 forecasters → `null` ("Not enough forecasts yet").
- 3–4 → plain median. 5+ → recency-weighted median: sort by `updated_at` descending; weight i-th most recent `w = exp(-i / (n/2))`.

**Time-averaged Brier (per user, per question)** — discourages last-minute sniping
- Window: `open_time` → `close_time`. A user's standing forecast at any moment is their latest one at that time.
- `coverage` = fraction of the window after their first forecast.
- `brier = Σ(segment_length × (p − outcome)²) / covered_length`, outcome 1 = YES, 0 = NO.
- `community_brier` computed the same way from the snapshot series over the same covered time.
- `relative = community_brier − brier`.

**Leaderboard**: users with ≥ 5 resolved questions, ranked by `mean_relative × mean_coverage`.

**Calibration**: from `scores.final_p` and `scores.outcome`, 10 bins; computed in the browser from the user's scores (small payload).

**Annulled**: no scores; excluded from all stats.

**Tests (`tests/scoring.test.ts`)**: one forecast held all window; multiple updates; late first forecast (coverage < 1); forecast at/after close ignored; median with <3, 3–4, ≥5 forecasters; annulled; YES/NO symmetry.

### Forecast submission (`POST /api/questions/:slug/forecast`)
1. Require session.
2. Validate with Valibot: probability 0.01–0.99 (2 decimals), rationale ≤ 1,000 chars.
3. Question must be `open` and `now < close_time`.
4. Rate limit: reject if the user's latest forecast on this question is < 60 s old (read from `latest_forecasts`).
5. In one `db.batch()`: insert into `forecasts`; upsert `latest_forecasts`.
6. Recompute community_p from `latest_forecasts` for that question (one indexed read); update `questions.community_p` and `n_forecasters`; insert a snapshot if the last one is > 10 min old.
7. Purge cached responses for that question.

### Resolution (admin) — batched to fit free limits
1. Admin sets `resolution`, `resolution_note`, `resolution_link`; status → `resolved` (or `annulled`). Allowed transitions only: `draft → open → closed → resolved|annulled`.
2. Scoring does **not** run in the request. The cron Worker picks up questions with `status='resolved' AND scored=0` and scores up to ~200 users per run using `db.batch()` writes (respecting the 50-queries-per-invocation and CPU limits). When all users are scored: set `scored=1` and rebuild `leaderboard` rows for affected users only.

### Cron Worker (`cron/worker.ts`, one trigger every 10 minutes)
- Close questions: `open → closed` where `close_time <= now`.
- Snapshots: for open questions with no snapshot in the last 60 min, write one (from `questions.community_p`).
- Scoring batches (above).
- Clean expired sessions (once a day: when the current hour is 04 UTC and minute < 10).

---

## 7. API routes (Hono)

Public (cached via Cache API):
- `GET /api/questions?status=&region=&category=&cursor=` — paginated, 20 per page
- `GET /api/questions/:slug` — question + community_p + n_forecasters
- `GET /api/questions/:slug/snapshots`
- `GET /api/questions/:slug/forecasts` — **only after close**; individual forecasts hidden while open
- `GET /api/users/:username` — public profile + scores (resolved questions only)
- `GET /api/leaderboard?region=&category=`
- `GET /embed/q/:slug` — tiny HTML card for iframes (no cookies, cached 5 min)

Authenticated:
- `GET /api/me`, `PATCH /api/me` (username, display_name, bio)
- `GET /api/me/forecasts?question=` — your own forecasts (visible while open)
- `POST /api/questions/:slug/forecast`
- `GET /api/auth/:provider`, `GET /api/auth/:provider/callback`, `POST /api/auth/logout`

Admin (`is_admin = 1`):
- `POST /api/admin/questions`, `PATCH /api/admin/questions/:id`
- `POST /api/admin/questions/:id/status` (open/close/resolve/annul)
- `GET /api/admin/usage` — today's approximate D1 rows read/written

Security: session cookie `HttpOnly; Secure; SameSite=Lax`; check `Origin` header on all POST/PATCH; sanitize markdown with DOMPurify on render; never return `email` from public routes.

---

## 8. Pages (SvelteKit, static)

**MVP**
1. `/` — Featured + open questions. Filters: region, category, status. Card: title, community %, forecasters, closes in X days, sparkline.
2. `/q/[slug]` — Big community %, uPlot chart (community line + the user's own forecasts as dots), forecast slider 1–99% + optional rationale, background, **resolution criteria box**, source, close date. After resolution: result banner, note + link, user's score.
3. `/u/[username]` — Resolved count, mean Brier, mean relative, calibration chart, past forecasts (closed/resolved only).
4. `/leaderboard`
5. `/login` — "Continue with Google" / "Continue with GitHub". First login → pick a username.
6. `/about` — scoring in plain English, question policy, "no money on outcomes."
7. `/terms`, `/privacy` — placeholders for the owner. Include "not investment, legal or tax advice; forecasts are opinions."
8. `/admin` — minimal: question list, create/edit form (markdown textareas), status buttons, resolve form, usage meter.

**Phase 2**: comments, analyst notes (pro-gated), numeric/date questions, embeds polish.
**Phase 3**: team workspaces with private questions.

---

## 9. Monetization (do not build payments in MVP)

- **MVP:** free. Paid commentary lives in the existing Substack paid newsletter, linking to questions.
- **Phase 2 Pro:** hosted checkout (Lemon Squeezy or Stripe Payment Links) + one webhook route that sets `users.tier`. Payment-provider fees come out of revenue, so the platform itself stays $0.
- **Phase 3 Team:** private questions per org.

---

## 10. Design

Match the Sealscripts brand: light, professional, uncluttered; not dark, not "AI-looking."
- White/off-white background, near-black text, one accent red matching the red asterisk in the "seal scripts" wordmark.
- System font stack (no web-font downloads).
- Generous whitespace, thin dividers, no gradients.
- Probabilities in large tabular numerals. YES/NO: muted green/red, never color alone.
- Mobile-first; slider easy on a phone; keyboard-operable; contrast ≥ 4.5:1.

---

## 11. Setup and deploy (all free)

1. Free Cloudflare account. `npm create cloudflare` is not needed — scaffold SvelteKit manually with `adapter-static`.
2. `wrangler d1 create signals-db`; put the binding in both `wrangler.toml` files; `wrangler d1 migrations apply signals-db --remote`.
3. Create OAuth apps (Google Cloud Console and GitHub Developer Settings — both free). Callback URLs: `https://signals.sealscripts.com/api/auth/google/callback` (and `/github/callback`). Store client IDs/secrets as Pages secrets via `wrangler pages secret put`.
4. Deploy site + API: `npm run build && wrangler pages deploy build`.
5. Deploy cron: `cd cron && wrangler deploy`.
6. **Custom domain without moving DNS:** in the Pages project, add custom domain `signals.sealscripts.com`, then add the CNAME record Cloudflare shows in the existing domain's DNS settings (Squarespace). The main site stays where it is.
7. Make the owner admin: `wrangler d1 execute signals-db --remote --command "UPDATE users SET is_admin=1 WHERE username='...'"`.
8. Backups: D1 Time Travel (7 days, automatic). Plus monthly: `wrangler d1 export signals-db --remote --output backup-YYYY-MM.sql`, stored privately (contains emails — never commit it to git).

Local dev: `wrangler pages dev` with a local D1 (no account needed to develop).

---

## 12. Build order for Claude Code

1. `server/scoring.ts` + `tests/scoring.test.ts` — all tests passing first.
2. `migrations/0001_init.sql`.
3. Auth (Arctic, sessions, username picker).
4. API routes + caching + validation, with `tests/api.test.ts` for forecast rules (closed question rejected, rate limit, hidden forecasts while open).
5. Cron Worker (close, snapshots, batched scoring, leaderboard rebuild).
6. Seed script for local dev only: 5 questions, 10 fake users, random forecasts, one resolved question.
7. Pages: question page → home → login → profile → leaderboard → about → admin.
8. README with setup/deploy steps and free-tier notes.

**MVP acceptance check:** sign in with Google; pick a username; forecast on an open question; the chart updates; another user's forecast is not visible until close; the admin creates, closes and resolves a question; within ~10–20 minutes scores appear on the profile and leaderboard; a fresh page load of a question hits the cache, not D1; nothing anywhere asks for a credit card.

---

## 13. Seed question templates (owner fills thresholds from the latest official data at launch)

Every question needs an exact threshold, exact date, named source, and a fallback rule (default: use first published figure; annul if not published within 60 days of `resolve_by`).

1. Will China's official year-on-year GDP growth for [quarter] be at or above [X]%? — National Bureau of Statistics of China.
2. Will China's monthly exports to the US for [month] be higher than a year earlier? — General Administration of Customs of China.
3. Will Singapore's advance GDP estimate for [quarter] show year-on-year growth of at least [X]%? — Singapore Ministry of Trade and Industry.
4. Will Indonesia's year-on-year CPI inflation for [month] be below [X]%? — Statistics Indonesia (BPS).
5. Will Malaysia's exports for [month] grow year on year? — Department of Statistics Malaysia.
6. Will the USD/CNY central parity rate on [date] be above [X]? — China Foreign Exchange Trade System.
7. Will [named Chinese EV maker] announce a new vehicle plant in Indonesia, Malaysia or Thailand before [date]? — The company's official press release.
8. Will US imports from Vietnam in [year] exceed US imports from China? — US Census Bureau foreign trade data.
