/// <reference path="../pb_data/types.d.ts" />
// Read-only aggregate endpoints for the web app. Everything else goes
// through PocketBase's standard REST API and collection rules.

// Community % / forecaster count / sparkline for a set of questions.
// GET /api/signals/cards?ids=a,b,c
routerAdd("GET", "/api/signals/cards", (e) => {
  const S = require(`${__hooks}/scoring.js`);
  const lib = require(`${__hooks}/lib.js`);

  const ids = String(e.request.url.query().get("ids") || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[a-z0-9]{1,30}$/.test(s))
    .slice(0, 100);
  if (!ids.length) return e.json(200, {});

  // Only non-draft questions are public.
  const visible = arrayOf(new DynamicModel({ id: "" }));
  e.app
    .db()
    .select("id")
    .from("questions")
    .where($dbx.in("id", ...ids))
    .andWhere($dbx.not($dbx.hashExp({ status: "draft" })))
    .all(visible);
  const qids = visible.map((r) => r.id);

  const counts = lib.forecasterCounts(e.app, qids);
  const out = {};
  for (const qid of qids) {
    const series = lib.loadSnapshots(e.app, qid);
    const spark = series.slice(-40).map((s) => [s.t, s.p]);
    const last = series.length ? series[series.length - 1] : null;
    out[qid] = { p: last ? last.p : null, n: counts[qid] || 0, spark };
  }
  return e.json(200, out);
});

// Leaderboard. GET /api/signals/leaderboard?period=all|12m&region=CN&category=trade
routerAdd("GET", "/api/signals/leaderboard", (e) => {
  const S = require(`${__hooks}/scoring.js`);
  const lib = require(`${__hooks}/lib.js`);
  const q = e.request.url.query();
  const period = q.get("period") === "12m" ? "12m" : "all";
  const region = q.get("region") || "";
  const category = q.get("category") || "";

  const rows = arrayOf(
    new DynamicModel({ user: "", brier: -0, relative: -0, coverage: -0, final_p: -0, resolution: "" })
  );
  let query = e.app
    .db()
    .select("s.user AS user", "s.brier AS brier", "s.relative AS relative", "s.coverage AS coverage", "s.final_p AS final_p", "q.resolution AS resolution")
    .from("scores s")
    .innerJoin("questions q", $dbx.exp("q.id = s.question"))
    .where($dbx.hashExp({ "q.status": "resolved" }));
  if (region) query = query.andWhere($dbx.hashExp({ "q.region": region }));
  if (category) query = query.andWhere($dbx.hashExp({ "q.category": category }));
  if (period === "12m") {
    query = query.andWhere($dbx.exp("s.created >= {:since}", { since: lib.pbDate(Date.now() - 365 * 86400000) }));
  }
  query.all(rows);

  const ranked = S.leaderboard(
    rows.map((r) => ({
      user: r.user,
      brier: r.brier,
      relative: r.relative,
      coverage: r.coverage,
      final_p: r.final_p,
      outcome: r.resolution === "yes" ? 1 : 0,
    }))
  ).slice(0, 200);

  const users = {};
  if (ranked.length) {
    const recs = e.app.findRecordsByIds("users", ranked.map((r) => r.user));
    for (const u of recs) {
      if (!u) continue;
      users[u.id] = { username: u.getString("username"), display_name: u.getString("display_name") };
    }
  }
  const entries = ranked
    .filter((r) => users[r.user])
    .map((r) => Object.assign({}, r, users[r.user]));
  return e.json(200, {
    period,
    region,
    category,
    min_resolved: S.LEADERBOARD_MIN_RESOLVED,
    entries,
  });
});

// Public track record. GET /api/signals/profile/{username}
routerAdd("GET", "/api/signals/profile/{username}", (e) => {
  const S = require(`${__hooks}/scoring.js`);
  const username = String(e.request.pathValue("username") || "").toLowerCase();
  let user;
  try {
    user = e.app.findFirstRecordByFilter("users", "username = {:u}", { u: username });
  } catch (_) {
    throw new NotFoundError("No such forecaster.");
  }

  const rows = arrayOf(
    new DynamicModel({
      question: "",
      title: "",
      slug: "",
      resolution: "",
      brier: -0,
      community_brier: -0,
      relative: -0,
      coverage: -0,
      final_p: -0,
      created: "",
    })
  );
  e.app
    .db()
    .select(
      "s.question AS question",
      "q.title AS title",
      "q.slug AS slug",
      "q.resolution AS resolution",
      "s.brier AS brier",
      "s.community_brier AS community_brier",
      "s.relative AS relative",
      "s.coverage AS coverage",
      "s.final_p AS final_p",
      "s.created AS created"
    )
    .from("scores s")
    .innerJoin("questions q", $dbx.exp("q.id = s.question"))
    .where($dbx.hashExp({ "s.user": user.id, "q.status": "resolved" }))
    .orderBy("s.created DESC")
    .all(rows);

  const scored = rows.map((r) => ({
    question: r.question,
    title: r.title,
    slug: r.slug,
    resolution: r.resolution,
    brier: r.brier,
    community_brier: r.community_brier,
    relative: r.relative,
    coverage: r.coverage,
    final_p: r.final_p,
    outcome: r.resolution === "yes" ? 1 : 0,
    created: r.created,
  }));

  return e.json(200, {
    user: {
      id: user.id,
      username: user.getString("username"),
      display_name: user.getString("display_name"),
      bio: user.getString("bio"),
      avatar: user.getString("avatar"),
      collectionId: user.collection().id,
      created: user.getString("created"),
    },
    stats: S.trackRecord(scored),
    scores: scored,
  });
});
