// PocketBase-side helpers shared by the hooks (database reads/writes).
// Pure scoring maths lives in scoring.js. Load inside handlers with
// require(`${__hooks}/lib.js`) — handlers run in isolated VMs.

"use strict";

const S = require(`${__hooks}/scoring.js`);

/** PocketBase datetime string for epoch ms ("2026-01-02 03:04:05.678Z"). */
function pbDate(ms) {
  return new Date(ms).toISOString().replace("T", " ");
}

/** All forecasts on a question as [{ user, p, t }]. */
function loadForecasts(app, questionId) {
  const rows = arrayOf(new DynamicModel({ user: "", probability: -0, created: "" }));
  app
    .db()
    .select("user", "probability", "created")
    .from("forecasts")
    .where($dbx.hashExp({ question: questionId }))
    .orderBy("created ASC")
    .all(rows);
  return rows.map((r) => ({ user: r.user, p: r.probability, t: S.toMs(r.created) }));
}

/** Community snapshot series for a question as [{ t, p }]. */
function loadSnapshots(app, questionId) {
  const rows = arrayOf(new DynamicModel({ community_p: -0, created: "" }));
  app
    .db()
    .select("community_p", "created")
    .from("snapshots")
    .where($dbx.hashExp({ question: questionId }))
    .orderBy("created ASC")
    .all(rows);
  return rows.map((r) => ({ t: S.toMs(r.created), p: r.community_p }));
}

/**
 * Recompute the community prediction for a question and record it,
 * debounced to at most one snapshot per question per 10 minutes (a recent
 * snapshot is updated in place instead). Returns the community { p, n }.
 */
function writeSnapshot(app, questionId) {
  const now = Date.now();
  const community = S.communityPrediction(loadForecasts(app, questionId));
  let last = null;
  try {
    const recent = app.findRecordsByFilter("snapshots", "question = {:q}", "-created", 1, 0, { q: questionId });
    last = recent.length ? recent[0] : null;
  } catch (_) {
    last = null;
  }
  const lastAt = last ? S.toMs(last.getString("created")) : NaN;
  const action = S.snapshotAction(lastAt, now, community.p);
  if (action === "skip") return community;

  let rec = last;
  if (action === "create") {
    rec = new Record(app.findCollectionByNameOrId("snapshots"));
    rec.set("question", questionId);
  }
  rec.set("community_p", community.p);
  rec.set("n_forecasters", community.n);
  app.save(rec);
  return community;
}

/**
 * Compute and write scores for every forecaster on a resolved question.
 * Call inside a transaction (txApp). Replaces any existing scores.
 */
function writeScores(app, question) {
  const qid = question.id;
  const rows = S.scoreQuestion({
    status: question.getString("status"),
    resolution: question.getString("resolution"),
    openTime: S.toMs(question.getString("open_time")),
    closeTime: S.toMs(question.getString("close_time")),
    forecasts: loadForecasts(app, qid),
    snapshots: loadSnapshots(app, qid),
  });

  app.db().delete("scores", $dbx.hashExp({ question: qid })).execute();

  const col = app.findCollectionByNameOrId("scores");
  for (const r of rows) {
    const rec = new Record(col);
    rec.set("user", r.user);
    rec.set("question", qid);
    rec.set("brier", r.brier);
    rec.set("community_brier", r.community_brier);
    rec.set("relative", r.relative);
    rec.set("coverage", Math.min(1, Math.max(0, r.coverage)));
    rec.set("final_p", r.final_p);
    app.save(rec);
  }
  return rows.length;
}

/** Number of distinct forecasters per question id. */
function forecasterCounts(app, questionIds) {
  const out = {};
  if (!questionIds.length) return out;
  const rows = arrayOf(new DynamicModel({ question: "", n: 0 }));
  app
    .db()
    .select("question", "COUNT(DISTINCT user) AS n")
    .from("forecasts")
    .where($dbx.in("question", ...questionIds))
    .groupBy("question")
    .all(rows);
  for (const r of rows) out[r.question] = r.n;
  return out;
}

/**
 * Checks and defaults for a question that is becoming open. Throws
 * BadRequestError on invalid dates. Sets open_time to now if empty.
 */
function prepareOpen(r) {
  if (!r.getString("open_time")) r.set("open_time", pbDate(Date.now()));
  const openT = S.toMs(r.getString("open_time"));
  const closeT = S.toMs(r.getString("close_time"));
  const resolveBy = S.toMs(r.getString("resolve_by"));
  if (!Number.isFinite(closeT) || closeT <= openT) {
    throw new BadRequestError("close_time must be after open_time.");
  }
  if (closeT <= Date.now()) {
    throw new BadRequestError("close_time must be in the future to open a question.");
  }
  if (Number.isFinite(resolveBy) && resolveBy < closeT) {
    throw new BadRequestError("resolve_by must be on or after close_time.");
  }
}

function slugify(title) {
  return String(title || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

module.exports = {
  pbDate,
  loadForecasts,
  loadSnapshots,
  writeSnapshot,
  writeScores,
  forecasterCounts,
  prepareOpen,
  slugify,
};
