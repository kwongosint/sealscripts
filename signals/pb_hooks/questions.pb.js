/// <reference path="../pb_data/types.d.ts" />
// Question status rules and resolve → score.
//
// These are model-level hooks, so they apply to every save: the admin
// dashboard, the REST API and the cron job alike.
//
// Allowed transitions: draft → open → closed → resolved | annulled.

onRecordCreate((e) => {
  const lib = require(`${__hooks}/lib.js`);
  const r = e.record;

  if (!r.getString("slug")) r.set("slug", lib.slugify(r.getString("title")));
  if (!r.getString("type")) r.set("type", "binary");
  if (!r.getString("status")) r.set("status", "draft");

  const status = r.getString("status");
  if (status !== "draft" && status !== "open") {
    throw new BadRequestError("New questions must start as draft or open.");
  }
  if (r.getString("resolution")) {
    throw new BadRequestError("Only resolved questions can have a resolution.");
  }
  if (status === "open") lib.prepareOpen(r);

  return e.next();
}, "questions");

onRecordUpdate((e) => {
  const S = require(`${__hooks}/scoring.js`);
  const lib = require(`${__hooks}/lib.js`);
  const r = e.record;
  const orig = r.original();
  const from = orig.getString("status");
  const to = r.getString("status");

  if (!S.canTransition(from, to)) {
    throw new BadRequestError(
      `Status cannot change from "${from}" to "${to}". Allowed: draft → open → closed → resolved or annulled.`
    );
  }

  // Resolved and annulled questions are final.
  if (from === "resolved" || from === "annulled") {
    for (const f of ["status", "resolution", "open_time", "close_time"]) {
      if (r.getString(f) !== orig.getString(f)) {
        throw new BadRequestError(`"${f}" cannot change after a question is ${from}.`);
      }
    }
    return e.next();
  }

  if (to !== "resolved" && r.getString("resolution")) {
    throw new BadRequestError('Set "resolution" only when changing status to resolved.');
  }

  if (to === "open" && from === "draft") lib.prepareOpen(r);

  if (from === "open" && to === "closed") {
    // Closed early by hand: the scoring window ends now.
    const now = Date.now();
    if (S.toMs(r.getString("close_time")) > now) r.set("close_time", lib.pbDate(now));
  }

  if (from !== "resolved" && to === "resolved") {
    const missing = ["resolution", "resolution_note", "resolution_link"].filter((f) => !r.getString(f).trim());
    if (missing.length) {
      throw new BadRequestError(`To resolve a question, fill in: ${missing.join(", ")}.`);
    }
    // Save the question and write every score in one transaction.
    e.app.runInTransaction((txApp) => {
      e.app = txApp;
      e.next();
      const n = lib.writeScores(txApp, r);
      txApp.logger().info("question resolved", "question", r.id, "resolution", r.getString("resolution"), "scores", n);
    });
    return;
  }

  if (from !== "annulled" && to === "annulled") {
    // No scores for annulled questions; forecasts are kept but excluded from stats.
    e.app.runInTransaction((txApp) => {
      e.app = txApp;
      e.next();
      txApp.db().delete("scores", $dbx.hashExp({ question: r.id })).execute();
    });
    return;
  }

  return e.next();
}, "questions");
