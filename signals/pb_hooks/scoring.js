// Sealscripts Signals — pure scoring functions.
//
// CommonJS, no PocketBase APIs, no Node-only APIs. Loaded by the hooks with
// require(`${__hooks}/scoring.js`) and by the unit tests with require().
//
// All times are numbers in milliseconds since the epoch. Probabilities are
// numbers in [0, 1]. Outcomes are 1 (YES) or 0 (NO).

"use strict";

const MIN_FORECASTERS = 3; // below this the community prediction is null
const PLAIN_MEDIAN_BELOW = 5; // use an unweighted median below this many forecasters
const P_MIN = 0.01;
const P_MAX = 0.99;
const RATE_LIMIT_MS = 60 * 1000;
const SNAPSHOT_DEBOUNCE_MS = 10 * 60 * 1000;
const LEADERBOARD_MIN_RESOLVED = 5;

/**
 * Parse a PocketBase datetime ("2026-01-02 03:04:05.678Z"), an ISO string,
 * a Date or a number into epoch milliseconds. Returns NaN for empty input.
 */
function toMs(value) {
  if (value === null || value === undefined || value === "") return NaN;
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  let s = String(value).trim();
  if (!s) return NaN;
  // PocketBase uses a space between date and time.
  if (/^\d{4}-\d{2}-\d{2} /.test(s)) s = s.replace(" ", "T");
  return Date.parse(s);
}

/** Plain median of a non-empty array of numbers. */
function median(values) {
  const v = values.slice().sort((a, b) => a - b);
  const n = v.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Weighted median: the value at which cumulative weight first reaches half
 * of the total. If the cumulative weight lands exactly on half, the result is
 * the midpoint of that value and the next one (mirrors the plain median).
 */
function weightedMedian(values, weights) {
  const items = values
    .map((v, i) => ({ v, w: weights[i] }))
    .filter((x) => x.w > 0)
    .sort((a, b) => a.v - b.v);
  if (items.length === 0) return null;
  const total = items.reduce((s, x) => s + x.w, 0);
  const half = total / 2;
  let cum = 0;
  for (let i = 0; i < items.length; i++) {
    cum += items[i].w;
    if (Math.abs(cum - half) <= 1e-12 * total && i + 1 < items.length) {
      return (items[i].v + items[i + 1].v) / 2;
    }
    if (cum > half) return items[i].v;
  }
  return items[items.length - 1].v;
}

/**
 * Latest forecast per user. forecasts: [{ user, p, t }]. Forecasts with
 * t > atMs are ignored when atMs is given. Ties on t: the later array entry wins.
 * Returns an array of { user, p, t }.
 */
function latestPerUser(forecasts, atMs) {
  const byUser = new Map();
  forecasts.forEach((f, idx) => {
    if (atMs !== undefined && atMs !== null && f.t > atMs) return;
    const cur = byUser.get(f.user);
    if (!cur || f.t > cur.t || (f.t === cur.t && idx > cur.idx)) {
      byUser.set(f.user, { user: f.user, p: f.p, t: f.t, idx });
    }
  });
  return Array.from(byUser.values()).map(({ user, p, t }) => ({ user, p, t }));
}

/**
 * Community prediction from each user's latest forecast.
 * Recency-weighted median: forecasters sorted most-recent-first, the i-th
 * (0-based) gets weight exp(-i / (n/2)). Plain median when n < 5.
 * Returns { p, n } with p = null when n < 3.
 */
function communityPrediction(forecasts, atMs) {
  const latest = latestPerUser(forecasts, atMs);
  const n = latest.length;
  if (n < MIN_FORECASTERS) return { p: null, n };
  if (n < PLAIN_MEDIAN_BELOW) return { p: median(latest.map((f) => f.p)), n };
  const byRecency = latest.slice().sort((a, b) => b.t - a.t);
  const weights = byRecency.map((_, i) => Math.exp(-i / (n / 2)));
  return { p: weightedMedian(byRecency.map((f) => f.p), weights), n };
}

/** Value of a step series [{t, p}] (sorted by t) at time t, or null before its start. */
function stepValueAt(series, t) {
  let val = null;
  for (let i = 0; i < series.length; i++) {
    if (series[i].t <= t) val = series[i].p;
    else break;
  }
  return val;
}

function sortedSeries(points, closeTime) {
  return points
    .map((x, idx) => ({ t: x.t, p: x.p, idx }))
    .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p) && x.t < closeTime)
    .sort((a, b) => a.t - b.t || a.idx - b.idx)
    .map(({ t, p }) => ({ t, p }));
}

/**
 * Time-averaged Brier score for one user on one question.
 *
 * input = {
 *   openTime, closeTime,           // ms; scoring window [openTime, closeTime)
 *   outcome,                        // 1 = YES, 0 = NO
 *   forecasts: [{ t, p }],          // this user's forecasts (any order)
 *   community: [{ t, p }],          // community snapshot series (any order)
 * }
 *
 * Forecasts at or after closeTime are ignored. A forecast made before
 * openTime counts from openTime. Before the first snapshot exists, the
 * community value is taken to be the user's own forecast, so that stretch
 * neither helps nor hurts `relative`.
 *
 * Returns null if the user had no standing forecast during the window,
 * otherwise { brier, community_brier, relative, coverage, final_p }.
 */
function timeAveragedBrier(input) {
  const { openTime, closeTime, outcome } = input;
  if (!(closeTime > openTime)) return null;
  if (outcome !== 0 && outcome !== 1) throw new Error("outcome must be 0 or 1");

  const user = sortedSeries(input.forecasts || [], closeTime);
  if (user.length === 0) return null;
  const community = sortedSeries(input.community || [], closeTime);

  const start = Math.max(openTime, user[0].t);
  const covered = closeTime - start;
  if (covered <= 0) return null;

  const points = new Set([start, closeTime]);
  for (const f of user) if (f.t > start) points.add(f.t);
  for (const s of community) if (s.t > start) points.add(s.t);
  const cuts = Array.from(points).sort((a, b) => a - b);

  let userSum = 0;
  let commSum = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i];
    const len = cuts[i + 1] - a;
    if (len <= 0) continue;
    const p = stepValueAt(user, a);
    let c = stepValueAt(community, a);
    if (c === null) c = p;
    userSum += len * (p - outcome) * (p - outcome);
    commSum += len * (c - outcome) * (c - outcome);
  }

  const brier = userSum / covered;
  const communityBrier = commSum / covered;
  return {
    brier,
    community_brier: communityBrier,
    relative: communityBrier - brier,
    coverage: covered / (closeTime - openTime),
    final_p: user[user.length - 1].p,
  };
}

/**
 * Scores for every forecaster on a resolved question.
 *
 * input = {
 *   status,                          // question status; only "resolved" scores
 *   resolution,                      // "yes" | "no"
 *   openTime, closeTime,             // ms
 *   forecasts: [{ user, t, p }],     // all forecasts on the question
 *   snapshots: [{ t, p }],           // community series
 * }
 * Returns [{ user, brier, community_brier, relative, coverage, final_p }].
 * Annulled (or otherwise non-resolved) questions return [].
 */
function scoreQuestion(input) {
  if (input.status !== "resolved") return [];
  const outcome = input.resolution === "yes" ? 1 : input.resolution === "no" ? 0 : null;
  if (outcome === null) return [];

  const byUser = new Map();
  for (const f of input.forecasts || []) {
    if (!byUser.has(f.user)) byUser.set(f.user, []);
    byUser.get(f.user).push({ t: f.t, p: f.p });
  }

  const out = [];
  for (const [user, fs] of byUser) {
    const s = timeAveragedBrier({
      openTime: input.openTime,
      closeTime: input.closeTime,
      outcome,
      forecasts: fs,
      community: input.snapshots || [],
    });
    if (s) out.push(Object.assign({ user }, s));
  }
  return out;
}

/** True if p is within bounds and a whole percentage (step 0.01). */
function isValidProbability(p) {
  if (typeof p !== "number" || !Number.isFinite(p)) return false;
  if (p < P_MIN - 1e-9 || p > P_MAX + 1e-9) return false;
  return Math.abs(p * 100 - Math.round(p * 100)) < 1e-6;
}

/**
 * Validate a new forecast. Returns an error message or null.
 * input = { status, openTime, closeTime, now, probability, lastForecastAt }
 * (lastForecastAt = ms of this user's previous forecast on the question, or null).
 */
function validateForecast(input) {
  if (input.status !== "open") return "This question is not open for forecasting.";
  if (Number.isFinite(input.openTime) && input.now < input.openTime) {
    return "This question has not opened yet.";
  }
  if (!Number.isFinite(input.closeTime) || input.now >= input.closeTime) {
    return "This question has closed.";
  }
  if (!isValidProbability(input.probability)) {
    return "Probability must be between 1% and 99% in whole percentage points.";
  }
  if (
    input.lastForecastAt !== null &&
    input.lastForecastAt !== undefined &&
    Number.isFinite(input.lastForecastAt) &&
    input.now - input.lastForecastAt < RATE_LIMIT_MS
  ) {
    return "You can update your forecast on a question at most once a minute.";
  }
  return null;
}

/**
 * Decide what to do with a new community snapshot given the latest existing one.
 * Returns "create", "update" (overwrite the recent one in place) or "skip".
 */
function snapshotAction(lastSnapshotAt, now, communityP) {
  if (communityP === null || communityP === undefined) return "skip";
  if (Number.isFinite(lastSnapshotAt) && now - lastSnapshotAt < SNAPSHOT_DEBOUNCE_MS) {
    return "update";
  }
  return "create";
}

const QUESTION_TRANSITIONS = {
  draft: ["open"],
  open: ["closed"],
  closed: ["resolved", "annulled"],
  resolved: [],
  annulled: [],
};

/** True if a question may move from status `from` to status `to`. */
function canTransition(from, to) {
  if (from === to) return true;
  return (QUESTION_TRANSITIONS[from] || []).indexOf(to) !== -1;
}

/**
 * Calibration buckets. items = [{ p, outcome }] where p is the final
 * standing forecast at close and outcome is 1/0.
 * Returns 10 bins: { lo, hi, n, mean_p, yes_rate } (mean_p / yes_rate null when n = 0).
 */
function calibration(items) {
  const bins = [];
  for (let i = 0; i < 10; i++) bins.push({ lo: i / 10, hi: (i + 1) / 10, n: 0, sumP: 0, yes: 0 });
  for (const it of items) {
    if (!Number.isFinite(it.p)) continue;
    const idx = Math.min(9, Math.max(0, Math.floor(it.p * 10 + 1e-9)));
    bins[idx].n += 1;
    bins[idx].sumP += it.p;
    bins[idx].yes += it.outcome === 1 ? 1 : 0;
  }
  return bins.map((b) => ({
    lo: b.lo,
    hi: b.hi,
    n: b.n,
    mean_p: b.n ? b.sumP / b.n : null,
    yes_rate: b.n ? b.yes / b.n : null,
  }));
}

/**
 * Expected calibration error over the 10 bins: the forecast-weighted mean of
 * |mean predicted probability − observed YES rate|. 0 is perfect. null if empty.
 */
function calibrationError(items) {
  const bins = calibration(items);
  const total = bins.reduce((s, b) => s + b.n, 0);
  if (!total) return null;
  return bins.reduce((s, b) => (b.n ? s + (b.n / total) * Math.abs(b.mean_p - b.yes_rate) : s), 0);
}

function mean(xs) {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

/**
 * Leaderboard ranking. rows = [{ user, brier, relative, coverage, final_p?, outcome? }] — one per
 * (user, resolved question), already filtered (period / region / category).
 * Ranked by mean(relative) × mean(coverage); users need at least
 * `minResolved` resolved questions. Returns
 * [{ rank, user, resolved, mean_brier, mean_relative, mean_coverage, calibration_error, score }].
 */
function leaderboard(rows, opts) {
  const minResolved = (opts && opts.minResolved) || LEADERBOARD_MIN_RESOLVED;
  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user)) byUser.set(r.user, []);
    byUser.get(r.user).push(r);
  }
  const out = [];
  for (const [user, rs] of byUser) {
    if (rs.length < minResolved) continue;
    const mr = mean(rs.map((r) => r.relative));
    const mc = mean(rs.map((r) => r.coverage));
    out.push({
      user,
      resolved: rs.length,
      mean_brier: mean(rs.map((r) => r.brier)),
      mean_relative: mr,
      mean_coverage: mc,
      calibration_error: calibrationError(
        rs.filter((r) => Number.isFinite(r.final_p)).map((r) => ({ p: r.final_p, outcome: r.outcome }))
      ),
      score: mr * mc,
    });
  }
  out.sort((a, b) => b.score - a.score || a.mean_brier - b.mean_brier || b.resolved - a.resolved);
  out.forEach((r, i) => (r.rank = i + 1));
  return out;
}

/** Track-record summary for a profile. rows = [{ brier, relative, coverage, final_p, outcome }]. */
function trackRecord(rows) {
  return {
    resolved: rows.length,
    mean_brier: mean(rows.map((r) => r.brier)),
    mean_relative: mean(rows.map((r) => r.relative)),
    mean_coverage: mean(rows.map((r) => r.coverage)),
    calibration_error: calibrationError(rows.map((r) => ({ p: r.final_p, outcome: r.outcome }))),
    calibration: calibration(rows.map((r) => ({ p: r.final_p, outcome: r.outcome }))),
  };
}

module.exports = {
  MIN_FORECASTERS,
  P_MIN,
  P_MAX,
  RATE_LIMIT_MS,
  SNAPSHOT_DEBOUNCE_MS,
  LEADERBOARD_MIN_RESOLVED,
  toMs,
  median,
  weightedMedian,
  latestPerUser,
  communityPrediction,
  stepValueAt,
  timeAveragedBrier,
  scoreQuestion,
  isValidProbability,
  validateForecast,
  snapshotAction,
  canTransition,
  calibration,
  calibrationError,
  leaderboard,
  trackRecord,
};
